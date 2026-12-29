import { describe, expect, it } from 'vitest';
import { type Crunch, ThrottleFeel, TURNS, turnStrength } from '../src/sim/throttle-feel.js';

const DT = 1 / 90;

/** Move the trigger from `from` to `to` in `seconds`; the buzzes felt, as [strength, ms]. */
function pull(feel: ThrottleFeel, from: number, to: number, seconds: number, crunch: Crunch = 'full', rumble = 0): [number, number][] {
  const felt: [number, number][] = [];
  const frames = Math.round(seconds / DT);
  for (let i = 0; i <= frames; i++) {
    if (feel.update(from + ((to - from) * i) / frames, crunch, rumble, DT)) felt.push([feel.strength, feel.ms]);
  }
  return felt;
}

describe('the feel of the throttle', () => {
  it('ticks once a turn on a slow pull, unevenly, and knocks at each end', () => {
    const feel = new ThrottleFeel();
    const out = pull(feel, 0, 1, 2);
    // The last turn is the stop itself.
    expect(out.length).toBe(TURNS);
    expect(out.at(-1)![0]).toBeGreaterThan(Math.max(...out.slice(0, -1).map(([s]) => s)));
    expect(new Set(out.map(([s]) => s.toFixed(3))).size).toBeGreaterThan(TURNS / 2);
    const back = pull(feel, 1, 0, 2);
    expect(back.length).toBe(TURNS);
    expect(back.at(-1)![0]).toBeGreaterThan(turnStrength(1));
  });

  it('rasps harder on a quick pull, never more than one buzz a frame', () => {
    const slow = pull(new ThrottleFeel(), 0, 0.9, 2);
    const quick = pull(new ThrottleFeel(), 0, 0.9, 0.1);
    const mean = (felt: [number, number][]) => felt.reduce((sum, [s]) => sum + s, 0) / felt.length;
    expect(quick.length).toBeLessThanOrEqual(10);
    expect(mean(quick)).toBeGreaterThan(mean(slow));
  });

  it('is quiet under a still finger, wherever the trigger rests', () => {
    for (let at = 0; at <= 1; at += 0.01) {
      const feel = new ThrottleFeel();
      pull(feel, 0, at, 0.5);
      let buzzes = 0;
      for (let i = 0; i < 90; i++) {
        const shake = i % 2 ? 0.006 : -0.006;
        if (feel.update(Math.max(0, Math.min(1, at + shake)), 'full', 0, DT)) buzzes++;
      }
      expect(buzzes, `at ${at.toFixed(2)}`).toBeLessThanOrEqual(1);
    }
  });

  it('is softer when light, and nothing when off', () => {
    const full = pull(new ThrottleFeel(), 0, 1, 1);
    const light = pull(new ThrottleFeel(), 0, 1, 1, 'light');
    expect(light.length).toBe(full.length);
    light.forEach(([s], i) => expect(s).toBeCloseTo(full[i][0] / 2));
    expect(pull(new ThrottleFeel(), 0, 1, 1, 'off')).toEqual([]);
  });

  it('says nothing for a trigger moved while the controller is put down', () => {
    const feel = new ThrottleFeel();
    pull(feel, 0, 0.2, 0.5);
    expect(feel.update(-1, 'full', 0, DT)).toBe(false);
    expect(feel.update(0.8, 'full', 0, DT)).toBe(false);
  });

  it("keeps the slide's rumble going through the crunch, whatever the crunch is set to", () => {
    for (const crunch of ['full', 'light', 'off'] as const) {
      const feel = new ThrottleFeel();
      let playing = 0;
      let gap = 0;
      for (let i = 0; i < 180; i++) {
        const wave = 0.5 + 0.4 * Math.sin(i / 15);
        if (feel.update(wave, crunch, 0.5, DT)) {
          expect(feel.strength).toBeGreaterThanOrEqual(0.5);
          expect(feel.strength).toBeLessThanOrEqual(1);
          playing = feel.ms / 1000;
        }
        if (playing <= 0) gap += DT;
        playing -= DT;
      }
      expect(gap, crunch).toBeLessThan(0.1);
    }
  });

  it('lets a crash buzz finish as the finger lets go', () => {
    const feel = new ThrottleFeel();
    pull(feel, 0, 0.8, 0.5);
    feel.yieldTo(120);
    expect(pull(feel, 0.8, 0, 0.1)).toEqual([]);
  });
});
