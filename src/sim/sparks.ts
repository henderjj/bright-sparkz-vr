import type { SlotCar } from './slot-car.js';
import { SPIN_OFF } from './slot-car.js';

/**
 * The sparks from the cars' pickups, engine-free (docs/sparks.md): a fixed
 * pool of small bright streaks that fly, fall, bounce once or twice and fade.
 * Nothing is allocated after construction.
 */

/** The most sparks alive at once. */
export const MAX_SPARKS = 300;
const GRAVITY = 9.81;
/** How much speed a spark keeps as it bounces. */
const BOUNCE = 0.45;

export type SparkLevel = 'full' | 'reduced' | 'off';
/** Each setting's share of the sparks and their brightness. */
export const SPARK_LEVELS: Record<SparkLevel, { count: number; brightness: number }> = {
  full: { count: 1, brightness: 1 },
  reduced: { count: 0.35, brightness: 0.6 },
  off: { count: 0, brightness: 0 },
};

/** A kind of spark: colour (linear, 0 to 1), how long it lives, s, and how fast it leaves, m/s. */
export interface SparkKind {
  color: readonly [number, number, number];
  life: number;
  speed: number;
}
/** Pulling away: short blue-white crackle at the rails. */
export const CRACKLE: SparkKind = { color: [0.55, 0.78, 1], life: 0.2, speed: 1.1 };
/** The tail sliding: an orange stream. */
export const STREAM: SparkKind = { color: [1, 0.36, 0.05], life: 0.34, speed: 1.1 };
/** Crossing a gap in the rails: one bright snap. */
export const SNAP: SparkKind = { color: [0.7, 0.86, 1], life: 0.16, speed: 1.5 };
/** Leaving the slot: a shower that bounces on the table. */
export const SHOWER: SparkKind = { color: [1, 0.5, 0.1], life: 0.9, speed: 1.6 };

/** Sparks a second as a car pulls away hard: current near full at low speed. */
export function crackleRate(current: number, speed: number): number {
  if (current < 0.45 || speed > 2) return 0;
  return 260 * ((current - 0.45) / 0.55) * (1 - speed / 2);
}

/** The slide at which the stream starts, radians (about 7 degrees). */
const STREAM_FROM = 0.12;
/** Sparks a second from a sliding tail, thicker as the car nears its limit. */
export function streamRate(slide: number, speed: number): number {
  const s = Math.abs(slide);
  if (s < STREAM_FROM || speed < 0.3) return 0;
  return 90 + 210 * Math.min(1, (s - STREAM_FROM) / (SPIN_OFF - STREAM_FROM));
}

/** How hard a car in the slot is sparking, 0 to 1, for its crackle and glow. */
export function sparkIntensity(car: SlotCar): number {
  return Math.min(1, Math.max(crackleRate(car.current, car.speed) / 260, streamRate(car.slide, car.speed) / 300));
}

export class SparkPool {
  /** Sparks alive: the first `count` of each array. */
  count = 0;
  readonly position = new Float32Array(MAX_SPARKS * 3);
  readonly velocity = new Float32Array(MAX_SPARKS * 3);
  readonly color = new Float32Array(MAX_SPARKS * 3);
  readonly age = new Float32Array(MAX_SPARKS);
  readonly life = new Float32Array(MAX_SPARKS);

  constructor(private readonly random: () => number = Math.random) {}

  /**
   * Throw off `n` sparks of `kind` at (x, y, z), sharing the source's motion
   * (vx, vz) in part. They are spread along the way it came in the last `dt`
   * seconds, so a fast car leaves a stream and not a clump a frame. Full, the
   * pool drops the new ones.
   */
  emit(kind: SparkKind, n: number, x: number, y: number, z: number, vx: number, vz: number, dt = 0): void {
    const random = this.random;
    for (let k = 0; k < n && this.count < MAX_SPARKS; k++) {
      const i = this.count++;
      const at = i * 3;
      const way = random() * 2 * Math.PI;
      const out = kind.speed * (0.35 + 0.65 * random());
      const rise = 0.25 + 0.65 * random();
      const flat = Math.sqrt(1 - rise * rise);
      const back = random() * dt;
      this.position[at] = x - vx * back;
      this.position[at + 1] = y;
      this.position[at + 2] = z - vz * back;
      this.velocity[at] = Math.cos(way) * out * flat + vx * 0.4;
      this.velocity[at + 1] = out * rise;
      this.velocity[at + 2] = Math.sin(way) * out * flat + vz * 0.4;
      this.color[at] = kind.color[0];
      this.color[at + 1] = kind.color[1];
      this.color[at + 2] = kind.color[2];
      this.age[i] = 0;
      this.life[i] = kind.life * (0.5 + 0.5 * random());
    }
  }

  /** Fly every spark on `dt` seconds; `floor` gives the height they bounce at under (x, z). */
  update(dt: number, floor: (x: number, z: number) => number): void {
    let i = 0;
    while (i < this.count) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        this.move(--this.count, i);
        continue;
      }
      const at = i * 3;
      const p = this.position;
      const v = this.velocity;
      v[at + 1] -= GRAVITY * dt;
      const was = p[at + 1];
      p[at] += v[at] * dt;
      p[at + 1] += v[at + 1] * dt;
      p[at + 2] += v[at + 2] * dt;
      const ground = floor(p[at], p[at + 2]);
      if (p[at + 1] < ground && was >= ground - 0.02 && v[at + 1] < 0) {
        p[at + 1] = ground;
        v[at] *= 0.7;
        v[at + 1] *= -BOUNCE;
        v[at + 2] *= 0.7;
      }
      i++;
    }
  }

  /** How hot spark `i` still is, 1 as it leaves to 0 as it dies. */
  heat(i: number): number {
    const left = 1 - this.age[i] / this.life[i];
    return Math.sqrt(left);
  }

  clear(): void {
    this.count = 0;
  }

  private move(from: number, to: number): void {
    if (from === to) return;
    this.age[to] = this.age[from];
    this.life[to] = this.life[from];
    for (let k = 0; k < 3; k++) {
      this.position[to * 3 + k] = this.position[from * 3 + k];
      this.velocity[to * 3 + k] = this.velocity[from * 3 + k];
      this.color[to * 3 + k] = this.color[from * 3 + k];
    }
  }
}
