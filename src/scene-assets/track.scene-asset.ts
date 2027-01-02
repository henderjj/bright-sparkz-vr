import { BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, Euler, Mesh, Quaternion } from '@iwsdk/core';
import { BARRIER, LEFT, RIGHT } from '../sim/barriers.js';
import { chainsOf, type Section, sectionAt } from '../sim/layout.js';
import type { RaceStyle } from '../sim/slot-car.js';
import { TABLE } from '../sim/play-area.js';
import {
  createTrackPoint,
  LINE_AT,
  type Run,
  type Segment,
  SLOT_SPACING,
  Track,
  TRACK_THICKNESS,
  TRACK_WIDTH,
  type TrackPoint,
} from '../sim/track.js';
import { mergeParts, type Part, shade } from './lowpoly.js';
import { createTrackMaterial, NO_SLOT, plainForTrack, RAIL_OUT } from './track-material.js';

/**
 * The track laid on the table (docs/track-sections.md), built from its layout
 * as one mesh (one draw call): road, slots and rails, kerbs, banking, ramps,
 * bridge pillars and the start gantry. The road follows the same paths the
 * cars drive, so the slots are always where the guide pins go.
 *
 * The slots, rails and edge lines are a few millimetres wide, less than a
 * pixel across the table, so they are not faces of their own, which shimmer.
 * The road's corners carry how far they are from each slot, and the material
 * paints them on, smoothed over each pixel (track-material.ts).
 */

const ASPHALT = 0x33363b;
const UNDERSIDE = 0x1f2125;
const SLOT = 0x0c0d0f;
const LINE = 0xe9e6dc;
const KERB = 0xc23b2e;
const GANTRY = 0x23262b;
const BRASS = 0xc89b3c;
const LAMP_OFF = 0x3a100e;
const PILLAR = 0xb9862f;
const CHANGER = 0x2f4a5e;
/** Barriers: red and white blocks today, plain steel in the sixties. */
const BLOCKS = [0xd0402f, 0xf0ede4] as const;
/** The posts that clip a barrier to the road. */
const POST = 0x7f868c;

const HALF = TRACK_WIDTH / 2;
/** Across the road, its corners are this far left of the middle, m: enough of them for a bank to twist smoothly. */
const COLUMNS = [-HALF, -SLOT_SPACING / 2, 0, SLOT_SPACING / 2, HALF] as const;
/** Along sections whose slots wander, corners at most this far apart, m. */
const WANDER_STEP = 0.02;

/** Triangles by colour, turned into one part each. */
class Faces {
  private byColor = new Map<number, number[]>();

  quad(color: number, ...corners: (readonly [number, number, number])[]): void {
    let list = this.byColor.get(color);
    if (!list) this.byColor.set(color, (list = []));
    const [a, b, c, d] = corners;
    for (const p of [a, b, c, a, c, d]) list.push(p[0], p[1], p[2]);
  }

  parts(): Part[] {
    return [...this.byColor].map(([color, positions]) => {
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
      return { geometry, color };
    });
  }
}

/** The point `d` m left of the centre-line point `p` and `up` above the road there. */
function beside(p: TrackPoint, d: number, up: number): [number, number, number] {
  const flat = d * Math.cos(p.bank);
  return [p.x - Math.cos(p.yaw) * flat, TABLE.height + TRACK_THICKNESS + p.y - d * Math.sin(p.bank) + up, p.z + Math.sin(p.yaw) * flat];
}

const asphalt = (section: number) => (section % 2 ? ASPHALT : shade(ASPHALT, 0.86));
const changer = (section: number) => shade(CHANGER, section % 2 ? 1 : 0.86);

/** The road's top, with what the material needs to paint the slots, rails, edge lines and kerbs on it. */
class RoadTop {
  private positions: number[] = [];
  private colors: number[] = [];
  private slots: number[] = [];
  private edges: number[] = [];
  private base = new Color();
  private kerb = new Color();

  /** The paint of the quads to come: the road, and outside its edge lines the kerb (null: neither lines nor kerbs). */
  paint(base: number, kerb: number | null): void {
    this.base.setHex(base);
    this.kerb.setHex(kerb ?? base);
    this.lined = kerb !== null;
  }
  private lined = false;

  /** A corner `d` m left of the middle, and how far left it is of up to four slots, m. */
  corner(at: readonly [number, number, number], d: number, slots: readonly number[]): void {
    this.positions.push(at[0], at[1], at[2]);
    this.colors.push(this.base.r, this.base.g, this.base.b);
    this.edges.push(this.kerb.r, this.kerb.g, this.kerb.b, this.lined ? Math.abs(d) : 0);
    for (let i = 0; i < 4; i++) this.slots.push(slots[i] ?? NO_SLOT);
  }

  part(): Part {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3));
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(this.colors), 3));
    geometry.setAttribute('slots', new BufferAttribute(new Float32Array(this.slots), 4));
    geometry.setAttribute('edge', new BufferAttribute(new Float32Array(this.edges), 4));
    return { geometry, color: 'own' };
  }
}

/** One stretch of slot, and the track it is on. */
interface SlotPiece {
  track: Track;
  segment: Segment;
}

/** The slots in run `run`, each as its stretches in order. */
function slotsIn(track: Track, run: number): SlotPiece[][] {
  return track.paths
    .map((path) => path.segments.filter((segment) => segment.run === run).map((segment) => ({ track, segment })))
    .filter((pieces) => pieces.length > 0);
}

const near = createTrackPoint();

/** How far the point (x, z) lies left of a slot, m, where the slot passes `u` (0 to 1) of the way through its section. */
function leftOf(pieces: readonly SlotPiece[], u: number, x: number, z: number): number {
  const { track, segment } = pieces.find((p) => u <= p.segment.u1) ?? pieces[pieces.length - 1];
  track.along(segment, track.nearestIn(segment, x, z), near);
  return -Math.cos(near.yaw) * (x - near.x) + Math.sin(near.yaw) * (z - near.z);
}

/** The slots of each crossroads' two roads, by section: each is painted on the other's asphalt too. */
type Crossroads = ReadonlyMap<number, readonly SlotPiece[][]>;

function crossroadsOf(tracks: readonly Track[]): Crossroads {
  const out = new Map<number, SlotPiece[][]>();
  for (const track of tracks) {
    track.runs.forEach((run, i) => {
      if (run.kind === 'cross') out.set(run.section, [...(out.get(run.section) ?? []), ...slotsIn(track, i)]);
    });
  }
  return out;
}

function roadParts(track: Track, style: RaceStyle, crossroads: Crossroads): Part[] {
  // Today's track has red and white kerbs and edge lines; the sixties' was plain.
  const modern = style === 'modern';
  const faces = new Faces();
  const top = new RoadTop();
  const p = createTrackPoint();
  const q = createTrackPoint();
  track.runs.forEach((run, i) => {
    const bend = run.angle > 0;
    const hill = run.from !== run.to;
    const cross = run.kind === 'cross';
    const changes = run.kind === 'swap' || run.kind === 'change' || run.kind === 'changeCurve';
    const wanders = changes || run.kind === 'squeeze';
    const length = lengthOf(run);
    const steps = wanders ? Math.ceil(length / WANDER_STEP) : bend ? Math.round(run.angle / (Math.PI / 32)) : hill ? 8 : 1;
    // The second road of a crossroads is only its two arms: the first covers the middle.
    const arm = 0.5 - HALF / Math.max(run.length, 1e-6);
    const spans = run.second
      ? [
          [0, arm],
          [1 - arm, 1],
        ]
      : Array.from({ length: steps }, (_, k) => [k / steps, (k + 1) / steps]);
    const at = (u: number, out: TrackPoint) => placeIn(track, i, u, out);
    const slots = cross ? crossroads.get(run.section)! : wanders ? slotsIn(track, i) : [];
    const corner = (at: TrackPoint, u: number, d: number) => {
      const place = beside(at, d, 0);
      const left = cross || wanders ? slots.map((s) => leftOf(s, u, place[0], place[2])) : [d + SLOT_SPACING / 2, d - SLOT_SPACING / 2];
      top.corner(place, d, left);
    };
    spans.forEach(([u0, u1], step) => {
      at(u0, p);
      at(u1, q);
      // Both roads of a crossroads are one colour, so nothing shows where they meet.
      const kerb = bend && !wanders && step % 2 ? KERB : bend && !wanders ? LINE : ASPHALT;
      top.paint(cross ? ASPHALT : changes ? changer(i) : asphalt(i), modern && !cross ? kerb : null);
      for (let c = 1; c < COLUMNS.length; c++) {
        // Seen from above with the track running up, a is on the right of b.
        const [a, b] = [COLUMNS[c - 1], COLUMNS[c]];
        corner(p, u0, a);
        corner(q, u1, a);
        corner(q, u1, b);
        corner(p, u0, a);
        corner(q, u1, b);
        corner(p, u0, b);
      }
      // The sides, down to the table under a bank, and the underside of a bridge.
      const side = shade(ASPHALT, 0.7);
      const foot = (at: TrackPoint, d: number): [number, number, number] => {
        const top = beside(at, d, 0);
        const lift = HALF * Math.abs(Math.sin(at.bank)) - d * Math.sin(at.bank);
        return [top[0], top[1] - lift - TRACK_THICKNESS, top[2]];
      };
      faces.quad(side, foot(p, -HALF), foot(q, -HALF), beside(q, -HALF, 0), beside(p, -HALF, 0));
      faces.quad(side, beside(p, HALF, 0), beside(q, HALF, 0), foot(q, HALF), foot(p, HALF));
      if (Math.max(p.y, q.y) > 0.002) faces.quad(UNDERSIDE, foot(p, HALF), foot(q, HALF), foot(q, -HALF), foot(p, -HALF));
    });
  });
  return [top.part(), ...faces.parts()];
}

/** The point `d` m left of the centre-line point `p` and `up` m from the road there, square to it. */
function above(p: TrackPoint, d: number, up: number): [number, number, number] {
  const [x, y, z] = beside(p, d, 0);
  const lean = Math.sin(p.bank) * up;
  return [x - Math.cos(p.yaw) * lean, y + Math.cos(p.bank) * up, z + Math.sin(p.yaw) * lean];
}

/** The place `u` (0 to 1) through run `i`: the very end of a loop is its beginning, anywhere else the end of this section. */
function placeIn(track: Track, i: number, u: number, out: TrackPoint): TrackPoint {
  const d = track.progressAt(i, u);
  return track.centre.at(u === 1 && i === track.runs.length - 1 ? track.lap : u === 1 ? d - 1e-9 : d, out);
}

const lengthOf = (run: Run): number => (run.angle ? run.radius * run.angle : run.length);
/** Which way from the middle of the road each edge's barrier is. */
const EDGES = [
  [LEFT, 1],
  [RIGHT, -1],
] as const;

/**
 * A barrier's rail seen from its end, as Armco is pressed: two ribs towards
 * the road with a valley between. Each corner is how far it lies behind the
 * barrier's inner face and its height above the road, m, from the top down.
 */
const RAIL_SHEET = 0.0007;
const RAIL_BACK = BARRIER.thickness - RAIL_SHEET;
const RAIL: readonly (readonly [number, number])[] = [
  [RAIL_BACK, BARRIER.height],
  [0, 0.02],
  [0, 0.017],
  [RAIL_BACK, 0.014],
  [0, 0.011],
  [0, 0.008],
  [RAIL_BACK, BARRIER.foot],
];
/** About how long each red or white panel is, m, and how wide a post. */
const PANEL = 0.0875;
const POST_WIDTH = 0.005;

/** How many panels a barrier `length` long has: an even number, so the next section's goes on in turn, each of whole `steps`. */
function panelsIn(length: number, steps: number): number {
  let best = 2;
  const off = (n: number) => Math.abs(Math.log(length / n / PANEL));
  for (let n = 4; n <= steps; n += 2) if (steps % n === 0 && off(n) < off(best)) best = n;
  return best;
}

/** The barriers along the edges that have them (docs/barriers.md): red and white Armco on posts, whatever the style. */
function barrierParts(track: Track): Part[] {
  const faces = new Faces();
  const p = createTrackPoint();
  const q = createTrackPoint();
  const { inner, thickness, skirt, foot } = BARRIER;
  const { runs } = track;
  runs.forEach((run, i) => {
    if (!run.barriers) return;
    const length = lengthOf(run);
    // As many flat pieces as the road has round a bend or over a ramp, so the two never cross.
    const steps = run.angle
      ? Math.round(run.angle / (Math.PI / 32))
      : run.from !== run.to
        ? 8
        : 2 * Math.max(1, Math.round(length / PANEL / 2));
    const panels = panelsIn(length, steps);
    for (const [edge, side] of EDGES) {
      if (!(run.barriers & edge)) continue;
      // Corners run from right to left as seen along the road, so the other side's are taken the other way round.
      const quad = (color: number, ...c: (readonly [number, number, number])[]) => faces.quad(color, ...(side > 0 ? c : c.reverse()));
      const at = (place: TrackPoint, [back, up]: readonly [number, number], sheet = 0) => above(place, side * (inner + back + sheet), up);
      const end = (place: TrackPoint, color: number, facing: 1 | -1) => {
        for (let j = 1; j < RAIL.length; j++) {
          const c = [at(place, RAIL[j]), at(place, RAIL[j], RAIL_SHEET), at(place, RAIL[j - 1], RAIL_SHEET), at(place, RAIL[j - 1])];
          quad(color, ...(facing > 0 ? c.reverse() : c));
        }
      };
      const goesOn = (j: number) => ((runs[track.closed ? (j + runs.length) % runs.length : j]?.barriers ?? 0) & edge) !== 0;
      for (let k = 0; k < steps; k++) {
        placeIn(track, i, k / steps, p);
        placeIn(track, i, (k + 1) / steps, q);
        const color = BLOCKS[Math.floor((k * panels) / steps) % 2];
        for (let j = 1; j < RAIL.length; j++) {
          const [high, low] = [RAIL[j - 1], RAIL[j]];
          quad(color, at(p, low), at(q, low), at(q, high), at(p, high));
          quad(color, at(p, high, RAIL_SHEET), at(q, high, RAIL_SHEET), at(q, low, RAIL_SHEET), at(p, low, RAIL_SHEET));
        }
        const [top, bottom] = [RAIL[0], RAIL[RAIL.length - 1]];
        quad(color, at(p, top), at(q, top), at(q, top, RAIL_SHEET), at(p, top, RAIL_SHEET));
        quad(color, at(p, bottom, RAIL_SHEET), at(q, bottom, RAIL_SHEET), at(q, bottom), at(p, bottom));
        if (k === 0 && !goesOn(i - 1)) end(p, color, -1);
        if (k === steps - 1 && !goesOn(i + 1)) end(q, color, 1);
      }
      // A post under the middle of each panel, its top just inside the rail.
      const half = POST_WIDTH / 2 / length;
      const [front, back, high, low] = [0, thickness - 0.0002, foot + 0.0005, -skirt];
      for (let n = 0; n < panels; n++) {
        placeIn(track, i, (n + 0.5) / panels - half, p);
        placeIn(track, i, (n + 0.5) / panels + half, q);
        quad(POST, at(p, [front, low]), at(q, [front, low]), at(q, [front, high]), at(p, [front, high]));
        quad(POST, at(p, [back, high]), at(q, [back, high]), at(q, [back, low]), at(p, [back, low]));
        quad(POST, at(p, [front, high]), at(q, [front, high]), at(q, [back, high]), at(p, [back, high]));
        quad(POST, at(p, [back, low]), at(p, [front, low]), at(p, [front, high]), at(p, [back, high]));
        quad(POST, at(q, [front, low]), at(q, [back, low]), at(q, [back, high]), at(q, [front, high]));
      }
    }
  });
  return faces.parts();
}

/** Only the barriers of these sections, for a mark over them or one in the hand. */
export function barrierGeometry(sections: readonly Section[]): BufferGeometry {
  return plainForTrack(mergeParts(chainsOf(sections).flatMap((chain) => barrierParts(new Track(chain.runs, chain.closed)))));
}

/** Brass pillars under a bridge, wherever they would not stand on the road below. A bank stands on its own sides. */
function pillarParts(track: Track, sections: readonly Section[]): Part[] {
  const parts: Part[] = [];
  const p = createTrackPoint();
  track.runs.forEach((run, i) => {
    for (const u of [0.02, 0.5]) {
      track.centre.at(track.progressAt(i, u), p);
      const height = p.y - HALF * Math.abs(Math.sin(p.bank));
      if (height < 0.012) continue;
      for (const side of [-1, 1]) {
        const [x, , z] = beside(p, side * (HALF - 0.012), 0);
        if (sectionAt(sections, x, z, run.section, height / 0.03 - 0.5)) continue;
        parts.push({
          geometry: new CylinderGeometry(0.0045, 0.0055, height, 7),
          color: PILLAR,
          position: [x, TABLE.height + height / 2 - 0.001, z],
        });
        parts.push({ geometry: new CylinderGeometry(0.011, 0.012, 0.004, 9), color: GANTRY, position: [x, TABLE.height + 0.002, z] });
      }
    }
  });
  return parts;
}

/** Brass props against the tall outer side of a steep bend, as the pillars are under a bridge. */
function propParts(track: Track): Part[] {
  const parts: Part[] = [];
  const p = createTrackPoint();
  track.runs.forEach((run, i) => {
    if (run.bank !== 2) return;
    const count = Math.round(run.angle / (Math.PI / 16));
    for (let k = 0; k < count; k++) {
      track.centre.at(track.progressAt(i, (k + 0.5) / count), p);
      const edge = beside(p, -run.turn * HALF, 0);
      // From the foot of the side to a little below the road's edge.
      const height = 2 * HALF * Math.abs(Math.sin(p.bank)) + TRACK_THICKNESS - 0.006;
      if (height < 0.02) continue;
      const out = run.turn * 0.001;
      parts.push({
        geometry: new BoxGeometry(0.008, height, 0.01),
        color: PILLAR,
        position: [edge[0] + Math.cos(p.yaw) * out, edge[1] - 0.006 - height / 2, edge[2] - Math.sin(p.yaw) * out],
        rotation: [0, p.yaw, 0],
      });
    }
  });
  return parts;
}

/** Where the lamps sit in the gantry's own space (the track running towards -Z): the lamps themselves are lit by RaceSystem. */
export const GANTRY_LAMPS: readonly (readonly [number, number, number])[] = Array.from({ length: 5 }, (_, i) => [
  (i - 2) * 0.026,
  0.125 - TRACK_THICKNESS,
  0.0085,
]);

/** The gantry's posts stand this far either side of the middle of the road, m, and their tops this far above the table. */
export const GANTRY_REACH = HALF + 0.014;
export const GANTRY_TOP = 0.138;

/** The start line's chequers and the gantry over it. */
function gantryParts(track: Track, run: number): Part[] {
  const p = track.centre.at(track.progressAt(run, 0) + LINE_AT, createTrackPoint());
  const base = TABLE.height + p.y;
  const parts: Part[] = [];
  const place = (size: [number, number, number], x: number, y: number, z: number, color: number, geometry?: BufferGeometry) => {
    const c = Math.cos(p.yaw);
    const s = Math.sin(p.yaw);
    parts.push({
      geometry: geometry ?? new BoxGeometry(...size),
      color,
      position: [p.x + x * c + z * s, base + y, p.z - x * s + z * c],
      rotation: [0, p.yaw, 0],
    });
  };
  const square = 0.0125;
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 10; i++) {
      const x = (i - 4.5) * square;
      // Clear of the slots and rails.
      if (Math.abs(Math.abs(x) - SLOT_SPACING / 2) < RAIL_OUT + square / 2) continue;
      place([square, 0.001, square], x, TRACK_THICKNESS + 0.0002, row * square, (i + row) % 2 ? LINE : SLOT);
    }
  }
  const reach = GANTRY_REACH;
  for (const side of [-1, 1]) {
    place([0.03, 0.006, 0.03], side * reach, 0.003, 0, GANTRY);
    place([0.01, 0.12, 0.01], side * reach, 0.06, 0, BRASS);
  }
  place([2 * reach + 0.02, 0.026, 0.014], 0, 0.125, 0, GANTRY);
  const lamp = new CylinderGeometry(0.0075, 0.0075, 0.006, 10).rotateX(Math.PI / 2);
  for (const [x, , z] of GANTRY_LAMPS) place([0, 0, 0], x, 0.125, z, LAMP_OFF, lamp.clone());
  return parts;
}

const material = createTrackMaterial();

/** Everything a layout looks like, finished or not. */
export function trackGeometry(sections: readonly Section[], style: RaceStyle = 'modern'): BufferGeometry {
  const parts: Part[] = [];
  const tracks = chainsOf(sections).map((chain) => new Track(chain.runs, chain.closed));
  const crossroads = crossroadsOf(tracks);
  for (const track of tracks) {
    parts.push(...roadParts(track, style, crossroads), ...pillarParts(track, sections), ...propParts(track), ...barrierParts(track));
    const start = track.runs.findIndex((r) => r.kind === 'start');
    if (start >= 0) parts.push(...gantryParts(track, start));
  }
  return mergeParts(parts);
}

export function createTrackMesh(sections: readonly Section[], style: RaceStyle = 'modern'): Mesh {
  const mesh = new Mesh(trackGeometry(sections, style), material);
  mesh.name = 'Track';
  return mesh;
}

export interface TrackCollider {
  center: [number, number, number];
  size: [number, number, number];
  /** Radians: heading, climb and lean. */
  yaw: number;
  pitch: number;
  bank: number;
}

/** Taller than it looks, m, so that a car tipping as it comes off is held too. */
const BARRIER_HOLDS = 0.034;

/**
 * One solid along all the barriers, for the physics engine, or null where
 * there are none. Round a bend its pieces are short enough to stay within a
 * millimetre and a half of what is seen.
 */
export function barrierCollider(sections: readonly Section[]): BufferGeometry | null {
  const boxes: Part[] = [];
  const p = createTrackPoint();
  for (const chain of chainsOf(sections)) {
    const track = new Track(chain.runs, chain.closed);
    track.runs.forEach((run, i) => {
      if (!run.barriers) return;
      const pieces = run.angle ? Math.max(1, Math.round(run.angle / (Math.PI / 16))) : run.from !== run.to ? 3 : 1;
      for (const [edge, side] of EDGES) {
        if (!(run.barriers & edge)) continue;
        const across = side * (BARRIER.inner + BARRIER.thickness / 2);
        const reach = run.angle ? (run.radius - run.turn * across) * run.angle : run.length;
        for (let k = 0; k < pieces; k++) {
          placeIn(track, i, (k + 0.5) / pieces, p);
          const box = new BoxGeometry(BARRIER.thickness, BARRIER_HOLDS + BARRIER.skirt, (reach / pieces) * 1.01);
          box.applyQuaternion(new Quaternion().setFromEuler(new Euler(p.pitch, p.yaw, p.bank, 'YXZ')));
          boxes.push({ geometry: box, color: 0, position: above(p, across, (BARRIER_HOLDS - BARRIER.skirt) / 2) });
        }
      }
    });
  }
  return boxes.length > 0 ? mergeParts(boxes) : null;
}

/** A steep bend's boxes are this thick, m, as a car runs up them, and so are those behind its outer side. */
const STEEP_THICKNESS = 0.03;
const WALL_THICKNESS = 0.012;

/** Boxes under the road: a car that comes off slides along the top of it, and against a steep bend's outer side. */
export function trackColliders(sections: readonly Section[]): TrackCollider[] {
  const out: TrackCollider[] = [];
  const p = createTrackPoint();
  const end = createTrackPoint();
  for (const chain of chainsOf(sections)) {
    const track = new Track(chain.runs, chain.closed);
    track.runs.forEach((run, i) => {
      const length = run.angle ? run.radius * run.angle : run.length;
      const steep = run.bank === 2;
      const parts = run.angle ? Math.max(1, Math.round(run.angle / (steep ? Math.PI / 16 : Math.PI / 8))) : run.from !== run.to ? 3 : 1;
      for (let k = 0; k < parts; k++) {
        track.centre.at(track.progressAt(i, (k + 0.5) / parts), p);
        const thickness = steep ? STEEP_THICKNESS : TRACK_THICKNESS;
        const top = beside(p, 0, 0);
        // Half its thickness down, square to the road.
        const down = thickness / 2;
        const inward = down * Math.sin(p.bank);
        out.push({
          center: [top[0] + Math.cos(p.yaw) * inward, top[1] - down * Math.cos(p.bank), top[2] - Math.sin(p.yaw) * inward],
          size: [TRACK_WIDTH, thickness, length / parts],
          yaw: p.yaw,
          pitch: p.pitch,
          bank: p.bank,
        });
        if (!steep) continue;
        // The wall under its outer edge, from its level up to just under the lowest of the road over it.
        const outer = -run.turn * HALF;
        const edge = beside(p, outer, 0);
        const bottom = edge[1] - 2 * HALF * Math.abs(Math.sin(p.bank));
        const lean = Math.min(...[k + 0.01, k + 0.99].map((e) => Math.abs(track.centre.at(track.progressAt(i, e / parts), end).bank)));
        const height = 2 * HALF * Math.sin(lean) - WALL_THICKNESS * Math.tan(lean) - 0.001;
        if (height < 0.01) continue;
        const behind = -run.turn * (WALL_THICKNESS / 2);
        out.push({
          center: [edge[0] + Math.cos(p.yaw) * behind, bottom + height / 2, edge[2] - Math.sin(p.yaw) * behind],
          size: [WALL_THICKNESS, height, ((run.radius + HALF) * run.angle) / parts],
          yaw: p.yaw,
          pitch: 0,
          bank: 0,
        });
      }
    });
  }
  return out;
}
