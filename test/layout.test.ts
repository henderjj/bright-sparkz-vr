import { describe, expect, it } from 'vitest';
import {
  attach,
  chainsOf,
  checkLayout,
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
import { angleDifference, createTrackPoint, type Path, STEEP_RISE, Track, TRACK_WIDTH } from '../src/sim/track.js';
import { layReady, READY_TRACKS, readyTrack } from '../src/sim/tracks.js';

const part = (kind: Part['kind'], turn: 1 | -1 = 1): Part => ({ kind, turn, rise: 0, bank: 0 });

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

  it('keeps a steep bend steep in the share code, which an older page reads as 10 degrees', () => {
    const sections = layChain(['r2:L', 'r2:Lb', 'r3half:RB'], 12);
    const code = encodeLayout(sections);
    expect(decodeLayout(code)!.map((s) => s.bank)).toEqual([0, 1, 2]);
    // The bit the old page read.
    const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    expect([0, 1, 2].map((i) => (bytes[1 + i * 7 + 1] & 2) !== 0)).toEqual([false, true, true]);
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

  it('lets no bridge over a steep bend, but takes a steep bend on a bridge', () => {
    const [bend] = layChain(['r3:LB'], 12);
    const over = { ...layChain(['straight'], 0)[0], id: 2, level: 3 };
    expect(overlaps([bend, over])).toHaveLength(1);
    expect(overlaps([{ ...bend, bank: 1 as const }, over])).toHaveLength(0);
    expect(
      overlaps([
        { ...bend, level: 3 },
        { ...over, level: 0 },
      ]),
    ).toHaveLength(0);
  });

  it('banks a bend steeply, evenly and no more sharply however short it is', () => {
    const lean = (...words: string[]) => {
      const track = new Track(chainsOf(layChain(words, 0))[0].runs, false);
      let most = 0;
      for (let d = 0; d < track.lap; d += 0.005) most = Math.max(most, track.centre.at(d, createTrackPoint()).bank);
      return (most * 180) / Math.PI;
    };
    expect(lean('r3:LB', 'r3:LB', 'r3:LB', 'r3:LB')).toBeCloseTo(30, 3);
    expect(lean('r3:LB', 'r3:LB')).toBeCloseTo(30, 1);
    expect(lean('r3:LB')).toBeCloseTo(15, 1);
    expect(lean('r3:LB')).toBeGreaterThan(lean('r3:Lb'));
    expect(lean('r3half:LB')).toBeGreaterThan(lean('r3half:Lb'));
  });

  it('knows how high a steep bend stands, and where a beam meets it', () => {
    const track = new Track(chainsOf(layChain(['r3:LB', 'r3:LB', 'r3:LB', 'r3:LB'], 0))[0].runs, false);
    const p = track.centre.at(track.lap / 2, createTrackPoint());
    const segment = track.centre.segments[1];
    // From the middle towards the outside, level.
    const out = { x: Math.cos(p.yaw), z: -Math.sin(p.yaw) };
    expect(p.y).toBeCloseTo(STEEP_RISE / 2, 6);
    const edge = (TRACK_WIDTH / 2) * Math.cos(p.bank) - 1e-4;
    expect(track.surfaceAt(segment, p.x + out.x * edge, p.z + out.z * edge)).toBeCloseTo(STEEP_RISE, 3);
    expect(track.surfaceAt(segment, p.x - out.x * edge, p.z - out.z * edge)).toBeCloseTo(0, 3);
    expect(track.surfaceAt(segment, p.x + out.x * 0.08, p.z + out.z * 0.08)).toBeNaN();
    // Pointed at from inside the bend, 1 m off and 0.4 m up.
    const from = { x: p.x - out.x, y: p.y + 0.4, z: p.z - out.z };
    const far = Math.sqrt(1 + 0.4 ** 2);
    expect(Math.abs(track.meetsSteep(from.x, from.y, from.z, out.x / far, -0.4 / far, out.z / far) - far)).toBeLessThan(0.002);
    expect(track.meetsSteep(from.x, from.y, from.z, -out.x / far, -0.4 / far, -out.z / far)).toBe(Infinity);
  });

  it('knows what overlaps, and lets a high enough bridge pass over', () => {
    const [a] = layChain(['straight'], 12);
    const across = { ...a, id: 2, dir: 0, x: a.x + 0.175, z: a.z + 0.175 };
    expect(overlaps([a, across]).length).toBe(1);
    expect(overlaps([a, { ...across, level: 2 }]).length).toBe(1);
    expect(overlaps([a, { ...across, level: 3 }]).length).toBe(0);
    expect(onTable(a)).toBe(true);
  });
});
