import { LAYER_PARAMS, SHAPES, SPAWNS, shapeParams } from '../core/catalog';
import type { ParamSpec } from '../core/catalog';
import { newDoc } from '../core/doc';
import { FILTERS } from '../core/filters';
import { Store } from '../core/ops';
import type { Op } from '../core/ops';
import { POWERS } from '../core/powers';
import { sanitizeDoc } from '../core/doc';
import { decodeSpell, encodeSpell } from '../core/spellcode';
import { remixOps } from '../core/remix';
import { surpriseOps } from '../core/surprise';
import { getTemplate } from '../core/templates';
import { LIMITS } from '../core/types';
import type { Doc, FilterInst, Layer, ParamValue, PowerInst, ViewMode } from '../core/types';
import { Stage3D } from '../render/stage3d';
import { Ctx, paramRow } from '../ui/controls';
import { clear, h, modal, toast } from '../ui/dom';
import { pickFilter, pickPower, pickShape, pickSpawn, spellBook } from '../ui/pickers';
import { exportPng, exportWebm, exportSpriteSheet, importPng } from './export';
import { installBridge } from './bridge';
import { THEMES, getTheme, isTheme, setTheme } from '../ui/theme';
import { fileToAsset } from './images';
import { LANGS, getLang, isLang, setLang, tr } from '../i18n';

const AUTOSAVE = 'wondervfx.autosave.v1';

/** Templates are written in English; show their names in the chosen language. */
function localizeDoc(d: Doc): Doc {
  d.name = tr(d.name);
  for (const l of d.layers) l.name = tr(l.name);
  return d;
}

export class App {
  store: Store;
  stage!: Stage3D;
  t = 0;
  playing = true;
  speed = 1;
  selected: string | null = null;
  showMath = false;
  tab: 'things' | 'stage' = 'things';
  private quiet = false;
  private last = performance.now();
  private leftEl!: HTMLElement;
  private rightEl!: HTMLElement;
  private nameEl!: HTMLInputElement;
  private viewBtns: Record<string, HTMLElement> = {};
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private playBtn!: HTMLButtonElement;
  private scrub!: HTMLInputElement;
  private timeLbl!: HTMLElement;
  private aiPill!: HTMLElement;
  private saveTimer = 0;
  private recording = false;
  /** how many times the loop has restarted, plus a random start so every session differs */
  private lap = 0;
  private readonly nonce = Math.floor(Math.random() * 100000);

  constructor(private root: HTMLElement) {
    this.store = new Store(this.loadAutosave() ?? localizeDoc(getTemplate('sparkle')!.build()));
    this.selected = this.store.doc.layers[0]?.id ?? null;
    this.build();
    this.stage = new Stage3D(this.stageHost);
    this.stage.setView(this.store.doc.stage.view, true);
    this.stage.sync(this.store.doc);
    this.stage.variation = this.nonce;
    this.store.on((why) => this.onStoreChange(why));
    this.refreshAll();
    this.bindKeys();
    this.bindDrop();
    installBridge(this);
    requestAnimationFrame((n) => this.frame(n));
    if (!localStorage.getItem('wondervfx.seen')) {
      localStorage.setItem('wondervfx.seen', '1');
      setTimeout(() => toast(tr('👋 Welcome! Drag a slider, or press 🎲 Surprise me. Everything can be undone.'), 7000), 600);
    }
  }

  // ------------------------------------------------------------------ persistence
  private loadAutosave(): Doc | null {
    try {
      const raw = localStorage.getItem(AUTOSAVE);
      return raw ? sanitizeDoc(JSON.parse(raw)) : null;
    } catch { return null; }
  }
  private scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => { try { localStorage.setItem(AUTOSAVE, JSON.stringify(this.store.doc)); } catch { /* quota */ } }, 400);
  }

  // ------------------------------------------------------------------ store plumbing
  private onStoreChange(why: string) {
    this.stage.sync(this.store.doc);
    this.scheduleSave();
    const d = this.store.doc;
    if (this.stage.view !== d.stage.view) this.stage.setView(d.stage.view);
    if (this.selected && !d.layers.some((l) => l.id === this.selected)) this.selected = d.layers[0]?.id ?? null;
    if (!this.selected && d.layers.length) this.selected = d.layers[0].id;
    this.updateChrome();
    if (!this.quiet) this.refreshAll();
    void why;
  }

  /** Apply one op from a control. Rebuild panels only when needed. */
  run(op: Op, opts: { live?: boolean; group?: string; rebuild?: boolean } = {}) {
    this.quiet = opts.rebuild === false || (opts.live === true && opts.rebuild !== true);
    const r = this.store.dispatch(op, { group: opts.group ?? (opts.live ? `drag:${JSON.stringify([op.op, op.layer, op.power, op.filter, op.key])}` : undefined) });
    this.quiet = false;
    if (!r.ok) { toast('🙈 ' + tr(r.error)); this.refreshAll(); }
    return r;
  }

  get layer(): Layer | undefined { return this.store.doc.layers.find((l) => l.id === this.selected); }

  // ------------------------------------------------------------------ layout
  private stageHost!: HTMLElement;

  private build() {
    const seg = (items: [string, string, string][], onPick: (id: string) => void, store: Record<string, HTMLElement>) =>
      h('div.seg.big', null, items.map(([id, ic, label]) => {
        const b = h('button', { title: tr(label), onclick: () => onPick(id) }, h('span', null, ic), ' ', tr(label));
        store[id] = b; return b;
      }));
    this.nameEl = h('input.name', { type: 'text', value: '', maxLength: 60, 'aria-label': tr('Spell name'), onchange: () => this.run({ op: 'setName', name: this.nameEl.value }, { rebuild: false }) });
    this.undoBtn = h('button.icon-btn', { title: tr('Undo (Ctrl+Z)'), onclick: () => this.store.undo() }, '↶');
    this.redoBtn = h('button.icon-btn', { title: tr('Redo (Ctrl+Y)'), onclick: () => this.store.redo() }, '↷');
    this.aiPill = h('div.aipill.hidden', { title: tr('An AI helper is connected. Everything it does can be undone.') }, tr('🤖 Helper connected'));

    const header = h('header.top', null,
      h('div.logo', null, h('span.logo-spark', null, '✦'), h('b', null, 'Wonder'), h('i', null, 'VFX')),
      this.nameEl,
      seg([['2d', '▭', 'Flat'], ['iso', '◆', 'Iso'], ['3d', '🧊', '3D']], (id) => this.setView(id as ViewMode), this.viewBtns),
      h('div.spacer'),
      this.undoBtn, this.redoBtn,
      h('button.btn.fun', { title: tr('Add a random surprise!'), onclick: () => this.surprise() }, h('span', null, '🎲'), h('span.lbl', null, ' ' + tr('Surprise me'))),
      h('button.btn.fun.remix', { title: tr('Change colors, sizes and speeds a little. Same spell, new feel.'), onclick: () => this.remix() }, h('span', null, '🎛'), h('span.lbl', null, ' ' + tr('Remix'))),
      h('button.btn', { title: tr('Spell book: starter spells to remix'), onclick: () => spellBook((id) => this.loadTemplate(id)) }, h('span', null, '📚'), h('span.lbl', null, ' ' + tr('Spell book'))),
      h('button.btn' + '.toggle', { id: 'mathbtn', title: tr('Show the math behind everything'), onclick: (e: Event) => { this.showMath = !this.showMath; (e.currentTarget as HTMLElement).classList.toggle('on', this.showMath); this.refreshAll(); } }, h('span', null, '🔍'), h('span.lbl', null, ' ' + tr('Show math'))),
      h('button.btn', { title: tr('Share a spell code'), onclick: () => this.shareDialog() }, h('span', null, '🔗'), h('span.lbl', null, ' ' + tr('Share'))),
      h('button.btn.primary', { title: tr('Save as picture, video or file'), onclick: () => this.saveDialog() }, h('span', null, '📸'), h('span.lbl', null, ' ' + tr('Save'))),
      (window as any).wondervfx?.bridge ? h('button.btn', { title: tr('AI helper: let an AI build with you'), onclick: () => void this.helperDialog() }, h('span', null, '🤖'), h('span.lbl', null, ' ' + tr('Helper'))) : false,
      this.aiPill,
      this.langPicker(),
      this.themePicker(),
    );

    this.leftEl = h('aside.left');
    this.rightEl = h('aside.right');
    this.stageHost = h('div.stage-host');
    this.playBtn = h('button.play', { title: tr('Play / pause (Space)'), onclick: () => this.togglePlay() }, '⏸');
    this.scrub = h('input.scrub', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': tr('Time'),
      oninput: () => { this.t = (+this.scrub.value / 1000) * this.span(); this.stage.render(this.t); this.updateTime(); } });
    this.timeLbl = h('span.time');
    const speedSel = h('select.speed', { 'aria-label': tr('Speed'), onchange: () => { this.speed = +speedSel.value; } },
      [0.25, 0.5, 1, 2].map((s) => h('option', { value: s, selected: s === 1 }, `${s}×`)));
    const transport = h('div.transport', null,
      h('button.icon-btn', { title: tr('Back to start'), onclick: () => { this.t = 0; } }, '⏮'),
      this.playBtn, this.scrub, this.timeLbl, speedSel);
    const hint = h('div.hint', null, tr('Drag = move camera · Wheel = zoom · Double-click = reset'));
    const center = h('main.center', null, h('div.stage-wrap', null, this.stageHost, hint), transport);
    this.root.append(h('div.app', null, header, this.leftEl, center, this.rightEl));
  }

  private span(): number { return this.store.doc.stage.loop > 0 ? this.store.doc.stage.loop : 10; }

  private updateTime() {
    this.timeLbl.textContent = `${this.t.toFixed(1)}s / ${this.span().toFixed(0)}s`;
    this.scrub.value = String(Math.round((this.t / this.span()) * 1000));
  }

  private updateChrome() {
    const d = this.store.doc;
    if (document.activeElement !== this.nameEl) this.nameEl.value = d.name;
    for (const [id, b] of Object.entries(this.viewBtns)) b.classList.toggle('on', id === d.stage.view);
    this.undoBtn.disabled = !this.store.canUndo;
    this.redoBtn.disabled = !this.store.canRedo;
    this.playBtn.textContent = this.playing ? '⏸' : '▶';
  }

  refreshAll() {
    // keep scroll positions so editing a power never throws you back to the top
    const ls = this.leftEl.scrollTop, rs = this.rightEl.scrollTop;
    this.updateChrome();
    this.renderLeft();
    this.renderRight();
    this.leftEl.scrollTop = ls;
    this.rightEl.scrollTop = rs;
  }

  /** Colour theme chooser in the header (hidden inside GameAssetStudio, whose tab bar picks the theme). */
  private themePicker(): HTMLElement {
    const sel = h('select.langsel.theme-pick', { title: tr('Theme'), 'aria-label': tr('Theme'),
      onchange: () => { if (isTheme(sel.value)) setTheme(sel.value); } },
      THEMES.map((t) => h('option', { value: t.id, selected: t.id === getTheme() }, t.id === 'ege' ? tr('EGE (light)') : t.name)));
    return sel;
  }

  /** Language chooser in the header. Switching saves your work and reloads the page in the new language. */
  private langPicker(): HTMLElement {
    const sel = h('select.langsel', { title: tr('Language'), 'aria-label': tr('Language'),
      onchange: async () => {
        const v = sel.value;
        if (!isLang(v)) return;
        try { localStorage.setItem(AUTOSAVE, JSON.stringify(this.store.doc)); } catch { /* quota */ }
        await setLang(v);
        location.reload();
      } },
      LANGS.map((l) => h('option', { value: l.id, selected: l.id === getLang() }, l.name)));
    return sel;
  }

  setAiConnected(on: boolean) { this.aiPill.classList.toggle('hidden', !on); }

  // ------------------------------------------------------------------ actions
  setView(v: ViewMode) {
    this.run({ op: 'setStage', key: 'view', value: v });
    this.stage.setView(v);
  }
  togglePlay() { this.playing = !this.playing; this.updateChrome(); }

  surprise() {
    const res = this.store.batch(surpriseOps());
    const first = res.find((r) => r.ok && r.id);
    if (first && first.ok) this.selected = first.id!;
    this.refreshAll();
    toast(tr('🎲 Surprise! Press Undo if you don’t like it.'));
  }

  /** Same spell, a little different: colors turn, sizes and speeds wobble, the dice roll again. */
  remix() {
    if (!this.store.doc.layers.length) { toast(tr('Add something first, then remix it!')); return; }
    const res = this.store.batch(remixOps(this.store.doc));
    if (res.some((r) => !r.ok)) { toast(tr('That remix did not work. Try again!')); return; }
    this.refreshAll();
    toast(tr('🎛 Remixed! Press Undo to go back.'));
  }

  loadTemplate(id: string) {
    const t = getTemplate(id);
    if (!t) return;
    this.store.load(localizeDoc(t.build()), 'template');
    this.selected = this.store.doc.layers[0]?.id ?? null;
    this.stage.setView(this.store.doc.stage.view);
    this.t = 0;
    this.refreshAll();
  }

  newSpell() {
    this.store.load(newDoc(tr('My spell')), 'new');
    this.selected = null;
    this.refreshAll();
  }

  async loadCode(code: string): Promise<boolean> {
    try {
      const doc = await decodeSpell(code);
      this.store.load(doc, 'code');
      this.selected = doc.layers[0]?.id ?? null;
      this.stage.setView(doc.stage.view);
      this.refreshAll();
      toast(tr('✨ Spell loaded!'));
      return true;
    } catch (e: any) { toast('🙈 ' + tr(e.message)); return false; }
  }

  private async shareDialog() {
    const code = await encodeSpell(this.store.doc);
    const area = h('textarea.code-area', { readOnly: true, rows: 5, value: code, 'aria-label': tr('Spell code') });
    area.addEventListener('focus', () => area.select());
    const paste = h('textarea.code-area', { rows: 3, placeholder: tr('Paste a spell code here (starts with SPARK1.)'), 'aria-label': tr('Paste a spell code') });
    let close = () => {};
    const body = h('div.share', null,
      h('p', null, tr('Send this magic code to a friend. They can paste it into their WonderVFX to get your spell!')),
      area,
      h('button.btn.primary', { onclick: async () => { try { await navigator.clipboard.writeText(code); toast(tr('📋 Copied!')); } catch { area.select(); document.execCommand('copy'); toast(tr('📋 Copied!')); } } }, tr('📋 Copy code')),
      h('hr'),
      h('p', null, tr('📥 Got a code from a friend?')),
      paste,
      h('button.btn', { onclick: async () => { if (await this.loadCode(paste.value)) close(); } }, tr('✨ Load this spell')),
      h('p.small', null, tr('Tip: a picture saved with 📸 Save has the spell hidden inside. Drop it on this window to load it.')));
    close = modal(tr('🔗 Share a spell'), body);
  }

  private saveDialog() {
    let close = () => {};
    const row = (ic: string, title: string, sub: string, fn: () => void) => h('button.pick', { onclick: () => { close(); fn(); } }, h('span.pi', null, ic), h('b', null, title), h('small', null, sub));
    close = modal(tr('📸 Save your spell'), h('div.grid.big', null,
      row('🖼', tr('Picture (PNG)'), tr('with the spell hidden inside'), () => void exportPng(this)),
      row('🎬', tr('Video (WebM)'), tr('records one loop'), () => void exportWebm(this)),
      row('🎞', tr('Sprite sheet'), tr('for game engines: one loop as frames'), () => void exportSpriteSheet(this)),
      row('📄', tr('Spell file'), tr('a .wondervfx file'), () => this.downloadFile()),
    ));
  }

  private async helperDialog() {
    const api = (window as any).wondervfx.bridge;
    const info = await api.info();
    let st = await api.status();
    const cfg = JSON.stringify({ mcpServers: { wondervfx: { command: 'node', args: [info.script] } } }, null, 2);
    const state = h('p.small');
    const box = h('input.switch', { type: 'checkbox', checked: st.enabled, id: 'helpersw', onchange: async (e: Event) => { st = await api.setEnabled((e.target as HTMLInputElement).checked); paint(); } });
    const paint = () => { state.textContent = st.enabled ? (st.clients ? tr('🟢 A helper is connected.') : tr('🟡 On. Waiting for a helper to connect…')) : tr('⚪ Off. Nothing outside this window can see or change your spell.'); };
    paint();
    const area = h('textarea.code-area', { readOnly: true, rows: 9, value: cfg, 'aria-label': tr('Helper settings') });
    modal(tr('🤖 AI helper'), h('div.share', null,
      h('p', null, tr('An AI helper (like Claude) can build effects with you! It can add shapes, powers and lenses, and look at the picture. Everything it does is one step you can undo.')),
      h('div.prow.bool', null, h('label', { htmlFor: 'helpersw' }, tr('Let a helper connect')), box),
      state,
      h('p.small', null, tr('Safe by design: it only works on this computer, needs a secret key that changes every time, and is off until you switch it on. Ask a grown-up to add this to the helper’s settings (needs Node.js 22 or newer):')),
      area,
      h('button.btn', { onclick: async () => { try { await navigator.clipboard.writeText(cfg); toast(tr('📋 Copied!')); } catch { area.select(); document.execCommand('copy'); toast(tr('📋 Copied!')); } } }, tr('📋 Copy settings'))));
  }

  private downloadFile() {
    const blob = new Blob([JSON.stringify(this.store.doc, null, 1)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: (this.store.doc.name || 'spell').replace(/[^\w -]/g, '') + '.wondervfx.json' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ------------------------------------------------------------------ input
  private bindKeys() {
    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (!(e.ctrlKey || e.metaKey)) return;
      }
      if (e.code === 'Space' && tag !== 'BUTTON') { e.preventDefault(); this.togglePlay(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.store.redo() : this.store.undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); this.store.redo(); }
    });
  }

  private bindDrop() {
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      if (f.type === 'image/png') {
        const code = importPng(new Uint8Array(await f.arrayBuffer()));
        if (code) await this.loadCode(code); else toast(tr('🙈 That picture has no spell inside.'));
      } else if (f.name.endsWith('.json')) {
        try { this.store.load(JSON.parse(await f.text()), 'file'); this.refreshAll(); toast(tr('✨ Spell loaded!')); } catch { toast(tr('🙈 I could not read that file.')); }
      }
    });
  }

  // ------------------------------------------------------------------ frame loop
  private frame(now: number) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (this.playing && !this.recording) {
      this.t += dt * this.speed;
      const L = this.store.doc.stage.loop;
      if (L > 0 && this.t >= L) { this.t -= L * Math.floor(this.t / L); this.stage.variation = this.nonce + ++this.lap; }
    }
    if (!document.hidden) {
      this.stage.render(this.t);
      this.updateTime();
    }
    requestAnimationFrame((n) => this.frame(n));
  }

  /** Used by export: render exactly one frame at time t. */
  renderAt(t: number) { this.stage.render(t); }
  setRecording(on: boolean) { this.recording = on; }

  // ------------------------------------------------------------------ left panel
  private renderLeft() {
    const el = this.leftEl;
    clear(el);
    el.append(h('div.seg.tabs', null,
      h('button' + (this.tab === 'things' ? '.on' : ''), { onclick: () => { this.tab = 'things'; this.refreshAll(); } }, tr('🧩 Things')),
      h('button' + (this.tab === 'stage' ? '.on' : ''), { onclick: () => { this.tab = 'stage'; this.refreshAll(); } }, tr('🎬 Stage & lenses'))));
    if (this.tab === 'things') this.renderLayers(el); else this.renderStageTab(el);
  }

  private renderLayers(el: HTMLElement) {
    const d = this.store.doc;
    const list = h('div.layers');
    // top of the list = in front
    [...d.layers].reverse().forEach((l) => {
      const idx = d.layers.indexOf(l);
      const sh = SHAPES[l.shape];
      const sp = SPAWNS[l.spawn.mode];
      list.append(h('div.lcard' + (l.id === this.selected ? '.sel' : '') + (l.visible ? '' : '.hid'), { onclick: () => { this.selected = l.id; this.refreshAll(); } },
        h('span.li', null, sh?.icon ?? '❓'),
        h('div.lt', null, h('b', null, l.name), h('small', null, tr(sp?.name ?? '') + (l.powers.length ? ' · ' + (l.powers.length === 1 ? tr('1 power') : tr('{n} powers', { n: l.powers.length })) : ''))),
        h('div.lbtns', null,
          h('button.icon-btn.s', { title: l.visible ? tr('Hide') : tr('Show'), onclick: (e: Event) => { e.stopPropagation(); this.run({ op: 'setLayer', layer: l.id, visible: !l.visible }); } }, l.visible ? '👁' : '🚫'),
          h('button.icon-btn.s', { title: tr('Move forward'), disabled: idx === d.layers.length - 1, onclick: (e: Event) => { e.stopPropagation(); this.run({ op: 'moveLayer', layer: l.id, to: idx + 1 }); } }, '▲'),
          h('button.icon-btn.s', { title: tr('Move back'), disabled: idx === 0, onclick: (e: Event) => { e.stopPropagation(); this.run({ op: 'moveLayer', layer: l.id, to: idx - 1 }); } }, '▼'),
          h('button.icon-btn.s', { title: tr('Copy'), onclick: (e: Event) => { e.stopPropagation(); const r = this.run({ op: 'duplicateLayer', layer: l.id }); if (r.ok && r.id) { this.selected = r.id; this.refreshAll(); } } }, '⧉'),
          h('button.icon-btn.s.danger', { title: tr('Delete'), onclick: (e: Event) => { e.stopPropagation(); this.run({ op: 'removeLayer', layer: l.id }); } }, '🗑'))));
    });
    el.append(list);
    el.append(h('button.btn.primary.wide', { onclick: () => pickShape((shape) => {
      const mode = ['circle', 'star', 'spark', 'heart', 'drop'].includes(shape) ? 'burst' : 'one';
      const r = this.run({ op: 'addLayer', shape, name: tr(SHAPES[shape]?.name ?? shape), spawn: mode === 'burst' ? 'ring' : 'one', ...(mode === 'burst' ? { spawnParams: { count: 12 } } : {}) });
      if (r.ok && r.id) { this.selected = r.id; this.refreshAll(); }
    }) }, tr('＋ Add a thing')));
    if (!d.layers.length) el.append(h('div.empty', null, h('div.big', null, '🪄'), h('p', null, tr('Nothing here yet!')), h('p', null, tr('Add a thing, press 🎲 Surprise me, or open the 📚 Spell book.'))));
  }

  private renderStageTab(el: HTMLElement) {
    const d = this.store.doc;
    const st = d.stage;
    const ctx: Ctx = {
      set: (key, value, live) => this.run({ op: 'setStage', key, value }, { live, rebuild: !live }),
      showMath: () => this.showMath, loopLen: () => st.loop,
    };
    const rows: ParamSpec[] = [
      { key: 'bg', label: tr('Background (edge)'), type: 'color', default: '#0b0820' },
      { key: 'bg2', label: tr('Background (middle)'), type: 'color', default: '#1b1450' },
      { key: 'loop', label: tr('Loop length (s)'), type: 'num', default: 4, min: 0, max: 30, step: 0.5, hint: tr('0 = never repeat') },
      { key: 'grid', label: tr('Guide grid'), type: 'select', default: 'none', options: [['none', tr('None')], ['floor', tr('Floor')], ['wall', tr('Wall')], ['both', tr('Both')]].map(([value, label]) => ({ value, label })) },
      { key: 'seed', label: tr('Random seed'), type: 'int', default: 7, min: 0, max: 999, step: 1, hint: tr('Change it for a different random look') },
    ];
    const sec = h('section.sec', null, h('h3', null, tr('🎬 Stage')));
    for (const spec of rows) sec.append(paramRow({ ...spec, anim: false }, (st as any)[spec.key], ctx));
    el.append(sec);

    const fsec = h('section.sec', null, h('h3', null, tr('🔭 Lenses')), h('p.small', null, tr('Lenses change the whole picture, like camera filters. They stack from top to bottom.')));
    st.filters.forEach((f, i) => fsec.append(this.filterCard(f, i, st.filters.length)));
    fsec.append(h('button.btn.primary.wide', { onclick: () => pickFilter((type) => this.run({ op: 'addFilter', type })) }, tr('＋ Add a lens')));
    el.append(fsec);
  }

  private filterCard(f: FilterInst, i: number, n: number): HTMLElement {
    const def = FILTERS[f.type];
    const ctx: Ctx = {
      set: (key, value, live) => this.commitParam({ op: 'setFilterParam', filter: f.id, key, value }, def.params.find((p) => p.key === key)!, f.params[key], value, live),
      showMath: () => this.showMath, loopLen: () => this.store.doc.stage.loop,
    };
    return h('div.pcard.filter' + (f.on ? '' : '.off'), null,
      h('div.phead', null, h('span.pi', null, def.icon), h('b', null, tr(def.name)),
        h('div.lbtns', null,
          h('button.icon-btn.s', { disabled: i === 0, title: tr('Up'), onclick: () => this.run({ op: 'moveFilter', filter: f.id, to: i - 1 }) }, '▲'),
          h('button.icon-btn.s', { disabled: i === n - 1, title: tr('Down'), onclick: () => this.run({ op: 'moveFilter', filter: f.id, to: i + 1 }) }, '▼'),
          h('button.icon-btn.s', { title: f.on ? tr('Turn off') : tr('Turn on'), onclick: () => this.run({ op: 'setFilter', filter: f.id, on: !f.on }) }, f.on ? '⏻' : '○'),
          h('button.icon-btn.s.danger', { title: tr('Remove'), onclick: () => this.run({ op: 'removeFilter', filter: f.id }) }, '🗑'))),
      h('div.pbody', null, this.rows(def.params, f.params, ctx)));
  }

  // ------------------------------------------------------------------ right panel
  private rows(specs: ParamSpec[], bag: Record<string, ParamValue>, ctx: Ctx): HTMLElement[] {
    return specs
      .filter((s) => !s.showIf || s.showIf.in.includes(String(bag[s.showIf.key] ?? specs.find((x) => x.key === s.showIf!.key)?.default)))
      .map((s) => paramRow(s, bag[s.key] ?? s.default, ctx));
  }

  private commitParam(op: Op, spec: ParamSpec, old: ParamValue | undefined, value: ParamValue, live: boolean) {
    const rebuild = !live && (typeof value === 'object' || typeof old === 'object' || spec.type === 'select' || spec.type === 'bool');
    this.run(op, { live, rebuild });
  }

  private renderRight() {
    const el = this.rightEl;
    clear(el);
    const l = this.layer;
    if (!l) { el.append(h('div.empty', null, h('div.big', null, '👈'), h('p', null, tr('Pick a thing on the left to change it.')))); return; }

    const loop = () => this.store.doc.stage.loop;
    const layerCtx: Ctx = {
      set: (key, value, live) => this.commitParam({ op: 'setParam', layer: l.id, key, value }, [...LAYER_PARAMS, ...shapeParams(l.shape)].find((p) => p.key === key)!, l.params[key], value, live),
      showMath: () => this.showMath, loopLen: loop,
    };
    const spawnCtx: Ctx = {
      set: (key, value, live) => this.commitParam({ op: 'setSpawnParam', layer: l.id, key, value }, SPAWNS[l.spawn.mode].params.find((p) => p.key === key)!, l.spawn.params[key], value, live),
      showMath: () => this.showMath, loopLen: loop,
    };

    const title = h('input.lname', { type: 'text', value: l.name, maxLength: 40, 'aria-label': tr('Thing name'), onchange: (e: Event) => this.run({ op: 'setLayer', layer: l.id, name: (e.target as HTMLInputElement).value }, { rebuild: true }) });
    el.append(h('div.ihead', null, h('span.pi', null, SHAPES[l.shape]?.icon), title));

    // shape
    const sh = SHAPES[l.shape];
    const shapeSpecs = shapeParams(l.shape);
    el.append(h('section.sec', null,
      h('h3', null, tr('🔷 What it is')),
      h('button.pick.inline', { onclick: () => pickShape((shape) => this.run({ op: 'setShape', layer: l.id, shape })) }, h('span.pi', null, sh?.icon), h('b', null, tr(sh?.name ?? '')), h('small', null, tr('tap to change shape'))),
      ...this.rows(shapeSpecs, l.params, layerCtx)));

    // where
    const sp = SPAWNS[l.spawn.mode];
    el.append(h('section.sec', null,
      h('h3', null, tr('📍 How many & where')),
      pickSpawn(l.spawn.mode, (mode) => this.run({ op: 'setSpawn', layer: l.id, mode })),
      h('p.small', null, tr(sp.desc)),
      ...this.rows(sp.params.filter((p) => !p.group), l.spawn.params, spawnCtx),
      this.diceBox(l, sp.params.filter((p) => p.group === 'dice'), spawnCtx)));

    // look
    const lookSpecs = LAYER_PARAMS.filter((p) => !['x', 'y', 'z', 'turn', 'fillImage'].includes(p.key) && p.group !== 'time' && !(p.key === 'thickness' && sh?.group === 'solid'));
    const posSpecs = LAYER_PARAMS.filter((p) => ['x', 'y', 'z', 'turn'].includes(p.key));
    const fillAt = lookSpecs.findIndex((p) => p.key === 'fillScroll') + 1;
    const lookRows = [...this.rows(lookSpecs.slice(0, fillAt), l.params, layerCtx), ...(l.params.fill === 'image' ? [this.pictureBox(l)] : []), ...this.rows(lookSpecs.slice(fillAt), l.params, layerCtx)];
    el.append(h('section.sec', null, h('h3', null, tr('🎨 How it looks')), ...lookRows));
    el.append(h('details.sec', null, h('summary', null, h('h3', null, tr('🧭 Move the whole thing'))), ...this.rows(posSpecs, l.params, layerCtx)));

    const timeSpecs = LAYER_PARAMS.filter((p) => p.group === 'time');
    const timed = timeSpecs.some((p) => (l.params[p.key] ?? p.default) !== p.default);
    el.append(h('details.sec', { open: timed }, h('summary', null, h('h3', null, tr('⏱ Timing'))), h('p.small', null, tr('Start later, stop early, or fade. Build a sequence out of layers!')), ...this.rows(timeSpecs, l.params, layerCtx)));

    // powers
    const psec = h('section.sec', null, h('h3', null, tr('⚡ Powers')), h('p.small', null, tr('Powers run from top to bottom. Try reordering!')));
    l.powers.forEach((p, i) => psec.append(this.powerCard(l, p, i)));
    psec.append(h('button.btn.primary.wide', { onclick: () => pickPower((type) => { const r = this.run({ op: 'addPower', layer: l.id, type }); void r; }) }, tr('＋ Teach a power')));
    el.append(psec);
  }

  /** The randomizer: same look, but copies find new places. Collapsed unless something is switched on. */
  private diceBox(l: Layer, specs: ParamSpec[], ctx: Ctx): HTMLElement | false {
    if (!specs.length) return false;
    const on = specs.some((p) => (l.spawn.params[p.key] ?? p.default) !== p.default);
    return h('details.dice', { open: on },
      h('summary', null, h('b', null, tr('🎲 Dice: a little different every time'))),
      h('p.small', null, tr('The shape stays the same, but the copies find new places.')),
      ...this.rows(specs, l.spawn.params, ctx),
      h('button.btn.wide', { title: tr('Pick a new random number for the whole stage'), onclick: () => this.run({ op: 'setStage', key: 'seed', value: Math.floor(Math.random() * 1000) }) }, tr('🎲 Roll new places')));
  }

  /** Picture chooser for image fills: upload, pick, or remove. Pictures live inside the spell. */
  private pictureBox(l: Layer): HTMLElement {
    const assets = this.store.doc.assets;
    const ids = Object.keys(assets);
    const choose = (id: string) => this.run({ op: 'setParam', layer: l.id, key: 'fillImage', value: id }, { rebuild: true });
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true, 'aria-label': tr('Upload a picture') });
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      try {
        const data = await fileToAsset(f);
        const res = this.store.batch([{ op: 'addImage', data }, { op: 'setParam', layer: l.id, key: 'fill', value: 'image' }]);
        const added = res[0];
        if (!added || !added.ok) { toast('🙈 ' + tr(added && !added.ok ? added.error : 'Could not add the picture')); return; }
        this.store.dispatch({ op: 'setParam', layer: l.id, key: 'fillImage', value: added.id! });
        this.refreshAll();
        toast(tr('🖼 Picture added! It travels inside your spell.'));
      } catch (e) { toast('🙈 ' + tr(e instanceof Error ? e.message : String(e))); }
    });
    const thumbs = ids.map((id) => h('div.thumb' + (l.params.fillImage === id ? '.on' : ''), null,
      h('button.timg', { title: tr('Use this picture'), onclick: () => choose(id) }, h('img', { src: assets[id], alt: tr('Your picture') })),
      h('button.icon-btn.s.danger', { title: tr('Delete this picture'), onclick: () => { this.run({ op: 'removeImage', id }, { rebuild: true }); } }, '✕')));
    return h('div.prow.pictures', null,
      h('label', null, tr('Picture')),
      h('div.thumbs', null, ...thumbs, h('button.btn.add-pic', { onclick: () => file.click() }, tr('＋ Upload'))),
      h('p.small', null, ids.length ? tr('Tip: set Color to white to see the picture’s true colors.') : tr('Pictures stay on your computer and are saved inside your spell. Up to {n}.', { n: LIMITS.assets })),
      file);
  }

  private powerCard(l: Layer, p: PowerInst, i: number): HTMLElement {
    const def = POWERS[p.type];
    if (!def) return h('div');
    const ctx: Ctx = {
      set: (key, value, live) => this.commitParam({ op: 'setPowerParam', layer: l.id, power: p.id, key, value }, def.params.find((s) => s.key === key)!, p.params[key], value, live),
      showMath: () => this.showMath, loopLen: () => this.store.doc.stage.loop,
    };
    return h('div.pcard.' + def.group + (p.on ? '' : '.off'), null,
      h('div.phead', null, h('span.pi', null, def.icon), h('b', { title: tr(def.desc) }, tr(def.name)),
        h('div.lbtns', null,
          h('button.icon-btn.s', { disabled: i === 0, title: tr('Earlier'), onclick: () => this.run({ op: 'movePower', layer: l.id, power: p.id, to: i - 1 }) }, '▲'),
          h('button.icon-btn.s', { disabled: i === l.powers.length - 1, title: tr('Later'), onclick: () => this.run({ op: 'movePower', layer: l.id, power: p.id, to: i + 1 }) }, '▼'),
          h('button.icon-btn.s', { title: p.on ? tr('Turn off') : tr('Turn on'), onclick: () => this.run({ op: 'setPower', layer: l.id, power: p.id, on: !p.on }) }, p.on ? '⏻' : '○'),
          h('button.icon-btn.s.danger', { title: tr('Remove'), onclick: () => this.run({ op: 'removePower', layer: l.id, power: p.id }) }, '🗑'))),
      h('div.pbody', null, h('p.small', null, tr(def.desc)), ...this.rows(def.params, p.params, ctx)));
  }
}
