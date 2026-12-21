// Baking: turn an effect (a pure function of time) into a sprite sheet for game engines.
// This file is the pure part (timing, layout, transparency, metadata); the app does the rendering.

export type Matte = 'alpha' | 'black';
export interface BakeOptions {
  /** number of frames, 2..64 */
  frames: number;
  /** side of one square frame in pixels, 16..1024 */
  size: number;
  /** columns of the sheet (default: close to square) */
  cols?: number;
  /** seconds covered; default: the spell's loop length (4 s if it never repeats) */
  duration?: number;
  /** "alpha": transparent PNG (use normal blending). "black": opaque on black (use additive blending). */
  matte: Matte;
}
export const BAKE_LIMITS = { minFrames: 2, maxFrames: 64, minSize: 16, maxSize: 1024, maxSheet: 8192 };

export function cleanOptions(o: Partial<BakeOptions>): BakeOptions {
  const L = BAKE_LIMITS, int = (v: unknown, d: number) => (Number.isFinite(Number(v)) && v !== undefined && v !== null ? Math.round(Number(v)) : d);
  const frames = Math.max(L.minFrames, Math.min(L.maxFrames, int(o.frames, 16)));
  const size = Math.max(L.minSize, Math.min(L.maxSize, int(o.size, 128)));
  const cols = Math.max(1, Math.min(frames, int(o.cols, Math.ceil(Math.sqrt(frames)))));
  const dur = o.duration === undefined ? undefined : Number(o.duration);
  if (dur !== undefined && !(dur > 0 && dur <= 60)) throw new Error('duration must be between 0 and 60 seconds.');
  if (o.matte !== undefined && o.matte !== 'alpha' && o.matte !== 'black') throw new Error('matte must be "alpha" or "black".');
  if (cols * size > L.maxSheet || Math.ceil(frames / cols) * size > L.maxSheet) throw new Error(`The sheet would be larger than ${L.maxSheet}px. Use fewer frames, a smaller size or more columns.`);
  return { frames, size, cols, duration: dur, matte: o.matte ?? 'alpha' };
}

/** Frame times: evenly spread over the duration and WITHOUT the end point, so the sheet loops seamlessly. */
export function bakeTimes(loop: number, o: BakeOptions): number[] {
  const span = o.duration ?? (loop > 0 ? loop : 4);
  return Array.from({ length: o.frames }, (_, k) => (span * k) / o.frames);
}

export function bakeLayout(o: BakeOptions) {
  const cols = o.cols ?? Math.ceil(Math.sqrt(o.frames)), rows = Math.ceil(o.frames / cols);
  return { cols, rows, width: cols * o.size, height: rows * o.size, cell: (k: number) => ({ x: (k % cols) * o.size, y: Math.floor(k / cols) * o.size }) };
}

/** Light-on-black picture -> transparent PNG data, in place: alpha = brightest channel, colour un-premultiplied. */
export function matteFromBlack(rgba: Uint8ClampedArray | Uint8Array): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const a = Math.max(rgba[i], rgba[i + 1], rgba[i + 2]);
    if (a === 0) { rgba[i + 3] = 0; continue; }
    rgba[i] = Math.min(255, Math.round((rgba[i] * 255) / a));
    rgba[i + 1] = Math.min(255, Math.round((rgba[i + 1] * 255) / a));
    rgba[i + 2] = Math.min(255, Math.round((rgba[i + 2] * 255) / a));
    rgba[i + 3] = a;
  }
}

export function bakeMeta(name: string, loop: number, o: BakeOptions, image: string) {
  const L = bakeLayout(o), span = o.duration ?? (loop > 0 ? loop : 4), fps = Math.round((o.frames / span) * 100) / 100;
  return {
    name, image, frameWidth: o.size, frameHeight: o.size, frames: o.frames, columns: L.cols, rows: L.rows, sheetWidth: L.width, sheetHeight: L.height,
    durationSeconds: span, fps, loops: true, matte: o.matte,
    blend: o.matte === 'alpha' ? 'normal (premultiplied-alpha off)' : 'additive: the black background adds nothing',
    note: 'Frames run left to right, top to bottom; the last frame leads back to the first, so the animation loops without a jump.',
    phaser: `this.load.spritesheet('${name}', '${image}', { frameWidth: ${o.size}, frameHeight: ${o.size} }); this.anims.create({ key: '${name}', frames: this.anims.generateFrameNumbers('${name}'), frameRate: ${fps}, repeat: -1 });`,
  };
}
