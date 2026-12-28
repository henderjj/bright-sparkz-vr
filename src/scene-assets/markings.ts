import { BufferAttribute, BufferGeometry } from '@iwsdk/core';
import type { Part } from './lowpoly.js';

/**
 * Painting on a model's skin, and cutting holes in it. A flat convex outline
 * is thrown onto the skin along one axis, as a stencil is, so the paint
 * bends wherever the bodywork does. Units are the geometry's own.
 */

export type Point2 = readonly [number, number];
type Point3 = readonly [number, number, number];
/** A convex outline, anticlockwise. */
export type Outline = readonly Point2[];

/** How a stencil faces the skin: the way it looks out, and its own right and up in the model. */
export interface Facing {
  out: Point3;
  right: Point3;
  up: Point3;
}

/** Areas smaller than this are the leavings of cuts along an edge, m². */
const SLIVER = 1e-11;

const dot = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Where point `p` of the skin lies on the stencil. */
const across = (p: Point3, f: Facing): Point2 => [dot(p, f.right), dot(p, f.up)];

/** How far `p` is to the left of the line from `a` to `b` (inside, for an anticlockwise outline), times its length. */
const leftOf = (a: Point2, b: Point2, p: Point2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);

/** Split a flat polygon by the line from `a` to `b` as the stencil sees it. */
function split(polygon: readonly Point3[], a: Point2, b: Point2, f: Facing): { inside: Point3[]; outside: Point3[] } {
  const inside: Point3[] = [];
  const outside: Point3[] = [];
  polygon.forEach((p, i) => {
    const q = polygon[(i + 1) % polygon.length];
    const dp = leftOf(a, b, across(p, f));
    const dq = leftOf(a, b, across(q, f));
    if (dp >= 0) inside.push(p);
    if (dp <= 0) outside.push(p);
    if (dp * dq < 0) {
      const t = dp / (dp - dq);
      const m: Point3 = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
      inside.push(m);
      outside.push(m);
    }
  });
  return { inside, outside };
}

/** The polygon's area as the stencil sees it. */
function area(polygon: readonly Point3[], f: Facing): number {
  let sum = 0;
  const first = polygon.length > 2 ? across(polygon[0], f) : null;
  for (let i = 1; first && i + 1 < polygon.length; i++) sum += leftOf(first, across(polygon[i], f), across(polygon[i + 1], f));
  return Math.abs(sum) / 2;
}

/** Cut `polygon` by `outline`: the part under it, and what is left round it. */
function cut(polygon: readonly Point3[], outline: Outline, f: Facing): { inside: Point3[] | null; outside: Point3[][] } {
  const outside: Point3[][] = [];
  let rest: Point3[] = [...polygon];
  for (let i = 0; i < outline.length; i++) {
    const s = split(rest, outline[i], outline[(i + 1) % outline.length], f);
    if (area(s.outside, f) > SLIVER) outside.push(s.outside);
    rest = s.inside;
    // Nothing under the outline: leave the polygon whole.
    if (area(rest, f) <= SLIVER) return { inside: null, outside: [[...polygon]] };
  }
  return { inside: rest, outside };
}

/** The triangles of a part's geometry (not indexed). */
function trianglesOf(geometry: BufferGeometry): Point3[][] {
  const p = geometry.getAttribute('position');
  const out: Point3[][] = [];
  for (let i = 0; i + 2 < p.count; i += 3) out.push([0, 1, 2].map((k): Point3 => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)]));
  return out;
}

/** How squarely a triangle faces the stencil, 1 for straight at it, or 0 if it is on the model's far half: a stencil on one door leaves the other alone. */
function facing([a, b, c]: readonly Point3[], f: Facing): number {
  if (dot(a, f.out) + dot(b, f.out) + dot(c, f.out) <= 0) return 0;
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: Point3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  return dot(n, f.out) / (Math.hypot(...n) || 1);
}

/** Flat polygons as one part. */
function partOf(polygons: readonly (readonly Point3[])[], color: number): Part {
  const positions: number[] = [];
  for (const polygon of polygons) {
    for (let i = 1; i + 1 < polygon.length; i++) positions.push(...polygon[0], ...polygon[i], ...polygon[i + 1]);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  return { geometry, color };
}

/** Skin turned further from the stencil than this isn't painted or cut. */
const TURNED = 0.3;

/**
 * Paint `ground` onto the skin with `strokes` in it. The paint lies `lift`
 * proud, too little to see and enough not to flicker through the skin; the
 * strokes are cut out of the ground, so there is only the one layer.
 */
export function paintOn(
  skin: readonly Part[],
  f: Facing,
  ground: Outline,
  groundColor: number,
  strokes: readonly Outline[],
  color: number,
  lift: number,
): Part[] {
  const lifted = (p: Point3): Point3 => [p[0] + f.out[0] * lift, p[1] + f.out[1] * lift, p[2] + f.out[2] * lift];
  const plain: Point3[][] = [];
  const drawn: Point3[][] = [];
  for (const part of skin) {
    for (const triangle of trianglesOf(part.geometry)) {
      if (facing(triangle, f) < TURNED) continue;
      const under = cut(triangle, ground, f).inside;
      if (!under) continue;
      let left = [under.map(lifted)];
      for (const stroke of strokes) {
        const next: Point3[][] = [];
        for (const polygon of left) {
          const c = cut(polygon, stroke, f);
          if (c.inside) drawn.push(c.inside);
          next.push(...c.outside);
        }
        left = next;
      }
      plain.push(...left);
    }
  }
  return [partOf(plain, groundColor), partOf(drawn, color)];
}

/**
 * Cut a hole through the skin and line it: walls going in from the hole's
 * edge to `depth` (measured along `f.out`), and a wall across there.
 */
export function cutHole(skin: readonly Part[], f: Facing, outline: Outline, depth: number, lining: number): Part[] {
  const walls: Point3[][] = [];
  const deep = (p: Point3): Point3 => {
    const d = depth - dot(p, f.out);
    return [p[0] + f.out[0] * d, p[1] + f.out[1] * d, p[2] + f.out[2] * d];
  };
  const parts = skin.map((part): Part => {
    const left: Point3[][] = [];
    for (const triangle of trianglesOf(part.geometry)) {
      const c = facing(triangle, f) < TURNED ? null : cut(triangle, outline, f);
      if (!c?.inside) {
        left.push(triangle);
        continue;
      }
      left.push(...c.outside);
      const hole = c.inside;
      hole.forEach((p, i) => {
        const q = hole[(i + 1) % hole.length];
        const onEdge = outline.some((a, j) => {
          const b = outline[(j + 1) % outline.length];
          const near = 1e-7 * Math.hypot(b[0] - a[0], b[1] - a[1]);
          return Math.abs(leftOf(a, b, across(p, f))) < near && Math.abs(leftOf(a, b, across(q, f))) < near;
        });
        if (onEdge) walls.push([p, q, deep(q), deep(p)]);
      });
    }
    return { ...part, geometry: partOf(left, 0).geometry };
  });
  const back = outline.map(([u, v]): Point3 => {
    const at = (k: 0 | 1 | 2) => f.right[k] * u + f.up[k] * v + f.out[k] * depth;
    return [at(0), at(1), at(2)];
  });
  return [...parts, partOf([...walls, back], lining)];
}

/** An outline with `corners` round `centre`: a circle, or with `half` sides a rounded rectangle. */
export function roundOutline(centre: Point2, radius: number, corners: number, half: Point2 = [0, 0]): Outline {
  return Array.from({ length: corners }, (_, i): Point2 => {
    const a = ((i + 0.5) / corners) * Math.PI * 2;
    const x = Math.cos(a);
    const y = Math.sin(a);
    return [centre[0] + x * radius + Math.sign(x) * half[0], centre[1] + y * radius + Math.sign(y) * half[1]];
  });
}

/** Racing numerals: each a run or two of brush strokes in a box 0.56 wide and 1 high, from its bottom left. */
const W = 0.56;
const C = 0.16;
const NUMERALS: readonly (readonly (readonly Point2[])[])[] = [
  [
    [
      [W / 2, 0],
      [W - C, 0],
      [W, C],
      [W, 1 - C],
      [W - C, 1],
      [C, 1],
      [0, 1 - C],
      [0, C],
      [C, 0],
      [W / 2, 0],
    ],
  ],
  [
    [
      [0.1, 0.78],
      [0.32, 1],
      [0.32, 0],
    ],
  ],
  [
    [
      [0, 1 - C],
      [C, 1],
      [W - C, 1],
      [W, 1 - C],
      [W, 0.62],
      [0, 0.0],
      [W, 0],
    ],
  ],
  [
    [
      [0, 1 - C],
      [C, 1],
      [W - C, 1],
      [W, 1 - C],
      [W, 0.66],
      [W - C, 0.53],
      [W, 0.4],
      [W, C],
      [W - C, 0],
      [C, 0],
      [0, C],
    ],
    [
      [W - C, 0.53],
      [0.18, 0.53],
    ],
  ],
  [
    [
      [0.4, 0],
      [0.4, 1],
      [0, 0.28],
      [W + 0.06, 0.28],
    ],
  ],
  [
    [
      [W, 1],
      [0.03, 1],
      [0, 0.56],
      [W - C, 0.6],
      [W, 0.6 - C],
      [W, C],
      [W - C, 0],
      [C, 0],
      [0, C * 0.8],
    ],
  ],
  [
    [
      [W, 1 - C * 0.7],
      [W - C, 1],
      [C, 1],
      [0, 1 - C],
      [0, C],
      [C, 0],
      [W - C, 0],
      [W, C],
      [W, 0.42],
      [W - C, 0.56],
      [0, 0.56],
    ],
  ],
  [
    [
      [0, 1],
      [W, 1],
      [0.2, 0],
    ],
  ],
  [
    [
      [W / 2, 0],
      [W - C, 0],
      [W, C],
      [W, 0.4],
      [W - C * 0.8, 0.53],
      [W - 0.02, 0.66],
      [W - 0.02, 1 - C],
      [W - C, 1],
      [C, 1],
      [0.02, 1 - C],
      [0.02, 0.66],
      [C * 0.8, 0.53],
      [0, 0.4],
      [0, C],
      [C, 0],
      [W / 2, 0],
    ],
    [
      [C * 0.8, 0.53],
      [W - C * 0.8, 0.53],
    ],
  ],
  [
    [
      [0, C * 0.7],
      [C, 0],
      [W - C, 0],
      [W, C],
      [W, 1 - C],
      [W - C, 1],
      [C, 1],
      [0, 1 - C],
      [0, 0.58],
      [C, 0.44],
      [W, 0.44],
    ],
  ],
];

/** `number` as brush strokes, `tall` high over all and centred on `centre`. */
export function numberStrokes(number: number, tall: number, centre: Point2): Outline[] {
  const brush = tall * 0.17;
  const size = tall - brush;
  const step = size * W + brush * 1.75;
  const text = String(number);
  return text.split('').flatMap((digit, i) => {
    const left = centre[0] + (i - (text.length - 1) / 2) * step - (size * W) / 2;
    const foot = centre[1] - size / 2;
    return NUMERALS[Number(digit)].flatMap((run) =>
      brushed(
        run.map(([x, y]): Point2 => [left + x * size, foot + y * size]),
        brush / 2,
      ),
    );
  });
}

/** A line of points drawn `half` wide each side: one outline a stretch, mitred where they meet. */
function brushed(run: readonly Point2[], half: number): Outline[] {
  const way = (a: Point2, b: Point2): Point2 => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  const last = run.length - 1;
  const closed = run[0][0] === run[last][0] && run[0][1] === run[last][1];
  /** Half the brush at point `i`, to the left. */
  const side = run.map((p, i): Point2 => {
    const before = i > 0 ? way(run[i - 1], p) : closed ? way(run[last - 1], p) : way(p, run[1]);
    const after = i < last ? way(p, run[i + 1]) : closed ? way(p, run[1]) : before;
    const nx = -before[1] - after[1];
    const ny = before[0] + after[0];
    const l = Math.hypot(nx, ny) || 1;
    // Longer across a corner, but never a spike.
    const reach = half / Math.max(0.55, (-before[1] * nx + before[0] * ny) / l);
    return [(nx / l) * reach, (ny / l) * reach];
  });
  // Loose ends run on by half the brush, square.
  const at = run.map((p, i): Point2 => {
    if (closed || (i > 0 && i < last)) return p;
    const w = i === 0 ? way(run[1], p) : way(run[last - 1], p);
    return [p[0] + w[0] * half, p[1] + w[1] * half];
  });
  return run.slice(1).map((_, i): Outline => {
    const [a, b, s, t] = [at[i], at[i + 1], side[i], side[i + 1]];
    return [
      [a[0] - s[0], a[1] - s[1]],
      [b[0] - t[0], b[1] - t[1]],
      [b[0] + t[0], b[1] + t[1]],
      [a[0] + s[0], a[1] + s[1]],
    ];
  });
}
