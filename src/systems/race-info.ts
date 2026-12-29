import type { MagnetKind } from '../sim/slot-car.js';
import { LIGHT_EVERY, MAX_CARS, type RacePhase } from '../sim/race.js';

/**
 * What the race allows each car this frame, kept by RaceSystem for the
 * systems that drive cars, on this page's own clock (performance.now, ms).
 */
export const raceInfo = {
  phase: 'open' as RacePhase,
  /** When the lights go (or went) out. */
  goAt: 0,
  /** One light's time before the first comes on. */
  lightsFrom: 0,
  /** The magnet every car must have, or null for each player's own choice. */
  magnet: null as MagnetKind | null,
  /** Each car has no power until this time (a jump start). */
  cutUntil: new Float64Array(MAX_CARS),
  /** The chequered flag is out for each car: the game drives it slowly round to the start. */
  flagged: Array.from({ length: MAX_CARS }, () => false),
  /** Everything stands still: the opponent stepped away in a race. */
  held: false,
  /** Someone has started the game, for everyone at the table: a race, or free running from the grid. */
  started: new Set<() => void>(),
};

/** Everyone is on the grid and the first light is still to come: no car has power yet. */
export function gridWait(now: number): boolean {
  return raceInfo.phase === 'lights' && now < raceInfo.lightsFrom + LIGHT_EVERY * 1000;
}
