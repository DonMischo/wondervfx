import { bakeMeta, bakeTimes, cleanOptions } from '../core/bake';
import { embedText, extractText } from '../core/png';
import { encodeSpell } from '../core/spellcode';
import { tr } from '../i18n';
import { toast } from '../ui/dom';
import { bakeSheet } from './bridge';
import type { App } from './app';

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

const safe = (s: string) => (s || 'spell').replace(/[^\w -]/g, '').trim().replace(/\s+/g, '-') || 'spell';

export async function pngBytes(app: App, t = app.t): Promise<Uint8Array> {
  app.renderAt(t);
  const blob: Blob = await new Promise((res, rej) => app.stage.canvas.toBlob((b) => (b ? res(b) : rej(new Error('no image'))), 'image/png'));
  const raw = new Uint8Array(await blob.arrayBuffer());
  const code = await encodeSpell(app.store.doc);
  return embedText(raw, 'WonderVFX', code);
}

export async function exportPng(app: App) {
  try {
    const bytes = await pngBytes(app);
    download(new Blob([bytes as unknown as BlobPart], { type: 'image/png' }), `${safe(app.store.doc.name)}.png`);
    toast(tr('🖼 Saved! The spell is hidden inside the picture.'));
  } catch (e: any) { toast(tr('🙈 Could not save: {why}', { why: tr(e.message) })); }
}

export function importPng(bytes: Uint8Array): string | null {
  return extractText(bytes, 'WonderVFX');
}

export async function exportWebm(app: App) {
  const canvas = app.stage.canvas;
  if (!('MediaRecorder' in window)) { toast(tr('🙈 This computer cannot record video.')); return; }
  const loop = app.store.doc.stage.loop > 0 ? app.store.doc.stage.loop : 5;
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) { toast(tr('🙈 This computer cannot record WebM video.')); return; }
  const stream = canvas.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<void>((r) => { rec.onstop = () => r(); });
  app.setRecording(true);
  toast(tr('🎬 Recording {s}s…', { s: loop }), loop * 1000);
  rec.start();
  const t0 = performance.now();
  await new Promise<void>((resolve) => {
    const step = () => {
      const t = (performance.now() - t0) / 1000;
      if (t >= loop) { resolve(); return; }
      app.renderAt(t);
      requestAnimationFrame(step);
    };
    step();
  });
  rec.stop();
  await done;
  app.setRecording(false);
  download(new Blob(chunks, { type: 'video/webm' }), `${safe(app.store.doc.name)}.webm`);
  toast(tr('🎬 Video saved!'));
}

/** Sprite sheet for game engines: 16 frames of one loop, transparent, plus a small .json that says how to play it. */
export async function exportSpriteSheet(app: App) {
  try {
    const o = cleanOptions({ frames: 16, size: 128, matte: 'alpha' }), doc = app.store.doc, name = safe(doc.name);
    toast(tr('🎞 Baking…'), 2500);
    const b64 = await bakeSheet(app, bakeTimes(doc.stage.loop, o), o);
    const bin = atob(b64), png = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) png[i] = bin.charCodeAt(i);
    download(new Blob([png as unknown as BlobPart], { type: 'image/png' }), `${name}-sheet.png`);
    download(new Blob([JSON.stringify(bakeMeta(`${name}-sheet`, doc.stage.loop, o, `${name}-sheet.png`), null, 1)], { type: 'application/json' }), `${name}-sheet.json`);
    toast(tr('🎞 Sprite sheet saved!'));
  } catch (e: any) { toast(tr('🙈 Could not save: {why}', { why: tr(e.message) })); }
}
