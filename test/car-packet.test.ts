import { describe, expect, it } from 'vitest';
import { CAR_PACKET_BYTES, CarPlaceCode, createCarState, decodeCar, encodeCar } from '../src/net/pose-codec.js';

describe('car packets', () => {
  const buffer = new ArrayBuffer(CAR_PACKET_BYTES);

  it('carry a car in the slot', () => {
    const sent = createCarState();
    Object.assign(sent, { id: 2, epoch: 200, place: CarPlaceCode.Slot, change: true, magnet: 2, timeMs: 123456, path: 3 });
    Object.assign(sent, { distance: 4.321, crashes: 7, course: 90, speed: 3.25, angle: -0.3, turning: 5.5, throttle: 1 });
    const n = encodeCar(buffer, sent);
    const got = createCarState();
    expect(decodeCar(new DataView(buffer, 0, n), got)).toBe(true);
    expect(got).toMatchObject({ id: 2, epoch: 200, place: CarPlaceCode.Slot, change: true, magnet: 2, timeMs: 123456, path: 3 });
    expect(got).toMatchObject({ crashes: 7, course: 90, throttle: 1 });
    expect(got.distance).toBeCloseTo(4.321, 5);
    expect(got.speed).toBeCloseTo(3.25, 3);
    expect(got.angle).toBeCloseTo(-0.3, 3);
    expect(got.turning).toBeCloseTo(5.5, 2);
  });

  it('carry the pose of a car in a hand or lying about, and refuse half a packet', () => {
    const sent = createCarState();
    sent.place = CarPlaceCode.Loose;
    Object.assign(sent.pose, { px: 0.5, py: 0.8, pz: -1.2, qx: 0, qy: Math.SQRT1_2, qz: 0, qw: Math.SQRT1_2 });
    const n = encodeCar(buffer, sent);
    expect(n).toBe(CAR_PACKET_BYTES);
    const got = createCarState();
    expect(decodeCar(new DataView(buffer, 0, n), got)).toBe(true);
    expect(got.place).toBe(CarPlaceCode.Loose);
    expect(got.pose.px).toBeCloseTo(0.5, 2);
    expect(got.pose.pz).toBeCloseTo(-1.2, 2);
    expect(Math.abs(got.pose.qy)).toBeCloseTo(Math.SQRT1_2, 2);
    expect(decodeCar(new DataView(buffer, 0, n - 1), got)).toBe(false);
  });
});
