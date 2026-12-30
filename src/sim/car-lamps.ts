import type { CarModel } from './slot-car.js';

/**
 * Where each car's lamps are, for the light they throw at night
 * (docs/night.md). Metres in
 * the car's own frame: from the middle of the body on the track's surface,
 * nose towards -Z. Each is the middle of a lamp's outer face, as modelled in
 * src/scene-assets/slot-car.scene-asset.ts (test/car-body.test.ts checks
 * they agree).
 */
export interface Lamp {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface CarLamps {
  /** The headlamps, both sides. A single-seater has none, so it doesn't race at night. */
  readonly head: readonly Lamp[];
  readonly tail: readonly Lamp[];
}

/** One on each side, from mm. */
const pair = (x: number, y: number, z: number): Lamp[] => [-1, 1].map((side) => ({ x: (side * x) / 1000, y: y / 1000, z: z / 1000 }));

export const CAR_LAMPS: Record<CarModel, CarLamps> = {
  hypercar: { head: pair(24, 17.2, -72.1), tail: pair(22, 14.5, 78.8) },
  eighties: { head: pair(21.5, 13.7, -70.6), tail: pair(19, 9.5, 78.8) },
  gt: { head: pair(22.8, 14.5, -69.5), tail: pair(18.5, 18.5, 72.2) },
  rally: { head: pair(19.8, 15.9, -63.8), tail: pair(21.5, 19.5, 66.7) },
  formula: { head: [], tail: [{ x: 0, y: 0.0095, z: 0.0797 }] },
  grandprix: { head: [], tail: [] },
  sixties: { head: pair(18.4, 14.1, -59.7), tail: pair(15, 12.4, 63.5) },
};

/** Whether a car can race at night: only by headlamps of its own. */
export const racesAtNight = (model: CarModel): boolean => CAR_LAMPS[model].head.length > 0;

/** Lamps older cars had were yellower than today's: linear red, green and blue. */
export const HEADLAMP_WHITE = [0.86, 0.94, 1] as const;
export const HEADLAMP_WARM = [1, 0.8, 0.46] as const;
export const TAIL_RED = [1, 0.05, 0.025] as const;

/** Tail lamps glow this many times brighter under braking. */
export const BRAKE_GLOW = 2.6;
/** Slower than this a car is only creeping, and its brake lamps are off, m/s. */
const BRAKE_FROM = 0.3;
/** The lamps take about this long to brighten or fade, s, as a bulb does. */
const BULB_TIME = 0.05;

/** How bright a car's tail lamps are, moving from `was`: 1 running, `BRAKE_GLOW` with the trigger let go at speed (a slot car's motor is its brake). */
export function tailGlow(was: number, throttle: number, speed: number, dt: number): number {
  const wanted = throttle < 0.02 && speed > BRAKE_FROM ? BRAKE_GLOW : 1;
  return wanted + (was - wanted) * Math.exp(-dt / BULB_TIME);
}

/** The room lights take this long to go down or come up, s. */
export const DUSK_SECONDS = 1.6;

/** How dark it is, 0 for day to 1 for night, moving from `was`. */
export function nightfall(was: number, night: boolean, dt: number): number {
  const step = dt / DUSK_SECONDS;
  return night ? Math.min(1, was + step) : Math.max(0, was - step);
}
