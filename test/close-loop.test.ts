import { describe, expect, it } from 'vitest';
import { RACK_ORDER } from '../src/scene-assets/parts-rack.scene-asset.js';
import { Builder } from '../src/sim/builder.js';
import { closingNow, MOST_GIVE, settled } from '../src/sim/close-loop.js';
import { attach, chainsOf, checkLayout, layChain, MAX_LEVEL, openEnds, type Section, SECTION_KINDS } from '../src/sim/layout.js';
import { createTrackPoint, Track } from '../src/sim/track.js';
import { layReady, READY_TRACKS, trackOf } from '../src/sim/tracks.js';

const times = (n: number, word: string): string[] => Array<string>(n).fill(word);

/** The layout with the closing done, as the editor would. */
function closed(sections: Section[]): Section[] {
  const plan = closingNow(sections)!;
  expect(plan).not.toBeNull();
  const b = new Builder();
  b.start(sections);
  expect(b.edit({ take: plan.take, put: plan.put.map((s, i) => ({ ...s, id: 1000 * sections.length + i })) })).toBe(true);
  return b.sections;
}

describe('finishing the loop', () => {
  it.each(READY_TRACKS.map((t, i) => [t.name, i] as const))('fills a gap anywhere in %s', (_, index) => {
    const all = layReady(index);
    for (let i = 1; i < all.length - 3; i += 3) {
      if (all.slice(i, i + 3).some((s) => s.kind === 'cross')) continue;
      let done = closed(all.filter((_s, n) => n < i || n >= i + 3));
      // Cut on both sides of a crossroads, it is joined in two goes.
      if (openEnds(done).length > 0) done = closed(done);
      expect(checkLayout(done)).toEqual([]);
      expect(trackOf(done)).not.toBeNull();
    }
  });

  it('makes a whole track of a start and a few straights', () => {
    expect(checkLayout(closed(layChain(['start', 'straight', 'straight', 'straight'], 12)))).toEqual([]);
  });

  it('comes down from a bridge', () => {
    const up = layChain(['start', 'straight', 'ramp:U', 'ramp:U', ...times(4, 'r2:L')], 12);
    const done = closed(up);
    expect(checkLayout(done)).toEqual([]);
    expect(Math.max(...done.map((s) => s.level))).toBeLessThanOrEqual(MAX_LEVEL);
  });

  it('puts in the start gantry if the track has none', () => {
    const none = layReady(0).filter((s) => s.kind !== 'start' && s.id !== 2);
    const done = closed(none);
    expect(done.filter((s) => s.kind === 'start')).toHaveLength(1);
    expect(checkLayout(done)).toEqual([]);
  });

  it('gives the gantry to a straight with more room, when bends crowd it', () => {
    const bends = times(2, 'r2:L');
    const crowded = layChain(
      [...bends, 'start', ...bends, ...times(4, 'straight'), ...bends, 'straight', ...bends, 'straight', 'straight'],
      12,
    );
    const plan = closingNow(crowded)!;
    expect(plan.gantry).toBe(true);
    const done = closed(crowded);
    expect(done.filter((s) => s.kind === 'start')).toHaveLength(1);
    expect(checkLayout(done)).toEqual([]);
  });

  it('takes a few sections off when nothing fits between the ends, but never the gantry', () => {
    // The last bend turns the wrong way, into the side of the start.
    const stuck = layChain(
      ['start', ...times(2, 'straight'), ...times(4, 'r2:L'), ...times(4, 'straight'), ...times(3, 'r2:L'), 'r1:R'],
      12,
    );
    const plan = closingNow(stuck)!;
    expect(plan.take.length).toBeGreaterThan(0);
    expect(plan.take).not.toContain(1);
    expect(checkLayout(closed(stuck))).toEqual([]);
  });

  it('joins two halves before it closes the loop, and leaves odd parts lying about alone', () => {
    const all = layReady(0);
    const halves = all.filter((s) => s.id !== 4 && s.id !== 5 && s.id !== 13);
    const plan = closingNow(halves)!;
    expect(plan.loop).toBe(false);
    const whole = closed(halves);
    expect(openEnds(whole)).toHaveLength(2);
    expect(checkLayout(closed(whole))).toEqual([]);
    const cut = all.filter((s) => s.id !== 4);
    const odd = attach({ kind: 'half', turn: 1, rise: 0, bank: false }, { ...openEnds(all.slice(0, 1))[0], x: 0, z: -1.25 }, 90);
    expect(openEnds(closed([...cut, odd]))).toHaveLength(2);
  });

  it('has nothing to offer a finished loop or an empty table', () => {
    expect(closingNow(layReady(0))).toBeNull();
    expect(closingNow([])).toBeNull();
  });
});

describe('ends that nearly meet', () => {
  /** One end 740 mm across, the other as wide as what lies between its two tight bends makes it. */
  const words = (...between: string[]) => [
    'start',
    ...times(2, 'straight'),
    ...times(4, 'r2:L'),
    ...times(4, 'straight'),
    ...times(2, 'r1:L'),
    ...between,
    ...times(2, 'r1:L'),
    'straight',
  ];

  it('are eased together, a little at every joint, and undone with the section that did it', () => {
    const all = layChain(words('straight'), 12);
    expect(openEnds(all)).toHaveLength(2);
    const b = new Builder();
    b.start(all.slice(0, -1));
    expect(b.edit({ take: [], put: [all[all.length - 1]] })).toBe(true);
    expect(checkLayout(b.sections)).toEqual([]);
    const track = trackOf(b.sections)!;
    expect(track.gap).toBeCloseTo(0.038, 3);
    b.sections.forEach((s, i) => expect(Math.hypot(s.x - all[i].x, s.z - all[i].z)).toBeLessThan(MOST_GIVE / 2));
    b.undo();
    expect(b.sections).toEqual(all.slice(0, -1));
  });

  it('stay as they are when too far apart, or when only a few joints could give', () => {
    const wide = layChain(words('half', 'quarter'), 12);
    expect(settled(wide)).toBe(wide);
    const [one, two] = layChain(['straight', 'straight'], 12);
    const apart = [one, { ...two, x: two.x + 0.02 }];
    expect(settled(apart)).toBe(apart);
  });

  it('are drawn where they lie once pulled apart again', () => {
    const eased = settled(layChain(words('straight'), 12)).slice(0, -1);
    const [chain] = chainsOf(eased);
    const track = new Track(chain.runs, chain.closed);
    const end = openEnds(eased).find((e) => e.port === 1)!;
    const p = track.centre.at(track.lap, createTrackPoint());
    expect(Math.hypot(p.x - end.x, p.z - end.z)).toBeLessThan(1e-6);
  });
});

describe('the parts rack', () => {
  it('holds every section and a barrier once, the commonest in the middle', () => {
    expect([...RACK_ORDER].sort()).toEqual([...SECTION_KINDS, 'barrier'].sort());
    const used = (kind: string) => READY_TRACKS.reduce((n, t) => n + t.words.filter((w) => w.split(':')[0] === kind).length, 0);
    const middle = RACK_ORDER.slice(4, 13);
    const count = (kinds: readonly string[]) => kinds.reduce((n, k) => n + used(k), 0);
    expect(count(middle)).toBeGreaterThan(5 * count(RACK_ORDER.filter((k) => !middle.includes(k))));
  });
});
