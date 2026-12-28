import { describe, expect, it } from 'vitest';
import { AIM, aimScore, KEEP, offRay, sideways, STICK } from '../src/sim/pointing.js';

describe('pointing at things in the room', () => {
  it('measures how far off the ray a target is, however far away', () => {
    expect(offRay(0, 0, -2, 0, 0, -1)).toBeCloseTo(0);
    expect(offRay(0.1, 0, -1, 0, 0, -1)).toBeCloseTo(Math.atan(0.1));
    expect(offRay(1, 0, -10, 0, 0, -1)).toBeCloseTo(Math.atan(0.1));
    expect(offRay(0, 0, 1, 0, 0, -1)).toBeCloseTo(Math.PI);
    expect(offRay(0, 0, 0, 0, 0, -1)).toBe(0);
  });

  it('keeps the one it has until the hand is well off it', () => {
    const off = AIM * 1.2;
    expect(aimScore(off, false)).toBeGreaterThan(AIM);
    expect(aimScore(off, true)).toBeLessThan(AIM);
    expect(aimScore(AIM * KEEP * 1.01, true)).toBeGreaterThan(AIM);
  });

  it('does not swap between two targets for a small shake, but does for a real move', () => {
    // Between two pluses 0.1 radians apart, with the first one picked.
    const first = (at: number) => aimScore(at, true) < aimScore(0.1 - at, false);
    expect(first(0.055)).toBe(true);
    expect(first(0.07)).toBe(false);
  });
});

describe('a stick pushed sideways', () => {
  it('counts only past the threshold, and only when more across than forward', () => {
    expect(sideways(STICK + 0.05, 0)).toBe(1);
    expect(sideways(-1, 0.3)).toBe(-1);
    expect(sideways(STICK - 0.05, 0)).toBe(0);
    // Walking or jumping forward, a little to one side.
    expect(sideways(0.65, -0.75)).toBe(0);
  });
});
