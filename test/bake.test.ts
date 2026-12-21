import { describe, expect, it } from 'vitest';
import { bakeLayout, bakeMeta, bakeTimes, cleanOptions, matteFromBlack } from '../src/core/bake';

describe('bake', () => {
  it('cleans and clamps options', () => {
    expect(cleanOptions({})).toEqual({ frames: 16, size: 128, cols: 4, duration: undefined, matte: 'alpha' });
    expect(cleanOptions({ frames: 1000, size: 5 })).toMatchObject({ frames: 64, size: 16 });
    expect(cleanOptions({ frames: 10 }).cols).toBe(4);
    expect(cleanOptions({ frames: 4, cols: 99 }).cols).toBe(4);
    expect(() => cleanOptions({ matte: 'x' as never })).toThrow(/matte/);
    expect(() => cleanOptions({ duration: -1 })).toThrow(/duration/);
    expect(() => cleanOptions({ frames: 64, size: 1024, cols: 64 })).toThrow(/larger than/);
  });
  it('spreads times without the end point (seamless loop)', () => {
    const o = cleanOptions({ frames: 4 });
    expect(bakeTimes(2, o)).toEqual([0, 0.5, 1, 1.5]);
    expect(bakeTimes(0, o)).toEqual([0, 1, 2, 3]);
    expect(bakeTimes(2, cleanOptions({ frames: 4, duration: 1 }))).toEqual([0, 0.25, 0.5, 0.75]);
  });
  it('lays frames out left to right, top to bottom', () => {
    const L = bakeLayout(cleanOptions({ frames: 6, size: 32, cols: 4 }));
    expect([L.cols, L.rows, L.width, L.height]).toEqual([4, 2, 128, 64]);
    expect(L.cell(5)).toEqual({ x: 32, y: 32 });
  });
  it('turns light-on-black into transparency without changing the look on black', () => {
    const px = new Uint8ClampedArray([0, 0, 0, 255, 255, 128, 0, 255, 50, 50, 50, 255]);
    matteFromBlack(px);
    expect([...px.slice(0, 4)]).toEqual([0, 0, 0, 0]);
    expect([...px.slice(4, 8)]).toEqual([255, 128, 0, 255]);
    expect([...px.slice(8, 12)]).toEqual([255, 255, 255, 50]);
    // composited over black again: colour * alpha equals the original
    expect(Math.round((px[8] * px[11]) / 255)).toBe(50);
  });
  it('describes the sheet for engines', () => {
    const m = bakeMeta('fire', 2, cleanOptions({ frames: 8, size: 64 }), 'fire.png');
    expect(m).toMatchObject({ frameWidth: 64, frames: 8, columns: 3, rows: 3, fps: 4, durationSeconds: 2, matte: 'alpha' });
    expect(m.phaser).toContain("frameRate: 4");
  });
});
