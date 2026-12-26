import { describe, expect, it } from 'vitest';
import {
  bankRun,
  Builder,
  closing,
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
import { attach, checkLayout, openEnds } from '../src/sim/layout.js';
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

  it('banks the whole bend at once and lays it flat again', () => {
    const b = new Builder();
    b.start(oval());
    const bend = b.sections.find((s) => s.kind === 'r3' || s.kind === 'r2')!;
    b.edit(bankRun(b.sections, bend.id)!);
    const banked = b.sections.filter((s) => s.bank).length;
    expect(banked).toBeGreaterThan(1);
    expect(checkLayout(b.sections)).toEqual([]);
    b.edit(bankRun(b.sections, bend.id)!);
    expect(b.sections.some((s) => s.bank)).toBe(false);
    expect(bankRun(b.sections, b.sections.find((s) => s.kind === 'straight')!.id)).toBeNull();
  });

  it('closes a loop with two sections missing', () => {
    const all = oval();
    const cut = all.filter((_, i) => i !== 3 && i !== 4);
    const found = closing(cut, 100)!;
    expect(found).not.toBeNull();
    expect(checkLayout([...cut, ...found])).toEqual([]);
  });

  it('says what fits, and reports the lap of a finished loop', () => {
    const all = oval();
    const cut = all.slice(1);
    const end = openEnds(cut)[0];
    const on = attach({ kind: 'straight', turn: 1, rise: 0, bank: false }, end, 99);
    expect(fits([on], cut)).toBe(true);
    expect(fits([{ ...all[2], id: 98 }], cut)).toBe(false);
    const report = reportOn(all);
    expect(report.lap).toBeGreaterThan(4);
    expect(report.seconds).toBeGreaterThan(1.5);
    expect(report.difference).toBeCloseTo(0.49, 1);
    expect(reportOn(cut).problems.length).toBeGreaterThan(0);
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
