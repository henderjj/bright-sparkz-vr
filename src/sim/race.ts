/**
 * The race, engine-free (docs/racing.md): the start lights, laps, times and
 * places. Only the host runs it, on its own clock; it tells the guest what
 * the board and the lights show. Times are seconds.
 */

/** Two cars race: the player's, and an opponent's or a computer's. */
export const MAX_CARS = 2;
export type RaceMode = 'free' | 'race' | 'trial';
/**
 * open: no race on, laps are timed all the same. lights: on the grid, first
 * with no lights and no power, then the five lights coming on. racing. done: the result stands until the next start.
 */
export type RacePhase = 'open' | 'lights' | 'racing' | 'done';

/** On the grid with no lights on and no power to any car, so everyone sees a race is coming, s. The first light ends it. */
export const GRID_WAIT = 3;
/** The lights come on one a second, then all go out after a random wait, s. */
export const LIGHTS = 5;
export const LIGHT_EVERY = 1;
const HOLD_LEAST = 0.6;
const HOLD_MOST = 2.4;
/** Moving more than this before they go out is a jump start, m, and costs this long without power, s. */
const JUMP = 0.02;
export const JUMP_CUT = 1;
/** Once someone has won, the others have this long to finish, s. */
const FINISH_WITHIN = 20;
/** No lap is quicker than this, s: a car wobbling about the line hasn't done one. */
const LEAST_LAP = 0.8;

export interface Standing {
  active: boolean;
  /** Laps done in this race (or since the grid, when open). */
  laps: number;
  /** m travelled past the start line, less than 0 on the grid. */
  distance: number;
  /** Last and best lap, s; 0 for none. */
  last: number;
  best: number;
  /** Race time at the finish, s; 0 until then. */
  finish: number;
  /** 1 for the leader; 0 when not racing. */
  place: number;
  /** No power until this time, s. */
  cutUntil: number;
  jumped: boolean;
}

export interface RaceRules {
  laps: number;
  /** Two halves, the cars changing lanes between them. */
  halves: boolean;
}

function createStanding(): Standing {
  return { active: false, laps: 0, distance: 0, last: 0, best: 0, finish: 0, place: 0, cutUntil: 0, jumped: false };
}

export class Race {
  phase: RacePhase = 'open';
  readonly rules: RaceRules = { laps: 10, halves: false };
  readonly cars: Standing[] = Array.from({ length: MAX_CARS }, createStanding);
  /** 0 for the first half, or the whole race; 1 for the second. */
  half = 0;
  /** One light's time before the first comes on, and when they go (or went) out. */
  lightsFrom = 0;
  goAt = 0;
  /** Goes up whenever something the board shows changes. */
  version = 0;
  private lap = 1;
  private lapFrom = new Float64Array(MAX_CARS);
  private gridAt = new Float64Array(MAX_CARS);
  /** The car has been off the track in this lap of a time trial, so its time won't stand. */
  private spoiled: boolean[] = Array.from({ length: MAX_CARS }, () => false);
  private wonAt = 0;
  /** Time raced before the second half began, s. */
  private before = 0;

  constructor(private readonly random: () => number = Math.random) {}

  /** Laps are now `lap` m long (a new track), and nothing counted before stands. */
  setLap(lap: number): void {
    this.lap = lap;
    this.open();
  }

  setActive(id: number, active: boolean): void {
    const car = this.cars[id];
    if (car.active === active) return;
    const { cutUntil } = car;
    Object.assign(car, createStanding(), { active, cutUntil });
    this.lapFrom[id] = -1;
    this.version++;
  }

  /** No race: everyone drives as they like, their laps timed. */
  open(): void {
    this.phase = 'open';
    this.half = 0;
    for (let i = 0; i < MAX_CARS; i++) {
      Object.assign(this.cars[i], createStanding(), { active: this.cars[i].active });
      this.lapFrom[i] = -1;
      this.spoiled[i] = false;
    }
    this.version++;
  }

  /** A car was put somewhere `distance` m past the start line (before it, when negative) and starts its lap afresh. */
  placed(id: number, distance: number): void {
    const car = this.cars[id];
    if (this.phase === 'racing' || this.phase === 'done') return;
    car.distance = distance + (this.half ? car.laps * this.lap : 0);
    this.gridAt[id] = car.distance;
    if (this.phase === 'open') {
      car.laps = 0;
      car.distance = distance;
    }
    this.lapFrom[id] = -1;
    this.spoiled[id] = false;
  }

  /** Cars are on the grid: begin the wait, then the lights. */
  start(now: number): void {
    if (this.half === 0) {
      for (const car of this.cars) Object.assign(car, createStanding(), { active: car.active, distance: car.distance });
      this.before = 0;
    }
    this.wonAt = 0;
    this.phase = 'lights';
    this.lightsFrom = now + GRID_WAIT - LIGHT_EVERY;
    this.goAt = this.lightsFrom + LIGHTS * LIGHT_EVERY + HOLD_LEAST + (HOLD_MOST - HOLD_LEAST) * this.random();
    for (const car of this.cars) {
      car.jumped = false;
      car.cutUntil = 0;
    }
    this.version++;
  }

  /** The start is held back `by` seconds (the opponent stepped away). */
  hold(by: number): void {
    this.lightsFrom += by;
    this.goAt += by;
    if (this.wonAt) this.wonAt += by;
    for (let i = 0; i < MAX_CARS; i++) {
      if (this.lapFrom[i] >= 0) this.lapFrom[i] += by;
      if (this.cars[i].cutUntil > 0) this.cars[i].cutUntil += by;
    }
  }

  /** The chequered flag is out for car `id`: it has finished, or the race is over. It goes slowly round to the start. */
  flagged(id: number): boolean {
    return this.cars[id].active && (this.phase === 'done' || (this.phase === 'racing' && this.cars[id].finish > 0));
  }

  /** Every car still in it has one lap to go (Practice). */
  lastLap(): void {
    if (this.phase !== 'racing' && this.phase !== 'lights') return;
    if (this.rules.halves) this.half = 1;
    for (let i = 0; i < MAX_CARS; i++) {
      const car = this.cars[i];
      if (car.finish > 0) continue;
      const on = (this.rules.laps - 1 - car.laps) * this.lap;
      car.laps = this.rules.laps - 1;
      car.distance += on;
      this.gridAt[i] += on;
    }
    this.version++;
  }

  /** How many lights are on. */
  lights(now: number): number {
    if (this.phase !== 'lights' || now >= this.goAt) return 0;
    return Math.max(0, Math.min(LIGHTS, Math.floor((now - this.lightsFrom) / LIGHT_EVERY)));
  }

  /** Car `id` came off in a time trial: the lap it is on gets no time. */
  spoil(id: number): void {
    this.spoiled[id] = true;
  }

  /** Car `id` moved `by` m on round the track (negative: put back behind where it was). */
  moved(id: number, by: number, now: number): void {
    const car = this.cars[id];
    if (!car.active || car.finish > 0 || by === 0) return;
    car.distance += by;
    if (this.phase === 'lights') {
      // Nobody has power before the first light, so a car nudged or still rolling then hasn't jumped.
      if (now < this.lightsFrom + LIGHT_EVERY) this.gridAt[id] = car.distance;
      else if (!car.jumped && now < this.goAt && car.distance > this.gridAt[id] + JUMP) {
        car.jumped = true;
        car.cutUntil = this.goAt + JUMP_CUT;
        this.version++;
      }
      return;
    }
    if (this.phase === 'done') return;
    // The first time over the line starts the lap; every time after ends one.
    const laps = Math.floor(car.distance / this.lap);
    if (this.lapFrom[id] < 0 && car.distance >= 0) this.lapFrom[id] = now;
    const spoiled = this.spoiled[id];
    if (laps <= car.laps) {
      // Put back behind the line it had just crossed: the lap begins afresh there.
      if (spoiled && laps > Math.floor((car.distance - by) / this.lap)) {
        this.lapFrom[id] = now;
        this.spoiled[id] = false;
      }
      return;
    }
    const took = this.lapFrom[id] >= 0 && !spoiled ? now - this.lapFrom[id] : 0;
    this.spoiled[id] = false;
    car.laps = laps;
    this.lapFrom[id] = now;
    if (took >= LEAST_LAP) {
      car.last = took;
      if (car.best === 0 || took < car.best) car.best = took;
    }
    this.version++;
    if (this.phase === 'racing' && laps >= this.rules.laps) {
      car.finish = this.before + now - this.goAt;
      if (!this.wonAt) this.wonAt = now;
    }
  }

  /**
   * Move the race on. Returns 'halfway' when the first half has just ended:
   * put the cars back on the grid in each other's lanes and call `start`.
   */
  update(now: number): 'halfway' | null {
    if (this.phase === 'lights' && now >= this.goAt) {
      this.phase = 'racing';
      for (let i = 0; i < MAX_CARS; i++) this.lapFrom[i] = -1;
      this.version++;
    }
    if (this.phase !== 'racing') return null;
    this.rank();
    const halfway = this.rules.laps / 2;
    if (this.rules.halves && this.half === 0) {
      for (const car of this.cars) {
        if (!car.active || car.laps < halfway) continue;
        this.half = 1;
        this.before = now - this.goAt;
        this.version++;
        return 'halfway';
      }
    }
    if (this.wonAt) {
      let running = false;
      for (const car of this.cars) if (car.active && car.finish === 0) running = true;
      if (!running || now > this.wonAt + FINISH_WITHIN) {
        this.phase = 'done';
        this.version++;
      }
    }
    return null;
  }

  private rank(): void {
    for (const car of this.cars) {
      if (!car.active) continue;
      let place = 1;
      for (const other of this.cars) {
        if (other === car || !other.active) continue;
        const ahead = other.finish > 0 ? car.finish === 0 || other.finish < car.finish : car.finish === 0 && other.distance > car.distance;
        if (ahead) place++;
      }
      if (car.place !== place) {
        car.place = place;
        this.version++;
      }
    }
  }
}

/** Minutes, seconds and hundredths, as a lap time is written. */
export function lapTime(seconds: number): string {
  if (!(seconds > 0)) return '-';
  const m = Math.floor(seconds / 60);
  const s = (seconds - m * 60).toFixed(2);
  return m > 0 ? `${m}:${s.padStart(5, '0')}` : s;
}
