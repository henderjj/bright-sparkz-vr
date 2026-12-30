import { Object3D, Vector3 } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import { RACK } from '../src/scene-assets/parts-rack.scene-asset.js';
import { OPPONENT_SPOT, TABLE } from '../src/sim/play-area.js';
import { limitStep } from '../src/sim/room-walk.js';
import {
  aimOff,
  BLINK_IN,
  BLINK_OUT,
  blinkDark,
  JUMP_AIM,
  JUMP_SPOTS,
  landOn,
  SPOT_BACK,
  standingOn,
  wayOut,
} from '../src/sim/table-jump.js';

/** The spot a hand at `from` pointing at `at` picks, as JumpSystem does. */
function pick(from: [number, number, number], at: [number, number, number]): number {
  const d = new Vector3(...at).sub(new Vector3(...from)).normalize();
  const off = JUMP_SPOTS.map((s) => aimOff(s, ...from, d.x, d.y, d.z));
  const best = Math.min(...off);
  return best < JUMP_AIM ? off.indexOf(best) : -1;
}

describe('jumping round the table', () => {
  it('has spots on every side, clear of the table, the rack and the walls, each facing the table', () => {
    expect(SPOT_BACK).toBeGreaterThan(RACK.depth + 0.2);
    for (const { x, z, yaw } of JUMP_SPOTS) {
      // Free to walk either way from: not in the table's margin or past a wall's.
      const step: [number, number] = [0, 0];
      for (const [dx, dz] of [
        [0.1, 0],
        [-0.1, 0],
        [0, 0.1],
        [0, -0.1],
      ]) {
        limitStep(x, z, dx, dz, step);
        expect(step).toEqual([dx, dz]);
      }
      // A step the way it faces, as far as the edge and a little more, is over the table.
      const ahead = [x - Math.sin(yaw) * (SPOT_BACK + 0.05), z - Math.cos(yaw) * (SPOT_BACK + 0.05)];
      expect(Math.abs(ahead[0] - TABLE.x)).toBeLessThan(TABLE.width / 2);
      expect(Math.abs(ahead[1] - TABLE.z)).toBeLessThan(TABLE.depth / 2);
    }
  });

  it('leaves the far side free with the practice opponent standing there', () => {
    expect(JUMP_SPOTS.filter((s) => standingOn(s, ...OPPONENT_SPOT))).toEqual([]);
  });

  it('picks the spot pointed at, whether at its arrow, its mat or between', () => {
    JUMP_SPOTS.forEach((s, i) => {
      if (i === 0) return;
      for (const y of [0.02, 0.6, 1.1]) expect(pick([0.2, 1.1, -0.1], [s.x, y, s.z])).toBe(i);
    });
  });

  it('picks nothing pointing at the ceiling, the floor by the feet or the wall behind', () => {
    expect(pick([0, 1.2, 0.3], [0, 4, 0.2])).toBe(-1);
    expect(pick([0, 1.2, -1], [0, 1.4, 3])).toBe(0);
    expect(pick([0, 1.2, 0.3], [0, 1.4, 3])).toBe(-1);
  });

  it('puts the head on the spot facing the table, wherever it is in the play space', () => {
    const rig = new Object3D();
    const head = new Object3D();
    rig.add(head);
    head.position.set(0.7, 1.6, -0.4);
    head.rotation.y = 0.9;
    for (const spot of JUMP_SPOTS) {
      rig.position.set(0.3, 0, 0.2);
      rig.rotation.set(0, -0.5, 0);
      rig.updateMatrixWorld(true);
      const at = head.getWorldPosition(new Vector3());
      const [x, z, turn] = landOn(spot, rig.position.x, rig.position.z, at.x, at.z, 0.4, [0, 0, 0]);
      rig.position.set(x, 0, z);
      rig.rotateY(turn);
      rig.updateMatrixWorld(true);
      head.getWorldPosition(at);
      expect(at.x).toBeCloseTo(spot.x, 9);
      expect(at.z).toBeCloseTo(spot.z, 9);
      expect(at.y).toBeCloseTo(1.6, 9);
      const looks = new Vector3(0, 0, -1).transformDirection(head.matrixWorld);
      expect(looks.x).toBeCloseTo(-Math.sin(spot.yaw), 9);
      expect(looks.z).toBeCloseTo(-Math.cos(spot.yaw), 9);
    }
  });

  it('takes a player out of the table to the nearest free spot, and two at once to different ones', () => {
    expect(wayOut(0.1, TABLE.z + 0.2, null, false)).toBe(JUMP_SPOTS[0]);
    expect(wayOut(1.4, TABLE.z, null, false)).toBe(JUMP_SPOTS[2]);
    expect(wayOut(0.1, TABLE.z - 0.2, null, false)).toBe(JUMP_SPOTS[4]);
    // Someone already stands there.
    const there = { px: JUMP_SPOTS[0].x, pz: JUMP_SPOTS[0].z };
    expect(wayOut(0.1, TABLE.z + 0.2, there, false)).toBe(JUMP_SPOTS[1]);
    for (let x = -1.5; x <= 1.5; x += 0.25) {
      for (let z = -0.7; z <= 0.7; z += 0.2) {
        const host = { px: x, pz: TABLE.z + z };
        const guest = { px: x + 0.1, pz: TABLE.z + z };
        expect(wayOut(host.px, host.pz, guest, false)).not.toBe(wayOut(guest.px, guest.pz, host, true));
      }
    }
  });

  it('is fully dark when the move is made, and clear again by the end', () => {
    expect(blinkDark(0)).toBe(0);
    expect(blinkDark(BLINK_OUT)).toBe(1);
    expect(blinkDark(BLINK_OUT + BLINK_IN)).toBeCloseTo(0, 9);
  });
});
