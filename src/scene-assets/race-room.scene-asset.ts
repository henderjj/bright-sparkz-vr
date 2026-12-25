import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, Mesh, MeshLambertMaterial } from '@iwsdk/core';
import { mergeParts, type Part, shade } from './lowpoly.js';
import { LIP, ROOM, TABLE } from '../sim/play-area.js';
import { createOval, createTrackPoint, GANTRY_AT, SLOT_SPACING, type Track, TRACK_THICKNESS, TRACK_WIDTH } from '../sim/track.js';

/**
 * The race room: walls and floor, the table with its raised lip, and the
 * track with its start gantry, each one mesh (one draw call), with the
 * invisible colliders listed beside the geometry they match. Sizes come from
 * src/sim, so the models, the systems and the tests use the same numbers.
 */

const WOOD = 0x8a5a34;
const WOOD_DARK = 0x5d3b22;
const FELT = 0x2f5443;
const FLOOR = 0x7d6a58;
const WALL = 0xa9b4bd;
const WAINSCOT = 0x3d5266;
const SKIRTING = 0xdedad0;
const CEILING = 0xd8dadb;
const ASPHALT = 0x33363b;
const RAIL = 0xc4cad2;
const SLOT = 0x0c0d0f;
const LINE = 0xe9e6dc;
const KERB = 0xc23b2e;
const GANTRY = 0x23262b;
const BRASS = 0xc89b3c;
const LAMP = 0x5a1512;
const BLOCK_COLORS = [0xd9483b, 0x3b7fd9, 0xe8c23a, 0x4bb36a, 0x9b59b6, 0xe67e22] as const;

/** A test block's edge, m. */
export const BLOCK_SIZE = 0.1;

/** The first track, on the middle of the table. */
export const OVAL = createOval(TABLE.x, TABLE.z);

export interface BoxCollider {
  name: string;
  center: [number, number, number];
  size: [number, number, number];
  /** Radians, positive left. */
  yaw?: number;
}

const WALL_THICKNESS = 0.2;
/** The lip's collider reaches out past the table's edge, so a fast car can't pass through it between two physics steps. */
const LIP_COLLIDER = 0.12;

/** Static colliders in room space, matching the meshes below. */
export const ROOM_COLLIDERS: BoxCollider[] = [
  { name: 'floor', center: [ROOM.x, -0.5, ROOM.z], size: [ROOM.width + 1, 1, ROOM.length + 1] },
  ...[-1, 1].map((side): BoxCollider => ({
    name: `wall-x${side}`,
    center: [ROOM.x + side * (ROOM.width / 2 + 0.25), ROOM.height / 2, ROOM.z],
    size: [0.5, ROOM.height, ROOM.length + 1],
  })),
  ...[-1, 1].map((side): BoxCollider => ({
    name: `wall-z${side}`,
    center: [ROOM.x, ROOM.height / 2, ROOM.z + side * (ROOM.length / 2 + 0.25)],
    size: [ROOM.width + 1, ROOM.height, 0.5],
  })),
  { name: 'table', center: [TABLE.x, TABLE.height / 2, TABLE.z], size: [TABLE.width, TABLE.height, TABLE.depth] },
  ...[-1, 1].map((side): BoxCollider => ({
    name: `lip-x${side}`,
    center: [TABLE.x + side * (TABLE.width / 2 - LIP.thickness + LIP_COLLIDER / 2), TABLE.height, TABLE.z],
    size: [LIP_COLLIDER, 2 * LIP.height, TABLE.depth],
  })),
  ...[-1, 1].map((side): BoxCollider => ({
    name: `lip-z${side}`,
    center: [TABLE.x, TABLE.height, TABLE.z + side * (TABLE.depth / 2 - LIP.thickness + LIP_COLLIDER / 2)],
    size: [TABLE.width, 2 * LIP.height, LIP_COLLIDER],
  })),
  ...trackColliders(OVAL),
];

/** A box under each piece of track: a car that comes off slides along the top of it. */
function trackColliders(track: Track): BoxCollider[] {
  const out: BoxCollider[] = [];
  const p = createTrackPoint();
  track.centre.segments.forEach((s, i) => {
    const parts = s.curvature === 0 ? 1 : 2;
    for (let k = 0; k < parts; k++) {
      const length = s.length / parts;
      track.centre.at(s.start + length * (k + 0.5), p);
      out.push({
        name: `track-${i}-${k}`,
        center: [p.x, TABLE.height + TRACK_THICKNESS / 2, p.z],
        size: [TRACK_WIDTH, TRACK_THICKNESS, length],
        yaw: p.yaw,
      });
    }
  });
  return out;
}

function box(size: [number, number, number], position: [number, number, number], color: number): Part {
  return { geometry: new BoxGeometry(...size), color, position };
}

function roomParts(): Part[] {
  const w = ROOM.width;
  const l = ROOM.length;
  const h = ROOM.height;
  const t = WALL_THICKNESS;
  const parts: Part[] = [];
  const boards = 12;
  for (let i = 0; i < boards; i++) {
    const width = l / boards;
    parts.push(box([w, 0.1, width], [ROOM.x, -0.05, ROOM.z - l / 2 + width * (i + 0.5)], i % 2 ? FLOOR : shade(FLOOR, 0.92)));
  }
  parts.push(box([w + 2 * t, 0.1, l + 2 * t], [ROOM.x, h + 0.05, ROOM.z], CEILING));
  // Each wall in two colours, with a brass rail between them and a skirting board.
  const dado = 1.0;
  for (const side of [-1, 1]) {
    const x = ROOM.x + side * (w / 2 + t / 2);
    const z = ROOM.z + side * (l / 2 + t / 2);
    parts.push(box([t, h - dado, l], [x, dado + (h - dado) / 2, ROOM.z], WALL));
    parts.push(box([t, dado, l], [x, dado / 2, ROOM.z], WAINSCOT));
    parts.push(box([w, h - dado, t], [ROOM.x, dado + (h - dado) / 2, z], WALL));
    parts.push(box([w, dado, t], [ROOM.x, dado / 2, z], WAINSCOT));
    parts.push(box([0.03, 0.04, l - 0.02], [ROOM.x + side * (w / 2 - 0.014), dado, ROOM.z], BRASS));
    parts.push(box([w - 0.02, 0.04, 0.03], [ROOM.x, dado, ROOM.z + side * (l / 2 - 0.014)], BRASS));
    parts.push(box([0.03, 0.12, l - 0.02], [ROOM.x + side * (w / 2 - 0.014), 0.06, ROOM.z], SKIRTING));
    parts.push(box([w - 0.02, 0.12, 0.03], [ROOM.x, 0.06, ROOM.z + side * (l / 2 - 0.014)], SKIRTING));
  }
  return parts;
}

function tableParts(): Part[] {
  const { x, z, width, depth, height } = TABLE;
  const t = LIP.thickness;
  const top = 0.05;
  const parts: Part[] = [box([width - 2 * t, top, depth - 2 * t], [x, height - top / 2, z], FELT)];
  // The lip stands above the top and hangs below it, as the table's edge.
  const drop = 0.09;
  const tall = LIP.height + drop;
  const y = height + LIP.height - tall / 2;
  for (const side of [-1, 1]) {
    parts.push(box([width, tall, t], [x, y, z + side * (depth / 2 - t / 2)], WOOD));
    parts.push(box([t, tall, depth - 2 * t], [x + side * (width / 2 - t / 2), y, z], WOOD));
  }
  for (const sx of [-1, 0, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(
        box([0.07, height - top, 0.07], [x + sx * (width / 2 - 0.12), (height - top) / 2, z + sz * (depth / 2 - 0.12)], WOOD_DARK),
      );
    }
  }
  return parts;
}

/** A strip of the track's cross-section: from `a` to `b` m left of the centre, at height `y` above the table (falling to `to`). */
interface Strip {
  a: number;
  b: number;
  y: number;
  to?: number;
  color: (piece: number, step: number, bend: boolean) => number;
}

const asphalt = (piece: number) => (piece % 2 ? ASPHALT : shade(ASPHALT, 0.86));
/** Half the slot's width, and how far its rails reach from its middle, m. */
const SLOT_HALF = 0.0018;
const RAIL_OUT = 0.0052;
const SLOT_DEPTH = 0.007;
const EDGE_LINE = [0.0685, 0.071] as const;

/** Track strips from right to left: they meet edge to edge, so none lies over another. */
function crossSection(): Strip[] {
  const half = TRACK_WIDTH / 2;
  const top = TRACK_THICKNESS;
  const lane = SLOT_SPACING / 2;
  const kerb = (_piece: number, step: number, bend: boolean) => (bend ? (step % 2 ? KERB : LINE) : ASPHALT);
  const strips: Strip[] = [
    { a: -half, b: -half, y: 0, to: top, color: () => shade(ASPHALT, 0.7) },
    { a: -half, b: -EDGE_LINE[1], y: top, color: kerb },
    { a: -EDGE_LINE[1], b: -EDGE_LINE[0], y: top, color: () => LINE },
  ];
  let from: number = -EDGE_LINE[0];
  for (const c of [-lane, lane]) {
    strips.push({ a: from, b: c - RAIL_OUT, y: top, color: asphalt });
    strips.push({ a: c - RAIL_OUT, b: c - SLOT_HALF, y: top, color: () => RAIL });
    strips.push({ a: c - SLOT_HALF, b: c - SLOT_HALF, y: top, to: top - SLOT_DEPTH, color: () => SLOT });
    strips.push({ a: c - SLOT_HALF, b: c + SLOT_HALF, y: top - SLOT_DEPTH, color: () => SLOT });
    strips.push({ a: c + SLOT_HALF, b: c + SLOT_HALF, y: top - SLOT_DEPTH, to: top, color: () => SLOT });
    strips.push({ a: c + SLOT_HALF, b: c + RAIL_OUT, y: top, color: () => RAIL });
    from = c + RAIL_OUT;
  }
  strips.push({ a: from, b: EDGE_LINE[0], y: top, color: asphalt });
  strips.push({ a: EDGE_LINE[0], b: EDGE_LINE[1], y: top, color: () => LINE });
  strips.push({ a: EDGE_LINE[1], b: half, y: top, color: kerb });
  strips.push({ a: half, b: half, y: top, to: 0, color: () => shade(ASPHALT, 0.7) });
  return strips;
}

/** The track's surface, slots and rails, following its centre line. */
function trackParts(track: Track): Part[] {
  const strips = crossSection();
  const p = createTrackPoint();
  const q = createTrackPoint();
  const byColor = new Map<number, number[]>();
  const put = (color: number, x: number, y: number, z: number) => {
    let list = byColor.get(color);
    if (!list) byColor.set(color, (list = []));
    list.push(x, TABLE.height + y, z);
  };
  const total = track.centre.length;
  track.centre.segments.forEach((s, piece) => {
    const bend = s.curvature !== 0;
    const steps = bend ? 8 : 1;
    for (let k = 0; k < steps; k++) {
      track.centre.at(s.start + (s.length * k) / steps, p);
      const end = s.start + (s.length * (k + 1)) / steps;
      track.centre.at(end >= total - 1e-9 ? 0 : end, q);
      for (const strip of strips) {
        const color = strip.color(piece, k, bend);
        const ya = strip.y;
        const yb = strip.to ?? strip.y;
        const corner = (at: typeof p, d: number, y: number) => put(color, at.x - Math.cos(at.yaw) * d, y, at.z + Math.sin(at.yaw) * d);
        // Seen from above with the track running up, a is on the right of b.
        corner(p, strip.a, ya);
        corner(q, strip.a, ya);
        corner(q, strip.b, yb);
        corner(p, strip.a, ya);
        corner(q, strip.b, yb);
        corner(p, strip.b, yb);
      }
    }
  });
  return [...byColor].map(([color, positions]) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
    return { geometry, color };
  });
}

/** The start line's chequers and the gantry over it, with five lamps facing the grid. */
function gantryParts(track: Track): Part[] {
  const p = track.centre.at(GANTRY_AT, createTrackPoint());
  const parts: Part[] = [];
  // Placed in the gantry's own space (track running towards -Z), then turned onto the track.
  const place = (size: [number, number, number], x: number, y: number, z: number, color: number, geometry?: BufferGeometry) => {
    const c = Math.cos(p.yaw);
    const s = Math.sin(p.yaw);
    parts.push({
      geometry: geometry ?? new BoxGeometry(...size),
      color,
      position: [p.x + x * c + z * s, TABLE.height + y, p.z - x * s + z * c],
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
  const reach = TRACK_WIDTH / 2 + 0.014;
  for (const side of [-1, 1]) {
    place([0.03, 0.006, 0.03], side * reach, 0.003, 0, GANTRY);
    place([0.01, 0.12, 0.01], side * reach, 0.06, 0, BRASS);
  }
  place([2 * reach + 0.02, 0.026, 0.014], 0, 0.125, 0, GANTRY);
  const lamp = new CylinderGeometry(0.0075, 0.0075, 0.006, 10).rotateX(Math.PI / 2);
  for (let i = 0; i < 5; i++) place([0, 0, 0], (i - 2) * 0.026, 0.125, 0.0085, LAMP, lamp.clone());
  return parts;
}

const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });

function mesh(parts: Part[], name: string): Mesh {
  const m = new Mesh(mergeParts(parts), material);
  m.name = name;
  return m;
}

/** Walls, floor and ceiling. */
export function createRoom(): Mesh {
  return mesh(roomParts(), 'Race Room');
}

/** The table, the track laid on it and the start gantry. */
export function createTable(): Mesh {
  return mesh([...tableParts(), ...trackParts(OVAL), ...gantryParts(OVAL)], 'Track Table');
}

/** Invisible box used for each static collider (sizes from ROOM_COLLIDERS). */
export function createColliderBox(size: [number, number, number]): Mesh {
  const m = new Mesh(new BoxGeometry(...size), new MeshLambertMaterial());
  m.visible = false;
  return m;
}

/** Test block `i`: a painted wooden cube with a darker band, so its spin reads when thrown. */
export function createBlock(i: number): Mesh {
  const color = BLOCK_COLORS[i % BLOCK_COLORS.length];
  return mesh(
    [
      { geometry: new BoxGeometry(BLOCK_SIZE, BLOCK_SIZE, BLOCK_SIZE), color },
      { geometry: new BoxGeometry(BLOCK_SIZE + 0.008, 0.02, BLOCK_SIZE + 0.008), color: 0x2b2622 },
    ],
    `Block ${i + 1}`,
  );
}
