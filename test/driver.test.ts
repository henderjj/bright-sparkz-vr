import { describe, expect, it } from 'vitest';
import { Driver, estimateLaps, SKILLS } from '../src/sim/driver.js';
import { rng } from '../src/sim/random.js';
import { CAR_MODELS, type CarModel, CARS, HYPERCAR, type MagnetKind, SlotCar } from '../src/sim/slot-car.js';
import { READY_TRACKS, readyTrack } from '../src/sim/tracks.js';

/** Drive for `seconds`; laps done, or -1 if it came off. */
function drive(
  index: number,
  lane: number,
  magnet: MagnetKind,
  share: number,
  seconds: number,
  change = false,
  model: CarModel = 'hypercar',
): number {
  const track = readyTrack(index);
  const car = new SlotCar(track.lanes[lane]);
  car.spec = CARS[model];
  car.magnet = magnet;
  car.place(track.lanes[lane], 0);
  const driver = new Driver(track, CARS[model], magnet, share);
  let distance = 0;
  for (let t = 0; t < seconds; t += 1 / 60) {
    if (change) car.change = true;
    const before = car.progress;
    if (!car.update(1 / 60, driver.throttle(car, 1 / 60))) return -1;
    distance += track.ahead(before, car.progress);
  }
  return distance / track.lap;
}

describe('the computer driver', () => {
  it.each(READY_TRACKS.map((t, i) => [t.name, i] as const))('laps %s in both lanes, with and without a magnet', (_name, i) => {
    for (const lane of [0, 1]) {
      for (const magnet of ['none', 'standard', 'strong'] as const) {
        for (const skill of Object.values(SKILLS)) expect(drive(i, lane, magnet, skill.share, 20)).toBeGreaterThan(1);
      }
    }
  });

  it('takes every lane changer without coming off', () => {
    for (const i of [1, 4]) expect(drive(i, 0, 'standard', SKILLS.hard.share, 25, true)).toBeGreaterThan(2);
  });

  it.each(CAR_MODELS)('laps every track in the %s', (model) => {
    for (const i of READY_TRACKS.keys()) {
      for (const magnet of ['none', 'standard', 'strong'] as const) {
        expect(drive(i, 0, magnet, SKILLS.hard.share, 20, false, model)).toBeGreaterThan(1);
      }
    }
  });

  it('is quicker the harder it is set', () => {
    const laps = Object.values(SKILLS).map((s) => drive(0, 0, 'standard', s.share, 30));
    expect(laps[1]).toBeGreaterThan(laps[0]);
    expect(laps[2]).toBeGreaterThan(laps[1]);
  });

  it('now and then misjudges a bend and comes off', () => {
    const track = readyTrack(0);
    const driver = new Driver(track, HYPERCAR, 'none', SKILLS.hard.share, 0.5, rng(4));
    const car = new SlotCar(track.lanes[0]);
    car.magnet = 'none';
    car.place(track.lanes[0], 0);
    let off = false;
    for (let t = 0; t < 60 && !off; t += 1 / 60) off = !car.update(1 / 60, driver.throttle(car, 1 / 60));
    expect(off).toBe(true);
  });

  it('estimates a lap in each lane', () => {
    const times = READY_TRACKS.flatMap((_, i) => estimateLaps(readyTrack(i), HYPERCAR, 'standard'));
    for (const t of times) {
      expect(t).toBeGreaterThan(2);
      expect(t).toBeLessThan(9);
    }
  });
});
