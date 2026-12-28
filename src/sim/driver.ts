import { type CarSpec, cornerSpeed, type MagnetKind, SlotCar } from './slot-car.js';
import { createTrackPoint, type Path, type Track } from './track.js';

/**
 * A computer driver, engine-free (docs/racing.md). It knows how fast
 * each part of the track can be taken and works the same trigger a player
 * does, at a chosen share of that limit. It also times a lap for the course
 * editor's estimate.
 */

/** The limits are worked out this often along a path, m. */
const STEP = 0.02;
/** How hard letting go of the trigger slows a car: this many m/s² for each m/s. */
const BRAKING = 1.5;
/** For this far after a bend turns into the opposite one, m, a car can take only this share of the bend's speed. */
const REVERSAL = 0.16;
const THROUGH_REVERSAL = 0.8;
/** No target is faster than this, m/s. */
const FLAT_OUT = 9;

export type Skill = 'easy' | 'medium' | 'hard';
/** The share of the limit each drives at, and how often it misjudges a bend, 1/s. */
export const SKILLS: Record<Skill, { label: string; share: number; mistakes: number }> = {
  easy: { label: 'Easy', share: 0.72, mistakes: 0.006 },
  medium: { label: 'Medium', share: 0.86, mistakes: 0.015 },
  hard: { label: 'Hard', share: 0.95, mistakes: 0.02 },
};

export class Driver {
  /** Highest speed at each step along each path, by path id. */
  private limits: Float32Array[] = [];
  /** Seconds left of a misjudgement, when it brakes too late. */
  private rash = 0;

  constructor(
    readonly track: Track,
    readonly spec: CarSpec,
    readonly magnet: MagnetKind,
    public share: number,
    private readonly mistakes = 0,
    private readonly random: () => number = Math.random,
  ) {
    const p = createTrackPoint();
    for (const path of track.paths) {
      const limit = new Float32Array(Math.ceil(path.length / STEP) + 1);
      for (let i = 0; i < limit.length; i++) {
        path.at(Math.min(path.length, i * STEP), p);
        const inward = Math.sign(p.curvature) * p.bank;
        const bend = p.curvature;
        limit[i] = bend === 0 ? FLAT_OUT : cornerSpeed(1 / Math.abs(bend), spec, magnet, inward);
        // Where a bend turns into the opposite one, the tail swings right across.
        path.at(Math.min(path.length, Math.max(0, i * STEP - REVERSAL)), p);
        if (p.curvature * bend < 0) limit[i] *= THROUGH_REVERSAL;
      }
      this.limits[path.id] = limit;
    }
    // Backwards from each bend: slow in time for it. Twice round, as a lap leads into the next (or the other lane).
    for (let round = 0; round < 3; round++) {
      for (const path of track.paths) {
        const limit = this.limits[path.id];
        const next = path.next;
        let v = next ? this.limits[next.path.id][Math.round(next.at / STEP)] : 0;
        for (let i = limit.length - 1; i >= 0; i--) {
          v = Math.min(limit[i], Math.sqrt(v * v + 2 * BRAKING * v * STEP));
          limit[i] = v;
        }
      }
    }
  }

  /** The fastest the car should be going at `distance` along `path`, m/s. */
  private limitAt(path: Path, distance: number): number {
    const limit = this.limits[path.id];
    return limit[Math.max(0, Math.min(limit.length - 1, Math.round(distance / STEP)))];
  }

  /** The trigger, 0 to 1, for a car on this track. */
  throttle(car: SlotCar, dt: number): number {
    let target = this.limitAt(car.path, car.distance);
    if (car.change && car.path.id < 2) {
      const track = this.track;
      for (let i = 0; i < track.crossings.length; i++) {
        const c = track.crossings[i];
        const ahead = c.at - car.distance;
        if (c.from !== car.path.id || ahead < 0 || ahead > 3) continue;
        const v = this.limitAt(c.path, 0);
        target = Math.min(target, v + BRAKING * ahead);
      }
    }
    if (this.rash > 0) this.rash -= dt;
    else if (this.mistakes > 0 && this.random() < this.mistakes * dt) this.rash = 0.7;
    target *= this.rash > 0 ? Math.max(1.35, this.share) : this.share;
    // Hold the target, with a little lift when the tail steps out.
    const slide = Math.abs(car.slide);
    const lift = this.rash > 0 ? 0 : Math.max(0, slide - 0.15) * 1.5;
    const hold = car.speed / this.spec.topSpeed + 0.06;
    const wanted = hold + (target - car.speed) * 1.2 - lift;
    return Math.max(0, Math.min(1, wanted));
  }
}

/**
 * A good driver's flying lap in each lane, s, or NaN for one that can't be
 * driven round. On a track that swaps the lanes over every lap, a car drives
 * both in turn, so there both are the average of the two.
 */
export function estimateLaps(track: Track, spec: CarSpec, magnet: MagnetKind): [number, number] {
  const driver = new Driver(track, spec, magnet, 0.92);
  const [right, left] = track.lanes;
  if (right.next?.path !== left) return [flyingLaps(right, driver, 1), flyingLaps(left, driver, 1)];
  const both = flyingLaps(right, driver, 2);
  return [both, both];
}

/** The average of `count` laps from `lane`, after one to get up to speed, s. */
function flyingLaps(lane: Path, driver: Driver, count: number): number {
  const { track } = lane;
  const car = new SlotCar(lane, driver.spec);
  car.magnet = driver.magnet;
  car.place(lane, 0);
  const dt = 1 / 60;
  let laps = 0;
  let began = 0;
  let before = 0;
  for (let t = dt; t < 120; t += dt) {
    if (!car.update(dt, driver.throttle(car, dt))) return Number.NaN;
    const now = car.progress;
    if (now < before - track.lap / 2) {
      // It crossed partway through the step. The lanes can be closer than a step is long.
      const crossed = t - now / car.speed;
      if (laps === 0) began = crossed;
      else if (laps === count) return (crossed - began) / count;
      laps++;
    }
    before = now;
  }
  return Number.NaN;
}
