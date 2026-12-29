import { describe, expect, it } from 'vitest';
import { Pause } from '../src/sim/pause.js';

describe('pausing', () => {
  it('goes straight on when nothing was moving', () => {
    const p = new Pause();
    p.update(true, false, 0.01);
    expect([p.on, p.count]).toEqual([true, 0]);
    p.update(false, false, 0.01);
    expect(p.on).toBe(false);
  });

  it('counts three, two, one before a moving car goes on', () => {
    const p = new Pause();
    p.update(true, true, 0.01);
    p.update(false, true, 0.01);
    const seen: number[] = [];
    for (let i = 0; i < 40 && p.on; i++) {
      if (seen.at(-1) !== p.count) seen.push(p.count);
      p.update(false, true, 0.1);
    }
    expect(seen).toEqual([3, 2, 1]);
    expect(p.on).toBe(false);
  });

  it('starts the count again if the menu is opened during it, and drops it when cleared', () => {
    const p = new Pause();
    p.update(true, true, 0.1);
    p.update(false, true, 0.1);
    p.update(false, true, 2.5);
    expect(p.count).toBe(1);
    p.update(true, true, 0.1);
    p.update(false, true, 0.1);
    expect(p.count).toBe(3);
    p.clear();
    expect(p.on).toBe(false);
  });
});
