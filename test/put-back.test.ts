import { describe, expect, it } from 'vitest';
import { TABLE } from '../src/sim/play-area.js';
import { returnAfter, slotUnder, type SlotSpot } from '../src/sim/put-back.js';
import { HYPERCAR } from '../src/sim/slot-car.js';
import { createTrackPoint, TRACK_THICKNESS } from '../src/sim/track.js';
import { readyTrack } from '../src/sim/tracks.js';

const CAR = HYPERCAR.size;
const track = readyTrack(0);
const OFF = 3;

/** Hold a car over lane `lane` at `distance`, moved `side` m left, `up` m up and turned `turn` from the lane. */
function held(lane: number, distance: number, { side = 0, up = 0.02, turn = 0, roof = 1 } = {}): SlotSpot | null {
  const p = track.lanes[lane].at(distance, createTrackPoint());
  const yaw = p.yaw + turn;
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const x = p.x - Math.cos(p.yaw) * side - fx * CAR.pin;
  const z = p.z + Math.sin(p.yaw) * side - fz * CAR.pin;
  const out: SlotSpot = { lane: -1, distance: 0 };
  const y = TABLE.height + TRACK_THICKNESS + CAR.height / 2 + up;
  return slotUnder(track, x, y, z, fx, fz, roof, CAR, track.lanes[0].progress(OFF), out) ? out : null;
}

describe('putting a car back', () => {
  it('takes two seconds by itself in practice and time trial, five in a race', () => {
    expect([returnAfter('free'), returnAfter('trial'), returnAfter('race')]).toEqual([2, 2, 5]);
  });

  it('drops in at the ring or up to half a metre behind it', () => {
    expect(held(0, OFF)?.distance).toBeCloseTo(OFF, 6);
    expect(held(0, OFF - 0.45)?.distance).toBeCloseTo(OFF - 0.45, 6);
    expect(held(0, OFF - 0.55)).toBeNull();
  });

  it('never gains ground', () => {
    expect(held(0, OFF + 0.02)?.distance).toBeCloseTo(OFF, 6);
    expect(held(0, OFF + 0.05)).toBeNull();
  });

  it('takes a car within 3 cm and 30 degrees, near the track and the right way up', () => {
    expect(held(0, OFF, { side: -0.025 })?.lane).toBe(0);
    expect(held(0, OFF, { side: -0.035 })).toBeNull();
    expect(held(0, OFF, { turn: 0.45 })?.lane).toBe(0);
    expect(held(0, OFF, { turn: 0.6 })).toBeNull();
    expect(held(0, OFF, { turn: Math.PI })).toBeNull();
    expect(held(0, OFF, { up: 0.15 })).toBeNull();
    expect(held(0, OFF, { roof: -1 })).toBeNull();
  });

  it('can go in the other lane, level with the ring', () => {
    const beside = track.lanes[1].distanceAt(track.lanes[0].progress(OFF));
    expect(held(1, beside - 0.1)).toMatchObject({ lane: 1 });
    expect(held(1, beside + 0.06)).toBeNull();
  });

  it('tells the bridge from the road under it by the height the car is held at', () => {
    const flyover = readyTrack(5);
    const lane = flyover.lanes[0];
    const p = createTrackPoint();
    const spot: SlotSpot = { lane: -1, distance: 0 };
    let over = 0;
    for (let d = 0; d < lane.length; d += 0.02) if (lane.at(d, p).y > 0.0899) over ||= d + 0.35;
    lane.at(over, p);
    const [fx, fz] = [-Math.sin(p.yaw), -Math.cos(p.yaw)];
    const y = TABLE.height + TRACK_THICKNESS + CAR.height / 2 + 0.02;
    const at = lane.progress(over);
    expect(slotUnder(flyover, p.x - fx * CAR.pin, y + 0.09, p.z - fz * CAR.pin, fx, fz, 1, CAR, at, spot)).toBe(true);
    expect(slotUnder(flyover, p.x - fx * CAR.pin, y, p.z - fz * CAR.pin, fx, fz, 1, CAR, at, spot)).toBe(false);
  });
});
