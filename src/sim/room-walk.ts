/**
 * Moving about the race room: walking with the thumbstick, and pulling
 * yourself along by the grip as in Brass Tactics (docs/moving.md).
 * Engine-free, so it can be unit tested. Room space: see play-area.ts.
 *
 * The bounds apply to the player's head, wherever it is in their play space.
 * IWSDK's locomotion collided a 0.5 m capsule at the play-space origin instead,
 * so a player standing away from the middle of their room was stopped early on
 * one side and could walk through a wall on the other.
 */

import { angleDifference } from './track.js';
import { ROOM, TABLE } from './play-area.js';

/** How close to a wall the game takes the head, m. */
export const WALL_MARGIN = 0.3;
/** How close to the table's edge the game takes the head, m. Players may lean over it themselves. */
export const TABLE_MARGIN = 0.2;
export const WALK_HALF_WIDTH = ROOM.width / 2 - WALL_MARGIN;
export const WALK_HALF_LENGTH = ROOM.length / 2 - WALL_MARGIN;
const KEEP_OUT_X = TABLE.width / 2 + TABLE_MARGIN;
const KEEP_OUT_Z = TABLE.depth / 2 + TABLE_MARGIN;
/** Thumbstick walking speed at full tilt, m/s, unless the player picks another. */
export const WALK_SPEED = 1.5;
/** Thumbstick tilt below this is ignored (stick drift). */
export const WALK_DEAD_ZONE = 0.15;

/**
 * How far a thumbstick step of `step` along one axis may move a head at `head`
 * while staying within ±`half`. It stops at the bound and never pushes a head
 * that is already outside (the player walked there in their room) further
 * out, but always lets it come back in.
 */
export function clampStep(head: number, step: number, half: number): number {
  if (step > 0) {
    return Math.max(0, Math.min(step, half - head));
  }
  if (step < 0) {
    return Math.min(0, Math.max(step, -half - head));
  }
  return 0;
}

/**
 * How much of a step (dx, dz) the game may move a head at (x, z), into `out`:
 * the room's walls and the table's edge stop it, and it slides along them.
 * A head already leaning over the table can go along the edge or back out,
 * never further in. With `tableOpen`, while a track is being built, only the
 * walls stop it.
 */
export function limitStep(x: number, z: number, dx: number, dz: number, out: [number, number], tableOpen = false): [number, number] {
  const cx = x - ROOM.x;
  const cz = z - ROOM.z;
  dx = clampStep(cx, dx, WALK_HALF_WIDTH);
  dz = clampStep(cz, dz, WALK_HALF_LENGTH);
  const insideX = KEEP_OUT_X - Math.abs(cx);
  const insideZ = KEEP_OUT_Z - Math.abs(cz);
  if (tableOpen) {
    // Nothing on the table's side to stop at.
  } else if (insideX > 0 && insideZ > 0) {
    // Leaning over the table: no further in past the nearest edge.
    if (insideX < insideZ) {
      if (dx * cx < 0) dx = 0;
    } else if (dz * cz < 0) {
      dz = 0;
    }
  } else if (insideX <= 0 && Math.abs(cz + dz) < KEEP_OUT_Z) {
    dx = stopAt(cx, dx, KEEP_OUT_X);
  } else if (insideZ <= 0 && Math.abs(cx + dx) < KEEP_OUT_X) {
    dz = stopAt(cz, dz, KEEP_OUT_Z);
  }
  out[0] = dx;
  out[1] = dz;
  return out;
}

/** Whether a head at (x, z) is where the game keeps players out of during a race: over the table, or within its margin. */
export function atTable(x: number, z: number): boolean {
  // A hair inside the edge, so a head stopped at it is not counted.
  return Math.abs(x - ROOM.x) < KEEP_OUT_X - 1e-6 && Math.abs(z - ROOM.z) < KEEP_OUT_Z - 1e-6;
}

/** A step from `at`, outside ±`edge`, that goes no further in than the edge. */
function stopAt(at: number, step: number, edge: number): number {
  if (at > 0) return Math.max(step, edge - at);
  return Math.min(step, -edge - at);
}

/** The turn that brings the line between two hands (a to b) back onto where they took hold (heldA to heldB), radians, positive left. */
export function twist(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  heldAx: number,
  heldAz: number,
  heldBx: number,
  heldBz: number,
): number {
  return angleDifference(Math.atan2(heldAx - heldBx, heldAz - heldBz), Math.atan2(ax - bx, az - bz));
}

/** Letting go with a flick glides on, slowing by this time constant, s, from no faster than this, m/s. */
const GLIDE_TIME = 0.22;
export const GLIDE_MAX = 2;

/** What is left of a glide's speed after `dt` seconds. */
export function glideLeft(dt: number): number {
  return Math.exp(-dt / GLIDE_TIME);
}

/**
 * Where the play-space origin goes when the player snap turns by `angle`
 * (radians, positive turns left) about their head, so the head stays put.
 * `out` gets [x, z].
 */
export function turnAboutHead(
  originX: number,
  originZ: number,
  headX: number,
  headZ: number,
  angle: number,
  out: [number, number],
): [number, number] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const ox = originX - headX;
  const oz = originZ - headZ;
  out[0] = headX + ox * c + oz * s;
  out[1] = headZ - ox * s + oz * c;
  return out;
}
