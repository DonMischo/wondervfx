import { describe, expect, it } from 'vitest';
import { handleBridge, lookIssues } from '../src/app/bridge';
import type { BridgeHost, Look } from '../src/app/bridge';
import { newDoc } from '../src/core/doc';
import { lintDoc } from '../src/core/lint';
import { Store } from '../src/core/ops';
import type { Op } from '../src/core/ops';
import { diffDocs, summarizeDoc } from '../src/core/summary';
import { TEMPLATES } from '../src/core/templates';
import type { Doc } from '../src/core/types';

function docWith(ops: Op[], loop = 4): Doc {
  const s = new Store(newDoc('t'));
  const r = s.batch([{ op: 'setStage', key: 'loop', value: loop }, ...ops]);
  expect(r.every((x) => x.ok), JSON.stringify(r.filter((x) => !x.ok))).toBe(true);
  return s.doc;
}
const all = (d: Doc) => lintDoc(d).map((i) => i.message);
const warns = (d: Doc) => lintDoc(d).filter((i) => i.level === 'warn').map((i) => i.message);
const hostFor = (store: Store, look: Look = { white: 0, black: 0.5, mean: 0.3 }): BridgeHost & { sheets: number[][] } => {
  const sheets: number[][] = [];
  return { store, sheets, setView: () => {}, setTime: () => {}, loadTemplate: () => {}, onAiChange: () => {}, screenshot: async () => 'x', look: async () => look, contactSheet: async (t) => { sheets.push(t); return 'PNG'; }, bake: async () => 'PNG' };
};

describe('lint', () => {
  it('says so when there is nothing to see', () => {
    expect(lintDoc(newDoc('e')).map((i) => i.message)[0]).toMatch(/no layers/);
    const hidden = docWith([{ op: 'addLayer', shape: 'star' }]);
    hidden.layers[0].visible = false;
    expect(warns(hidden)[0]).toMatch(/hidden/);
  });
  it('finds layers that never show, and why', () => {
    expect(warns(docWith([{ op: 'addLayer', shape: 'star', params: { startAt: 9 } }]))[0]).toMatch(/never plays/);
    expect(warns(docWith([{ op: 'addLayer', shape: 'star', params: { opacity: 0 } }]))[0]).toMatch(/see-through/);
    expect(warns(docWith([{ op: 'addLayer', shape: 'star', powers: [{ type: 'grow', params: { from: 0, to: 0 } }] }]))[0]).toMatch(/Nothing is visible/);
  });
  it('flags copies far off screen', () => {
    const d = docWith([{ op: 'addLayer', shape: 'star', params: { x: 9 }, powers: [{ type: 'drift', params: { vy: 30 } }] }]);
    const d2 = docWith([{ op: 'addLayer', shape: 'star', spawn: 'ring', spawnParams: { radius: 10, count: 6 }, params: { x: 9 } }]);
    expect([...warns(d), ...warns(d2)].join('|')).toMatch(/off screen/);
  });
  it('knows a smooth loop from a jumpy one', () => {
    const smooth = docWith([{ op: 'addLayer', shape: 'star', spawn: 'ring', spawnParams: { count: 8 }, powers: [{ type: 'orbit', params: { speed: 0.25, axis: 'z' } }] }], 4);
    const jumpy = docWith([{ op: 'addLayer', shape: 'star', powers: [{ type: 'orbit', params: { speed: 0.3, radius: 3, axis: 'z' } }] }], 4);
    const popping = docWith([{ op: 'addLayer', shape: 'star', powers: [{ type: 'grow', params: { from: 0, to: 1, by: 'time', duration: 3, ease: 'linear' } }] }], 4);
    expect(all(smooth)).toEqual([]);
    expect(all(jumpy).join('|')).toMatch(/restarts with a jump/);
    expect(all(popping).join('|')).toMatch(/restarts with a jump/);
    expect(all(jumpy).join('|')).toContain('repeat every 4s');
    expect(lintDoc(jumpy)[0].level).toBe('info'); // worth knowing, but not an error
  });
  it('checks the dice interval against the loop', () => {
    const mk = (every: number, loop: number) => docWith([{ op: 'addLayer', shape: 'star', spawn: 'sphere', spawnParams: { count: 30, random: 1, every, glide: 0.5 } }], loop);
    expect(warns(mk(3, 8)).join('|')).toMatch(/New spots every/);
    expect(warns(mk(2, 8)).join('|')).not.toMatch(/New spots every/);
  });
  it('does not cry wolf on the shipped starter spells', () => {
    for (const t of TEMPLATES) expect(warns(t.build()), t.id).toEqual([]);
  });
});

describe('summary and diff', () => {
  it('summary is short and shows only what differs from the defaults', () => {
    const d = docWith([{ op: 'addLayer', shape: 'star', name: 'Stars', spawn: 'ring', spawnParams: { count: 20 }, params: { color: '#ff0000' }, powers: [{ type: 'spin', params: { speed: 2 } }, { type: 'fade' }] }]);
    const lines = summarizeDoc(d);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`[${d.layers[0].id}] Stars: star × ring(count=20)`);
    expect(lines[1]).toContain('color=#ff0000');
    expect(lines[1]).toContain('spin(speed=2) → fade');
    expect(lines[1]).not.toContain('size=');
    expect(lines[0]).toContain('loop 4s');
  });
  it('diff lists what changed, and nothing when nothing changed', () => {
    const s = new Store(newDoc('d'));
    s.batch([{ op: 'addLayer', shape: 'star', name: 'A', powers: ['spin'] }]);
    const before = JSON.parse(JSON.stringify(s.doc));
    expect(diffDocs(before, s.doc)).toEqual([]);
    const id = s.doc.layers[0].id, pid = s.doc.layers[0].powers[0].id;
    s.batch([{ op: 'setParam', layer: id, key: 'size', value: 2 }, { op: 'setPowerParam', layer: id, power: pid, key: 'speed', value: 3 }, { op: 'addPower', layer: id, type: 'fade' }, { op: 'addLayer', shape: 'heart', name: 'B' }, { op: 'setStage', key: 'loop', value: 6 }, { op: 'addFilter', type: 'bloom' }]);
    const d = diffDocs(before, s.doc).join('\n');
    expect(d).toContain('A.size: 1 → 2');
    expect(d).toContain('A.spin.speed: 0.5 → 3');
    expect(d).toContain('A: + power fade');
    expect(d).toContain('+ layer');
    expect(d).toContain('stage.loop: 4 → 6');
    expect(d).toContain('+ lens bloom');
    s.batch([{ op: 'removeLayer', layer: id }]);
    expect(diffDocs(before, s.doc).join('\n')).toContain('- layer A');
  });
  it('caps a huge diff', () => {
    const a = docWith([{ op: 'addLayer', shape: 'star' }, { op: 'addLayer', shape: 'star' }]);
    const s = new Store(a);
    const b = JSON.parse(JSON.stringify(a)); b.layers.forEach((l: any, i: number) => { for (const k of Object.keys(l.params)) if (typeof l.params[k] === 'number') l.params[k] += 1 + i; });
    expect(diffDocs(a, b).length).toBeLessThanOrEqual(41);
    void s;
  });
});

describe('bridge: richer replies, history, check and contact sheet', () => {
  it('apply_ops returns the changes, the lint and a summary', async () => {
    const store = new Store(newDoc('b'));
    const r: any = await handleBridge(hostFor(store), 'apply_ops', { ops: [{ op: 'addLayer', shape: 'star', params: { opacity: 0 } }] });
    expect(r.changes.join('\n')).toContain('+ layer');
    expect(r.lint.join('\n')).toContain('⚠');
    expect(r.summary.length).toBe(2);
    expect(r.layers).toHaveLength(1);
  });
  it('undo, redo, checkpoint and rollback work and say what changed', async () => {
    const store = new Store(newDoc('h'));
    const h = hostFor(store), call = (p: object) => handleBridge(h, 'history', p) as Promise<any>;
    await handleBridge(h, 'apply_ops', { ops: [{ op: 'addLayer', shape: 'star', name: 'One' }] });
    expect((await call({ action: 'checkpoint', name: 'start' })).checkpoints).toEqual(['start']);
    await handleBridge(h, 'apply_ops', { ops: [{ op: 'addLayer', shape: 'heart', name: 'Two' }, { op: 'addFilter', type: 'bloom' }] });
    expect(store.doc.layers).toHaveLength(2);
    const u = await call({ action: 'undo' });
    expect(u.ok).toBe(true); expect(u.changes.join('\n')).toContain('- layer Two'); expect(store.doc.layers).toHaveLength(1);
    expect((await call({ action: 'redo' })).changes.join('\n')).toContain('+ layer');
    expect(store.doc.layers).toHaveLength(2);
    const rb = await call({ action: 'rollback', name: 'start' });
    expect(rb.ok).toBe(true); expect(store.doc.layers).toHaveLength(1); expect(store.doc.stage.filters).toHaveLength(0);
    expect((await call({ action: 'undo' })).ok).toBe(true); // the rollback itself was ONE undo step
    expect(store.doc.layers).toHaveLength(2);
    expect((await call({ action: 'rollback', name: 'nope' })).ok).toBe(false);
    expect((await call({ action: 'list' })).checkpoints).toEqual(['start']);
    await expect(call({ action: 'checkpoint' })).rejects.toThrow(/name/);
    await expect(call({ action: 'dance' })).rejects.toThrow(/action must be/);
  });
  it('undo on a fresh spell is harmless', async () => {
    const r: any = await handleBridge(hostFor(new Store(newDoc('x'))), 'history', { action: 'undo' });
    expect(r.ok).toBe(false);
  });
  it('check combines the lint with what the picture really looks like', async () => {
    const store = new Store(newDoc('c'));
    store.batch([{ op: 'addLayer', shape: 'star' }]);
    const ok: any = await handleBridge(hostFor(store), 'check', {});
    expect(ok.picture).toEqual([]); expect(ok.frames).toHaveLength(4);
    const white: any = await handleBridge(hostFor(store, { white: 0.7, black: 0.1, mean: 0.9 }), 'check', { frames: 3 });
    expect(white.picture[0]).toMatch(/Washed out: 70%/);
    const black: any = await handleBridge(hostFor(store, { white: 0, black: 1, mean: 0 }), 'check', {});
    expect(black.picture[0]).toMatch(/almost completely black/);
    expect(lookIssues([{ t: 1, look: { white: 0.1, black: 0.5, mean: 0.3 } }])).toEqual([]);
  });
  it('the contact sheet spreads moments across the loop and clamps silly input', async () => {
    const store = new Store(docWith([{ op: 'addLayer', shape: 'star' }], 6));
    const h = hostFor(store);
    const r: any = await handleBridge(h, 'contact_sheet', { frames: 3 });
    expect(r.times).toEqual([1, 3, 5]); expect(r.png_base64).toBe('PNG');
    expect((await handleBridge(h, 'contact_sheet', { frames: 99 }) as any).times).toHaveLength(9);
    expect((await handleBridge(h, 'contact_sheet', { times: [0.5, 'x', 2] }) as any).times).toEqual([0.5, 2]);
    expect(h.sheets.length).toBe(3);
  });
  it('get_summary is compact', async () => {
    const store = new Store(docWith([{ op: 'addLayer', shape: 'star' }]));
    const r: any = await handleBridge(hostFor(store), 'get_summary');
    expect(JSON.stringify(r).length).toBeLessThan(JSON.stringify(store.doc).length / 3);
  });
});
