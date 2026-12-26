import { BoxGeometry, Mesh, MeshLambertMaterial } from '@iwsdk/core';
import { mergeParts, type Part, shade } from './lowpoly.js';
import { LIP, ROOM, TABLE } from '../sim/play-area.js';

/**
 * The race room: walls and floor, the table with its raised lip, each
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
