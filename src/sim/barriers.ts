import type { SectionKind } from './layout.js';
import type { CarSize } from './slot-car.js';
import { createTrackPoint, type Path, type Track, TRACK_WIDTH } from './track.js';

/**
 * Crash barriers clipped to the edges of the road, engine-free
 * (docs/barriers.md): which edges of a section have one, and how far a car
 * still in its slot can swing its tail before a barrier stops it.
 */

/** Which edges of a section have a barrier, seen along the way it runs: a sum of these. */
export const LEFT = 1;
export const RIGHT = 2;
export type Edge = typeof LEFT | typeof RIGHT;

/**
 * A barrier, m: how far its inner face stands from the middle of the road
 * (just off its edge, so a car on a plain straight clears it by 9 mm), its
 * thickness, its top and the foot of its rail above the road, and how far down
 * the road's side its posts go.
 */
export const BARRIER = { inner: TRACK_WIDTH / 2 + 0.001, thickness: 0.0035, height: 0.022, foot: 0.006, skirt: 0.006 } as const;

/** Any section but a crossroads, whose other road would run into it. */
export function canFence(kind: SectionKind): boolean {
  return kind !== 'cross';
}

/** The same barriers, seen the other way along the road. */
export function otherWay(barriers: number): number {
  return ((barriers & LEFT) << 1) | ((barriers & RIGHT) >> 1);
}

/** Along the car behind its guide pin, the share of the way to its tail where it might touch: its side as well as its corner. */
const TOUCHES = [0.25, 0.5, 0.75, 1] as const;
/** The widest a barrier ever has to push a tail, radians, found to within a thousandth of this. */
const WIDEST = 1.6;

const pin = createTrackPoint();
const road = createTrackPoint();

/** How far a car whose body lies at `angle` to its slot reaches past the inner face of the barriers on `side`, m; negative if it is clear. */
function past(track: Track, progress: number, angle: number, side: Edge, size: CarSize): number {
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const sign = side === LEFT ? 1 : -1;
  const lean = Math.cos(pin.bank);
  const sinYaw = Math.sin(pin.yaw);
  const cosYaw = Math.cos(pin.yaw);
  const half = (sign * size.width) / 2;
  let most = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < TOUCHES.length; i++) {
    const back = TOUCHES[i] * (size.length / 2 + size.pin);
    const at = track.closed ? track.wrapLap(progress - back) : Math.max(0, progress - back);
    const segment = track.centre.segments[track.centre.runAt(at)];
    if (!((track.runs[segment.run].barriers ?? 0) & side)) continue;
    // The body turns on the road's own slope, so from above a leaning road brings its sides nearer.
    const behind = cos * back + sin * half;
    const across = (cos * half - sin * back) * lean;
    const x = pin.x + sinYaw * behind - cosYaw * across;
    const z = pin.z + cosYaw * behind + sinYaw * across;
    track.along(segment, track.nearestIn(segment, x, z), road);
    const left = -Math.cos(road.yaw) * (x - road.x) + Math.sin(road.yaw) * (z - road.z);
    most = Math.max(most, (sign * left) / Math.cos(road.bank) - BARRIER.inner);
  }
  return most;
}

/**
 * The angle to its slot a car's body can really lie at, where its tail would
 * swing to `angle`: up against the barrier, if there is one in the way.
 */
export function heldAngle(path: Path, distance: number, angle: number, size: CarSize): number {
  const { track } = path;
  if (!track.fenced) return angle;
  path.at(distance, pin);
  const progress = path.progress(distance);
  let held = angle;
  // A tail swings right as the angle grows.
  for (const side of [RIGHT, LEFT] as const) {
    if (past(track, progress, held, side, size) <= 0) continue;
    const inward = side === RIGHT ? -1 : 1;
    let clear = WIDEST;
    let through = 0;
    for (let i = 0; i < 10; i++) {
      const middle = (clear + through) / 2;
      if (past(track, progress, held + inward * middle, side, size) > 0) through = middle;
      else clear = middle;
    }
    held += inward * clear;
  }
  return held;
}
