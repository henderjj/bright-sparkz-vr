import { describe, expect, it } from 'vitest';
import {
  attach,
  chainsOf,
  checkLayout,
  closeLoop,
  decodeLayout,
  encodeLayout,
  endsOf,
  JOINT_GAP,
  layChain,
  onTable,
  openEnds,
  overlaps,
  type Part,
  type Section,
} from '../src/sim/layout.js';
import { TABLE } from '../src/sim/play-area.js';
import { angleDifference, createTrackPoint, type Path } from '../src/sim/track.js';
import { layReady, READY_TRACKS, readyTrack, trackOf } from '../src/sim/tracks.js';

const part = (kind: Part['kind'], turn: 1 | -1 = 1): Part => ({ kind, turn, rise: 0, bank: false });

/** The place `d` m along a car's way round from `path`, through whatever paths follow it. */
function follow(path: Path, d: number) {
  let p = path;
  let at = d;
  while (at > p.length && p.next) {
    at = p.next.at + at - p.length;
    p = p.next.path;
  }
  return p.at(at, createTrackPoint());
}

describe('the ready-made tracks', () => {
  it.each(READY_TRACKS.map((t, i) => [t.name, i] as const))('%s can be raced', (_name, i) => {
    const sections = layReady(i);
    expect(checkLayout(sections)).toEqual([]);
    const track = readyTrack(i);
    expect(track.gap).toBeLessThanOrEqual(JOINT_GAP);
    // Every section is driven: a crossroads twice.
    expect(new Set(track.runs.map((r) => r.section)).size).toBe(sections.length);
  });

  it.each(READY_TRACKS.map((t, i) => [t.name, i] as const))('%s runs smoothly on every path, over the joins too', (_name, i) => {
    const track = readyTrack(i);
    for (const path of track.paths) {
      let before = follow(path, 0);
      for (let d = 0.01; d < path.length + 0.3; d += 0.01) {
        const p = follow(path, d);
        const moved = Math.hypot(p.x - before.x, p.y - before.y, p.z - before.z);
        expect(moved).toBeGreaterThan(0.0085);
        expect(moved).toBeLessThan(0.0115);
        expect(Math.abs(p.y - before.y)).toBeLessThan(0.0025);
        expect(Math.abs(angleDifference(p.yaw, before.yaw))).toBeLessThan(0.07);
        expect(Math.abs(p.bank - before.bank)).toBeLessThan(0.03);
        before = p;
      }
    }
  });

  it('tells how far round the lap a car is, the same whichever lane', () => {
    for (let i = 0; i < READY_TRACKS.length; i++) {
      const track = readyTrack(i);
      for (const lane of track.lanes) {
        expect(lane.progress(0)).toBeCloseTo(0, 9);
        for (let d = 0.05; d < lane.length; d += 0.21) expect(lane.distanceAt(lane.progress(d))).toBeCloseTo(d, 6);
      }
      for (const c of track.crossings) {
        expect(c.path.progress(0)).toBeCloseTo(track.lanes[c.from].progress(c.at), 6);
        const n = c.path.next!;
        expect(Math.abs(track.ahead(c.path.progress(c.path.length), n.path.progress(n.at)))).toBeLessThan(1e-6);
      }
    }
  });

  it('evens out the lanes with a lane swap or a figure of eight', () => {
    const difference = (i: number) => Math.abs(readyTrack(i).lanes[0].length - readyTrack(i).lanes[1].length);
    expect(difference(0)).toBeCloseTo(0.49, 3);
    expect(difference(3)).toBeLessThan(0.001);
    const swapped = readyTrack(2);
    expect(swapped.lanes[0].next!.path).toBe(swapped.lanes[1]);
    expect(swapped.lanes[1].next!.path).toBe(swapped.lanes[0]);
  });

  it('carries the bridge 90 mm over the road', () => {
    const track = readyTrack(5);
    let high = 0;
    for (let d = 0; d < track.lap; d += 0.05) high = Math.max(high, track.centre.at(d, createTrackPoint()).y);
    expect(high).toBeCloseTo(0.09, 6);
  });
});

describe('a layout', () => {
  it('goes through the share code and back', () => {
    for (let i = 0; i < READY_TRACKS.length; i++) {
      const sections = layReady(i);
      const back = decodeLayout(encodeLayout(sections))!;
      expect(back.length).toBe(sections.length);
      expect(checkLayout(back)).toEqual([]);
      expect(encodeLayout(back)).toBe(encodeLayout(sections));
    }
    expect(decodeLayout('nonsense')).toBeNull();
    expect(decodeLayout('')).toBeNull();
    expect(decodeLayout('<script>')).toBeNull();
  });

  it('joins sections whichever way round they were laid', () => {
    const [a] = layChain(['start'], 12);
    const end = endsOf(a)[1];
    const b = attach(part('r2', -1), end, 2, true);
    expect(chainsOf([a, b])[0].runs.map((r) => r.section)).toEqual([1, 2]);
    // Laid backwards, its left and right swap for the driver.
    expect(chainsOf([a, b])[0].runs[1].turn).toBe(1);
    expect(openEnds([a, b]).length).toBe(2);
  });

  it('says what is wrong', () => {
    const texts = (sections: Section[]) => checkLayout(sections).map((p) => p.text);
    expect(texts([])).toContain('It needs a start gantry');
    expect(texts(layChain(['start', 'straight'], 12))).toContain('Join up the open ends');
    const oval = layReady(0);
    expect(texts([...oval, { ...oval[0], id: 99, z: TABLE.z }])).toEqual(expect.arrayContaining(['Only one start gantry']));
    expect(texts(oval.map((s) => ({ ...s, x: s.x + 1 })))).toContain('Part of it hangs off the table');
    const stub = layChain(['start', ...Array<string>(4).fill('r3:L'), 'straight', ...Array<string>(4).fill('r3:L')], 12);
    expect(texts(stub).some((t) => t.startsWith('The grid needs'))).toBe(true);
  });

  it('knows what overlaps, and lets a high enough bridge pass over', () => {
    const [a] = layChain(['straight'], 12);
    const across = { ...a, id: 2, dir: 0, x: a.x + 0.175, z: a.z + 0.175 };
    expect(overlaps([a, across]).length).toBe(1);
    expect(overlaps([a, { ...across, level: 2 }]).length).toBe(1);
    expect(overlaps([a, { ...across, level: 3 }]).length).toBe(0);
    expect(onTable(a)).toBe(true);
  });

  it('finds the pieces that close a loop', () => {
    const oval = layReady(0);
    const cut = oval.filter((s) => s.id < 13 || s.id > 14);
    const ends = openEnds(cut);
    expect(ends.length).toBe(2);
    const started = performance.now();
    const found = closeLoop(cut, ends[0], ends[1], 100)!;
    expect(performance.now() - started).toBeLessThan(1500);
    expect(checkLayout([...cut, ...found])).toEqual([]);
    expect(trackOf([...cut, ...found])).not.toBeNull();
  });
});
