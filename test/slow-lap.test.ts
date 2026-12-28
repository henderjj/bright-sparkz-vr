import { describe, expect, it } from 'vitest';
import { Driver } from '../src/sim/driver.js';
import { SLOW_PACE, SlowLap } from '../src/sim/slow-lap.js';
import { CAR_MODELS, CARS, HYPERCAR, type MagnetKind, SlotCar } from '../src/sim/slot-car.js';
import { LINE_AT, type Track } from '../src/sim/track.js';
import { READY_TRACKS, readyTrack } from '../src/sim/tracks.js';

/** Where the pin of a car on the grid is, m round the lap. */
const SPOT = LINE_AT - 0.05;

interface Lap {
  stayed: boolean;
  seconds: number;
  /** m driven, and how far from its place it stopped. */
  driven: number;
  missed: number;
  fastest: number;
  slow: SlowLap;
}

/** The slow lap of `car`, in frames of `frame` s, for at most `most` s. */
function goHome(track: Track, car: SlotCar, frame = 1 / 90, most = 90): Lap {
  const slow = new SlowLap();
  slow.begin();
  let driven = 0;
  let fastest = 0;
  let t = 0;
  let stayed = true;
  for (; t < most && slow.state === 'going' && stayed; t += frame) {
    const from = car.progress;
    stayed = slow.drive(car, frame, SPOT, Infinity, false);
    driven += track.ahead(from, car.progress);
    if (t > 3) fastest = Math.max(fastest, car.speed);
  }
  for (let s = 0; s < 1.5 && stayed; s += frame) stayed = slow.drive(car, frame, SPOT, Infinity, false);
  return { stayed, seconds: t, driven, missed: Math.abs(track.ahead(SPOT, car.progress)), fastest, slow };
}

describe('the slow lap after the flag', () => {
  it.each(READY_TRACKS.map((t, i) => [t.name, i] as const))('goes once round %s and stops at the start, whatever the car', (_, index) => {
    const track = readyTrack(index);
    for (const model of CAR_MODELS) {
      for (const magnet of ['none', 'standard', 'strong'] as MagnetKind[]) {
        for (const lane of [0, 1]) {
          // Racing hard for two laps, up to the flag.
          const car = new SlotCar(track.lanes[lane], CARS[model]);
          car.magnet = magnet;
          car.place(track.lanes[lane], track.lanes[lane].distanceAt(SPOT));
          const driver = new Driver(track, CARS[model], magnet, 0.95);
          for (let far = 0; far < 2 * track.lap + 0.05;) {
            const from = car.progress;
            expect(car.update(1 / 90, driver.throttle(car, 1 / 90))).toBe(true);
            far += track.ahead(from, car.progress);
          }
          const what = `${model}, ${magnet}, lane ${lane}`;
          const lap = goHome(track, car);
          expect(lap.stayed, what).toBe(true);
          expect(lap.slow.state, what).toBe('home');
          expect(car.speed, what).toBe(0);
          expect(lap.missed, what).toBeLessThan(0.01);
          expect(Math.abs(lap.driven - track.lap), what).toBeLessThan(0.1);
          expect(lap.fastest, what).toBeLessThan(SLOW_PACE * 1.25);
          expect(lap.seconds, what).toBeLessThan(track.lap / SLOW_PACE + 6);
        }
      }
    }
  });

  it('stops in the same place on a page drawing four frames a second', () => {
    const track = readyTrack(0);
    const car = new SlotCar(track.lanes[0], HYPERCAR);
    car.place(track.lanes[0], track.lanes[0].distanceAt(LINE_AT + 0.02));
    const lap = goHome(track, car, 0.25);
    expect(lap.slow.state).toBe('home');
    expect(lap.missed).toBeLessThan(0.01);
  });

  it.each([0.01, 0.03, 0.1, 0.3])('goes right round when the flag reaches it %s m short of its place at racing speed', (short) => {
    // The host judges the finish from a little ahead of where the guest's own car is.
    const track = readyTrack(0);
    const car = new SlotCar(track.lanes[1], HYPERCAR);
    car.place(track.lanes[1], track.lanes[1].distanceAt(SPOT - short));
    car.speed = 2.5;
    const lap = goHome(track, car);
    expect(lap.slow.state).toBe('home');
    expect(lap.missed).toBeLessThan(0.01);
    expect(lap.driven).toBeGreaterThan(track.lap);
  });

  it('stays put when it is already there', () => {
    const track = readyTrack(0);
    const car = new SlotCar(track.lanes[0], HYPERCAR);
    car.place(track.lanes[0], track.lanes[0].distanceAt(SPOT));
    expect(goHome(track, car).driven).toBeLessThan(0.005);
  });

  it('carries on from where the car was put back, without mistaking that for having arrived', () => {
    const track = readyTrack(0);
    const car = new SlotCar(track.lanes[0], HYPERCAR);
    const slow = new SlowLap();
    slow.begin();
    car.place(track.lanes[0], track.lanes[0].distanceAt(SPOT - 0.5));
    slow.drive(car, 0.1, SPOT, Infinity, false);
    car.place(track.lanes[0], track.lanes[0].distanceAt(SPOT + 0.5));
    slow.moved();
    slow.drive(car, 0.1, SPOT, Infinity, false);
    expect(slow.state).toBe('going');
    expect(goHome(track, car).missed).toBeLessThan(0.01);
  });

  it('keeps the car once it is home, and takes it there again if it is moved', () => {
    const track = readyTrack(0);
    const lane = track.lanes[0];
    const car = new SlotCar(lane, HYPERCAR);
    car.place(lane, lane.distanceAt(LINE_AT));
    const { slow } = goHome(track, car);
    for (let i = 0; i < 100; i++) slow.drive(car, 0.1, SPOT, Infinity, false);
    expect([slow.driving, car.speed]).toEqual([true, 0]);
    car.place(lane, lane.distanceAt(SPOT - 1));
    slow.moved();
    for (let t = 0; t < 10; t += 1 / 90) slow.drive(car, 1 / 90, SPOT, Infinity, false);
    expect(slow.state).toBe('home');
    expect(Math.abs(track.ahead(SPOT, car.progress))).toBeLessThan(0.01);
    slow.reset();
    expect(slow.driving).toBe(false);
  });

  it('queues behind a car parked in the same lane', () => {
    const track = readyTrack(0);
    const lane = track.lanes[0];
    const car = new SlotCar(lane, HYPERCAR);
    const parked = lane.distanceAt(SPOT);
    car.place(lane, lane.distanceAt(LINE_AT));
    const slow = new SlowLap();
    slow.begin();
    const gap = () => lane.wrap(parked - car.distance) - HYPERCAR.size.length;
    for (let t = 0; t < 60 && slow.state === 'going'; t += 1 / 90) slow.drive(car, 1 / 90, SPOT, gap(), true);
    expect(slow.state).toBe('home');
    expect(gap()).toBeGreaterThan(0.02);
    expect(gap()).toBeLessThan(0.05);
  });
});
