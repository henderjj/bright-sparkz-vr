import { BufferAttribute, BufferGeometry, Color, CylinderGeometry, Mesh, MeshStandardMaterial, SphereGeometry, Vector3 } from '@iwsdk/core';
import { PosedHand } from './hand.scene-asset.js';
import { shade } from './lowpoly.js';

/**
 * How another driver looks (docs/hands.md): a full-face racing helmet in
 * their colour where their head is, and their two hands. No body: nothing
 * below the neck is tracked, and a made-up one never sits right.
 */

export const PLAYER_COLORS = [0x2f6db3, 0xc0563a, 0x3f8f5a, 0x8a4fb0, 0xd19a2a, 0x2a9a9a, 0x9a3a5a, 0x5a5a5a];
/** Names for the players' colours, for the lobby panel. */
export const PLAYER_COLOR_NAMES = ['Blue', 'Brick', 'Green', 'Plum', 'Mustard', 'Teal', 'Wine', 'Slate'];
const WHITE = 0xf1ede2;
const VISOR = 0x10151d;
const RUBBER = 0x15171a;
const LINING = 0x24262b;
const STEEL = 0x9aa0a8;

const DEG = Math.PI / 180;
/** The middle of the helmet from the eyes, m, and its half width, height and depth. */
const MIDDLE = new Vector3(0, 0.012, 0.078);
const HALF = new Vector3(0.124, 0.142, 0.15);
/** The visor's opening: how far round to each side it goes, and its lower and upper edge ahead, degrees. */
const SIDE = 74;
const LOW = -15;
const HIGH = 21;
/** The helmet ends here, below the chin, degrees. */
const BRIM = -50;

/** The shell `out` m proud of its surface, `round` degrees round from straight ahead and `up` degrees up. */
function shell(round: number, up: number, out: number, at: Vector3): Vector3 {
  const a = round * DEG;
  const e = up * DEG;
  // The chin bar stands forward, and the back of the neck tucks in.
  const front = Math.max(0, Math.cos(a));
  const chin = 0.024 * front ** 3 * Math.exp(-(((up + 34) / 17) ** 2));
  const nape = 0.016 * Math.max(0, -Math.cos(a)) * Math.max(0, Math.min(1, (-up - 5) / 45));
  const reach = 1 + (out + chin - nape) / HALF.z;
  return at
    .set(Math.sin(a) * Math.cos(e) * HALF.x, Math.sin(e) * HALF.y, -Math.cos(a) * Math.cos(e) * HALF.z)
    .multiplyScalar(reach)
    .add(MIDDLE);
}

const ahead = new Vector3();
const behind = new Vector3();
const across = new Vector3();
/** The way the shell faces there, from the points either side. */
function facing(round: number, up: number, out: Vector3): Vector3 {
  if (up > 88) return out.set(0, 1, 0);
  across.subVectors(shell(round + 1, up, 0, ahead), shell(round - 1, up, 0, behind));
  out.subVectors(shell(round, up + 1, 0, ahead), shell(round, up - 1, 0, behind));
  return out.cross(across).normalize();
}

type Angles = readonly [round: number, up: number];

/** The visor opening's lower and upper edges `round` degrees round, closing in a curve at its ends. */
function opening(round: number): readonly [number, number] {
  const k = Math.min(1, Math.abs(round) / SIDE);
  const tall = Math.sqrt(Math.max(0, 1 - k ** 5));
  const middle = (LOW + HIGH) / 2 + 2 * k;
  return [middle + (LOW - (LOW + HIGH) / 2) * tall, middle + (HIGH - (LOW + HIGH) / 2) * tall];
}

/** Smooth-shaded triangles in one colour each, collected into one geometry. */
class Smooth {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];

  add(geometry: BufferGeometry, color: number): void {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const c = new Color(color);
    this.positions.push(...g.getAttribute('position').array);
    this.normals.push(...g.getAttribute('normal').array);
    for (let i = 0; i < g.getAttribute('position').count; i++) this.colors.push(c.r, c.g, c.b);
  }

  /** A sheet of `rows` by `columns` quads lying `proud` m off the shell, `at` saying how far round and up each corner is, in degrees. */
  sheet(rows: number, columns: number, proud: number, at: (row: number, column: number) => Angles, color: (row: number) => number): void {
    const positions = new Float32Array((rows + 1) * (columns + 1) * 3);
    const normals = new Float32Array(positions.length);
    const p = new Vector3();
    const n = new Vector3();
    for (let r = 0, i = 0; r <= rows; r++) {
      for (let c = 0; c <= columns; c++, i += 3) {
        const [round, up] = at(r, c);
        shell(round, up, proud, p).toArray(positions, i);
        facing(round, up, n).toArray(normals, i);
      }
    }
    for (let r = 0; r < rows; r++) {
      const index: number[] = [];
      for (let c = 0; c < columns; c++) {
        const a = r * (columns + 1) + c;
        const b = a + columns + 1;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
      const row = new BufferGeometry();
      row.setAttribute('position', new BufferAttribute(positions, 3));
      row.setAttribute('normal', new BufferAttribute(normals, 3));
      row.setIndex(index);
      this.add(row, color(r));
    }
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normals), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.colors), 3));
    return g;
  }
}

/** The helmet in player colour `index`, its origin between the eyes and its face towards -Z. */
export function helmetGeometry(index: number): BufferGeometry {
  const paint = playerColor(index);
  const out = new Smooth();
  const round = 48;
  const at = (c: number) => -180 + (360 * c) / round;
  // Below the opening, then above it: the rows bend to follow its edges, so the edge is clean.
  const below = 7;
  const above = 14;
  out.sheet(
    below,
    round,
    0,
    (r, c) => [at(c), BRIM + ((opening(at(c))[0] - BRIM) * r) / below],
    (r) => (r < 1 ? RUBBER : paint),
  );
  // Level again from the first of the two white bands round the crown.
  const brow = 3;
  const BANDS = 37;
  out.sheet(
    above,
    round,
    0,
    (r, c) => {
      const from = opening(at(c))[1];
      return [at(c), r < brow ? from + ((BANDS - from) * r) / brow : BANDS + ((90 - BANDS) * (r - brow)) / (above - brow)];
    },
    (r) => (r === brow || r === brow + 1 || r === brow + 3 ? WHITE : paint),
  );
  // The visor lies just proud of the shell, over a rubber edge.
  const wide = 28;
  const cover = (proud: number, over: number, color: (row: number) => number) =>
    out.sheet(
      8,
      wide,
      proud,
      (r, c) => {
        // Closer together towards the ends, where the edge curves most.
        const k = Math.sin((-1 + (2 * c) / wide) * (Math.PI / 2));
        const [low, high] = opening(k * SIDE);
        return [k * (SIDE + over), low - over + ((high - low + 2 * over) * r) / 8];
      },
      color,
    );
  cover(0.0012, 2.4, () => RUBBER);
  // Darker towards the bottom, as the room's light catches the top.
  cover(0.0042, 0, (r) => shade(VISOR, 1 + 0.22 * r));
  // Its pivots, the vents in the chin bar, and the padding inside the neck.
  const p = new Vector3();
  const q = new Vector3();
  for (const side of [-1, 1]) {
    shell(side * (SIDE + 9), 4, 0.001, p);
    out.add(new CylinderGeometry(0.0125, 0.0135, 0.006, 20).rotateZ(Math.PI / 2).translate(p.x, p.y, p.z), RUBBER);
    out.add(new CylinderGeometry(0.0065, 0.0065, 0.0084, 14).rotateZ(Math.PI / 2).translate(p.x, p.y, p.z), STEEL);
    for (const slot of [0, 1]) {
      const from = side * (6 + slot * 13);
      out.sheet(
        1,
        5,
        0.0015,
        (r, c) => [from + side * 9 * (side > 0 ? c / 5 : 1 - c / 5), -36 + r * 5],
        () => RUBBER,
      );
    }
  }
  shell(0, BRIM, 0, p);
  shell(180, BRIM, 0, q);
  out.add(
    new SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2)
      .scale(HALF.x * 0.68, 0.03, (q.z - p.z) * 0.47)
      .rotateX(Math.PI)
      .translate(0, (p.y + q.y) / 2 + 0.011, (p.z + q.z) / 2),
    LINING,
  );
  return out.geometry();
}

export function createHelmet(index: number): Mesh {
  const mesh = new Mesh(helmetGeometry(index), new MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0 }));
  mesh.name = 'Helmet';
  return mesh;
}

/** The colour (hex) of player colour `index`: their car, helmet and controller. */
export function playerColor(index: number): number {
  return PLAYER_COLORS[index % PLAYER_COLORS.length];
}

/** A posable hand of skin tone `tone`, for drawing at a grip pose. */
export function createAvatarHand(owner: string, side: 'left' | 'right', tone: number): PosedHand {
  const hand = new PosedHand(side, tone);
  hand.mesh.name = `${owner} ${side === 'left' ? 'Left' : 'Right'} Hand`;
  return hand;
}
