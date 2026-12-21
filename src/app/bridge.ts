// Renderer side of the AI-helper bridge. The Electron main process relays
// JSON requests here (from the stdio MCP script); we answer using the same ops
// the UI uses. Everything an AI does lands as ONE undo step.

import { bakeLayout, bakeMeta, bakeTimes, cleanOptions, matteFromBlack } from '../core/bake';
import type { BakeOptions } from '../core/bake';
import { describeCatalog } from '../core/describe';
import { compile } from '../core/expr';
import { probeDoc } from '../core/engine';
import { lintDoc } from '../core/lint';
import type { LintIssue } from '../core/lint';
import { diffDocs, summarizeDoc } from '../core/summary';
import type { Op, Store } from '../core/ops';
import { getTemplate } from '../core/templates';
import type { Doc, ViewMode } from '../core/types';
import { toast } from '../ui/dom';
import type { App } from './app';

export interface BridgeHost {
  store: Store;
  setView(v: ViewMode): void;
  setTime(t: number): void;
  screenshot(t?: number): Promise<string>;
  /** One PNG with a small picture of each moment in `times`, in a grid. */
  contactSheet(times: number[], cols: number): Promise<string>;
  /** Renders every moment in `times` into one sprite sheet (clean background, no grid) and returns its PNG (base64). */
  bake(times: number[], o: BakeOptions): Promise<string>;
  /** How washed out or dark the rendered picture is at time t (fractions 0..1). */
  look(t: number): Promise<Look>;
  loadTemplate(id: string): void;
  onAiChange(): void;
}

export interface Look { white: number; black: number; mean: number }

const fmtLint = (l: LintIssue) => (l.level === 'warn' ? '⚠ ' : 'ℹ ') + (l.layer ? l.layer + ': ' : '') + l.message;
const checkpoints = new WeakMap<Store, Map<string, string>>();
const clone = (d: Doc): Doc => JSON.parse(JSON.stringify(d));
const frameTimes = (doc: Doc, n: number) => { const span = doc.stage.loop > 0 ? doc.stage.loop : 4; return Array.from({ length: n }, (_, k) => Math.round(((span * (k + 0.5)) / n) * 100) / 100); };

/** Turn picture statistics into advice. */
export function lookIssues(frames: { t: number; look: Look }[]): string[] {
  const out: string[] = [];
  const washed = frames.filter((f) => f.look.white > 0.3);
  if (washed.length) out.push(`⚠ Washed out: ${Math.round(Math.max(...washed.map((f) => f.look.white)) * 100)}% of the picture is nearly white at ${washed.map((f) => f.t + 's').join(', ')}. Lower Glow power, the bloom strength or the size, or use the Flat/Solid look for big shapes.`);
  const dark = frames.filter((f) => f.look.black > 0.995);
  if (dark.length === frames.length) out.push('⚠ The picture is almost completely black in every checked frame. Nothing seems to be drawn (or it is too dark to see).');
  return out;
}

export async function handleBridge(host: BridgeHost, method: string, params: any = {}): Promise<unknown> {
  const { store } = host;
  switch (method) {
    case 'get_catalog': return describeCatalog();
    case 'get_doc': return store.doc;
    case 'get_summary': return { summary: summarizeDoc(store.doc) };
    case 'history': {
      const marks = checkpoints.get(store) ?? new Map<string, string>(); checkpoints.set(store, marks);
      const name = String(params.name ?? '').slice(0, 40);
      const before = clone(store.doc);
      const done = (msg: string) => { host.onAiChange(); return { ok: true, message: msg, changes: diffDocs(before, store.doc), summary: summarizeDoc(store.doc) }; };
      switch (params.action) {
        case 'undo': if (!store.undo()) return { ok: false, message: 'Nothing to undo.' }; return done('Went back one step (this may have been the kid\'s own change; redo brings it back).');
        case 'redo': if (!store.redo()) return { ok: false, message: 'Nothing to redo.' }; return done('Redid one step.');
        case 'checkpoint': {
          if (!name) throw new Error('Give the checkpoint a "name".');
          if (!marks.has(name) && marks.size >= 12) throw new Error('At most 12 checkpoints. Roll back to one or reuse a name.');
          marks.set(name, JSON.stringify(store.doc)); return { ok: true, message: `Saved checkpoint "${name}".`, checkpoints: [...marks.keys()] };
        }
        case 'rollback': {
          const snap = marks.get(name);
          if (!snap) return { ok: false, message: `No checkpoint "${name}". Saved: ${[...marks.keys()].join(', ') || 'none'}.` };
          const r = store.batch([{ op: 'replaceDoc', doc: JSON.parse(snap) }]);
          if (!r.every((x) => x.ok)) throw new Error('Could not roll back.');
          return done(`Rolled back to "${name}" (one undo step).`);
        }
        case 'list': return { ok: true, checkpoints: [...marks.keys()], can_undo: store.canUndo, can_redo: store.canRedo };
        default: throw new Error('action must be "undo", "redo", "checkpoint", "rollback" or "list".');
      }
    }
    case 'check': {
      const n = Math.max(1, Math.min(8, Math.round(Number(params.frames) || 4)));
      const frames: { t: number; look: Look }[] = [];
      if (params.look !== false) for (const t of frameTimes(store.doc, n)) frames.push({ t, look: await host.look(t) });
      return { lint: lintDoc(store.doc).map(fmtLint), picture: lookIssues(frames), frames: frames.map((f) => ({ t: f.t, white: Math.round(f.look.white * 100) + '%', black: Math.round(f.look.black * 100) + '%' })) };
    }
    case 'contact_sheet': {
      const n = Math.max(2, Math.min(9, Math.round(Number(params.frames) || 6)));
      const times = Array.isArray(params.times) ? params.times.map(Number).filter(Number.isFinite).slice(0, 9) : frameTimes(store.doc, n);
      const cols = Math.max(1, Math.min(3, Math.round(Number(params.cols) || (times.length <= 4 ? 2 : 3))));
      return { times, png_base64: await host.contactSheet(times, cols) };
    }
    case 'bake_sprite_sheet': {
      const o = cleanOptions({ frames: params.frames, size: params.size, cols: params.cols, duration: params.duration, matte: params.matte });
      const name = String(params.name || store.doc.name || 'effect').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'effect';
      const times = bakeTimes(store.doc.stage.loop, o);
      const png_base64 = await host.bake(times, o);
      return { name, png_base64, meta: bakeMeta(name, store.doc.stage.loop, o, name + '.png'), times, size: [bakeLayout(o).width, bakeLayout(o).height] };
    }
    case 'apply_ops': {
      const ops: Op[] = Array.isArray(params.ops) ? params.ops.slice(0, 200) : [];
      if (!ops.length) throw new Error('Give me at least one op in "ops".');
      const before = clone(store.doc);
      const results = store.batch(ops);
      const failed = results.findIndex((r) => !r.ok);
      if (failed >= 0) {
        const r = results[failed] as { ok: false; error: string };
        throw new Error(`Op #${failed} (${ops[failed].op}) failed, and nothing was changed: ${r.error}`);
      }
      host.onAiChange();
      return { applied: results.length, results, changes: diffDocs(before, store.doc), lint: lintDoc(store.doc).map(fmtLint), summary: summarizeDoc(store.doc), layers: store.doc.layers.map((l) => ({ id: l.id, name: l.name, shape: l.shape, powers: l.powers.map((p) => ({ id: p.id, type: p.type })) })) };
    }
    case 'set_doc': { store.load(params.doc, 'ai'); host.onAiChange(); return { layers: store.doc.layers.length }; }
    case 'load_template': {
      if (!getTemplate(params.id)) throw new Error(`No template "${params.id}".`);
      host.loadTemplate(params.id); host.onAiChange(); return { ok: true };
    }
    case 'set_view': {
      if (!['2d', 'iso', '3d'].includes(params.view)) throw new Error('view must be "2d", "iso" or "3d".');
      host.setView(params.view); return { ok: true };
    }
    case 'set_time': host.setTime(Number(params.t) || 0); return { ok: true };
    case 'check_formula': {
      const c = compile(String(params.src ?? ''), Array.isArray(params.vars) ? params.vars : []);
      return c.ok ? { ok: true, at_t0: c.fn({ t: 0, i: 0, n: 1, u: 0, age: 0, life: 0, r1: 0.5, r2: 0.5, r3: 0.5, x: 0, y: 0, z: 0 }), uses: c.vars } : { ok: false, error: c.error };
    }
    case 'probe': return probeDoc(store.doc, Number(params.t) || 0);
    case 'screenshot': return { png_base64: await host.screenshot(params.t === undefined ? undefined : Number(params.t)) };
    default: throw new Error(`Unknown method "${method}".`);
  }
}

interface ElectronBridge {
  onRequest(cb: (req: { id: number; method: string; params: unknown }) => void): void;
  reply(id: number, ok: boolean, payload: unknown): void;
  onStatus(cb: (s: { enabled: boolean; clients: number; port: number | null }) => void): void;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('Could not read the picture.')); i.src = src; });
}

/** Renders the spell at every time in `times` into one sprite sheet (black, gridless background); returns the PNG as base64. */
export async function bakeSheet(app: App, times: number[], o: BakeOptions): Promise<string> {
  const L = bakeLayout(o), prev = app.store.doc;
  const clean = clone(prev); clean.stage.bg = '#000000'; clean.stage.bg2 = '#000000'; clean.stage.grid = 'none';
  const sheet = document.createElement('canvas'); sheet.width = L.width; sheet.height = L.height;
  const sg = sheet.getContext('2d')!;
  const tmp = document.createElement('canvas'); tmp.width = tmp.height = o.size;
  const tg = tmp.getContext('2d', { willReadFrequently: true })!;
  app.stage.setExportSize([o.size, o.size]); app.stage.sync(clean);
  try {
    for (let k = 0; k < times.length; k++) {
      app.renderAt(times[k]);
      tg.clearRect(0, 0, o.size, o.size);
      tg.drawImage(await loadImage(app.stage.snapshot('image/png')), 0, 0, o.size, o.size);
      const px = tg.getImageData(0, 0, o.size, o.size);
      if (o.matte === 'alpha') matteFromBlack(px.data);
      const c = L.cell(k); sg.putImageData(px, c.x, c.y);
    }
  } finally {
    app.stage.setExportSize(null); app.stage.sync(prev); app.renderAt(app.t);
  }
  const url = sheet.toDataURL('image/png');
  return url.slice(url.indexOf(',') + 1);
}

export function installBridge(app: App) {
  const api = (window as any).wondervfx?.bridge as ElectronBridge | undefined;
  const host: BridgeHost = {
    store: app.store,
    setView: (v) => app.setView(v),
    setTime: (t) => { app.t = t; app.playing = false; app.refreshAll(); },
    loadTemplate: (id) => app.loadTemplate(id),
    onAiChange: () => { app.refreshAll(); toast('🤖 Your helper changed the spell. Press ↶ Undo to take it back.'); },
    async look(t) {
      app.renderAt(t);
      const img = await loadImage(app.stage.snapshot('image/png'));
      const c = document.createElement('canvas'); c.width = c.height = 96;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img, 0, 0, 96, 96);
      const d = g.getImageData(0, 0, 96, 96).data;
      let white = 0, black = 0, sum = 0;
      for (let i = 0; i < d.length; i += 4) {
        const y = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
        sum += y; if (y > 0.93) white++; else if (y < 0.04) black++;
      }
      app.renderAt(app.t);
      const px = d.length / 4;
      return { white: white / px, black: black / px, mean: sum / px };
    },
    async contactSheet(times, cols) {
      const [sw, sh] = app.stage.size;
      const tw = 320, th = Math.max(80, Math.round((tw * sh) / Math.max(1, sw)));
      const rows = Math.ceil(times.length / cols);
      const sheet = document.createElement('canvas'); sheet.width = tw * cols; sheet.height = th * rows;
      const g = sheet.getContext('2d')!;
      g.fillStyle = '#111'; g.fillRect(0, 0, sheet.width, sheet.height);
      for (let i = 0; i < times.length; i++) {
        app.renderAt(times[i]);
        const img = await loadImage(app.stage.snapshot('image/png'));
        const x = (i % cols) * tw, y = Math.floor(i / cols) * th;
        g.drawImage(img, x, y, tw, th);
        g.font = '600 14px sans-serif'; g.textBaseline = 'top';
        g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(x + 4, y + 4, 54, 20);
        g.fillStyle = '#fff'; g.fillText(times[i] + 's', x + 9, y + 7);
      }
      app.renderAt(app.t);
      const url = sheet.toDataURL('image/png');
      return url.slice(url.indexOf(',') + 1);
    },
    bake: (times, o) => bakeSheet(app, times, o),
    async screenshot(t) {
      app.renderAt(t ?? app.t);
      const url = app.stage.snapshot('image/png');
      return url.slice(url.indexOf(',') + 1);
    },
  };
  // Expose for debugging and for tests in the browser.
  (window as any).__wondervfx = { app, handle: (m: string, p: unknown) => handleBridge(host, m, p) };
  if (!api) return;
  api.onStatus((s) => app.setAiConnected(s.enabled && s.clients > 0));
  api.onRequest(async (req) => {
    try { api.reply(req.id, true, await handleBridge(host, req.method, req.params)); }
    catch (e: any) { api.reply(req.id, false, e?.message ?? String(e)); }
  });
}
