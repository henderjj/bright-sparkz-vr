import type { SectionKind } from './layout.js';

/**
 * Slot car track, engine-free (docs/track-sections.md). A track is a run of
 * sections with the sizes of real 1:32 plastic track (src/sim/layout.ts).
 * Each slot is a path: a chain of straight and curved segments, and a car's
 * place is its distance along its path. A path has a height, a slope and a
 * bank as well as a place on the ground.
 *
 * Headings are three.js yaws: 0 faces -Z, positive turns left.
 */

/** Track width and the distance between its two slots, m. */
export const TRACK_WIDTH = 0.156;
export const SLOT_SPACING = 0.078;
/** The top of the track above the table, m. */
export const TRACK_THICKNESS = 0.01;
/** Standard straight length, and curve radii at the track's centre line, m. */
export const STRAIGHT = 0.35;
export const RADIUS = { R1: 0.214, R2: 0.37, R3: 0.526, R4: 0.682 } as const;
/** How far apart the slots come in a squeeze, m: narrower than a car. */
export const SQUEEZE_SPACING = 0.04;
/** How a bend is banked: flat, the real sets' 10°, or a speed bowl's 30°. */
export type Bank = 0 | 1 | 2;
/** Each bank's lean, and how much of the bend it eases in and out over, radians. */
export const BANKS: Record<Bank, { lean: number; ease: number }> = {
  0: { lean: 0, ease: 1 },
  1: { lean: (10 * Math.PI) / 180, ease: Math.PI / 8 },
  2: { lean: (30 * Math.PI) / 180, ease: Math.PI / 4 },
};
/** How far a steep bend's outer edge stands above its inner one, m. */
export const STEEP_RISE = TRACK_WIDTH * Math.sin(BANKS[2].lean);
/** How far a banked bend's middle stands above its inner edge, m. */
export const bankLift = (bank: Bank): number => (TRACK_WIDTH / 2) * Math.sin(BANKS[bank].lean);
/** The start line is this far into the start section, m. */
export const LINE_AT = 0.3;

/** One section as it is driven through: where it is entered, and its shape from there. */
export interface Run {
  /** The layout's id for it. */
  section: number;
  kind: SectionKind;
  x: number;
  z: number;
  yaw: number;
  /** 1 turns left, -1 right. */
  turn: number;
  /** Bends: centre-line radius, m, and how far it turns, radians (0: straight on). */
  radius: number;
  angle: number;
  /** Straights: m. */
  length: number;
  /** Height of its two ends above level 0, m. */
  from: number;
  to: number;
  bank: Bank;
  /** The second road through a crossroads. */
  second: boolean;
  /** Which edges have a barrier, seen the way it is driven (src/sim/barriers.ts). */
  barriers?: number;
}

/** A place on a path. */
export interface TrackPoint {
  x: number;
  /** Height of the track's surface above level 0, m. */
  y: number;
  z: number;
  yaw: number;
  /** 1/m, positive turning left. */
  curvature: number;
  /** Climbing, radians. */
  pitch: number;
  /** Leaning into the bend, radians: positive leans left. */
  bank: number;
}

export interface Segment {
  start: number;
  length: number;
  x: number;
  z: number;
  yaw: number;
  curvature: number;
  /** m left of the centre line. */
  offset: number;
  /** Which run it is in, and what part of the run (0 to 1) it covers. */
  run: number;
  u0: number;
  u1: number;
}

export function createTrackPoint(): TrackPoint {
  return { x: 0, y: 0, z: 0, yaw: 0, curvature: 0, pitch: 0, bank: 0 };
}

/** The signed difference a - b between two angles, in -π to π. */
export function angleDifference(a: number, b: number): number {
  const d = (a - b) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
}

/** What a run adds to the plan: heights, slopes at its ends, bank, and where it starts along the centre line. */
interface Profile {
  length: number;
  start: number;
  y0: number;
  y1: number;
  /** Slopes at its two ends, m a run length. */
  m0: number;
  m1: number;
  /** Banked: how far into the banked bend it starts, how far the whole bend turns, radians. */
  bankFrom: number;
  bankTotal: number;
  /** Its full lean, and the turn it takes to reach it, radians. */
  lean: number;
  ease: number;
  turn: number;
  angle: number;
}

function smooth(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

function bankAt(p: Profile, u: number): number {
  if (p.bankTotal === 0) return 0;
  const into = p.bankFrom + u * p.angle;
  return p.turn * p.lean * smooth(into / p.ease) * smooth((p.bankTotal - into) / p.ease);
}

function heightAt(p: Profile, u: number, offset: number): number {
  let y = p.y0;
  if (p.y1 !== p.y0 || p.m0 !== 0 || p.m1 !== 0) {
    const u2 = u * u;
    const u3 = u2 * u;
    y = (2 * u3 - 3 * u2 + 1) * p.y0 + (u3 - 2 * u2 + u) * p.m0 + (3 * u2 - 2 * u3) * p.y1 + (u3 - u2) * p.m1;
  }
  // The inside edge of a banked bend stays down; the rest rises from it.
  const bank = bankAt(p, u);
  return bank === 0 ? y : y + (TRACK_WIDTH / 2 - p.turn * offset) * Math.sin(Math.abs(bank));
}

/** Where a car goes at the end of a path. */
export interface Next {
  path: Path;
  at: number;
}

/** One way along the track: a lane, the centre line, or the crossing in a lane changer. */
export class Path {
  readonly segments: Segment[] = [];
  length = 0;
  next: Next | null = null;

  constructor(
    readonly track: Track,
    /** Its number, the same on every page: lanes 0 and 1, then the crossings. */
    readonly id: number,
  ) {}

  /** `distance` brought into 0 to the path's length. */
  wrap(distance: number): number {
    const d = distance % this.length;
    return d < 0 ? d + this.length : d;
  }

  private segmentAt(d: number): number {
    const segments = this.segments;
    let low = 0;
    let high = segments.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (segments[mid].start <= d) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  /** The path at `distance` m along it (wrapped), into `out`. */
  at(distance: number, out: TrackPoint): TrackPoint {
    const d = distance >= 0 && distance <= this.length ? distance : this.wrap(distance);
    const s = this.segments[this.segmentAt(d)];
    return this.track.along(s, d - s.start, out);
  }

  /** How far along the lap `distance` is, m along the centre line from the start section. */
  progress(distance: number): number {
    const d = distance >= 0 && distance <= this.length ? distance : this.wrap(distance);
    const s = this.segments[this.segmentAt(d)];
    const u = s.u0 + ((d - s.start) / s.length) * (s.u1 - s.u0);
    return this.track.progressAt(s.run, u);
  }

  /** The distance along this path of the place `progress` m along the centre line (for lanes, which cover the whole lap). */
  distanceAt(progress: number): number {
    const p = this.track.wrapLap(progress);
    for (const s of this.segments) {
      const from = this.track.progressAt(s.run, s.u0);
      const to = this.track.progressAt(s.run, s.u1);
      if (p <= to + 1e-9) return s.start + s.length * Math.max(0, Math.min(1, (p - from) / (to - from)));
    }
    return this.length;
  }

  /** How far through its section `distance` is, 0 to 1. */
  through(distance: number): number {
    const s = this.segments[this.segmentAt(distance)];
    return s.u0 + ((distance - s.start) / s.length) * (s.u1 - s.u0);
  }

  /** The number of the section at `distance`, from the start line's. */
  runAt(distance: number): number {
    return this.segments[this.segmentAt(this.wrap(distance))].run;
  }

  /** The kind of section at `distance`. */
  kindAt(distance: number): SectionKind {
    return this.track.runs[this.runAt(distance)].kind;
  }
}

/** A place where a car whose driver asked for it changes lane. */
export interface Crossing {
  from: number;
  /** Where it leaves that lane. */
  at: number;
  path: Path;
}

const scratch = createTrackPoint();
/** Places looked at along a ray, for where it meets a steep bend. */
const RAY_STEPS = 24;

export class Track {
  /** The centre line, for building the model. */
  readonly centre: Path;
  /** The two slots: 0 on the right of the direction of travel at the start, 1 on the left. */
  readonly lanes: readonly [Path, Path];
  /** Lanes, then crossings, by id. */
  readonly paths: Path[];
  readonly crossings: Crossing[] = [];
  /** Lap length along the centre line, m. */
  readonly lap: number;
  /** How far the last end misses the first, m. The gap is spread along the loop. */
  readonly gap: number;
  /** Some of it climbs or leans. */
  readonly hilly: boolean;
  /** Some of it has barriers. */
  readonly fenced: boolean;
  private readonly profiles: Profile[] = [];
  private driftX = 0;
  private driftZ = 0;

  constructor(
    readonly runs: readonly Run[],
    readonly closed: boolean,
  ) {
    this.hilly = runs.some((r) => r.from !== r.to || r.bank > 0);
    this.fenced = runs.some((r) => r.barriers);
    this.profile();
    const last = this.profiles[this.profiles.length - 1];
    this.lap = last ? last.start + last.length : 0;
    this.centre = new Path(this, -1);
    const right = new Path(this, 0);
    const left = new Path(this, 1);
    this.lanes = [right, left];
    this.paths = [right, left];
    // Laid end to end from the first section, so a small gap at the closing joint shows only at the very end.
    let x = runs[0]?.x ?? 0;
    let z = runs[0]?.z ?? 0;
    let yaw = runs[0]?.yaw ?? 0;
    let swapped = false;
    runs.forEach((run, i) => {
      const lay = new Layer(run, i, x, z, yaw);
      lay.plain(this.centre, 0);
      const half = SLOT_SPACING / 2;
      const [onRight, onLeft] = swapped ? [left, right] : [right, left];
      if (run.kind === 'swap') {
        lay.weave(onRight, -half, half);
        lay.weave(onLeft, half, -half);
        swapped = !swapped;
      } else if (run.kind === 'squeeze') {
        const near = SQUEEZE_SPACING / 2;
        lay.weave(onRight, -half, -near, 0, 0.5);
        lay.weave(onRight, -near, -half, 0.5, 1);
        lay.weave(onLeft, half, near, 0, 0.5);
        lay.weave(onLeft, near, half, 0.5, 1);
      } else {
        const starts = [onRight.length, onLeft.length];
        lay.plain(onRight, -half);
        lay.plain(onLeft, half);
        const across = (from: Path, at: number, to: Path, offset: number) => {
          const path = new Path(this, this.paths.length);
          lay.weave(path, offset, -offset);
          path.next = { path: to, at: to.length };
          this.paths.push(path);
          this.crossings.push({ from: from.id, at, path });
        };
        // The curved one goes from the outer lane to the inner only.
        if (run.kind === 'change' || (run.kind === 'changeCurve' && run.turn > 0)) across(onRight, starts[0], onLeft, -half);
        if (run.kind === 'change' || (run.kind === 'changeCurve' && run.turn < 0)) across(onLeft, starts[1], onRight, half);
      }
      const end = lay.end();
      x = end.x;
      z = end.z;
      yaw = end.yaw;
    });
    if (closed) {
      this.centre.next = { path: this.centre, at: 0 };
      right.next = { path: swapped ? left : right, at: 0 };
      left.next = { path: swapped ? right : left, at: 0 };
      this.driftX = runs[0].x - x;
      this.driftZ = runs[0].z - z;
      for (const c of this.crossings) {
        const n = c.path.next!;
        if (n.at >= n.path.length - 1e-6) c.path.next = n.path.next;
      }
    } else if (runs.length > 1) {
      // Pulled apart after its joints were eased to close it: it still ends where its last section does.
      const last = runs[runs.length - 1];
      const end = new Layer(last, runs.length - 1, last.x, last.z, last.yaw).end();
      this.driftX = end.x - x;
      this.driftZ = end.z - z;
    }
    this.gap = Math.sqrt(this.driftX ** 2 + this.driftZ ** 2);
  }

  /** Heights, slopes and banks, which depend on each section's neighbours. */
  private profile(): void {
    const { runs, closed } = this;
    const n = runs.length;
    let start = 0;
    const lengthOf = (r: Run) => (r.angle ? r.radius * r.angle : r.length);
    /** The slope where run i meets the next: none at the foot or top of a hill, halfway along one. */
    const slope = (i: number, j: number): number => {
      if (!closed && (i < 0 || j >= n)) return 0;
      const a = runs[(i + n) % n];
      const b = runs[j % n];
      const ga = (a.to - a.from) / lengthOf(a);
      const gb = (b.to - b.from) / lengthOf(b);
      return ga * gb > 0 ? (ga + gb) / 2 : 0;
    };
    runs.forEach((run, i) => {
      const length = lengthOf(run);
      this.profiles.push({
        length,
        start,
        y0: run.from,
        y1: run.to,
        m0: slope(i - 1, i) * length,
        m1: slope(i, i + 1) * length,
        bankFrom: 0,
        bankTotal: 0,
        lean: 0,
        ease: 1,
        turn: run.turn,
        angle: run.angle,
      });
      start += length;
    });
    const banked = (i: number) => runs[i].bank > 0 && runs[i].angle > 0;
    const follows = (i: number, j: number) => banked(i) && runs[i].bank === runs[j].bank && runs[i].turn === runs[j].turn;
    for (let i = 0; i < n; i++) {
      const before = i > 0 ? i - 1 : closed ? n - 1 : -1;
      if (!banked(i) || (before >= 0 && before !== i && follows(before, i))) continue;
      // The first of a banked bend: measure it, then tell each section its place in it.
      let total = 0;
      let count = 0;
      while (count < n && (count === 0 || follows((i + count - 1) % n, (i + count) % n)) && (closed || i + count < n)) {
        total += runs[(i + count) % n].angle;
        count++;
      }
      const { lean, ease } = BANKS[runs[i].bank];
      // A steep bend too short to reach its full lean leans as far as the same twist takes it by its middle.
      const share = runs[i].bank === 2 ? Math.min(1, total / 2 / ease) : 1;
      let from = 0;
      for (let k = 0; k < count; k++) {
        const p = this.profiles[(i + k) % n];
        p.bankFrom = from;
        p.bankTotal = total;
        p.lean = lean * share;
        p.ease = ease * share;
        from += p.angle;
      }
    }
  }

  progressAt(run: number, u: number): number {
    const p = this.profiles[run];
    return p.start + p.length * u;
  }

  wrapLap(progress: number): number {
    const p = progress % this.lap;
    return p < 0 ? p + this.lap : p;
  }

  /** How far `to` lies ahead of `from`, m along the centre line, by the shorter way round (negative: behind). */
  ahead(from: number, to: number): number {
    const d = this.wrapLap(to - from);
    return d > this.lap / 2 ? d - this.lap : d;
  }

  /** The place `t` m into segment `s`. */
  along(s: Segment, t: number, out: TrackPoint): TrackPoint {
    if (s.curvature === 0) {
      out.x = s.x - Math.sin(s.yaw) * t;
      out.z = s.z - Math.cos(s.yaw) * t;
      out.yaw = s.yaw;
    } else {
      const yaw = s.yaw + s.curvature * t;
      out.x = s.x + (Math.cos(yaw) - Math.cos(s.yaw)) / s.curvature;
      out.z = s.z - (Math.sin(yaw) - Math.sin(s.yaw)) / s.curvature;
      out.yaw = yaw;
    }
    out.curvature = s.curvature;
    const p = this.profiles[s.run];
    const u = s.u0 + (t / s.length) * (s.u1 - s.u0);
    const share = (p.start + p.length * u) / this.lap;
    out.x += this.driftX * share;
    out.z += this.driftZ * share;
    if (p.bankTotal === 0 && p.y0 === p.y1) {
      out.y = p.y0;
      out.pitch = 0;
      out.bank = 0;
      return out;
    }
    out.y = heightAt(p, u, s.offset);
    out.bank = bankAt(p, u);
    if (out.bank !== 0 && s.offset !== 0) {
      // Seen from above, a leaning road is narrower: its slots lie nearer the middle.
      const nearer = s.offset * (1 - Math.cos(out.bank));
      out.x += Math.cos(out.yaw) * nearer;
      out.z -= Math.sin(out.yaw) * nearer;
    }
    const step = 0.01;
    const u0 = Math.max(0, u - step);
    const u1 = Math.min(1, u + step);
    const rise = heightAt(p, u1, s.offset) - heightAt(p, u0, s.offset);
    out.pitch = Math.atan2(rise, ((u1 - u0) / (s.u1 - s.u0)) * s.length);
    return out;
  }

  /** The distance into segment `s` of its nearest point to (x, z). */
  nearestIn(s: Segment, x: number, z: number): number {
    const p = this.profiles[s.run];
    const share = (p.start + (p.length * (s.u0 + s.u1)) / 2) / this.lap;
    const dx = x - this.driftX * share - s.x;
    const dz = z - this.driftZ * share - s.z;
    const forward = -Math.sin(s.yaw) * dx - Math.cos(s.yaw) * dz;
    const left = -Math.cos(s.yaw) * dx + Math.sin(s.yaw) * dz;
    let t: number;
    if (s.curvature === 0) {
      t = forward;
    } else {
      // The angle swept about the bend's middle, which lies 1/curvature to the left.
      const turn = Math.sign(s.curvature);
      const radius = 1 / Math.abs(s.curvature);
      t = Math.atan2(forward, radius - turn * left) * radius;
    }
    return Math.max(0, Math.min(s.length, t));
  }

  /** How high the road is at (x, z), m above level 0, by the centre-line segment `s`; NaN where that isn't under it. */
  surfaceAt(s: Segment, x: number, z: number): number {
    const p = this.along(s, this.nearestIn(s, x, z), scratch);
    const dx = x - p.x;
    const dz = z - p.z;
    const half = (TRACK_WIDTH / 2) * Math.cos(p.bank);
    if (dx * dx + dz * dz > half * half) return Number.NaN;
    return p.bank === 0 ? p.y : p.y - (Math.sin(p.yaw) * dz - Math.cos(p.yaw) * dx) * Math.tan(p.bank);
  }

  /**
   * How far along the ray from (x, y, z) towards the unit vector (ax, ay, az)
   * it meets the steep bends' road, m, or Infinity; heights are above level 0.
   * They stand too high to be pointed at as if they lay flat.
   */
  meetsSteep(x: number, y: number, z: number, ax: number, ay: number, az: number): number {
    let best = Number.POSITIVE_INFINITY;
    if (ay > -0.01) return best;
    for (const s of this.centre.segments) {
      const run = this.runs[s.run];
      if (run.bank !== 2) continue;
      // From just above its outer edge down to its inner one.
      const from = Math.max(0, (run.from + STEEP_RISE + 0.002 - y) / ay);
      const to = (run.from - y) / ay;
      const step = (to - from) / RAY_STEPS;
      let above = Number.NaN;
      for (let i = 0; i <= RAY_STEPS; i++) {
        const t = from + i * step;
        const gap = y + ay * t - this.surfaceAt(s, x + ax * t, z + az * t);
        if (gap <= 0 && above > 0) {
          best = Math.min(best, t - (step * gap) / (gap - above));
          break;
        }
        above = gap;
      }
    }
    return best;
  }

  /** The distance along `path` of its nearest point to (x, z), whatever its height. */
  nearest(path: Path, x: number, z: number): number {
    let best = Number.POSITIVE_INFINITY;
    let bestAt = 0;
    for (let i = 0; i < path.segments.length; i++) {
      const s = path.segments[i];
      const t = this.nearestIn(s, x, z);
      this.along(s, t, scratch);
      const d2 = (x - scratch.x) ** 2 + (z - scratch.z) ** 2;
      if (d2 < best) {
        best = d2;
        bestAt = s.start + t;
      }
    }
    return bestAt;
  }
}

/** Lays segments through one run, entered at (x, z) heading `yaw`. */
class Layer {
  constructor(
    private run: Run,
    private index: number,
    private x: number,
    private z: number,
    private yaw: number,
  ) {}

  /** The place `u` (0 to 1) through the run, `offset` m left of its centre line. */
  private pose(u: number, offset: number): { x: number; z: number; yaw: number } {
    const r = this.run;
    let { x, z, yaw } = this;
    if (r.angle) {
      const end = yaw + r.turn * r.angle * u;
      x += r.turn * r.radius * (Math.cos(end) - Math.cos(yaw));
      z -= r.turn * r.radius * (Math.sin(end) - Math.sin(yaw));
      yaw = end;
    } else {
      x -= Math.sin(yaw) * r.length * u;
      z -= Math.cos(yaw) * r.length * u;
    }
    return { x: x - Math.cos(yaw) * offset, z: z + Math.sin(yaw) * offset, yaw };
  }

  end(): { x: number; z: number; yaw: number } {
    return this.pose(1, 0);
  }

  private add(path: Path, s: Omit<Segment, 'start' | 'run'>): void {
    path.segments.push({ ...s, start: path.length, run: this.index });
    path.length += s.length;
  }

  /** Straight on, or round the bend, at a steady `offset`. */
  plain(path: Path, offset: number): void {
    const r = this.run;
    const p = this.pose(0, offset);
    const radius = r.radius - r.turn * offset;
    const length = r.angle ? radius * r.angle : r.length;
    this.add(path, { ...p, length, curvature: r.angle ? r.turn / radius : 0, offset, u0: 0, u1: 1 });
  }

  /** From one offset to another in two smooth arcs that leave and join along the track. */
  weave(path: Path, from: number, to: number, u0 = 0, u1 = 1): void {
    const a = this.pose(u0, from);
    const b = this.pose(u1, to);
    const [ax, az] = [-Math.sin(a.yaw), -Math.cos(a.yaw)];
    const [bx, bz] = [-Math.sin(b.yaw), -Math.cos(b.yaw)];
    const vx = b.x - a.x;
    const vz = b.z - a.z;
    // The classic biarc: equal tangent lengths d at both ends.
    const k = 2 * (1 - (ax * bx + az * bz));
    const vt = vx * (ax + bx) + vz * (az + bz);
    const v2 = vx * vx + vz * vz;
    const d = k < 1e-9 ? v2 / (4 * (vx * bx + vz * bz)) : (-vt + Math.sqrt(vt * vt + k * v2)) / k;
    const mx = (a.x + b.x + d * (ax - bx)) / 2;
    const mz = (a.z + b.z + d * (az - bz)) / 2;
    const um = (u0 + u1) / 2;
    const turned = this.arc(path, a.x, a.z, a.yaw, mx, mz, from, u0, um);
    this.arc(path, mx, mz, turned, b.x, b.z, to, um, u1);
  }

  private arc(path: Path, x: number, z: number, yaw: number, toX: number, toZ: number, offset: number, u0: number, u1: number): number {
    const cx = toX - x;
    const cz = toZ - z;
    const chord = Math.sqrt(cx * cx + cz * cz);
    // Half the turn is the angle from the heading to the chord.
    const half = angleDifference(Math.atan2(-cx, -cz), yaw);
    const curvature = Math.abs(half) < 1e-6 ? 0 : (2 * Math.sin(half)) / chord;
    const length = curvature === 0 ? chord : (2 * half) / curvature;
    this.add(path, { x, z, yaw, length, curvature, offset, u0, u1 });
    return yaw + 2 * half;
  }
}
