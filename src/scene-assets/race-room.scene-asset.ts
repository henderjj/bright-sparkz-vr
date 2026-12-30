import { BoxGeometry, CylinderGeometry, ExtrudeGeometry, Mesh, MeshBasicMaterial, Shape, Vector2, MeshLambertMaterial } from '@iwsdk/core';
import { litByCars } from './car-light.js';
import { mergeParts, type Part, shade } from './lowpoly.js';
import { LIP, ROOM, TABLE } from '../sim/play-area.js';

/**
 * The race room: walls, floor, lamps, pennants and shelves of cups, the table with its raised lip, each
 * one mesh (one draw call), with the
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
const BRASS = 0xc89b3c;
const IRON = 0x2a2d31;
const LAMP = 0x2f6b4f;
const GLOW = 0xfff6dc;
/** The lamps: how high their rims hang, and how far each is from the table's middle, m. */
const LAMP_RIM = 2.2;
const LAMP_SPREAD = 0.8;
const PENNANTS = [0xc8453a, 0xe9e4d6, 0x3a6fb0, 0xe3b53c] as const;
/** The cups on each shelf: where along it, how tall, m, and the metal. */
const CUPS: readonly [number, number, number][] = [
  [-0.5, 0.16, 0xb9bec4],
  [-0.12, 0.26, BRASS],
  [0.2, 0.19, 0xa9713f],
  [0.52, 0.15, 0xb9bec4],
];
const BLOCK_COLORS = [0xd9483b, 0x3b7fd9, 0xe8c23a, 0x4bb36a, 0x9b59b6, 0xe67e22] as const;

/** A test block's edge, m. */
export const BLOCK_SIZE = 0.1;

export interface BoxCollider {
  name: string;
  center: [number, number, number];
  size: [number, number, number];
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
];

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
  parts.push(...lampParts(), ...buntingParts(), ...shelfParts(-1), ...shelfParts(1));
  return parts;
}

/** Two workshop lamps over the table, high enough to stand up under. */
function lampParts(): Part[] {
  const parts: Part[] = [];
  const rim = LAMP_RIM;
  for (const side of [-1, 1]) {
    const x = TABLE.x + side * LAMP_SPREAD;
    parts.push({
      geometry: new CylinderGeometry(0.006, 0.006, ROOM.height - rim - 0.2, 5),
      color: IRON,
      position: [x, (ROOM.height + rim + 0.2) / 2, TABLE.z],
    });
    parts.push({ geometry: new CylinderGeometry(0.05, 0.24, 0.2, 14), color: LAMP, position: [x, rim + 0.1, TABLE.z] });
  }
  return parts;
}

/** Pennants strung along both side walls, hanging lowest in the middle. */
function buntingParts(): Part[] {
  const parts: Part[] = [];
  const count = 17;
  const flag = new Shape([new Vector2(-0.09, 0), new Vector2(0, -0.2), new Vector2(0.09, 0)]);
  for (const side of [-1, 1]) {
    const x = ROOM.x + side * (ROOM.width / 2 - 0.03);
    for (let i = 0; i < count; i++) {
      const along = (i + 0.5) / count - 0.5;
      const sag = 0.28 * (1 - 4 * along * along);
      parts.push({
        geometry: new ExtrudeGeometry(flag, { depth: 0.006, bevelEnabled: false }),
        color: PENNANTS[i % PENNANTS.length],
        position: [x, 2.55 - sag, ROOM.z + along * (ROOM.length - 0.3)],
        rotation: [0, Math.PI / 2, 0],
      });
    }
  }
  return parts;
}

/** A shelf of cups on a side wall, over a chequered strip. */
function shelfParts(side: number): Part[] {
  const wall = ROOM.x + (side * ROOM.width) / 2;
  const parts: Part[] = [box([0.2, 0.03, 1.5], [wall - side * 0.1, 1.5, ROOM.z], WOOD)];
  const square = 0.075;
  for (let i = 0; i < 20; i++) {
    for (let j = 0; j < 2; j++) {
      const color = (i + j) % 2 ? 0xf0f0ea : 0x22252a;
      parts.push(box([0.012, square, square], [wall - side * 0.006, 1.34 + j * square, ROOM.z + (i - 9.5) * square], color));
    }
  }
  CUPS.forEach(([at, tall, color]) => {
    const x = wall - side * 0.1;
    const z = ROOM.z + at;
    parts.push(box([0.09, 0.05, 0.09], [x, 1.541, z], IRON));
    parts.push({ geometry: new CylinderGeometry(0.012, 0.03, tall * 0.4, 8), color, position: [x, 1.567 + tall * 0.2, z] });
    parts.push({ geometry: new CylinderGeometry(tall * 0.32, 0.018, tall * 0.6, 10), color, position: [x, 1.568 + tall * 0.7, z] });
  });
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

const material = litByCars(new MeshLambertMaterial({ vertexColors: true, flatShading: true }));
/** The lamps' lit undersides, which the scene's light would leave dark. NightSystem puts them out. */
export const lampLight = new MeshBasicMaterial({ vertexColors: true });

function mesh(parts: Part[], name: string): Mesh {
  const m = new Mesh(mergeParts(parts), material);
  m.name = name;
  return m;
}

/** Walls, floor and ceiling. */
export function createRoom(): Mesh {
  const room = mesh(roomParts(), 'Race Room');
  const lit = [-1, 1].map((side): Part => ({
    geometry: new CylinderGeometry(0.215, 0.215, 0.012, 14),
    color: GLOW,
    position: [TABLE.x + side * LAMP_SPREAD, LAMP_RIM - 0.012, TABLE.z],
  }));
  room.add(new Mesh(mergeParts(lit), lampLight));
  return room;
}

/** The table the track is laid on. */
export function createTable(): Mesh {
  return mesh([...tableParts()], 'Track Table');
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
