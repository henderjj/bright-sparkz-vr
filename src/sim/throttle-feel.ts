/**
 * What the throttle hand feels, engine-free (docs/driving.md): the crunch of an
 * old hand controller, whose wiper drags over the turns of a wire-wound
 * resistor, and the rumble of the car's tail sliding.
 *
 * A controller plays one buzz at a time and a new one cuts the last short, so
 * both come from here: a crunch in a slide rides on top of the rumble and the
 * rumble carries straight on, and neither cuts off a one-off such as a crash.
 */

/** Turns of wire felt from rest to flat out. Chosen to feel right, not counted on a real one. */
export const TURNS = 24;
const TURN = 1 / TURNS;
/** One turn's tick: this long, ms, and between these strengths, as no two turns sit alike. */
const TICK_MS = 14;
const TICK_SOFT = 0.22;
const TICK_HARD = 0.5;
/** Each further turn crossed in the same frame adds this much, up to TICK_MOST: a quick pull rasps. */
const TICK_MORE = 0.08;
const TICK_MOST = 0.65;
/** The trigger meeting its stop flat out, and its spring putting it back to rest. */
const STOP = 0.8;
const REST = 0.55;
const STOP_MS = 24;
/** The trigger must come this far off a stop to knock on it again. */
const OFF_STOP = 0.1;
/** The slide's rumble comes in overlapping pulses, this often, s, and this long, ms. */
const RUMBLE_EVERY = 0.05;
const RUMBLE_MS = 60;

export type Crunch = 'full' | 'light' | 'off';
const SHARE: Record<Crunch, number> = { full: 1, light: 0.5, off: 0 };

/** How hard turn `n` ticks, always the same for the same turn. */
export function turnStrength(n: number): number {
  const s = Math.sin(n * 12.9898) * 43758.5453;
  return TICK_SOFT + (TICK_HARD - TICK_SOFT) * (s - Math.floor(s));
}

export class ThrottleFeel {
  /** The buzz to play when `update` says so. */
  strength = 0;
  ms = 0;
  /** Ticks and knocks so far, for tests. */
  crunches = 0;

  /** The turn the wiper is on. It must go a whole turn from here to tick, so a still finger is quiet. */
  private turn = 0;
  private held = false;
  private offRest = false;
  private offStop = true;
  /** Seconds left of a one-off buzz, and until the next pulse of the rumble. */
  private busy = 0;
  private rumbleIn = 0;

  /** A one-off buzz of `ms` has just been sent to this hand: let it finish. */
  yieldTo(ms: number): void {
    this.busy = ms / 1000;
  }

  /**
   * Follow the trigger, pulled `pull` (0 to 1, or -1 while the hand controller
   * isn't in the hand), with the tail's rumble at `rumble` (0 for none).
   * True if there is a buzz to play now.
   */
  update(pull: number, crunch: Crunch, rumble: number, dt: number): boolean {
    const tap = this.follow(pull) * SHARE[crunch];
    const busy = this.busy > 0;
    this.busy -= dt;
    this.rumbleIn -= dt;
    if (busy) return false;
    if (tap > 0) {
      this.crunches++;
      this.strength = Math.min(1, rumble + tap);
      // The rumble takes over again as the tick ends.
      this.rumbleIn = this.ms / 1000;
      return true;
    }
    if (rumble <= 0 || this.rumbleIn > 0) return false;
    this.rumbleIn = RUMBLE_EVERY;
    this.strength = rumble;
    this.ms = RUMBLE_MS;
    return true;
  }

  /** How hard the trigger knocks or ticks in getting to `pull`, 0 for not at all; sets `ms`. */
  private follow(pull: number): number {
    if (pull < 0) {
      this.held = false;
      return 0;
    }
    if (!this.held) {
      // Just picked up: start from wherever the finger is.
      this.held = true;
      this.turn = Math.floor(pull * TURNS);
      this.offRest = pull > OFF_STOP;
      this.offStop = pull < 1 - OFF_STOP;
      return 0;
    }
    const moved = Math.trunc((pull - this.turn * TURN) / TURN + (pull > this.turn * TURN ? 1e-6 : -1e-6));
    this.turn += moved;
    if (pull > OFF_STOP) this.offRest = true;
    if (pull < 1 - OFF_STOP) this.offStop = true;
    if (pull >= 1 && this.offStop) {
      this.offStop = false;
      this.ms = STOP_MS;
      return STOP;
    }
    if (pull <= 0 && this.offRest) {
      this.offRest = false;
      this.ms = STOP_MS;
      return REST;
    }
    if (moved === 0) return 0;
    this.ms = TICK_MS;
    return Math.min(TICK_MOST, turnStrength(this.turn) + TICK_MORE * (Math.abs(moved) - 1));
  }
}
