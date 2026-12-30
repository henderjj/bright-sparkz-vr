/**
 * Where the menus stand in VR (docs/start-and-menu.md#where-the-menus-stand):
 * upright in the clear air over the table, turned to the player. Engine-free.
 * Room space: see play-area.ts.
 *
 * Nothing in the room is in that air, so what looks nearer than a menu is
 * nearer. A menu a set way ahead of the head went through the table or a
 * wall and was drawn over it, which the two eyes can't make sense of.
 */

import { TABLE } from './play-area.js';

/** The widest and the tallest a menu is, m (start.uikitml's 1000 x 606 at its scale in the scene). */
export const MENU_SIZE = { width: 1.35, height: 0.82 } as const;
/** How high a menu's middle is, m: its lower edge clears the start gantry and the bridges, its top the lamps, and it is at eye level or a little below. */
export const MENU_Y = 1.38;
/** How far ahead of the player it is, as long as that is over the table, m. */
export const MENU_AHEAD = 1.25;
/** Its middle stays this far inside the table's edge in front of the player, m. */
const INSIDE = 0.5;
/** On opening it stays where it last was if that is this near the best place, m. */
const NEAR_ENOUGH = 0.3;
/** Open, it stays where it is until that is this far from the best place, m. */
const TOO_FAR = 0.9;
/** The player is round a corner of the table once they are this much further out from the next side than from this one, m. */
const CORNER = 0.15;

const HALF_W = TABLE.width / 2;
const HALF_D = TABLE.depth / 2;
/** How far along each side its middle can go with all of it over the table, m. */
const ALONG_X = HALF_W - MENU_SIZE.width / 2;
const ALONG_Z = HALF_D - MENU_SIZE.width / 2;

const clamp = (v: number, least: number, most: number) => Math.max(least, Math.min(most, v));

/** The one place the menus stand, kept from one opening to the next so they come up where they were. */
export class MenuPlace {
  x: number = TABLE.x;
  z: number = TABLE.z;
  /** The way it faces, radians about +Y (0 faces +Z, the side the player starts on). */
  yaw = 0;
  /** The side of the table the player is on: 0 where they start, then 1 to their right, 2 across it and 3 to their left; -1 before the first opening. */
  side = -1;

  /** Settle on a place for a player whose head is at (x, z), as a menu opens or while one is open. True if it moved. */
  settle(headX: number, headZ: number, opening: boolean): boolean {
    const side = this.sideOf(headX, headZ);
    let x: number;
    let z: number;
    if (side % 2 === 0) {
      const out = side === 0 ? 1 : -1;
      x = TABLE.x + clamp(headX - TABLE.x, -ALONG_X, ALONG_X);
      z = TABLE.z + out * clamp((headZ - TABLE.z) * out - MENU_AHEAD, INSIDE - HALF_D, HALF_D - INSIDE);
    } else {
      const out = side === 1 ? 1 : -1;
      x = TABLE.x + out * clamp((headX - TABLE.x) * out - MENU_AHEAD, INSIDE - HALF_W, HALF_W - INSIDE);
      z = TABLE.z + clamp(headZ - TABLE.z, -ALONG_Z, ALONG_Z);
    }
    const limit = opening ? NEAR_ENOUGH : TOO_FAR;
    if (side === this.side && (x - this.x) ** 2 + (z - this.z) ** 2 < limit * limit) return false;
    this.side = side;
    this.x = x;
    this.z = z;
    this.yaw = Math.atan2(headX - x, headZ - z);
    return true;
  }

  private sideOf(x: number, z: number): number {
    let best = this.side;
    let most = best < 0 ? -Infinity : out(best, x, z) + CORNER;
    for (let side = 0; side < 4; side++) {
      const by = out(side, x, z);
      if (by > most) {
        most = by;
        best = side;
      }
    }
    return best;
  }
}

/** How far out from a side of the table (x, z) is, m. */
function out(side: number, x: number, z: number): number {
  if (side === 0) return z - TABLE.z - HALF_D;
  if (side === 1) return x - TABLE.x - HALF_W;
  if (side === 2) return TABLE.z - z - HALF_D;
  return TABLE.x - x - HALF_W;
}
