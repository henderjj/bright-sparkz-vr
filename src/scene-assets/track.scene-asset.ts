import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, Mesh, MeshLambertMaterial } from '@iwsdk/core';
import { chainsOf, type Section, sectionAt } from '../sim/layout.js';
import type { RaceStyle } from '../sim/slot-car.js';
import { TABLE } from '../sim/play-area.js';
import { createTrackPoint, LINE_AT, type Path, SLOT_SPACING, Track, TRACK_THICKNESS, TRACK_WIDTH, type TrackPoint } from '../sim/track.js';
import { mergeParts, type Part, shade } from './lowpoly.js';

/**
 * The track laid on the table (docs/track-sections.md), built from its layout
 * as one mesh (one draw call): road, slots and rails, kerbs, banking, ramps,
 * bridge pillars and the start gantry. The road follows the same paths the
 * cars drive, so the slots are always where the guide pins go.
 */

const ASPHALT = 0x33363b;
const UNDERSIDE = 0x1f2125;
const RAIL = 0xc4cad2;
const SLOT = 0x0c0d0f;
const LINE = 0xe9e6dc;
const KERB = 0xc23b2e;
const GANTRY = 0x23262b;
const BRASS = 0xc89b3c;
const LAMP_OFF = 0x3a100e;
const PILLAR = 0xb9862f;
const CHANGER = 0x2f4a5e;

const HALF = TRACK_WIDTH / 2;
/** Half the slot's width, how far its rails reach from its middle, and its depth, m. */
const SLOT_HALF = 0.0018;
const RAIL_OUT = 0.0052;
const SLOT_DEPTH = 0.007;
const EDGE_LINE = [0.0685, 0.071] as const;
/** Where slots cross, they are laid on the road instead: this far above it, m (test/z-fighting.test.ts). */
const RAIL_PROUD = 0.0005;
const SLOT_PROUD = 0.001;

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

/** A strip of road from `a` to `b` m left of the centre, `up` above the road (falling to `to`). */
interface Strip {
  a: number;
  b: number;
  up: number;
  to?: number;
  color: (section: number, step: number, bend: boolean) => number;
}

const asphalt = (section: number) => (section % 2 ? ASPHALT : shade(ASPHALT, 0.86));

/** Road with two slots sunk into it. The strips meet edge to edge, so none lies over another. */
function slottedStrips(kerbs: boolean): Strip[] {
  const lane = SLOT_SPACING / 2;
  const kerb = (_section: number, step: number, bend: boolean) => (bend && kerbs ? (step % 2 ? KERB : LINE) : ASPHALT);
  const edge = () => (kerbs ? LINE : ASPHALT);
  const strips: Strip[] = [
    { a: -HALF, b: -EDGE_LINE[1], up: 0, color: kerb },
    { a: -EDGE_LINE[1], b: -EDGE_LINE[0], up: 0, color: edge },
  ];
  let from: number = -EDGE_LINE[0];
  for (const c of [-lane, lane]) {
    strips.push({ a: from, b: c - RAIL_OUT, up: 0, color: asphalt });
    strips.push({ a: c - RAIL_OUT, b: c - SLOT_HALF, up: 0, color: () => RAIL });
    strips.push({ a: c - SLOT_HALF, b: c - SLOT_HALF, up: 0, to: -SLOT_DEPTH, color: () => SLOT });
    strips.push({ a: c - SLOT_HALF, b: c + SLOT_HALF, up: -SLOT_DEPTH, color: () => SLOT });
    strips.push({ a: c + SLOT_HALF, b: c + SLOT_HALF, up: -SLOT_DEPTH, to: 0, color: () => SLOT });
    strips.push({ a: c + SLOT_HALF, b: c + RAIL_OUT, up: 0, color: () => RAIL });
    from = c + RAIL_OUT;
  }
  strips.push({ a: from, b: EDGE_LINE[0], up: 0, color: asphalt });
  strips.push({ a: EDGE_LINE[0], b: EDGE_LINE[1], up: 0, color: edge });
  strips.push({ a: EDGE_LINE[1], b: HALF, up: 0, color: kerb });
  return strips;
}

/** Plain road, for sections whose slots wander: they are laid on top. */
function plainStrips(color: (section: number) => number, lined: boolean, line = LINE): Strip[] {
  if (!lined) return [{ a: -HALF, b: HALF, up: 0, color }];
  return [
    { a: -HALF, b: -EDGE_LINE[1], up: 0, color: () => ASPHALT },
    { a: -EDGE_LINE[1], b: -EDGE_LINE[0], up: 0, color: () => line },
    { a: -EDGE_LINE[0], b: EDGE_LINE[0], up: 0, color },
    { a: EDGE_LINE[0], b: EDGE_LINE[1], up: 0, color: () => line },
    { a: EDGE_LINE[1], b: HALF, up: 0, color: () => ASPHALT },
  ];
}

/** Today's track has red and white kerbs and edge lines; the sixties' was plain. */
const LOOKS = {
  modern: roadStrips(true),
  traditional: roadStrips(false),
} as const satisfies Record<RaceStyle, unknown>;

function roadStrips(kerbs: boolean) {
  const line = kerbs ? LINE : ASPHALT;
  return {
    slotted: slottedStrips(kerbs),
    plain: plainStrips(asphalt, true, line),
    changers: plainStrips((i) => shade(CHANGER, i % 2 ? 1 : 0.86), true, line),
  };
}
/** Both roads of a crossroads are one colour, so nothing shows where they meet. */
const BARE = plainStrips(() => ASPHALT, false);

function roadParts(track: Track, style: RaceStyle): Part[] {
  const look = LOOKS[style];
  const faces = new Faces();
  const p = createTrackPoint();
  const q = createTrackPoint();
  track.runs.forEach((run, i) => {
    const bend = run.angle > 0;
    const hill = run.from !== run.to;
    const wanders =
      run.kind === 'swap' || run.kind === 'change' || run.kind === 'changeCurve' || run.kind === 'squeeze' || run.kind === 'cross';
    const strips = !wanders ? look.slotted : run.kind === 'cross' ? BARE : run.kind === 'squeeze' ? look.plain : look.changers;
    const steps = bend ? Math.round(run.angle / (Math.PI / 32)) : hill ? 8 : 1;
    // The second road of a crossroads is only its two arms: the first covers the middle.
    const arm = 0.5 - HALF / Math.max(run.length, 1e-6);
    const spans = run.second
      ? [
          [0, arm],
          [1 - arm, 1],
        ]
      : Array.from({ length: steps }, (_, k) => [k / steps, (k + 1) / steps]);
    const at = (u: number, out: TrackPoint) => {
      const d = track.progressAt(i, u);
      // The very end of a loop is its beginning; anywhere else, the end of this section.
      return track.centre.at(u === 1 && i === track.runs.length - 1 ? track.lap : u === 1 ? d - 1e-9 : d, out);
    };
    spans.forEach(([u0, u1], step) => {
      at(u0, p);
      at(u1, q);
      for (const s of strips) {
        const to = s.to ?? s.up;
        // Seen from above with the track running up, a is on the right of b.
        faces.quad(s.color(i, step, bend), beside(p, s.a, s.up), beside(q, s.a, s.up), beside(q, s.b, to), beside(p, s.b, to));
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
  // Slots laid along the paths the cars take, where they wander.
  const lay = (path: Path) => {
    for (const s of path.segments) {
      const run = track.runs[s.run];
      if (path.id < 2 && !['swap', 'squeeze', 'cross', 'change', 'changeCurve'].includes(run.kind)) continue;
      const steps = Math.max(1, Math.ceil(s.length / 0.03));
      for (let k = 0; k < steps; k++) {
        track.along(s, (s.length * k) / steps, p);
        track.along(s, (s.length * (k + 1)) / steps, q);
        const strip = (a: number, b: number, up: number, color: number) => {
          faces.quad(color, beside(p, a, up), beside(q, a, up), beside(q, b, up), beside(p, b, up));
        };
        strip(-RAIL_OUT, RAIL_OUT, RAIL_PROUD, RAIL);
        strip(-SLOT_HALF, SLOT_HALF, SLOT_PROUD, SLOT);
      }
    }
  };
  track.paths.forEach(lay);
  return faces.parts();
}

/** Brass pillars under a bridge, wherever they would not stand on the road below. */
function pillarParts(track: Track, sections: readonly Section[]): Part[] {
  const parts: Part[] = [];
  const p = createTrackPoint();
  track.runs.forEach((run, i) => {
    for (const u of [0.02, 0.5]) {
      track.centre.at(track.progressAt(i, u), p);
      if (p.y < 0.012) continue;
      const height = p.y;
      for (const side of [-1, 1]) {
        const [x, , z] = beside(p, side * (HALF - 0.012), 0);
        if (sectionAt(sections, x, z, run.section, p.y / 0.03 - 0.5)) continue;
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

const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });

/** Everything a layout looks like, finished or not. */
export function trackGeometry(sections: readonly Section[], style: RaceStyle = 'modern'): BufferGeometry {
  const parts: Part[] = [];
  for (const chain of chainsOf(sections)) {
    const track = new Track(chain.runs, chain.closed);
    parts.push(...roadParts(track, style), ...pillarParts(track, sections));
    const start = chain.runs.findIndex((r) => r.kind === 'start');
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

/** Boxes under the road: a car that comes off slides along the top of it. */
export function trackColliders(sections: readonly Section[]): TrackCollider[] {
  const out: TrackCollider[] = [];
  const p = createTrackPoint();
  for (const chain of chainsOf(sections)) {
    const track = new Track(chain.runs, chain.closed);
    track.runs.forEach((run, i) => {
      const length = run.angle ? run.radius * run.angle : run.length;
      const parts = run.angle ? Math.max(1, Math.round(run.angle / (Math.PI / 8))) : run.from !== run.to ? 3 : 1;
      for (let k = 0; k < parts; k++) {
        track.centre.at(track.progressAt(i, (k + 0.5) / parts), p);
        out.push({
          center: [p.x, TABLE.height + TRACK_THICKNESS / 2 + p.y, p.z],
          size: [TRACK_WIDTH, TRACK_THICKNESS, length / parts],
          yaw: p.yaw,
          pitch: p.pitch,
          bank: p.bank,
        });
      }
    });
  }
  return out;
}
