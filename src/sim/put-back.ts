import type { RaceMode } from './race.js';
import type { CarSize } from './slot-car.js';
import { angleDifference, createTrackPoint, TRACK_THICKNESS, type Track } from './track.js';
import { TABLE } from './play-area.js';

/**
 * Putting a car back in the slot by hand, engine-free (docs/driving.md): where
 * a held car would drop in, if it is close enough to a slot, pointing the
 * right way and no further on than where it came off.
 */

/** How near the guide pin must be to the slot sideways, m, and the car to the lane's direction, radians. */
export const SLOT_REACH = 0.03;
export const SLOT_ANGLE = Math.PI / 6;
/** How high above the track the car may be held, m, and how far it may be tipped (the least up its roof may face). */
export const SLOT_HEIGHT = 0.1;
const SLOT_UPRIGHT = 0.75;
/** A car goes back this far behind where it came off at most, m, and never ahead. */
export const RETURN_BEHIND = 0.5;

/** How long a car that goes back by itself lies off the track, s: a crash costs less when there is nobody to race. */
export function returnAfter(mode: RaceMode): number {
  return mode === 'race' ? 5 : 2;
}

/** The slot a held car would drop into. */
export interface SlotSpot {
  /** Which lane, or -1 for none. */
  lane: number;
  distance: number;
}

const point = createTrackPoint();

/**
 * The slot under a held car, into `out`; returns whether there is one. The
 * car's middle is at (x, y, z), its nose points along (fx, fz) on the ground,
 * `up` is how far its roof points up (1 upright) and `size` its body's. It came off `offAt` m
 * round the lap.
 */
export function slotUnder(
  track: Track,
  x: number,
  y: number,
  z: number,
  fx: number,
  fz: number,
  up: number,
  size: CarSize,
  offAt: number,
  out: SlotSpot,
): boolean {
  out.lane = -1;
  const base = y - size.height / 2 - TABLE.height - TRACK_THICKNESS;
  const flat = Math.sqrt(fx * fx + fz * fz);
  if (up < SLOT_UPRIGHT || flat < 0.1) return false;
  const pinX = x + (fx / flat) * size.pin;
  const pinZ = z + (fz / flat) * size.pin;
  const yaw = Math.atan2(-fx, -fz);
  let best = SLOT_REACH;
  for (let i = 0; i < track.lanes.length; i++) {
    const lane = track.lanes[i];
    for (let k = 0; k < lane.segments.length; k++) {
      const s = lane.segments[k];
      const t = track.nearestIn(s, pinX, pinZ);
      track.along(s, t, point);
      const off = Math.sqrt((point.x - pinX) ** 2 + (point.z - pinZ) ** 2);
      if (off > best || Math.abs(angleDifference(yaw, point.yaw)) > SLOT_ANGLE) continue;
      // Under a bridge or on it: the road the car is held just above.
      const height = base - point.y;
      if (height > SLOT_HEIGHT - (point.y > 0 ? 0.03 : 0) || height < -SLOT_REACH) continue;
      const ahead = track.ahead(offAt, track.progressAt(s.run, s.u0 + (t / s.length) * (s.u1 - s.u0)));
      if (ahead > SLOT_REACH || ahead < -RETURN_BEHIND) continue;
      best = off;
      out.lane = i;
      // Held a finger's width past the ring, it goes back at the ring.
      out.distance = ahead > 0 ? lane.distanceAt(offAt) : s.start + t;
    }
  }
  return out.lane >= 0;
}
