import type { CarModel } from './slot-car.js';

/**
 * Where each car's lamps are, for anything that shines from them. Metres in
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
  /** The headlamps, both sides. A single-seater has none. */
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
