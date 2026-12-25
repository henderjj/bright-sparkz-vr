import { CAR } from './slot-car.js';
import { angleDifference, createTrackPoint, type Lane, TRACK_THICKNESS, type Track } from './track.js';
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

/** The slot a held car would drop into. */
export interface SlotSpot {
  /** Which lane, or -1 for none. */
  lane: number;
  distance: number;
}

const point = createTrackPoint();

/** Where the crash ring at `distance` on `from` comes on `to`, the lane beside it. */
export function acrossTo(from: Lane, distance: number, to: Lane): number {
  if (from === to) return from.wrap(distance);
  from.at(distance, point);
  return to.nearest(point.x, point.z);
}

/**
 * The slot under a held car, into `out`; returns whether there is one. The
 * car's middle is at (x, y, z), its nose points along (fx, fz) on the ground,
 * and `up` is how far its roof points up (1 upright). It came off lane
 * `offLane` at `offDistance`.
 */
export function slotUnder(
  track: Track,
  x: number,
  y: number,
  z: number,
  fx: number,
  fz: number,
  up: number,
  offLane: number,
  offDistance: number,
  out: SlotSpot,
): boolean {
  out.lane = -1;
  const height = y - CAR.height / 2 - TABLE.height - TRACK_THICKNESS;
  const flat = Math.sqrt(fx * fx + fz * fz);
  if (up < SLOT_UPRIGHT || height > SLOT_HEIGHT || height < -SLOT_REACH || flat < 0.1) return false;
  const pinX = x + (fx / flat) * CAR.pin;
  const pinZ = z + (fz / flat) * CAR.pin;
  const yaw = Math.atan2(-fx, -fz);
  let best = SLOT_REACH;
  for (let i = 0; i < track.lanes.length; i++) {
    const lane = track.lanes[i];
    const distance = lane.nearest(pinX, pinZ);
    lane.at(distance, point);
    const off = Math.sqrt((point.x - pinX) ** 2 + (point.z - pinZ) ** 2);
    if (off > best || Math.abs(angleDifference(yaw, point.yaw)) > SLOT_ANGLE) continue;
    const ring = acrossTo(track.lanes[offLane], offDistance, lane);
    const ahead = lane.ahead(ring, distance);
    if (ahead > SLOT_REACH || ahead < -RETURN_BEHIND) continue;
    best = off;
    out.lane = i;
    // Held a finger's width past the ring, it goes back at the ring.
    out.distance = ahead > 0 ? ring : distance;
  }
  return out.lane >= 0;
}
