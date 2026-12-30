import { describe, expect, it } from 'vitest';
import { Object3D, Vector3 } from '@iwsdk/core';
import { OPPONENT_SPOT, ROOM, TABLE } from '../src/sim/play-area.js';
import {
  atTable,
  clampStep,
  glideLeft,
  limitStep,
  TABLE_MARGIN,
  turnAboutHead,
  twist,
  WALK_HALF_LENGTH,
  WALK_HALF_WIDTH,
  WALK_SPEED,
} from '../src/sim/room-walk.js';

/** Move a head from (x, z) by (dx, dz) a second for `seconds`, as the game would. */
function go(x: number, z: number, dx: number, dz: number, seconds: number): [number, number] {
  const step: [number, number] = [0, 0];
  for (let t = 0; t < seconds; t += 1 / 90) {
    limitStep(x, z, dx / 90, dz / 90, step);
    x += step[0];
    z += step[1];
  }
  return [x, z];
}

const EDGE_Z = TABLE.z + TABLE.depth / 2 + TABLE_MARGIN;

describe('moving about the room', () => {
  it('stops at the table and slides along its edge', () => {
    const [x, z] = go(0, 0, 0.5, -WALK_SPEED, 1);
    expect(z).toBeCloseTo(EDGE_Z, 6);
    expect(x).toBeCloseTo(0.5, 1);
  });

  it('gets all the way round the table to the opponent and stops at the walls', () => {
    let [x, z] = go(0, 0, WALK_SPEED, 0, 3);
    expect(x).toBeCloseTo(WALK_HALF_WIDTH, 6);
    [x, z] = go(x, z, 0, -WALK_SPEED, 5);
    expect(z).toBeCloseTo(ROOM.z - WALK_HALF_LENGTH, 6);
    [x, z] = go(x, z, -WALK_SPEED, 0, 1.5);
    expect(x).toBeLessThan(OPPONENT_SPOT[0] + 0.2);
    [x, z] = go(x, z, 0, WALK_SPEED, 3);
    expect(z).toBeCloseTo(TABLE.z - TABLE.depth / 2 - TABLE_MARGIN, 6);
  });

  it('lets a player leaning over the table go along it or back out, but no further in', () => {
    const lean = EDGE_Z - 0.3;
    expect(go(0, lean, 0, -1, 1)[1]).toBeCloseTo(lean, 9);
    expect(go(0, lean, 0.5, 0, 1)[0]).toBeCloseTo(0.5, 1);
    expect(go(0, lean, 0, 1, 0.2)[1]).toBeGreaterThan(lean + 0.15);
  });

  it('lets a player through the table while it is being built on, but not through the walls', () => {
    const step: [number, number] = [0, 0];
    expect(limitStep(0, EDGE_Z, 0, -0.1, step, true)).toEqual([0, -0.1]);
    expect(limitStep(0, TABLE.z, 0.1, -0.1, step, true)).toEqual([0.1, -0.1]);
    expect(limitStep(WALK_HALF_WIDTH, TABLE.z, 0.1, 0, step, true)).toEqual([0, 0]);
    // Closed again with them still in it, they can only come out.
    expect(limitStep(0, TABLE.z + 0.1, 0, -0.1, step)).toEqual([0, 0]);
    expect(limitStep(0, TABLE.z + 0.1, 0, 0.1, step)).toEqual([0, 0.1]);
  });

  it('counts a head as at the table only past the edge it is stopped at', () => {
    expect(atTable(0, TABLE.z)).toBe(true);
    expect(atTable(0, EDGE_Z - 0.01)).toBe(true);
    expect(atTable(...go(0, 0, 0, -WALK_SPEED, 1))).toBe(false);
    expect(atTable(0, 0)).toBe(false);
  });

  it('leaves both starting spots clear of the table', () => {
    for (const [x, z] of [[0, 0], OPPONENT_SPOT]) {
      expect(Math.abs(z - TABLE.z) - TABLE.depth / 2).toBeGreaterThan(TABLE_MARGIN);
      expect(Math.abs(x)).toBeLessThan(WALK_HALF_WIDTH);
    }
  });

  it('stops at the bound and slides along it', () => {
    const near = WALK_HALF_WIDTH - 0.1;
    expect(clampStep(near, 0.2, WALK_HALF_WIDTH)).toBeCloseTo(WALK_HALF_WIDTH - near, 9);
    expect(clampStep(-near, -0.2, WALK_HALF_WIDTH)).toBeCloseTo(-WALK_HALF_WIDTH + near, 9);
    expect(clampStep(0, 0.1, WALK_HALF_WIDTH)).toBe(0.1);
    expect(clampStep(0, 0, WALK_HALF_WIDTH)).toBe(0);
  });

  it('never pushes a head that walked outside in the room, but lets it back in', () => {
    const outside = WALK_HALF_LENGTH + 0.2;
    expect(clampStep(outside, 0.05, WALK_HALF_LENGTH)).toBe(0);
    expect(clampStep(outside, -0.05, WALK_HALF_LENGTH)).toBe(-0.05);
    expect(clampStep(-outside, -0.05, WALK_HALF_LENGTH)).toBe(0);
    expect(clampStep(-outside, 0.05, WALK_HALF_LENGTH)).toBe(0.05);
  });
});

describe('snap turn about the head', () => {
  it('keeps the head where it was', () => {
    for (const angle of [Math.PI / 4, -Math.PI / 4, Math.PI]) {
      const rig = new Object3D();
      rig.position.set(0.2, 0, -0.3);
      rig.rotation.y = 0.7;
      const head = new Object3D();
      head.position.set(0.4, 1.6, -0.8); // standing away from the room's middle
      rig.add(head);
      rig.updateMatrixWorld(true);
      const before = head.getWorldPosition(new Vector3());

      const out: [number, number] = [0, 0];
      turnAboutHead(rig.position.x, rig.position.z, before.x, before.z, angle, out);
      rig.rotateY(angle);
      rig.position.x = out[0];
      rig.position.z = out[1];
      rig.updateMatrixWorld(true);
      const after = head.getWorldPosition(new Vector3());

      expect(after.x).toBeCloseTo(before.x, 9);
      expect(after.z).toBeCloseTo(before.z, 9);
      expect(rig.rotation.y).not.toBeCloseTo(0.7, 3);
    }
  });
});

describe('pulling with both hands', () => {
  it('turns the player so the hands come back to where they took hold', () => {
    // The hands have turned 0.3 to the left of where they took hold: the player turns right.
    const c = Math.cos(0.3);
    const s = Math.sin(0.3);
    // (-0.3, 0) and (0.3, 0) turned by 0.3 about the middle.
    const angle = twist(-0.3 * c, 0.3 * s, 0.3 * c, -0.3 * s, -0.3, 0, 0.3, 0);
    expect(angle).toBeCloseTo(-0.3, 9);
    const out: [number, number] = [0, 0];
    turnAboutHead(-0.3 * c, 0.3 * s, 0, 0, angle, out);
    expect(out[0]).toBeCloseTo(-0.3, 9);
    expect(out[1]).toBeCloseTo(0, 9);
  });

  it('glides to a stop at the same pace whatever the frame rate', () => {
    expect(glideLeft(0.05) ** 2).toBeCloseTo(glideLeft(0.1), 9);
    expect(glideLeft(1)).toBeLessThan(0.02);
  });
});
