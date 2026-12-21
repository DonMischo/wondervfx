import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { handleBridge, type BridgeHost } from '../src/app/bridge';
import { newDoc } from '../src/core/doc';
import { Store } from '../src/core/ops';
import { surpriseOps } from '../src/core/surprise';
import { mulberry32 } from '../src/core/rng';

const require = createRequire(import.meta.url);
const { BridgeServer } = require('../electron/bridge-server.cjs');

describe('surprise me', () => {
  it('always produces valid ops', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const s = new Store(newDoc());
      const res = s.batch(surpriseOps(mulberry32(seed)));
      expect(res.every((r) => r.ok), 'seed ' + seed + ' ' + JSON.stringify(res.find((r) => !r.ok))).toBe(true);
      expect(s.doc.layers).toHaveLength(1);
    }
  });
});

describe('MCP bridge end-to-end', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wondervfx-test-'));
  const store = new Store(newDoc());
  const bakedTimes: number[] = [];
  const host: BridgeHost = {
    store,
    setView: () => {}, setTime: () => {}, loadTemplate: () => {}, onAiChange: () => {},
    screenshot: async () => 'iVBORw0KGgo=',
    contactSheet: async () => 'iVBORw0KGgo=',
    look: async () => ({ white: 0, black: 0.5, mean: 0.2 }),
    bake: async (times) => { bakedTimes.push(...times); return Buffer.from('fake-png').toString('base64'); },
  };
  const server = new BridgeServer({ dir, dispatch: (m: string, p: unknown) => handleBridge(host, m, p) });
  let proc: ChildProcessWithoutNullStreams;
  const pendingReplies = new Map<number, (m: any) => void>();
  let buf = '';
  let nextId = 1;

  const rpc = (method: string, params?: unknown) => new Promise<any>((resolve) => {
    const id = nextId++;
    pendingReplies.set(id, resolve);
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const call = (name: string, args: unknown = {}) => rpc('tools/call', { name, arguments: args });

  beforeAll(async () => {
    await server.enable();
    proc = spawn(process.execPath, ['mcp/server.mjs'], { env: { ...process.env, WONDERVFX_BRIDGE: path.join(dir, 'bridge.json') } });
    proc.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        const m = JSON.parse(line);
        pendingReplies.get(m.id)?.(m); pendingReplies.delete(m.id);
      }
    });
  });
  afterAll(async () => { proc.kill(); await server.disable(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('speaks MCP and lists tools', async () => {
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
    expect(init.result.serverInfo.name).toBe('wondervfx');
    const list = await rpc('tools/list');
    const names = list.result.tools.map((t: any) => t.name);
    expect(names).toContain('wondervfx_apply_ops');
    expect(names).toContain('wondervfx_screenshot');
    for (const n of ['wondervfx_check', 'wondervfx_contact_sheet', 'wondervfx_history']) expect(names).toContain(n);
    for (const t of list.result.tools) expect(t.inputSchema.type).toBe('object');
  });

  it('catalog, edit, undo as one step', async () => {
    const cat = await call('wondervfx_get_catalog');
    const catalog = JSON.parse(cat.result.content[0].text);
    expect(catalog.powers.map((p: any) => p.id)).toContain('orbit');

    const r = await call('wondervfx_apply_ops', { ops: [
      { op: 'addLayer', shape: 'star', spawn: 'burst', powers: ['spin', { type: 'fade' }] },
      { op: 'addFilter', type: 'bloom' },
    ] });
    expect(r.result.isError).toBeUndefined();
    expect(store.doc.layers).toHaveLength(1);
    expect(store.doc.layers[0].powers).toHaveLength(2);
    expect(store.doc.stage.filters).toHaveLength(1);
    store.undo(); // the kid presses Undo once
    expect(store.doc.layers).toHaveLength(0);
    expect(store.doc.stage.filters).toHaveLength(0);
  });

  it('bad ops fail atomically with a helpful message', async () => {
    const r = await call('wondervfx_apply_ops', { ops: [{ op: 'addLayer', shape: 'star' }, { op: 'addPower', layer: 'Star', type: 'orbitt' }] });
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toContain('orbit');
    expect(store.doc.layers).toHaveLength(0);
  });

  it('screenshots come back as images; formulas get checked', async () => {
    const s = await call('wondervfx_screenshot', { t: 1 });
    expect(s.result.content[0].type).toBe('image');
    const ok = await call('wondervfx_check_formula', { src: 'sin(t)' });
    expect(JSON.parse(ok.result.content[0].text).ok).toBe(true);
    const bad = await call('wondervfx_check_formula', { src: 'sinn(t)' });
    expect(JSON.parse(bad.result.content[0].text).error).toContain('sin');
  });

  it('bakes a sprite sheet to files and refuses to overwrite', async () => {
    store.batch([{ op: 'setStage', key: 'loop', value: 2 }]);
    const out = path.join(dir, 'baked');
    const r = await call('wondervfx_bake', { out_dir: out, name: 'fire', frames: 4, size: 64, matte: 'black' });
    expect(r.result.isError, r.result.content?.[0]?.text).toBeUndefined();
    expect(bakedTimes).toEqual([0, 0.5, 1, 1.5]);
    expect(fs.readFileSync(path.join(out, 'fire.png'), 'utf8')).toBe('fake-png');
    const meta = JSON.parse(fs.readFileSync(path.join(out, 'fire.json'), 'utf8'));
    expect(meta).toMatchObject({ image: 'fire.png', frames: 4, columns: 2, rows: 2, fps: 2, frameWidth: 64, matte: 'black' });
    expect(r.result.content.at(-1).type).toBe('image');
    const again = await call('wondervfx_bake', { out_dir: out, name: 'fire' });
    expect(again.result.isError).toBe(true);
    expect(again.result.content[0].text).toContain('overwrite');
    expect((await call('wondervfx_bake', { out_dir: 'relative' })).result.isError).toBe(true);
    expect((await call('wondervfx_bake', { out_dir: out, name: 'x', matte: 'pink' })).result.isError).toBe(true);
    expect((await call('wondervfx_bake', { out_dir: out, name: 'fire', overwrite: true })).result.isError).toBeUndefined();
  });

  it('refuses bad tokens and browser origins', async () => {
    const info = JSON.parse(fs.readFileSync(path.join(dir, 'bridge.json'), 'utf8'));
    const badToken = await new Promise<number>((res) => {
      const w = new WebSocket(`ws://127.0.0.1:${info.port}`);
      w.on('open', () => w.send(JSON.stringify({ type: 'auth', token: 'nope' })));
      w.on('close', (code) => res(code));
      w.on('error', () => res(-1));
    });
    expect(badToken).toBe(4003);
    const browser = await new Promise<string>((res) => {
      const w = new WebSocket(`ws://127.0.0.1:${info.port}`, { origin: 'https://evil.example' });
      w.on('open', () => res('open'));
      w.on('unexpected-response', () => res('rejected'));
      w.on('error', () => res('rejected'));
    });
    expect(browser).toBe('rejected');
  });

  it('disabling removes the token file', async () => {
    await server.disable();
    expect(fs.existsSync(path.join(dir, 'bridge.json'))).toBe(false);
    await server.enable();
  });

  it('the new helper tools work through the real stdio server', async () => {
    const r = await call('wondervfx_apply_ops', { ops: [{ op: 'addLayer', shape: 'star', params: { opacity: 0 } }], preview: 2 });
    const kinds = r.result.content.map((c: any) => c.type);
    expect(kinds).toEqual(['text', 'image']); // the text reply, then the contact sheet
    const text = JSON.parse(r.result.content[0].text.slice(r.result.content[0].text.indexOf('{')));
    expect(text.changes.join('\n')).toContain('+ layer');
    expect(text.lint.join('\n')).toContain('see-through');

    const sheet = await call('wondervfx_contact_sheet', { frames: 3 });
    expect(sheet.result.content.map((c: any) => c.type)).toEqual(['text', 'image']);
    expect(sheet.result.content[0].text).toContain('Contact sheet at t');

    const chk = await call('wondervfx_check', { frames: 2 });
    expect(JSON.parse(chk.result.content[0].text).frames).toHaveLength(2);

    expect(JSON.parse((await call('wondervfx_history', { action: 'checkpoint', name: 'a' })).result.content[0].text).checkpoints).toEqual(['a']);
    const undo = JSON.parse((await call('wondervfx_history', { action: 'undo' })).result.content[0].text);
    expect(undo.ok).toBe(true);
    const bad = await call('wondervfx_history', { action: 'dance' });
    expect(bad.result.isError).toBe(true);

    const compact = JSON.parse((await call('wondervfx_get_spell', {})).result.content[0].text);
    expect(Array.isArray(compact.summary)).toBe(true);
    expect(JSON.parse((await call('wondervfx_get_spell', { format: 'json' })).result.content[0].text).layers).toBeDefined();
  });
});
