/**
 * Slot car track, engine-free. A track is a list of pieces with the sizes of
 * real 1:32 plastic track, laid end to end from a start pose; each lane is a
 * chain of straight and curved segments worked out from them, and a car's
 * place is its distance along its lane.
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

export type Piece =
  | { kind: 'straight'; length: number }
  | { kind: 'curve'; radius: number; /** Radians, positive turns left. */ angle: number };

/** A lane's place on the ground: position, heading and curvature (1/m, positive turning left). */
export interface TrackPoint {
  x: number;
  z: number;
  yaw: number;
  curvature: number;
}

interface Segment {
  start: number;
  length: number;
  x: number;
  z: number;
  yaw: number;
  curvature: number;
}

export function createTrackPoint(): TrackPoint {
  return { x: 0, z: 0, yaw: 0, curvature: 0 };
}

/** The signed difference a - b between two angles, in -π to π. */
export function angleDifference(a: number, b: number): number {
  const d = (a - b) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
}

/** One path along the track, `offset` m to the left of its centre line. */
export class Lane {
  readonly segments: Segment[] = [];
  readonly length: number;

  constructor(
    pieces: readonly Piece[],
    startX: number,
    startZ: number,
    startYaw: number,
    readonly offset: number,
  ) {
    let yaw = startYaw;
    let x = startX - Math.cos(yaw) * offset;
    let z = startZ + Math.sin(yaw) * offset;
    let start = 0;
    for (const piece of pieces) {
      let length: number;
      let curvature = 0;
      if (piece.kind === 'straight') {
        length = piece.length;
      } else {
        const turn = Math.sign(piece.angle);
        // The lane on the inside of the bend is tighter.
        const radius = piece.radius - turn * offset;
        length = radius * Math.abs(piece.angle);
        curvature = turn / radius;
      }
      const segment = { start, length, x, z, yaw, curvature };
      this.segments.push(segment);
      const end = createTrackPoint();
      along(segment, length, end);
      x = end.x;
      z = end.z;
      yaw = end.yaw;
      start += length;
    }
    this.length = start;
  }

  /** `distance` brought into 0 to the lane's length. */
  wrap(distance: number): number {
    const d = distance % this.length;
    return d < 0 ? d + this.length : d;
  }

  /** The lane at `distance` m along it (any number of laps), into `out`. */
  at(distance: number, out: TrackPoint): TrackPoint {
    const d = this.wrap(distance);
    const segments = this.segments;
    let i = 0;
    while (i < segments.length - 1 && d >= segments[i + 1].start) i++;
    along(segments[i], d - segments[i].start, out);
    return out;
  }

  /** The distance along the lane of its nearest point to (x, z). */
  nearest(x: number, z: number): number {
    let best = Number.POSITIVE_INFINITY;
    let bestAt = 0;
    for (let i = 0; i < this.segments.length; i++) {
      const s = this.segments[i];
      const dx = x - s.x;
      const dz = z - s.z;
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
      t = Math.max(0, Math.min(s.length, t));
      along(s, t, scratch);
      const ex = x - scratch.x;
      const ez = z - scratch.z;
      const d2 = ex * ex + ez * ez;
      if (d2 < best) {
        best = d2;
        bestAt = s.start + t;
      }
    }
    return this.wrap(bestAt);
  }

  /** How far `to` lies ahead of `from` along the lane, by the shorter way round (negative: behind). */
  ahead(from: number, to: number): number {
    const d = this.wrap(to - from);
    return d > this.length / 2 ? d - this.length : d;
  }
}

const scratch = createTrackPoint();

function along(s: Segment, t: number, out: TrackPoint): void {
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
}

export class Track {
  /** The centre line, for building the model. */
  readonly centre: Lane;
  /** The two slots: 0 on the right of the direction of travel, 1 on the left. */
  readonly lanes: readonly [Lane, Lane];

  constructor(
    readonly pieces: readonly Piece[],
    startX: number,
    startZ: number,
    startYaw: number,
  ) {
    this.centre = new Lane(pieces, startX, startZ, startYaw, 0);
    this.lanes = [
      new Lane(pieces, startX, startZ, startYaw, -SLOT_SPACING / 2),
      new Lane(pieces, startX, startZ, startYaw, SLOT_SPACING / 2),
    ];
  }

  /** How far the end misses the start, m: 0 for a closed loop. */
  get gap(): number {
    const end = createTrackPoint();
    const last = this.centre.segments[this.centre.segments.length - 1];
    along(last, last.length, end);
    const first = this.centre.segments[0];
    return Math.sqrt((end.x - first.x) ** 2 + (end.z - first.z) ** 2);
  }
}

const OVAL_STRAIGHTS = 5;

/**
 * The first track: a plain oval of five straights a side and R2 bends,
 * centred on (x, z) with its straights along X. It starts at the left end of
 * the straight nearest the player and runs to the right, so every bend turns
 * left and lane 0 is the outer one.
 */
export function createOval(x: number, z: number): Track {
  const straights: Piece[] = Array.from({ length: OVAL_STRAIGHTS }, () => ({ kind: 'straight', length: STRAIGHT }));
  const bend: Piece[] = Array.from({ length: 4 }, () => ({ kind: 'curve', radius: RADIUS.R2, angle: Math.PI / 4 }));
  return new Track([...straights, ...bend, ...straights, ...bend], x - (OVAL_STRAIGHTS * STRAIGHT) / 2, z + RADIUS.R2, -Math.PI / 2);
}

/** Where the start gantry stands on the oval, m along the centre line; the grid is just behind it. */
export const GANTRY_AT = 3 * STRAIGHT;
