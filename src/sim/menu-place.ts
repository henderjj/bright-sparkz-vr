/**
 * Where the menus stand in VR (docs/start-and-menu.md#where-the-menus-stand):
 * upright in the clear air over the table, turned to the player. Engine-free.
 * Room space: see play-area.ts.
 *
 * Nothing in the room is in that air, so what looks nearer than a menu is
 * nearer. A menu a set way ahead of the head went through the table or a
 * wall and was drawn over it, which the two eyes can't make sense of.
 *
 * A player in the middle of the table, building, has it straight ahead of
 * them as it opens, over the table or past its edge: that air is as clear.
 */

import { ROOM, TABLE } from './play-area.js';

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
/** A player this far in from every edge of the table is in it, and out again once this near one, m. */
const IN = 0.3;
const OUT = 0.15;
/** The side of a player in the table. */
export const IN_TABLE = 4;
/** Open, it stays put while a player in the table is between these from it, m. */
const TOO_NEAR = 0.6;
const TOO_FAR_IN = 2;
/** What a menu's ends keep from the walls: clear of the shelves of cups on the side ones, m. */
const WALL_X = 0.3;
const WALL_Z = 0.15;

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
  /** The side of the table the player is on: 0 where they start, then 1 to their right, 2 across it and 3 to their left; IN_TABLE; -1 before the first opening. */
  side = -1;

  /** Settle on a place for a player whose head is at (x, z), looking along `headYaw`, as a menu opens or while one is open. True if it moved. */
  settle(headX: number, headZ: number, opening: boolean, headYaw = 0): boolean {
    if (this.isIn(headX, headZ)) return this.settleIn(headX, headZ, opening, headYaw);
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

  /** As `settle`, for a player in the table. */
  private settleIn(headX: number, headZ: number, opening: boolean, headYaw: number): boolean {
    const dx = -Math.sin(headYaw);
    const dz = -Math.cos(headYaw);
    // Its ends reach out square to the way the player looks.
    const roomX = ROOM.width / 2 - WALL_X - (Math.abs(dz) * MENU_SIZE.width) / 2;
    const roomZ = ROOM.length / 2 - WALL_Z - (Math.abs(dx) * MENU_SIZE.width) / 2;
    const ahead = Math.min(MENU_AHEAD, toWall(headX - ROOM.x, dx, roomX), toWall(headZ - ROOM.z, dz, roomZ));
    const x = headX + dx * ahead;
    const z = headZ + dz * ahead;
    if (this.side >= 0) {
      const away = (headX - this.x) ** 2 + (headZ - this.z) ** 2;
      const near = (x - this.x) ** 2 + (z - this.z) ** 2 < NEAR_ENOUGH * NEAR_ENOUGH;
      // Leaning in to a menu, or looking about, doesn't move it.
      if (away > TOO_NEAR * TOO_NEAR && away < TOO_FAR_IN * TOO_FAR_IN && (near || !opening)) return false;
    }
    this.side = IN_TABLE;
    this.x = x;
    this.z = z;
    this.yaw = headYaw;
    return true;
  }

  private isIn(x: number, z: number): boolean {
    const depth = Math.min(HALF_W - Math.abs(x - TABLE.x), HALF_D - Math.abs(z - TABLE.z));
    return depth > (this.side === IN_TABLE ? OUT : IN);
  }

  private sideOf(x: number, z: number): number {
    let best = this.side === IN_TABLE ? -1 : this.side;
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

/** How far from `at` along `d` it is to ±`half`, m. */
function toWall(at: number, d: number, half: number): number {
  return Math.abs(d) < 1e-6 ? Infinity : (half - at * Math.sign(d)) / Math.abs(d);
}

/** How far out from a side of the table (x, z) is, m. */
function out(side: number, x: number, z: number): number {
  if (side === 0) return z - TABLE.z - HALF_D;
  if (side === 1) return x - TABLE.x - HALF_W;
  if (side === 2) return TABLE.z - z - HALF_D;
  return TABLE.x - x - HALF_W;
}
