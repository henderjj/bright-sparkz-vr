import { describe, expect, it } from 'vitest';
import { GANTRY_TOP } from '../src/scene-assets/track.scene-asset.js';
import { MENU_AHEAD, MENU_SIZE, MENU_Y, IN_TABLE, MenuPlace } from '../src/sim/menu-place.js';
import { ROOM, TABLE } from '../src/sim/play-area.js';
import { JUMP_SPOTS } from '../src/sim/table-jump.js';

/** Where the lamps' rims hang (race-room.scene-asset.ts), m. */
const LAMPS = 2.2;

/** Everywhere a head can be: round the table, 20 cm from it and 30 cm from the walls. */
function* heads(): Generator<[number, number]> {
  for (let x = ROOM.x - ROOM.width / 2 + 0.3; x <= ROOM.x + ROOM.width / 2 - 0.3; x += 0.1) {
    for (let z = ROOM.z - ROOM.length / 2 + 0.3; z <= ROOM.z + ROOM.length / 2 - 0.3; z += 0.1) {
      if (Math.abs(x - TABLE.x) > TABLE.width / 2 + 0.2 || Math.abs(z - TABLE.z) > TABLE.depth / 2 + 0.2) yield [x, z];
    }
  }
}

describe('where the menus stand', () => {
  it('clears what is on the table and hangs over it', () => {
    expect(MENU_Y - MENU_SIZE.height / 2).toBeGreaterThan(TABLE.height + GANTRY_TOP + 0.02);
    expect(MENU_Y + MENU_SIZE.height / 2).toBeLessThan(LAMPS - 0.2);
  });

  it('is over the table, in front of the player and turned to them, from anywhere in the room', () => {
    for (const [x, z] of heads()) {
      const place = new MenuPlace();
      place.settle(x, z, true);
      // All of it over the table, or no further out than its edge by a hand's width where it is turned to someone at a corner.
      for (const end of [-1, 1]) {
        const ex = place.x + (end * Math.cos(place.yaw) * MENU_SIZE.width) / 2;
        const ez = place.z - (end * Math.sin(place.yaw) * MENU_SIZE.width) / 2;
        expect(Math.abs(ex - TABLE.x)).toBeLessThan(TABLE.width / 2 + 0.1);
        expect(Math.abs(ez - TABLE.z)).toBeLessThan(TABLE.depth / 2 + 0.1);
      }
      const away = Math.hypot(x - place.x, z - place.z);
      expect(away).toBeGreaterThan(0.95);
      expect(away).toBeLessThan(2.7);
      expect(Math.sin(place.yaw) * (x - place.x) + Math.cos(place.yaw) * (z - place.z)).toBeCloseTo(away, 6);
    }
  });

  it('is as far away from each jump spot, straight ahead', () => {
    for (const spot of JUMP_SPOTS) {
      const place = new MenuPlace();
      place.settle(spot.x, spot.z, true);
      expect(Math.hypot(spot.x - place.x, spot.z - place.z)).toBeCloseTo(MENU_AHEAD, 1);
      expect(Math.cos(place.yaw - spot.yaw)).toBeGreaterThan(0.99);
    }
  });

  it('is ahead of a player in the table whichever way they look, clear of the walls and their shelves', () => {
    for (let x = -1.25; x <= 1.25; x += 0.25) {
      for (let z = TABLE.z - 0.45; z <= TABLE.z + 0.45; z += 0.15) {
        for (let yaw = -Math.PI; yaw < Math.PI; yaw += Math.PI / 12) {
          const place = new MenuPlace();
          place.settle(x, z, true, yaw);
          expect(place.side).toBe(IN_TABLE);
          const away = Math.hypot(place.x - x, place.z - z);
          expect(away).toBeGreaterThan(0.95);
          expect(away).toBeLessThan(MENU_AHEAD + 0.01);
          expect((-Math.sin(yaw) * (place.x - x) - Math.cos(yaw) * (place.z - z)) / away).toBeCloseTo(1, 6);
          for (const end of [-1, 1]) {
            const ex = place.x + (end * Math.cos(place.yaw) * MENU_SIZE.width) / 2;
            const ez = place.z - (end * Math.sin(place.yaw) * MENU_SIZE.width) / 2;
            expect(Math.abs(ex - ROOM.x)).toBeLessThan(ROOM.width / 2 - 0.25);
            expect(Math.abs(ez - ROOM.z)).toBeLessThan(ROOM.length / 2 - 0.1);
          }
        }
      }
    }
  });

  it('stays put as a player in the table looks about or leans in, and is on their side once they are out', () => {
    const place = new MenuPlace();
    place.settle(0, TABLE.z, true, 0);
    expect(place.settle(0, TABLE.z, false, 2)).toBe(false);
    expect(place.settle(0, TABLE.z - 0.4, false, 0)).toBe(false);
    expect(place.settle(0, TABLE.z, true, 0.1)).toBe(false);
    // Opened again facing the other way, it is there.
    expect(place.settle(0, TABLE.z, true, Math.PI)).toBe(true);
    expect(place.z).toBeGreaterThan(TABLE.z + 1);
    expect(place.settle(JUMP_SPOTS[0].x, JUMP_SPOTS[0].z, false, 0)).toBe(true);
    expect(place.side).toBe(0);
    expect(place.z).toBeCloseTo(TABLE.z, 1);
  });

  it('comes up where it was, and stays put while it is open', () => {
    const place = new MenuPlace();
    expect(place.settle(0, 0, true)).toBe(true);
    const { x, z, yaw } = place;
    // A lean or a shuffle between openings doesn't move it, nor does walking about on the same side with it open.
    expect(place.settle(0.2, -0.15, true)).toBe(false);
    expect(place.settle(0.8, 0.2, false)).toBe(false);
    expect([place.x, place.z, place.yaw]).toEqual([x, z, yaw]);
    // Opened again from further along, it is in front of them there.
    expect(place.settle(0.8, 0, true)).toBe(true);
    expect(place.x).toBeGreaterThan(x + 0.3);
  });

  it('turns to a player who goes round to another side, without dithering at the corner', () => {
    const place = new MenuPlace();
    place.settle(1.9, -0.1, true);
    const first = place.side;
    let moves = 0;
    for (let i = 0; i < 20; i++) if (place.settle(1.9 + (i % 2) * 0.1, -0.1 - (i % 2) * 0.05, false)) moves++;
    expect(moves).toBe(0);
    expect(place.side).toBe(first);
    expect(place.settle(0, TABLE.z - 1.25, false)).toBe(true);
    expect(place.side).toBe(2);
    expect(Math.abs(place.yaw)).toBeCloseTo(Math.PI, 3);
  });
});
