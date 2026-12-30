/**
 * Time trial (docs/racing.md): times laps to the hundredth, keeps the best,
 * and plays the best back as a ghost. Engine-free. A lap is a list of where
 * the car was, 20 times a second.
 */

const EVERY = 0.05;
/** No lap is longer than this, s: past it the recording stops and the lap doesn't count. */
const LONGEST = 180;
/** No lap is quicker than this, s. */
const LEAST = 0.8;

export interface GhostLap {
  /** s */
  time: number;
  /** Path id (-1 while off the track), distance along it, mm, and the body's angle, milliradians, three numbers a sample. */
  steps: number[];
}

export interface GhostPose {
  path: number;
  distance: number;
  angle: number;
}

export class LapTimer {
  /** Seconds into this lap, or -1 before the line is first crossed. */
  time = -1;
  last = 0;
  best: GhostLap | null = null;
  /** The car has been off the track this lap, so it won't count. */
  invalid = false;
  private travelled = 0;
  private steps: number[] = [];

  constructor(private lap: number) {}

  /** A new track or car, with its record so far. */
  reset(lap: number, best: GhostLap | null): void {
    this.lap = lap;
    this.best = best;
    this.last = 0;
    this.restart(0);
  }

  /** The car was put on the grid, `behind` m before the line (or past it, if negative). */
  restart(behind: number): void {
    this.time = -1;
    this.invalid = false;
    // A car standing exactly on the line has still to cross it.
    this.travelled = -(behind || 1e-6);
    this.steps.length = 0;
  }

  /**
   * The car moved `by` m round the lap in `dt` s, and is now at `pose` going
   * `speed` m/s. Returns 'best' or 'lap' when that finished one that counts:
   * a lap the car came off in doesn't, and the next begins at the line.
   */
  move(by: number, dt: number, speed: number, pose: Readonly<GhostPose>): 'lap' | 'best' | null {
    const before = this.travelled;
    this.travelled += by;
    if (this.time >= 0) this.time += dt;
    let done: 'lap' | 'best' | null = null;
    // The line: where the lap first begins, then once a lap after that. A car
    // that came off just past it and was put back behind it begins afresh.
    const line = this.time < 0 || (this.invalid && before < 0) ? 0 : this.lap;
    if (before < line && this.travelled >= line) {
      // It was crossed a little before now.
      const since = speed > 0 ? Math.min(dt, (this.travelled - line) / speed) : 0;
      if (!this.invalid && this.time >= LEAST && this.time < LONGEST) {
        this.last = this.time - since;
        done = 'lap';
        if (!this.best || this.last < this.best.time) {
          this.best = { time: this.last, steps: this.steps };
          done = 'best';
        }
      }
      this.steps = [];
      this.time = since;
      this.travelled -= line;
      this.invalid = false;
    }
    if (this.time >= 0 && pose.path < 0) this.invalid = true;
    if (this.time >= 0 && this.time < LONGEST) {
      while (this.steps.length / 3 <= this.time / EVERY) {
        this.steps.push(pose.path, Math.round(pose.distance * 1000), Math.round(pose.angle * 1000));
      }
    }
    return done;
  }
}

/** Where the ghost is `time` seconds into its lap; false when it is off the track or done. */
export function ghostAt(lap: GhostLap, time: number, out: GhostPose): boolean {
  const count = lap.steps.length / 3;
  const at = time / EVERY;
  const i = Math.floor(at);
  if (time < 0 || i >= count) return false;
  const a = i * 3;
  out.path = lap.steps[a];
  if (out.path < 0) return false;
  let distance = lap.steps[a + 1];
  let angle = lap.steps[a + 2];
  const b = a + 3;
  // Between samples on one path; at a join or a put-back it steps.
  if (i + 1 < count && lap.steps[b] === out.path && Math.abs(lap.steps[b + 1] - distance) < 500) {
    const f = at - i;
    distance += (lap.steps[b + 1] - distance) * f;
    angle += (lap.steps[b + 2] - angle) * f;
  }
  out.distance = distance / 1000;
  out.angle = angle / 1000;
  return true;
}

/** A stored ghost, or null if it isn't one. */
export function readGhost(text: string | null): GhostLap | null {
  if (!text) return null;
  try {
    const lap = JSON.parse(text) as Partial<GhostLap>;
    if (!(Number(lap.time) >= LEAST) || !Array.isArray(lap.steps) || lap.steps.length % 3 !== 0) return null;
    if (lap.steps.length > (LONGEST / EVERY + 2) * 3 || !lap.steps.every((n) => Number.isFinite(n))) return null;
    return { time: Number(lap.time), steps: lap.steps };
  } catch {
    return null;
  }
}
