#!/usr/bin/env node
// WonderVFX MCP server (stdio). Zero dependencies; needs Node 22+.
//
// An AI helper (Claude Desktop, Claude Code, ...) talks to this script over
// stdio. The script talks to the RUNNING WonderVFX app over a localhost
// WebSocket. In the app, switch on "🤖 Helper" first.
//
//   { "mcpServers": { "wondervfx": { "command": "node", "args": ["<path>/mcp/server.mjs"] } } }
//
// Everything the helper changes arrives as ONE undo step for the kid.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const VERSION = '0.2.0';

function bridgeFile() {
  if (process.env.WONDERVFX_BRIDGE) return process.env.WONDERVFX_BRIDGE;
  const home = os.homedir();
  const base = process.platform === 'win32'
    ? process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
    : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(base, 'WonderVFX', 'bridge.json');
}

// ---------------------------------------------------------------- app connection
let ws = null;
let ready = null;
let nextId = 1;
const waiting = new Map();

function connect() {
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    let info;
    try { info = JSON.parse(fs.readFileSync(bridgeFile(), 'utf8')); }
    catch { ready = null; return reject(new Error('I cannot see WonderVFX. Open the app and switch on the "🤖 Helper" button, then try again.')); }
    if (typeof WebSocket === 'undefined') { ready = null; return reject(new Error('This needs Node.js 22 or newer.')); }
    const sock = new WebSocket(`ws://127.0.0.1:${info.port}`);
    const fail = (msg) => { ready = null; ws = null; reject(new Error(msg)); };
    sock.onopen = () => sock.send(JSON.stringify({ type: 'auth', token: info.token }));
    sock.onerror = () => fail('WonderVFX is not answering. Is the app open with "🤖 Helper" switched on?');
    sock.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === 'ready') { ws = sock; resolve(); return; }
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      m.ok ? w.resolve(m.result) : w.reject(new Error(m.error));
    };
    sock.onclose = () => {
      ws = null; ready = null;
      for (const w of waiting.values()) w.reject(new Error('WonderVFX closed the connection.'));
      waiting.clear();
    };
  });
  return ready;
}

async function callApp(method, params) {
  await connect();
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

// ---------------------------------------------------------------- tools
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

const TOOLS = [
  {
    name: 'wondervfx_get_catalog',
    description: 'START HERE. Lists every shape, spawn pattern, power, filter and formula function with their parameters, plus the op language. Call once before editing.',
    inputSchema: obj({}),
    run: () => callApp('get_catalog'),
  },
  {
    name: 'wondervfx_get_spell',
    description: 'Returns the current spell. Default format "compact": one short line per layer with ids and only the settings that differ from the defaults (cheap to read). Use format "json" for the full document.',
    inputSchema: obj({ format: { type: 'string', enum: ['compact', 'json'] } }),
    run: (a) => (a.format === 'json' ? callApp('get_doc') : callApp('get_summary')),
  },
  {
    name: 'wondervfx_apply_ops',
    description: 'Edit the spell with a list of ops (see the catalog for the op language). All ops apply atomically as ONE undo step; if any op fails nothing changes and you get the reason. The reply lists what changed, an automatic lint (warnings about empty frames, loop jumps, off-screen copies...) and a compact summary. Add preview:6 to also get a contact sheet of 6 moments of the effect. Example: [{"op":"addLayer","shape":"star","spawn":"burst","params":{"color":"#ff6ec7"},"powers":["spin",{"type":"fade"}]},{"op":"addFilter","type":"bloom"}]',
    inputSchema: obj({ ops: { type: 'array', items: { type: 'object' }, description: 'List of op objects, each with an "op" field.' }, preview: { type: 'number', description: 'Optional: 2 to 9 frames across the loop, returned as one contact-sheet picture.' } }, ['ops']),
    run: async (a) => {
      const r = await callApp('apply_ops', { ops: a.ops });
      if (a.preview >= 2) { const s = await callApp('contact_sheet', { frames: a.preview }); return { __text: r, __image: s.png_base64, __note: 'Contact sheet at t = ' + s.times.join('s, ') + 's' }; }
      return r;
    },
  },
  {
    name: 'wondervfx_set_spell',
    description: 'Replace the whole spell with a JSON document (it is sanitized and limited). Prefer apply_ops for edits.',
    inputSchema: obj({ spell: { type: 'object' } }, ['spell']),
    run: (a) => callApp('set_doc', { doc: a.spell }),
  },
  {
    name: 'wondervfx_load_template',
    description: 'Load a starter spell by id (see catalog.templates), for example "sparkle", "portal", "galaxy", "fire".',
    inputSchema: obj({ id: { type: 'string' } }, ['id']),
    run: (a) => callApp('load_template', { id: a.id }),
  },
  {
    name: 'wondervfx_set_view',
    description: 'Switch the camera: "2d" (flat front view), "iso" (isometric), or "3d" (perspective, orbitable).',
    inputSchema: obj({ view: { type: 'string', enum: ['2d', 'iso', '3d'] } }, ['view']),
    run: (a) => callApp('set_view', { view: a.view }),
  },
  {
    name: 'wondervfx_set_time',
    description: 'Pause and jump to time t (seconds). Effects are a pure function of time, so the same t always looks the same.',
    inputSchema: obj({ t: { type: 'number' } }, ['t']),
    run: (a) => callApp('set_time', { t: a.t }),
  },
  {
    name: 'wondervfx_screenshot',
    description: 'Render the spell at time t (default: current) in the current view and return it as a PNG image so you can see what you made. Check your work with this.',
    inputSchema: obj({ t: { type: 'number' }, view: { type: 'string', enum: ['2d', 'iso', '3d'] } }),
    run: async (a) => {
      if (a.view) { await callApp('set_view', { view: a.view }); await new Promise((r) => setTimeout(r, 1400)); }
      const r = await callApp('screenshot', { t: a.t });
      return { __image: r.png_base64 };
    },
  },
  {
    name: 'wondervfx_check',
    description: 'Look for problems after editing: automatic lint (nothing visible, a layer that never plays, copies far off screen, the loop restarting with a jump, a dice interval that does not fit the loop) plus a look at the real picture (washed out to white, or all black) over a few moments of the loop. Cheap; run it before you say you are done.',
    inputSchema: obj({ frames: { type: 'number', description: 'How many moments to look at (1 to 8, default 4).' } }),
    run: (a) => callApp('check', { frames: a.frames }),
  },
  {
    name: 'wondervfx_contact_sheet',
    description: 'One picture with several moments of the effect side by side (spread across the loop), each labelled with its time. Best way to judge motion in a single image.',
    inputSchema: obj({ frames: { type: 'number', description: '2 to 9, default 6' }, times: { type: 'array', items: { type: 'number' }, description: 'Or give the exact times in seconds.' } }),
    run: async (a) => {
      const s = await callApp('contact_sheet', { frames: a.frames, times: a.times });
      return { __image: s.png_base64, __note: 'Contact sheet at t = ' + s.times.join('s, ') + 's' };
    },
  },
  {
    name: 'wondervfx_bake',
    description: 'Bake the current spell into a SPRITE SHEET for a game engine: renders evenly spaced frames over one loop (the last frame leads back to the first, so it loops seamlessly) on a clean background without grid, and writes <name>.png plus <name>.json (frame size, fps, a ready-made Phaser snippet) into out_dir. matte "alpha" (default) = transparent PNG for normal blending; "black" = opaque on black for additive blending (best for glows and fire). Existing files are kept unless overwrite is true. Large sheets (many big frames) can take a while.',
    inputSchema: obj({
      out_dir: { type: 'string', description: 'Absolute output folder.' },
      name: { type: 'string', description: 'Base file name (default: the spell name).' },
      frames: { type: 'integer', description: '2 to 64, default 16.' }, size: { type: 'integer', description: 'Frame side in pixels, 16 to 1024, default 128.' },
      cols: { type: 'integer', description: 'Columns of the sheet (default: nearly square).' }, duration: { type: 'number', description: 'Seconds covered (default: the loop length).' },
      matte: { type: 'string', enum: ['alpha', 'black'] }, overwrite: { type: 'boolean' },
    }, ['out_dir']),
    run: async (a) => {
      if (!path.isAbsolute(a.out_dir)) throw new Error('out_dir must be an absolute path.');
      const r = await callApp('bake_sprite_sheet', { name: a.name, frames: a.frames, size: a.size, cols: a.cols, duration: a.duration, matte: a.matte });
      const png = path.join(a.out_dir, r.name + '.png'), json = path.join(a.out_dir, r.name + '.json');
      const clash = [png, json].filter((f) => fs.existsSync(f));
      if (clash.length && !a.overwrite) throw new Error(`Files exist: ${clash.join(', ')}. Pass overwrite: true to replace them, or choose another name.`);
      fs.mkdirSync(a.out_dir, { recursive: true });
      fs.writeFileSync(png, Buffer.from(r.png_base64, 'base64'));
      fs.writeFileSync(json, JSON.stringify(r.meta, null, 1) + '\n');
      return { written: [png, json], ...r.meta, phaser: undefined, note: undefined, __image: r.png_base64 };
    },
  },
  {
    name: 'wondervfx_history',
    description: 'Undo, redo, or save and return to named checkpoints. Use checkpoint before a risky experiment and rollback if it goes wrong. Note: undo goes back one step of the whole spell, which may be a change the kid made; redo brings it back. Replies say what changed.',
    inputSchema: obj({ action: { type: 'string', enum: ['undo', 'redo', 'checkpoint', 'rollback', 'list'] }, name: { type: 'string', description: 'Checkpoint name (for checkpoint and rollback).' } }, ['action']),
    run: (a) => callApp('history', { action: a.action, name: a.name }),
  },
  {
    name: 'wondervfx_check_formula',
    description: 'Check a formula (like "sin(t*3)*0.5 + u") and get kid-friendly error messages. Variables: t i n u age life r1 r2 r3 x y z; constants pi tau e.',
    inputSchema: obj({ src: { type: 'string' } }, ['src']),
    run: (a) => callApp('check_formula', { src: a.src }),
  },
  {
    name: 'wondervfx_probe',
    description: 'Numbers instead of pixels: for each layer at time t, how many copies are visible and their bounding box. Cheap sanity check ("is anything on screen?").',
    inputSchema: obj({ t: { type: 'number' } }),
    run: (a) => callApp('probe', { t: a.t ?? 0 }),
  },
];

// ---------------------------------------------------------------- JSON-RPC over stdio
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');

async function handle(msg) {
  const { id, method, params } = msg;
  const reply = (result) => id !== undefined && send({ jsonrpc: '2.0', id, result });
  const error = (code, message) => id !== undefined && send({ jsonrpc: '2.0', id, error: { code, message } });
  try {
    switch (method) {
      case 'initialize':
        return reply({
          protocolVersion: params?.protocolVersion || '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'wondervfx', version: VERSION },
          instructions: 'WonderVFX is a visual-effects toy for kids. Call wondervfx_get_catalog first, make changes with wondervfx_apply_ops (read its lint warnings), then look at your work with wondervfx_contact_sheet or wondervfx_screenshot and run wondervfx_check before you say you are done. Use wondervfx_history checkpoints before risky experiments. Keep effects friendly and fun. The kid can undo everything you do.',
        });
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: TOOLS.map(({ run, ...t }) => t) });
      case 'tools/call': {
        const tool = TOOLS.find((t) => t.name === params?.name);
        if (!tool) return error(-32602, `Unknown tool ${params?.name}`);
        try {
          const out = await tool.run(params.arguments ?? {});
          if (out && out.__image) {
            const { __image, __text, __note, ...rest } = out;
            const content = [];
            const text = __text ?? (Object.keys(rest).length ? rest : null);
            if (text || __note) content.push({ type: 'text', text: (__note ? __note + '\n' : '') + (text ? JSON.stringify(text, null, 1) : '') });
            content.push({ type: 'image', data: __image, mimeType: 'image/png' });
            return reply({ content });
          }
          return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 1) }] });
        } catch (e) {
          return reply({ isError: true, content: [{ type: 'text', text: String(e?.message ?? e) }] });
        }
      }
      default:
        if (method?.startsWith('notifications/')) return;
        return error(-32601, `Method not found: ${method}`);
    }
  } catch (e) {
    error(-32603, String(e?.message ?? e));
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg; try { msg = JSON.parse(line); } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  void handle(msg);
});
rl.on('close', () => process.exit(0));
