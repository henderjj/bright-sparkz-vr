import { describe, expect, it } from 'vitest';
import {
  bankRun,
  Builder,
  compareLanes,
  fits,
  flipped,
  groupOf,
  middleOf,
  moved,
  nearestSection,
  newSection,
  packed,
  reportOn,
  setDown,
  snapped,
  unpacked,
} from '../src/sim/builder.js';
import { attach, checkLayout, layChain, openEnds } from '../src/sim/layout.js';
import { SLOT_SPACING } from '../src/sim/track.js';
import { layReady } from '../src/sim/tracks.js';

const oval = () => layReady(0);

describe('building a track', () => {
  it('takes and puts, refuses what is not there, and undoes a pick-up and put-down in one step', () => {
    const b = new Builder();
    b.start(oval());
    const count = b.sections.length;
    const s = b.sections[3];
    expect(b.edit({ take: [s.id], put: [] })).toBe(true);
    // The opponent reaching for the same one is too late.
    expect(b.edit({ take: [s.id], put: [] })).toBe(false);
    expect(b.edit({ take: [], put: [{ ...s, x: s.x + 0.2 }], follows: true })).toBe(true);
    expect(b.sections).toHaveLength(count);
    expect(b.undo()).toBe(true);
    expect(b.sections).toEqual(oval());
    expect(b.canUndo).toBe(false);
    expect(b.redo()).toBe(true);
    expect(b.sections.find((x) => x.id === s.id)!.x).toBeCloseTo(s.x + 0.2);
  });

  it('snaps a held section onto an open end from a hand width away, either way round', () => {
    const all = oval();
    const gone = all[4];
    const rest = all.filter((s) => s !== gone);
    const m = middleOf(gone);
    for (const turn of [0, 1, -1]) {
      const held = moved([gone], m.x, m.z, turn, m.x + 0.05, m.z - 0.04);
      const back = snapped(held, rest)!;
      expect(checkLayout([...rest, ...back])).toEqual([]);
    }
    expect(snapped(moved([gone], m.x, m.z, 0, m.x, m.z + 0.6), rest)).toBeNull();
    // A straight fits either end first.
    const straight = all.find((s) => s.kind === 'straight')!;
    const others = all.filter((s) => s !== straight);
    const n = middleOf(straight);
    const round = moved([straight], n.x, n.z, 8, n.x + 0.03, n.z);
    expect(checkLayout([...others, ...snapped(round, others)!])).toEqual([]);
  });

  it('picks up everything joined to a section, and sets it down on the table', () => {
    const all = oval();
    expect(groupOf(all, all[0].id)).toHaveLength(all.length);
    const cut = all.filter((_, i) => i !== 2 && i !== 6);
    expect(groupOf(cut, all[0].id).length + groupOf(cut, all[3].id).length).toBe(cut.length);
    const high = setDown([{ ...all[0], level: 2 }]);
    expect(high[0].level).toBe(0);
  });

  it('flips a bend and a ramp about the middle', () => {
    const bend = newSection('r2', 1, 0.2, -1);
    const other = flipped(bend);
    expect(other.turn).toBe(-1);
    expect(middleOf(other).x).toBeCloseTo(0.2, 6);
    const up = newSection('ramp', 1, 0, -1);
    const down = flipped(up);
    expect([down.rise, down.level]).toEqual([-1, 1]);
    expect(nearestSection([bend], 0.2, -1, 0.05)).toBe(bend);
  });

  it('banks the whole bend at once, then steeply, and lays it flat again', () => {
    const b = new Builder();
    b.start(oval());
    const bend = b.sections.find((s) => s.kind === 'r3' || s.kind === 'r2')!;
    b.edit(bankRun(b.sections, bend.id)!);
    const banked = b.sections.filter((s) => s.bank).length;
    expect(banked).toBeGreaterThan(1);
    expect(checkLayout(b.sections)).toEqual([]);
    // One pulled out and set flat catches up with the rest before any goes further.
    const uneven = b.sections.map((s) => (s.id === bend.id ? { ...s, bank: 0 as const } : s));
    expect(bankRun(uneven, bend.id)!.put.every((s) => s.bank === 1)).toBe(true);
    b.edit(bankRun(b.sections, bend.id)!);
    expect(b.sections.filter((s) => s.bank === 2)).toHaveLength(banked);
    expect(unpacked(packed(b.sections))!.map((s) => s.bank)).toEqual(b.sections.map((s) => s.bank));
    expect(checkLayout(b.sections)).toEqual([]);
    b.edit(bankRun(b.sections, bend.id)!);
    expect(b.sections.some((s) => s.bank)).toBe(false);
    expect(bankRun(b.sections, b.sections.find((s) => s.kind === 'straight')!.id)).toBeNull();
  });

  it('says what fits, and reports the lap of a finished loop', () => {
    const all = oval();
    const cut = all.slice(1);
    const end = openEnds(cut)[0];
    const on = attach({ kind: 'straight', turn: 1, rise: 0, bank: 0 }, end, 99);
    expect(fits([on], cut)).toBe(true);
    expect(fits([{ ...all[2], id: 98 }], cut)).toBe(false);
    const report = reportOn(all);
    expect(report.lap).toBeGreaterThan(4);
    expect(report.seconds).toBeGreaterThan(1.5);
    expect(reportOn(cut).problems.length).toBeGreaterThan(0);
    expect(compareLanes(reportOn(cut))).toBeNull();
  });

  it('compares the lanes of a finished loop', () => {
    // Any loop that never crosses itself: a slot's spacing further out, all the way round.
    const further = 2 * Math.PI * SLOT_SPACING;
    const oval = reportOn(layReady(0));
    expect(oval.outside).toBe(0);
    expect(oval.lanes![0].length - oval.lanes![1].length).toBeCloseTo(further, 5);
    expect(compareLanes(oval)!.lengths).toBe('Outside lane 6.07 m, inside 5.58 m');
    // The outside lane's wider bends are quicker, which makes up most of it.
    expect(compareLanes(oval)!.verdict).toMatch(/^Close to even: inside gains 0\.\d s in 10 laps$/);

    // The same the other way round: the inside is on the right.
    const loop = (bend: string) => {
      const half = Array.from({ length: 4 }, () => bend);
      return reportOn(layChain(['start', ...half, 'straight', 'straight', ...half, 'straight'], 12));
    };
    const right = loop('r3:R');
    expect(right.problems).toEqual([]);
    expect(right.outside).toBe(1);
    expect(right.lanes![1].length - right.lanes![0].length).toBeCloseTo(further, 5);
    const left = loop('r3:L');
    expect(left.lanes![1].seconds).toBeCloseTo(right.lanes![0].seconds, 2);
    // Nearly all long bends: the inside is well ahead.
    expect(compareLanes(left)).toMatchObject({ big: true });
    expect(compareLanes(left)!.verdict).toMatch(/^Big advantage: inside gains/);

    // A figure of eight turns as much each way.
    const eight = reportOn(layReady(3));
    expect(eight.outside).toBeNull();
    expect(compareLanes(eight)!.lengths).toMatch(/^Both lanes are /);

    // One swap, and every car drives both lanes.
    const peanut = reportOn(layReady(2));
    expect(peanut.shared).toBe(true);
    expect(peanut.lanes![0].seconds).toBe(peanut.lanes![1].seconds);
    expect(compareLanes(peanut)).toMatchObject({ lengths: 'One lap 6.73 m, the next 6.24 m', big: false });
    expect(compareLanes(peanut)!.verdict).toMatch(/^Fair/);
  });

  it('packs sections for the network and refuses nonsense', () => {
    const all = layReady(5);
    const back = unpacked(JSON.parse(JSON.stringify(packed(all))))!;
    expect(checkLayout(back)).toEqual([]);
    expect(back.map((s) => s.id)).toEqual(all.map((s) => s.id));
    expect(unpacked([[1, 99, 0, 0, 0, 1, 0, 0, 0]])).toBeNull();
    expect(unpacked('x')).toBeNull();
  });
});
