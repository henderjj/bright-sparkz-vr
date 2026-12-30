import { describe, expect, it } from 'vitest';
import {
  CAR_MODELS,
  carIn,
  type CarModel,
  type CarSpec,
  CARS,
  cornerSpeed,
  HYPERCAR,
  type MagnetKind,
  RACE_STYLES,
  SlotCar,
  STYLES,
  throttleFromTrigger,
} from '../src/sim/slot-car.js';
import { chainsOf, layChain, type SectionKind } from '../src/sim/layout.js';
import { createTrackPoint, RADIUS, type Run, Track } from '../src/sim/track.js';
import { readyTrack } from '../src/sim/tracks.js';

const createOval = () => readyTrack(0);
const loop = (words: string[]) => new Track(chainsOf(layChain(words, 0))[0].runs, true);

/** A ring of eight 45° bends whose centre line has `radius`. */
const ring = (radius: number, turn = 1, bank = false) => {
  const kind = (['r1', 'r2', 'r3', 'r4'] as SectionKind[])[Object.values(RADIUS).indexOf(radius as never)];
  return loop(Array.from({ length: kind === 'r4' ? 16 : 8 }, () => `${kind}:${turn > 0 ? 'L' : 'R'}${bank ? 'b' : ''}`)).centre;
};

/** Already going round the ring at `speed`, settled. */
function circling(radius: number, speed: number, magnet: MagnetKind, turn = 1): SlotCar {
  const car = new SlotCar(ring(radius, turn));
  car.magnet = magnet;
  car.place(car.path, 0);
  car.speed = speed;
  car.turning = (turn * speed) / radius;
  return car;
}

/** Drive at a throttle that holds `speed` for up to `seconds`; how long it stayed in and its widest slide. */
function hold(car: SlotCar, speed: number, seconds: number, fps = 90): { time: number; slide: number; stayed: boolean } {
  let slide = 0;
  for (let time = 0; time < seconds; time += 1 / fps) {
    if (!car.update(1 / fps, speed / HYPERCAR.topSpeed + 0.03)) return { time, slide, stayed: false };
    slide = Math.max(slide, Math.abs(car.slide));
  }
  return { time: seconds, slide, stayed: true };
}

describe('corner speeds', () => {
  it("match the design's table on the flat", () => {
    const at = (r: number, m: MagnetKind) => cornerSpeed(r, HYPERCAR, m);
    expect([RADIUS.R1, RADIUS.R2, RADIUS.R3, RADIUS.R4].map((r) => +at(r, 'none').toFixed(1))).toEqual([1.4, 1.8, 2.2, 2.5]);
    expect([RADIUS.R1, RADIUS.R2, RADIUS.R3, RADIUS.R4].map((r) => +at(r, 'standard').toFixed(1))).toEqual([1.7, 2.2, 2.6, 2.9]);
  });

  it('are where the simulated tail starts to slide', () => {
    for (const magnet of ['none', 'standard', 'strong'] as const) {
      const car = new SlotCar(ring(RADIUS.R2));
      car.magnet = magnet;
      car.place(car.path, 0);
      let slidesAt = 0;
      for (let u = 0; u < 1 && !slidesAt; u += 0.0002) {
        car.update(1 / 90, u);
        if (Math.abs(car.slide) > 0.12) slidesAt = car.speed;
      }
      expect(slidesAt / cornerSpeed(RADIUS.R2, HYPERCAR, magnet)).toBeGreaterThan(0.97);
      expect(slidesAt / cornerSpeed(RADIUS.R2, HYPERCAR, magnet)).toBeLessThan(1.04);
    }
  });
});

describe('sliding and coming off', () => {
  const over = (magnet: MagnetKind, by: number) => {
    const speed = cornerSpeed(RADIUS.R2, HYPERCAR, magnet) * by;
    return hold(circling(RADIUS.R2, speed, magnet), speed, 3);
  };

  it('without a magnet, 10% too fast is a long slide the car survives', () => {
    const r = over('none', 1.1);
    expect(r.stayed).toBe(true);
    expect(r.slide).toBeGreaterThan(0.3);
  });

  it('with a magnet, 10% too fast lets go in a fraction of a second', () => {
    const r = over('standard', 1.1);
    expect(r.stayed).toBe(false);
    expect(r.time).toBeLessThan(0.5);
    expect(over('strong', 1.05).time).toBeLessThan(over('standard', 1.05).time);
  });

  it('comes off at once when far too fast', () => {
    expect(over('none', 1.9).time).toBeLessThan(0.15);
  });

  it('eases back in line when the driver lifts', () => {
    const speed = cornerSpeed(RADIUS.R2, HYPERCAR, 'none') * 1.1;
    const car = circling(RADIUS.R2, speed, 'none');
    hold(car, speed, 0.25);
    expect(Math.abs(car.slide)).toBeGreaterThan(0.15);
    for (let i = 0; i < 90; i++) expect(car.update(1 / 90, 0.25)).toBe(true);
    expect(Math.abs(car.slide)).toBeLessThan(0.08);
  });

  it('kicks the tail out on full throttle in a bend', () => {
    const speed = cornerSpeed(RADIUS.R2, HYPERCAR, 'none') * 0.9;
    const steady = hold(circling(RADIUS.R2, speed, 'none'), speed, 1);
    expect(steady.slide).toBeLessThan(0.12);
    const car = circling(RADIUS.R2, speed, 'none');
    let slide = 0;
    for (let i = 0; i < 60 && car.update(1 / 90, 1); i++) slide = Math.max(slide, Math.abs(car.slide));
    expect(slide).toBeGreaterThan(0.4);
  });

  it('is the same turning left or right', () => {
    const speed = cornerSpeed(RADIUS.R2, HYPERCAR, 'none') * 1.08;
    const left = circling(RADIUS.R2, speed, 'none', 1);
    const right = circling(RADIUS.R2, speed, 'none', -1);
    hold(left, speed, 0.5);
    hold(right, speed, 0.5);
    expect(right.slide).toBeCloseTo(-left.slide, 9);
    expect(right.speed).toBeCloseTo(left.speed, 9);
  });

  it('leaves the slot along the track, turning the way it was', () => {
    const speed = cornerSpeed(RADIUS.R2, HYPERCAR, 'standard') * 1.2;
    const car = circling(RADIUS.R2, speed, 'standard');
    expect(hold(car, speed, 3).stayed).toBe(false);
    const l = car.launch({ x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, spin: 0, roll: 0 });
    const p = car.path.at(car.distance, createTrackPoint());
    const along = -Math.sin(p.yaw) * l.vx - Math.cos(p.yaw) * l.vz;
    expect(along).toBeGreaterThan(speed * 0.6);
    expect(l.spin).toBeGreaterThan(0);
  });
});

describe('the cars', () => {
  /** How far over the limit a car can be held for two seconds, none on the magnet. */
  const margin = (spec: CarSpec) => {
    const limit = cornerSpeed(RADIUS.R2, spec, 'none');
    for (let by = 1.02; by < 2; by += 0.02) {
      const car = circling(RADIUS.R2, limit * by, 'none');
      car.spec = spec;
      for (let t = 0; t < 2; t += 1 / 90) if (!car.update(1 / 90, (limit * by) / spec.topSpeed + 0.03)) return by;
    }
    return 2;
  };

  it('differ as their descriptions say', () => {
    const { hypercar, eighties, sixties } = CARS;
    expect(eighties.topSpeed).toBeGreaterThan(hypercar.topSpeed);
    expect(sixties.topSpeed).toBeLessThan(hypercar.topSpeed);
    // The coupe slides at a lower speed, and is the easiest to catch.
    expect(cornerSpeed(RADIUS.R2, sixties, 'none')).toBeLessThan(cornerSpeed(RADIUS.R2, hypercar, 'none') * 0.95);
    expect(margin(sixties)).toBeGreaterThan(margin(hypercar));
    expect(margin(sixties)).toBeGreaterThan(margin(eighties));
  });

  it('have a steady GT, a slidy rally car and a quick open-wheeler', () => {
    const { hypercar, gt, rally, formula } = CARS;
    const others = Object.values(CARS);
    // The GT is the heaviest, and lets go with the least warning of the modern ones.
    expect(gt.mass).toBe(Math.max(...others.map((c) => c.mass)));
    expect(margin(gt)).toBeLessThan(margin(hypercar));
    // The rally car slides first and can be held furthest over.
    expect(rally.grip).toBe(Math.min(...others.map((c) => c.grip)));
    expect(margin(rally)).toBe(Math.max(...others.map(margin)));
    // The open-wheeler is quickest away for its weight, and through a bend with a magnet.
    expect(formula.pull / formula.mass).toBeGreaterThan(hypercar.pull / hypercar.mass);
    expect(cornerSpeed(RADIUS.R2, formula, 'standard')).toBeGreaterThan(cornerSpeed(RADIUS.R2, hypercar, 'standard'));
  });
});

describe('traditional and modern cars', () => {
  it('are true 1:32: the sixties cars are smaller than the prototypes', () => {
    // Real length and width in mm (docs/cars-and-magnets.md has the sources).
    const real = { hypercar: [5100, 2000], sixties: [4064, 1778], grandprix: [3553, 1548], gt: [4619, 2050], rally: [4225, 1875] } as const;
    for (const [model, [length, width]] of Object.entries(real) as [keyof typeof real, readonly [number, number]][]) {
      const { size } = CARS[model];
      expect(Math.abs(size.length / (length / 32000) - 1)).toBeLessThan(0.03);
      expect(Math.abs(size.width / (width / 32000) - 1)).toBeLessThan(0.03);
    }
  });

  it('swap for a car of the other style, and keep their own', () => {
    for (const style of RACE_STYLES) {
      const cars: readonly CarModel[] = STYLES[style];
      for (const model of CAR_MODELS) {
        expect(cars).toContain(carIn(style, model));
        if (cars.includes(model)) expect(carIn(style, model)).toBe(model);
      }
    }
    // Single-seaters stand in for each other.
    expect([carIn('modern', 'grandprix'), carIn('traditional', 'formula')]).toEqual(['formula', 'grandprix']);
  });
});

describe('the motor', () => {
  const run: Run = { ...chainsOf(layChain(['straight'], 0))[0].runs[0], length: 100 };
  const straight = () => new SlotCar(new Track([run], false).centre);

  it('pulls hardest from rest and tops out near 5 m/s', () => {
    const car = straight();
    car.place(car.path, 0);
    car.update(0.1, 1);
    const first = car.speed;
    for (let i = 0; i < 90 * 5; i++) car.update(1 / 90, 1);
    const before = car.speed;
    car.update(0.1, 1);
    expect(first).toBeGreaterThan(0.6);
    expect(car.speed - before).toBeLessThan(0.05);
    expect(car.speed).toBeGreaterThan(4);
    expect(car.speed).toBeLessThan(5);
  });

  it('brakes harder the faster it is going, and stops', () => {
    const lost = (from: number) => {
      const car = straight();
      car.place(car.path, 0);
      car.speed = from;
      car.update(0.1, 0);
      return from - car.speed;
    };
    expect(lost(4)).toBeGreaterThan(1.5 * lost(2));
    const car = straight();
    car.place(car.path, 0);
    car.speed = 3;
    for (let i = 0; i < 90 * 4; i++) car.update(1 / 90, 0);
    expect(car.speed).toBe(0);
  });

  it('drives the same at 72, 90 and 10 frames a second', () => {
    const track = createOval();
    const lap = (fps: number) => {
      const car = new SlotCar(track.lanes[0]);
      car.place(track.lanes[0], 0);
      for (let i = 0; i < fps * 3; i++) car.update(1 / fps, 0.4);
      return car.distance;
    };
    expect(lap(72)).toBeCloseTo(lap(90), 1);
    expect(lap(10)).toBeCloseTo(lap(90), 1);
  });

  it('can be lapped at a steady part throttle, but not flat out', () => {
    const track = createOval();
    const laps = (throttle: number, magnet: MagnetKind) => {
      const car = new SlotCar(track.lanes[0]);
      car.magnet = magnet;
      car.place(track.lanes[0], 0);
      for (let i = 0; i < 90 * 20; i++) if (!car.update(1 / 90, throttle)) return false;
      return true;
    };
    expect(laps(0.42, 'none')).toBe(true);
    expect(laps(0.52, 'standard')).toBe(true);
    expect(laps(0.56, 'none')).toBe(false);
    expect(laps(1, 'strong')).toBe(false);
  });

  it('ignores a resting finger and reaches full before the end of the pull', () => {
    expect(throttleFromTrigger(0.03)).toBe(0);
    expect(throttleFromTrigger(0.5)).toBeCloseTo(0.5, 1);
    expect(throttleFromTrigger(0.98)).toBe(1);
  });
});

describe('hills, banks and lane changes', () => {
  const drive = (car: SlotCar, throttle: number, seconds: number): boolean => {
    for (let i = 0; i < seconds * 90; i++) if (!car.update(1 / 90, throttle)) return false;
    return true;
  };

  it("match the design's table on a 10 degree bank", () => {
    const at = (r: number, m: MagnetKind) => cornerSpeed(r, HYPERCAR, m, Math.PI / 18);
    const table = [
      [at(RADIUS.R2, 'none'), 2.1],
      [at(RADIUS.R2, 'standard'), 2.5],
      [at(RADIUS.R3, 'none'), 2.6],
      [at(RADIUS.R3, 'standard'), 3],
    ];
    for (const [speed, designed] of table) expect(Math.abs(speed - designed)).toBeLessThan(0.07);
  });

  it('a 30 degree bank is faster still, in every car', () => {
    for (const spec of Object.values(CARS)) {
      const at = (degrees: number) => cornerSpeed(RADIUS.R3, spec, 'none', (degrees * Math.PI) / 180);
      expect(at(30)).toBeGreaterThan(at(10) * 1.2);
    }
  });

  it('every car can creep round a 30 degree bank without its tail sliding down', () => {
    for (const spec of Object.values(CARS)) {
      for (const lane of [0, 1]) {
        const track = loop(['start', ...Array<string>(4).fill('r2:LB'), 'straight', ...Array<string>(4).fill('r2:LB')]);
        const car = new SlotCar(track.lanes[lane], spec);
        car.magnet = 'none';
        car.place(track.lanes[lane], 0);
        for (let i = 0; i < 90 * 12; i++) {
          expect(car.update(1 / 90, Math.max(0, 0.9 / spec.topSpeed + 0.06 + (0.9 - car.speed)))).toBe(true);
          expect(Math.abs(car.slide)).toBeLessThan(0.2);
        }
        expect(car.speed).toBeGreaterThan(0.5);
      }
    }
  });

  it('a banked bend holds a speed that throws the car off a flat one', () => {
    const words = (b: string) => ['start', ...Array<string>(4).fill(`r3:L${b}`), 'straight', ...Array<string>(4).fill(`r3:L${b}`)];
    const survives = (b: string) => {
      const track = loop(words(b));
      const car = new SlotCar(track.lanes[0]);
      car.place(track.lanes[0], 0);
      car.speed = 2.9;
      for (let i = 0; i < 40; i++) if (!car.update(1 / 90, 2.9 / HYPERCAR.topSpeed + 0.06)) return false;
      return true;
    };
    expect(survives('')).toBe(false);
    expect(survives('b')).toBe(true);
    expect(survives('B')).toBe(true);
  });

  it('slows up a ramp, gains going down, and stays parked on one', () => {
    const hill = new Track(chainsOf(layChain(['straight', 'ramp:U', 'ramp:U', 'ramp:U', 'straight'], 0))[0].runs, false);
    const flat = new Track(chainsOf(layChain(Array<string>(5).fill('straight'), 0))[0].runs, false);
    const speedAfter = (track: Track) => {
      const car = new SlotCar(track.lanes[0]);
      car.place(track.lanes[0], 0);
      car.speed = 2;
      drive(car, 0.4, 0.5);
      return car.speed;
    };
    expect(speedAfter(hill)).toBeLessThan(speedAfter(flat) - 0.05);
    const parked = new SlotCar(hill.lanes[0]);
    parked.place(hill.lanes[0], 0.8);
    drive(parked, 0, 1);
    expect(parked.distance).toBeCloseTo(0.8, 9);
  });

  it('crosses at a lane changer only when asked, and at a lane swap every lap', () => {
    const bowl = readyTrack(1);
    const car = new SlotCar(bowl.lanes[0]);
    car.place(bowl.lanes[0], 0);
    drive(car, 0.3, 2);
    expect(car.path.id).toBe(0);
    car.place(bowl.lanes[0], 0);
    car.change = true;
    drive(car, 0.3, 2);
    expect(car.path.id).toBe(1);
    expect(car.change).toBe(false);
    expect(car.gaps).toBe(2);

    const peanut = readyTrack(2);
    const other = new SlotCar(peanut.lanes[0]);
    other.place(peanut.lanes[0], 0);
    let laps = 0;
    const lanes: number[] = [];
    for (let i = 0; i < 90 * 30 && laps < 3; i++) {
      const before = other.progress;
      expect(other.update(1 / 90, 0.27)).toBe(true);
      if (other.progress < before - 1) {
        laps++;
        lanes.push(other.path.id);
      }
    }
    expect(lanes).toEqual([1, 0, 1]);
  });
});
