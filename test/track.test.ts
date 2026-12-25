import { describe, expect, it } from 'vitest';
import { TABLE } from '../src/sim/play-area.js';
import { angleDifference, createOval, createTrackPoint, SLOT_SPACING, TRACK_WIDTH } from '../src/sim/track.js';

const oval = createOval(TABLE.x, TABLE.z);

describe('the oval', () => {
  it('closes, and turns once round to the left', () => {
    expect(oval.gap).toBeLessThan(1e-9);
    const turned = oval.pieces.reduce((sum, p) => sum + (p.kind === 'curve' ? p.angle : 0), 0);
    expect(turned).toBeCloseTo(2 * Math.PI, 9);
  });

  it('makes the outer lane 490 mm longer than the inner, as any simple loop does', () => {
    expect(oval.lanes[0].length - oval.lanes[1].length).toBeCloseTo(0.49, 3);
  });

  it('fits on the table with room to slide off', () => {
    const p = createTrackPoint();
    for (let d = 0; d < oval.centre.length; d += 0.02) {
      oval.centre.at(d, p);
      expect(Math.abs(p.x - TABLE.x) + TRACK_WIDTH / 2).toBeLessThan(TABLE.width / 2 - 0.2);
      expect(Math.abs(p.z - TABLE.z) + TRACK_WIDTH / 2).toBeLessThan(TABLE.depth / 2 - 0.2);
    }
  });

  it('runs smoothly: no jump in place or heading, the slots side by side', () => {
    const p = createTrackPoint();
    const q = createTrackPoint();
    for (const lane of oval.lanes) {
      for (let d = 0; d < lane.length; d += 0.01) {
        lane.at(d, p);
        lane.at(d + 0.01, q);
        expect(Math.hypot(q.x - p.x, q.z - p.z)).toBeCloseTo(0.01, 4);
        expect(Math.abs(angleDifference(q.yaw, p.yaw))).toBeLessThan(0.04);
      }
    }
    oval.lanes[0].at(0.5, p);
    oval.lanes[1].at(0.5, q);
    expect(Math.hypot(q.x - p.x, q.z - p.z)).toBeCloseTo(SLOT_SPACING, 9);
  });

  it('finds the nearest place on a lane to a point beside it', () => {
    const p = createTrackPoint();
    for (const lane of oval.lanes) {
      for (let d = 0.003; d < lane.length; d += 0.037) {
        lane.at(d, p);
        // 2 cm to the left.
        const x = p.x - Math.cos(p.yaw) * 0.02;
        const z = p.z + Math.sin(p.yaw) * 0.02;
        expect(Math.abs(lane.ahead(d, lane.nearest(x, z)))).toBeLessThan(1e-6);
      }
    }
  });

  it('measures ahead and behind across the join', () => {
    const lane = oval.lanes[0];
    expect(lane.ahead(lane.length - 0.1, 0.1)).toBeCloseTo(0.2, 9);
    expect(lane.ahead(0.1, lane.length - 0.1)).toBeCloseTo(-0.2, 9);
  });
});
