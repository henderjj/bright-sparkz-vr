import { MAX_CARS, type RacePhase } from '../sim/race.js';

/**
 * What the race allows each car this frame, kept by RaceSystem for the
 * systems that drive cars, on this page's own clock (performance.now, ms).
 */
export const raceInfo = {
  phase: 'open' as RacePhase,
  /** When the lights go (or went) out. */
  goAt: 0,
  /** Each car has no power until this time (a jump start). */
  cutUntil: new Float64Array(MAX_CARS),
  /** Everything stands still: the crewmate stepped away in a race. */
  held: false,
};
