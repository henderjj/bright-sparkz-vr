import { chainsOf, LEVEL, type Section, type SectionKind, SECTIONS } from './layout.js';
import { LEFT, RIGHT } from './barriers.js';
import { type Bank, type Run, SLOT_SPACING, SQUEEZE_SPACING, TRACK_WIDTH } from './track.js';

/**
 * A track as a plan drawing seen from above, engine-free: the lines to draw,
 * in room space (docs/saved-tracks.md). src/track-picture.ts draws it.
 */

export type Line = readonly (readonly [x: number, z: number])[];

export interface Road {
  kind: SectionKind;
  /** The middle of the road, end to end. */
  middle: Line;
  /** The slots, following every weave and lane change. */
  slots: readonly Line[];
  /** Twice its middle height in levels: roads are drawn lowest first, so a bridge covers what it crosses. */
  height: number;
  bank: Bank;
  /** Along the edges that have a barrier. */
  barriers: readonly Line[];
}

export interface TrackPicture {
  roads: readonly Road[];
  /** The start line's middle and the way the cars go from it (room yaw), or null without a gantry. */
  start: { x: number; z: number; yaw: number } | null;
  /** What the road covers. */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const HALF = SLOT_SPACING / 2;
/** Points along a weave or a bend. */
const STEPS = 8;

const smooth = (t: number) => t * t * (3 - 2 * t);
/** How far left of the middle each slot runs, from 0 to 1 along the section. */
type Offset = (t: number) => number;
const across =
  (from: number): Offset =>
  (t) =>
    from * (1 - 2 * smooth(t));

function slotsOf(run: Run): Offset[] {
  const plain: Offset[] = [() => -HALF, () => HALF];
  if (run.kind === 'swap') return [across(-HALF), across(HALF)];
  if (run.kind === 'change') return [...plain, across(-HALF), across(HALF)];
  // The curved one goes from the outer lane to the inner only.
  if (run.kind === 'changeCurve') return [...plain, across(run.turn > 0 ? -HALF : HALF)];
  if (run.kind === 'squeeze') {
    const pinch: Offset = (t) => HALF + (SQUEEZE_SPACING / 2 - HALF) * smooth(1 - Math.abs(2 * t - 1));
    return [(t) => -pinch(t), pinch];
  }
  return plain;
}

/** The point `t` (0 to 1) along a section and `d` m left of its middle. */
function pointOn(run: Run, t: number, d: number): [number, number] {
  let { x, z, yaw } = run;
  if (run.angle) {
    const end = yaw + run.turn * run.angle * t;
    x += run.turn * run.radius * (Math.cos(end) - Math.cos(yaw));
    z -= run.turn * run.radius * (Math.sin(end) - Math.sin(yaw));
    yaw = end;
  } else {
    x -= Math.sin(yaw) * run.length * t;
    z -= Math.cos(yaw) * run.length * t;
  }
  return [x - Math.cos(yaw) * d, z + Math.sin(yaw) * d];
}

function line(run: Run, offset: Offset, steps: number): Line {
  return Array.from({ length: steps + 1 }, (_, i) => pointOn(run, i / steps, offset(i / steps)));
}

/** The plan of a layout, finished or not. */
export function pictureOf(sections: readonly Section[]): TrackPicture {
  const roads: Road[] = [];
  const picture: TrackPicture = { roads, start: null, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const chain of chainsOf(sections)) {
    for (const run of chain.runs) {
      const middle = line(run, () => 0, run.angle ? STEPS : 1);
      const straight = SECTIONS[run.kind].sweep === 0 && !['swap', 'change', 'squeeze'].includes(run.kind);
      roads.push({
        kind: run.kind,
        middle,
        slots: slotsOf(run).map((offset) => line(run, offset, straight ? 1 : STEPS)),
        height: Math.round((run.from + run.to) / LEVEL),
        bank: run.bank,
        barriers: [LEFT, RIGHT]
          .filter((edge) => (run.barriers ?? 0) & edge)
          .map((edge) => line(run, () => ((edge === LEFT ? 1 : -1) * TRACK_WIDTH) / 2, run.angle ? STEPS : 1)),
      });
      if (run.kind === 'start' && !picture.start) {
        const [x, z] = pointOn(run, 0.5, 0);
        picture.start = { x, z, yaw: run.yaw };
      }
      for (const side of [-TRACK_WIDTH / 2, TRACK_WIDTH / 2]) {
        for (const [x, z] of line(run, () => side, run.angle ? STEPS : 1)) {
          picture.minX = Math.min(picture.minX, x);
          picture.maxX = Math.max(picture.maxX, x);
          picture.minZ = Math.min(picture.minZ, z);
          picture.maxZ = Math.max(picture.maxZ, z);
        }
      }
    }
  }
  roads.sort((a, b) => a.height - b.height);
  return picture;
}
