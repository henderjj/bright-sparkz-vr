/**
 * Jumping round the table (docs/moving.md#jumping-round-the-table): the
 * preset spots, which one a hand points at, and where the play space goes so
 * that the player's head lands on it. Engine-free. Room space: see
 * play-area.ts.
 */

import { TABLE } from './play-area.js';
import { atTable, turnAboutHead } from './room-walk.js';

export interface JumpSpot {
  /** Where the head goes. */
  x: number;
  z: number;
  /** The way the player faces there, square to the table, radians about +Y (0 looks along -Z). */
  yaw: number;
}

/** How far a spot is from the table's edge, m: as far as where the player starts, clear of the parts rack. */
export const SPOT_BACK = 0.45;
/** How far the outer spots on the long sides are from their middle, m. */
const SPOT_ALONG = 1;

const nearZ = TABLE.z + TABLE.depth / 2 + SPOT_BACK;
const farZ = TABLE.z - TABLE.depth / 2 - SPOT_BACK;
const endX = TABLE.width / 2 + SPOT_BACK;

/** Three along each long side and one at each end, going round the table. The first is where the player starts. */
export const JUMP_SPOTS: readonly JumpSpot[] = [
  { x: TABLE.x, z: nearZ, yaw: 0 },
  { x: TABLE.x + SPOT_ALONG, z: nearZ, yaw: 0 },
  { x: TABLE.x + endX, z: TABLE.z, yaw: Math.PI / 2 },
  { x: TABLE.x + SPOT_ALONG, z: farZ, yaw: Math.PI },
  { x: TABLE.x, z: farZ, yaw: Math.PI },
  { x: TABLE.x - SPOT_ALONG, z: farZ, yaw: Math.PI },
  { x: TABLE.x - endX, z: TABLE.z, yaw: -Math.PI / 2 },
  { x: TABLE.x - SPOT_ALONG, z: nearZ, yaw: 0 },
];

/** A spot this near the player is where they already are, and one this near the opponent is taken, m. */
export const SPOT_TAKEN = 0.45;
/** Pointing further than this from every spot picks none, radians. */
export const JUMP_AIM = Math.PI / 7;
/** How high a spot's pin stands: pointing anywhere from the floor to its top is pointing at it, m. */
export const PIN_HEIGHT = 1.2;

/** Whether a head at (x, z) is on the spot. */
export function standingOn(spot: JumpSpot, x: number, z: number): boolean {
  return (spot.x - x) ** 2 + (spot.z - z) ** 2 < SPOT_TAKEN * SPOT_TAKEN;
}

/**
 * The spot that a player over the table at (x, z) is taken to when building
 * ends: the nearest that is free. `other` is the opponent's head, if there is
 * one. When both come out at once each page moves its own player, so the one
 * who `givesWay` leaves the other the spot nearest to them.
 */
export function wayOut(x: number, z: number, other: { px: number; pz: number } | null, givesWay: boolean): JumpSpot {
  const theirs = other && givesWay && atTable(other.px, other.pz) ? nearestSpot(other.px, other.pz, null, null) : null;
  return nearestSpot(x, z, other, theirs);
}

function nearestSpot(x: number, z: number, other: { px: number; pz: number } | null, not: JumpSpot | null): JumpSpot {
  let best = JUMP_SPOTS[0];
  let least = Infinity;
  for (const spot of JUMP_SPOTS) {
    if (spot === not || (other && standingOn(spot, other.px, other.pz))) continue;
    const away = (spot.x - x) ** 2 + (spot.z - z) ** 2;
    if (away >= least) continue;
    least = away;
    best = spot;
  }
  return best;
}

/** The angle between a ray from (x, y, z) along the unit vector (dx, dy, dz) and the nearest part of a spot's pin, radians. */
export function aimOff(spot: JumpSpot, x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
  const tx = spot.x - x;
  const tz = spot.z - z;
  const away = Math.sqrt(tx * tx + tz * tz);
  const flat = Math.max(1e-6, Math.sqrt(dx * dx + dz * dz));
  // How high the ray is when it has gone as far as the pin.
  const ty = Math.max(0, Math.min(PIN_HEIGHT, y + (dy / flat) * away)) - y;
  const length = Math.sqrt(tx * tx + ty * ty + tz * tz);
  if (length < 1e-6) return 0;
  return Math.acos(Math.max(-1, Math.min(1, (tx * dx + ty * dy + tz * dz) / length)));
}

/**
 * The play space's place and turn once a head at (headX, headZ), looking
 * along `headYaw`, is on the spot facing the table. `out` gets [x, z, turn],
 * the turn to be added to the play space's own.
 */
export function landOn(
  spot: JumpSpot,
  originX: number,
  originZ: number,
  headX: number,
  headZ: number,
  headYaw: number,
  out: [number, number, number],
): [number, number, number] {
  const turn = spot.yaw - headYaw;
  const turned: [number, number] = [0, 0];
  turnAboutHead(originX, originZ, headX, headZ, turn, turned);
  out[0] = turned[0] + spot.x - headX;
  out[1] = turned[1] + spot.z - headZ;
  out[2] = turn;
  return out;
}

/** The blink a jump is made in: to black, then back, s. */
export const BLINK_OUT = 0.08;
export const BLINK_IN = 0.16;

/** How dark the view is `t` seconds into a blink, 0 to 1. The jump is made at BLINK_OUT, in the dark. */
export function blinkDark(t: number): number {
  if (t < BLINK_OUT) return Math.max(0, t / BLINK_OUT);
  return Math.max(0, 1 - (t - BLINK_OUT) / BLINK_IN);
}
