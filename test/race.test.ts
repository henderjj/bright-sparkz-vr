import { describe, expect, it } from 'vitest';
import { HYPERCAR } from '../src/sim/slot-car.js';
import { createContact, ranInto, touch, type CarBody } from '../src/sim/contact.js';
import { GRID_WAIT, lapTime, Race } from '../src/sim/race.js';
import { rng } from '../src/sim/random.js';

const LAP = 6;

/** A race with cars 0 and 1 on the grid, the wait before its lights begun at 0. */
function started(laps = 3, halves = false): Race {
  const race = new Race(rng(1));
  race.setLap(LAP);
  race.setActive(0, true);
  race.setActive(1, true);
  race.rules.laps = laps;
  race.rules.halves = halves;
  race.placed(0, -0.1);
  race.placed(1, -0.1);
  race.start(0);
  return race;
}

/** Run from the lights with each car at a steady speed; returns the time. */
function run(race: Race, speeds: number[], from: number, until: (race: Race) => boolean): number {
  let t = from;
  for (; t < from + 200 && !until(race); t += 0.02) {
    if (race.phase === 'racing') speeds.forEach((v, i) => race.moved(i, v * 0.02, t));
    if (race.update(t) === 'halfway') return t;
  }
  return t;
}

describe('the race', () => {
  it('lights five lights a second apart, then puts them out together', () => {
    const race = started();
    expect([0.5, 1.1, 2.1, 3.1, 4.1, 5.1].map((t) => race.lights(GRID_WAIT - 1 + t))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(race.goAt).toBeGreaterThan(GRID_WAIT + 4.5);
    expect(race.lights(race.goAt)).toBe(0);
    race.update(race.goAt);
    expect(race.phase).toBe('racing');
  });

  it('shows no light for a while first, and nothing that moves then is a jump start', () => {
    const race = started();
    expect(race.lights(GRID_WAIT - 0.01)).toBe(0);
    expect(race.lights(GRID_WAIT)).toBe(1);
    race.moved(0, 0.05, GRID_WAIT - 0.1);
    race.moved(0, 0.01, GRID_WAIT + 0.1);
    expect(race.cars[0].jumped).toBe(false);
    race.moved(0, 0.02, GRID_WAIT + 0.2);
    expect(race.cars[0].jumped).toBe(true);
  });

  it('waits again before the second half', () => {
    const race = started(4, true);
    const at = run(race, [2, 1.5], 0, (r) => r.phase === 'done');
    race.start(at);
    expect(race.lights(at + GRID_WAIT - 0.01)).toBe(0);
    expect(race.lights(at + GRID_WAIT + 0.01)).toBe(1);
  });

  it('cuts the power of a car that jumps the start', () => {
    const race = started();
    race.moved(0, 0.05, GRID_WAIT);
    expect(race.cars[0].jumped).toBe(true);
    expect(race.cars[0].cutUntil).toBeCloseTo(race.goAt + 1, 6);
    expect(race.cars[1].jumped).toBe(false);
  });

  it('counts laps, times them, and finds the winner', () => {
    const race = started();
    run(race, [2, 1.9], 0, (r) => r.phase === 'done');
    const [a, b] = race.cars;
    expect([a.laps, b.laps]).toEqual([3, 3]);
    expect([a.place, b.place]).toEqual([1, 2]);
    expect(a.best).toBeCloseTo(3, 1);
    expect(b.best).toBeCloseTo(6 / 1.9, 1);
    expect(a.finish).toBeCloseTo((0.1 + 3 * LAP) / 2, 1);
  });

  it('gives no lap for being put back behind the line and crossing it again', () => {
    const race = started(10);
    run(race, [2, 0], 0, (r) => r.cars[0].laps === 1);
    race.moved(0, -0.4, 20);
    expect(race.cars[0].laps).toBe(1);
    race.moved(0, 0.45, 21);
    expect(race.cars[0].laps).toBe(1);
  });

  it('swaps lanes halfway, keeping what each had done', () => {
    const race = started(4, true);
    const at = run(race, [2, 1.5], 0, (r) => r.phase === 'done');
    expect(race.half).toBe(1);
    expect(race.cars.slice(0, 2).map((c) => c.laps)).toEqual([2, 1]);
    race.placed(0, -0.1);
    race.placed(1, -0.1);
    race.start(at);
    run(race, [2, 1.5], at, (r) => r.phase === 'done');
    expect(race.cars[0]).toMatchObject({ laps: 4, place: 1 });
    expect(race.cars[0].finish).toBeCloseTo((0.2 + 4 * LAP) / 2, 0);
  });

  it('shows the flag to each car as it finishes, and to everyone once the race is over', () => {
    const race = started();
    const at = run(race, [2, 1], 0, (r) => r.cars[0].finish > 0);
    expect(race.phase).toBe('racing');
    expect([race.flagged(0), race.flagged(1)]).toEqual([true, false]);
    // The other never gets home.
    run(race, [0, 0], at, (r) => r.phase === 'done');
    expect(race.cars[1].finish).toBe(0);
    expect([race.flagged(0), race.flagged(1)]).toEqual([true, true]);
    race.open();
    expect([race.flagged(0), race.flagged(1)]).toEqual([false, false]);
  });

  it.each([false, true])('skips to the last lap from the grid (in halves: %s)', (halves) => {
    const race = started(4, halves);
    race.lastLap();
    race.moved(0, 0.05, GRID_WAIT);
    expect(race.cars[0].jumped).toBe(true);
    run(race, [2, 1.9], 0, (r) => r.phase === 'done');
    expect(race.half).toBe(halves ? 1 : 0);
    expect(race.cars.map((c) => c.laps)).toEqual([4, 4]);
    expect(race.cars[0].finish).toBeCloseTo((0.05 + LAP) / 2, 1);
  });

  it('times laps with no race on', () => {
    const race = new Race();
    race.setLap(LAP);
    race.setActive(0, true);
    race.placed(0, -0.1);
    for (let t = 0; t < 7; t += 0.02) race.moved(0, 0.04, t);
    expect(race.cars[0].laps).toBe(2);
    expect(race.cars[0].last).toBeCloseTo(3, 1);
  });

  it('gives no time to a time trial lap the car came off in, and times the next', () => {
    const race = new Race(rng(1));
    race.setLap(LAP);
    race.setActive(0, true);
    race.placed(0, -0.1);
    race.moved(0, 3.1, 10);
    race.spoil(0);
    race.moved(0, 3, 12);
    expect(race.cars[0]).toMatchObject({ laps: 1, last: 0, best: 0 });
    race.moved(0, LAP, 15);
    expect(race.cars[0]).toMatchObject({ laps: 2, last: 3, best: 3 });
    // Off just past the line and put back behind it: the lap begins as it crosses again.
    race.spoil(0);
    race.moved(0, -0.2, 17);
    race.moved(0, 0.3, 18);
    race.moved(0, LAP, 20);
    expect(race.cars[0]).toMatchObject({ laps: 3, last: 2, best: 2 });
  });

  it('writes lap times', () => {
    expect([0, 2.514, 62.3].map(lapTime)).toEqual(['-', '2.51', '1:02.30']);
  });
});

describe('two cars touching', () => {
  const car = (x: number, z: number, yaw: number, speed: number): CarBody => ({
    x,
    y: 0,
    z,
    yaw,
    vx: -Math.sin(yaw) * speed,
    vz: -Math.cos(yaw) * speed,
    slopeX: 0,
    slopeZ: 0,
    spec: HYPERCAR,
  });
  const out = createContact();

  it('leaves cars side by side in their lanes alone', () => {
    expect(touch(car(0, 0, 0, 2), car(0.078, 0, 0, 3), out)).toBe(false);
  });

  it('trades speed nose to tail, and stops the one behind short', () => {
    expect(touch(car(0, 0.15, 0, 3), car(0, 0, 0, 2), out)).toBe(true);
    expect(out.a.along).toBeLessThan(-0.4);
    expect(out.b.along).toBeCloseTo(-out.a.along, 9);
    expect(out.a.back).toBeCloseTo(0.006, 6);
    expect(out.a.off || out.b.off).toBe(false);
    expect(Math.abs(out.b.kick)).toBeLessThan(1e-6);
  });

  it('stops a car that runs into another within one long frame', () => {
    const { length } = HYPERCAR.size;
    // Half a metre behind and 2 m/s faster; a quarter of a second later its middle is level with the other's.
    for (const gap of [0.06, 0, -0.1]) {
      expect(ranInto(HYPERCAR, HYPERCAR, 0.4, gap, 2.2, 0.25, out)).toBe(true);
      expect(out.a.along).toBeLessThan(-0.5);
      expect(out.b.along).toBeCloseTo(-out.a.along, 9);
      // Back to just touching.
      expect(gap + out.a.back).toBeCloseTo(length, 9);
      expect(out.b.back).toBe(0);
      // The other way about, it is the other that stops short.
      expect(ranInto(HYPERCAR, HYPERCAR, -0.4, -gap, 2.2, 0.25, out)).toBe(true);
      expect(out.b.back).toBeCloseTo(length - gap, 9);
    }
    // Not yet there; a car put back on the track; and a pair already touching, which `touch` sees to.
    expect(ranInto(HYPERCAR, HYPERCAR, 0.4, 0.2, 2.2, 0.25, out)).toBe(false);
    expect(ranInto(HYPERCAR, HYPERCAR, 2, 0, 1, 0.011, out)).toBe(false);
    expect(ranInto(HYPERCAR, HYPERCAR, length - 0.01, 0.05, 2, 0.25, out)).toBe(false);
  });

  it('kicks the tail of a car nudged in a bend', () => {
    expect(touch(car(0.02, 0.14, 0.4, 2.6), car(0, 0, 0, 2), out)).toBe(true);
    expect(Math.abs(out.b.kick)).toBeGreaterThan(0.3);
  });

  it('knocks a car out when it is hit side-on at the crossroads', () => {
    expect(touch(car(-0.1, 0, -Math.PI / 2, 2.5), car(0, 0, 0, 1), out)).toBe(true);
    expect(out.b.off).toBe(true);
    expect(out.a.off).toBe(false);
    expect(out.a.along).toBeLessThan(-1);
  });

  it('tells cars side by side on a 30 degree bank apart, and when they do touch', () => {
    // Running along -z, the bank rising to the right: 78 mm between slots on the slope.
    const lean = Math.PI / 6;
    const onBank = (across: number, yaw = 0) => ({
      ...car(across * Math.cos(lean), 0, yaw, 3),
      y: across * Math.sin(lean),
      slopeX: Math.tan(lean),
    });
    expect(touch(onBank(0), onBank(0.078), out)).toBe(false);
    expect(touch(onBank(0), onBank(0.06), out)).toBe(true);
    // A tail swung out into the car above it, though that is higher than a car.
    expect(touch(onBank(0, -0.3), onBank(0.078), out)).toBe(true);
  });

  it('lets a car on a bridge pass over one below', () => {
    expect(touch({ ...car(0, 0, 0, 2), y: 0.09 }, car(0, 0, 1, 2), out)).toBe(false);
  });
});
