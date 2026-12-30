import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  CylinderGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  OctahedronGeometry,
  RingGeometry,
  SphereGeometry,
} from '@iwsdk/core';
import { clippedLamps } from '../sim/car-lamps.js';
import { type CarModel, CARS, type MagnetKind } from '../sim/slot-car.js';
import { litByCars } from './car-light.js';
import { beam, mergeParts, type Part, shade } from './lowpoly.js';
import { cutHole, type Facing, numberStrokes, type Outline, paintOn, roundOutline } from './markings.js';

/**
 * The cars, 1:32 and of no real make: a modern closed Le Mans prototype with
 * a tail fin, a long-tailed one from the Eighties, a GT car, a rally
 * hatchback and an open-wheeler; and from the Sixties a rounded coupe and a
 * cigar-shaped grand prix car. Each one's origin is the middle of the body
 * on the track's surface, nose towards -Z. One mesh each, under 3,000
 * triangles. LAMP and TAIL_LAMP are for lamps alone, whose places are also
 * in src/sim/car-lamps.ts.
 */

const GLASS = 0x141c26;
const TYRE = 0x17181a;
const RIM = 0xb8bcc4;
const CARBON = 0x202226;
const ARCH_DARK = 0x0c0d0f;
const STRIPE = 0xf1ede2;
/** Only lamps' faces are these two colours: they glow at night (docs/night.md). */
const LAMP = 0xfff3c4;
const TAIL_LAMP = 0xd8281e;

/** One cross-section: how far along, then half-outline points (x, y) from the sill up and in to the middle. */
interface Station {
  z: number;
  points: readonly (readonly [number, number])[];
}

/** A closed skin through the stations, mirrored left and right, with flat ends. `color` picks by which face of the outline (0 at the sill) and the station. */
function loft(stations: readonly Station[], color: (face: number, station: number) => number): Part[] {
  const triangles = new Map<number, number[]>();
  const put = (c: number, ...corners: (readonly [number, number, number])[]) => {
    let list = triangles.get(c);
    if (!list) triangles.set(c, (list = []));
    for (const p of corners) list.push(...p);
  };
  for (const m of [1, -1]) {
    const at = (s: Station, j: number): [number, number, number] => [s.points[j][0] * m, s.points[j][1], s.z];
    const quad = (
      c: number,
      a: [number, number, number],
      b: [number, number, number],
      d: [number, number, number],
      e: [number, number, number],
    ) => (m > 0 ? put(c, a, b, d, a, d, e) : put(c, a, d, b, a, e, d));
    for (let i = 0; i + 1 < stations.length; i++) {
      const s = stations[i];
      const t = stations[i + 1];
      const n = s.points.length;
      for (let j = 0; j + 1 < n; j++) quad(color(j, i), at(s, j), at(s, j + 1), at(t, j + 1), at(t, j));
      // The floor between the two sills.
      quad(CARBON, [0, s.points[0][1], s.z], at(s, 0), at(t, 0), [0, t.points[0][1], t.z]);
    }
    const cap = (s: Station, flip: boolean, c: number) => {
      const middle: [number, number, number] = [0, s.points[0][1], s.z];
      for (let j = 0; j + 1 < s.points.length; j++) {
        if (m > 0 === flip) put(c, middle, at(s, j + 1), at(s, j));
        else put(c, middle, at(s, j), at(s, j + 1));
      }
    };
    cap(stations[0], true, color(1, 0));
    cap(stations[stations.length - 1], false, CARBON);
  }
  return [...triangles].map(([c, positions]) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
    return { geometry, color: c };
  });
}

/** A car's body in numbers, mm. */
interface Shape {
  /** How far along, half width, wing-top height, where the wing's inner side is, bonnet height. */
  body: readonly (readonly [number, number, number, number, number])[];
  /** Cockpit: how far along, half width at its foot, half width and height of its roof. */
  cockpit: readonly (readonly [number, number, number, number])[];
  /** The last cockpit station whose sides are glass. */
  glassTo: number;
  /** The cockpit station where the rear window starts, if it has one. */
  rearGlass?: number;
  /** Front and rear axles: how far along, and their wheels' radius and tyres' width. */
  axles: readonly [number, number];
  radius: readonly [number, number];
  tyres: readonly [number, number];
  /** How far out the middles of the tyres are: under the wings, inside the bodywork (test/car-body.test.ts). */
  wheels: readonly [number, number];
  /** The number boards on the doors and the bonnet. */
  door: Board;
  bonnet: Board;
  /** Wings, fins and lamps. */
  trim: (box: Box, paint: number) => void;
}

/** A number board painted on: where its middle is (how far along, and for a door how high), mm, and its size. */
interface Board {
  z: number;
  y?: number;
  /** The rounding of its corners, and how much longer and taller than that alone it is each way: a roundel has none. */
  radius: number;
  half?: readonly [number, number];
  /** Height of the figures. */
  tall: number;
}
type Box = (size: [number, number, number], position: [number, number, number], color: number, rotation?: [number, number, number]) => void;

const SHAPES: Record<Exclude<CarModel, 'grandprix' | 'formula'>, Shape> = {
  hypercar: {
    body: [
      [-78, 25, 8.5, 15, 8],
      [-71, 29.5, 14.5, 17, 10],
      [-58, 31, 23, 18, 12],
      [-44, 31, 23.8, 18, 14],
      [-28, 30, 18.5, 18, 16],
      [-4, 29.5, 17, 18.5, 17.5],
      [18, 30.5, 20, 19, 19.5],
      [34, 31, 24.5, 19, 20.5],
      [52, 31, 24, 18.5, 20],
      [70, 30, 20.5, 18, 18.5],
      [78, 28.5, 18.5, 17, 17.5],
    ],
    cockpit: [
      [-34, 9, 6, 15.5],
      [-17, 15, 10, 28],
      [-2, 16, 10.5, 33],
      [14, 15, 9.5, 33.5],
      [34, 11, 6, 29.5],
      [62, 5, 2, 20.5],
    ],
    glassTo: 3,
    axles: [-50, 38],
    radius: [11.1, 11.1],
    tyres: [10.4, 10.4],
    wheels: [23.7, 23.7],
    door: { z: -4, y: 12, radius: 1.6, half: [5.4, 2.9], tall: 6.6 },
    bonnet: { z: -52, radius: 1.8, half: [6.6, 4.4], tall: 9 },
    trim: (box, paint) => {
      // Splitter, tail fin, and the wing on its two posts.
      box([54, 1.6, 12], [0, 3.6, -74], CARBON);
      box([1.6, 13, 40], [0, 26, 53], paint);
      box([58, 1.8, 13], [0, 32.5, 71], CARBON, [0.12, 0, 0]);
      for (const side of [-1, 1]) {
        box([1.8, 8, 15], [side * 29.5, 31, 71], paint);
        box([1.8, 13, 5], [side * 11, 25, 70], CARBON);
        box([5, 2.4, 6], [side * 24, 15.8, -69.5], LAMP, [0.5, 0, 0]);
        box([8, 3, 2.4], [side * 22, 14.5, 77.6], TAIL_LAMP);
      }
    },
  },
  eighties: {
    body: [
      [-78, 27, 7, 16, 6.5],
      [-70, 30, 12, 18, 9.5],
      [-58, 31, 21.6, 18.2, 13],
      [-44, 31, 23, 18.2, 15],
      [-26, 31, 18.5, 18.5, 16.5],
      [0, 31, 18, 18.5, 17.4],
      [22, 31, 19.5, 18.5, 18.4],
      [30, 31, 22.8, 18.2, 19],
      [46, 31, 23, 18.2, 19.2],
      [70, 29.5, 18.5, 17, 16.5],
      [78, 29, 16, 16.5, 14.5],
    ],
    cockpit: [
      [-42, 10, 7, 14.5],
      [-22, 16, 11, 27],
      [-10, 16.5, 11.5, 30.5],
      [4, 16, 11, 30.5],
      [22, 13, 9, 26.5],
      [46, 9, 6, 19.8],
    ],
    glassTo: 3,
    axles: [-50, 38],
    radius: [10.5, 10.5],
    tyres: [10.4, 10.4],
    wheels: [23.7, 23.7],
    door: { z: -2, y: 12.3, radius: 1.6, half: [5.4, 3.2], tall: 7 },
    bonnet: { z: -57, radius: 1.8, half: [6.6, 4.4], tall: 9 },
    trim: (box, paint) => {
      // A low wing across the very end of the long tail, between two fins.
      box([56, 1.6, 8], [0, 3.4, -75], CARBON);
      box([57, 1.8, 12], [0, 25.5, 71.5], paint, [0.1, 0, 0]);
      for (const side of [-1, 1]) {
        box([1.8, 11, 19], [side * 28.6, 21.6, 68.4], paint);
        box([10, 3, 5], [side * 21.5, 12.4, -68.5], LAMP, [0.55, 0, 0]);
        box([9, 3.4, 2.4], [side * 19, 9.5, 77.6], TAIL_LAMP);
        // Cooling slots behind the doors.
        box([1.8, 4, 8], [side * 31.2, 12.5, 19], CARBON);
      }
    },
  },
  // A front-engined road car made into a racer: long bonnet, cabin set back, and a wing on the boot.
  gt: {
    body: [
      [-72, 26, 11, 17, 10],
      [-66, 30.5, 17, 18.5, 15],
      [-54, 32, 22.8, 19, 19],
      [-41, 32, 24.6, 19, 21],
      [-26, 31, 22.6, 19.5, 22.4],
      [-6, 30.4, 21.8, 20, 22.8],
      [14, 30.8, 22.8, 20, 23.6],
      [28, 32, 25.4, 20, 24.4],
      [42, 32, 25.6, 19.5, 24.8],
      [60, 31, 24.6, 19, 24.4],
      [71, 29, 22.5, 18.5, 23.4],
    ],
    cockpit: [
      [-25, 17, 13, 21],
      [-6, 19, 14.5, 36.4],
      [6, 19.3, 14.8, 38.6],
      [20, 19, 14.2, 37.6],
      [38, 17.5, 12.8, 31.5],
      [60, 14, 10, 24],
    ],
    glassTo: 3,
    rearGlass: 4,
    axles: [-41, 39],
    radius: [10.8, 11],
    tyres: [9.4, 9.8],
    wheels: [25, 25],
    door: { z: 0, y: 14, radius: 1.6, half: [6, 3.4], tall: 7.4 },
    bonnet: { z: -46, radius: 1.8, half: [6.6, 4.4], tall: 9 },
    trim: (box, paint) => {
      // Splitter, sills, diffuser, and the wing on its two posts.
      box([57, 1.6, 9], [0, 3.6, -69], CARBON);
      box([42, 5, 4], [0, 7.4, 70.4], CARBON);
      box([61, 1.6, 11], [0, 38.2, 65.5], CARBON, [0.1, 0, 0]);
      for (const side of [-1, 1]) {
        box([1.6, 8, 14], [side * 31, 36.6, 65.5], paint);
        box([1.8, 16, 5], [side * 12, 30.5, 63], CARBON);
        box([9, 5, 2.4], [side * 22.8, 13.65, -68.65], LAMP, [0.785, 0, 0]);
        box([15, 2.8, 2.4], [side * 18.5, 18.5, 71], TAIL_LAMP);
        // Mirrors, and the vents behind the front wheels.
        box([7, 3, 2.6], [side * 21.5, 27, -13], paint);
        box([1.8, 5, 6], [side * 30.8, 14, -23.5], CARBON);
      }
    },
  },
  // A short, tall hatchback with a row of extra lamps on its nose and a wing off the back of its roof.
  rally: {
    body: [
      [-65.4, 24, 12, 15.5, 11.5],
      [-61, 27.5, 19, 16.5, 17.5],
      [-52, 29.3, 23.2, 17, 21],
      [-42, 29.3, 24.8, 17.5, 23],
      [-27, 28, 23.6, 18.5, 24.6],
      [-8, 27, 23.2, 19, 25],
      [12, 27.2, 23.8, 19, 25],
      [28, 29, 25.6, 18.5, 25.6],
      [42, 29.3, 26, 18, 25.6],
      [56, 28.3, 25, 17.5, 25],
      [65, 26.5, 22.5, 17, 22.5],
    ],
    cockpit: [
      [-31, 16.5, 13, 23],
      [-13, 18.5, 14.4, 38.6],
      [-2, 18.8, 14.8, 41],
      [18, 18.8, 14.6, 41],
      [44, 18, 13.6, 38],
      [59, 16.5, 11.5, 25],
    ],
    glassTo: 4,
    rearGlass: 4,
    axles: [-42, 40],
    radius: [10.3, 10.3],
    tyres: [7.6, 7.6],
    wheels: [23.6, 23.6],
    door: { z: 0, y: 14.5, radius: 1.6, half: [6, 3.8], tall: 8 },
    bonnet: { z: -44, radius: 1.8, half: [6.2, 4.2], tall: 8.6 },
    trim: (box, paint) => {
      box([46, 1.8, 7], [0, 4, -62.4], CARBON);
      box([31, 7.4, 3], [0, 15.4, -64], CARBON);
      box([46, 1.6, 13], [0, 42.8, 50], paint, [0.08, 0, 0]);
      box([10, 3.4, 9], [0, 42, 3], CARBON);
      for (const side of [-1, 1]) {
        box([1.6, 7.6, 14], [side * 23, 41.4, 50], CARBON);
        box([1.8, 8, 7], [side * 10, 38.6, 49], CARBON);
        box([7, 5.4, 2.4], [side * 19.8, 15.23, -62.78], LAMP, [0.561, 0, 0]);
        box([6, 7, 2.4], [side * 21.5, 19.5, 65.5], TAIL_LAMP);
        for (const x of [3.9, 11.4]) box([5.4, 5.4, 3], [side * x, 15.4, -65], LAMP);
        // Mirrors, and mud flaps behind the wheels.
        box([6, 3.4, 2.6], [side * 20.5, 28, -18], paint);
        box([7, 8, 1.2], [side * 23.4, 6, 54.4], CARBON);
      }
    },
  },
  sixties: {
    body: [
      [-64.4, 14.6, 10.4, 7.8, 10],
      [-60.1, 21.9, 15.2, 11.7, 13.3],
      [-50.8, 26.2, 20.4, 14.1, 16.1],
      [-39.8, 27.6, 22.3, 15.1, 17.6],
      [-25.4, 26.4, 19.3, 15.6, 17.8],
      [-5.1, 25.9, 18.4, 16, 17.6],
      [13.6, 26.6, 20.3, 16, 18.6],
      [28.8, 27.8, 23.3, 16, 19.9],
      [44, 27.2, 22.7, 15.6, 19.5],
      [55.9, 24.8, 19.4, 13.6, 17.4],
      [62.7, 20.9, 17, 11.7, 16.1],
    ],
    cockpit: [
      [-27.1, 11.7, 7.8, 17.2],
      [-11.9, 15.6, 11.2, 29.4],
      [-1.7, 16, 11.7, 32.2],
      [10.2, 15.6, 11.2, 31.8],
      [28.8, 12.6, 8.3, 27.1],
      [52.5, 7.8, 3.9, 18.6],
    ],
    glassTo: 3,
    axles: [-39.4, 36],
    radius: [10.3, 10.6],
    tyres: [9, 9.6],
    wheels: [20.9, 20.9],
    door: { z: -4, y: 12.8, radius: 5.5, tall: 6.4 },
    bonnet: { z: -39, radius: 8, tall: 8.6 },
    trim: (box, paint) => {
      // A lip on the tail, bumperless nose, round lamps and an exhaust each side.
      box([38, 1.6, 7], [0, 18.6, 59.6], paint, [-0.35, 0, 0]);
      box([22, 3.4, 2.4], [0, 8, -63.9], CARBON);
      for (const side of [-1, 1]) {
        box([6, 4.4, 3], [side * 18.4, 13.4, -58.4], LAMP, [0.5, side * 0.35, 0]);
        box([4.6, 4.6, 2.4], [side * 15, 12.4, 62.3], TAIL_LAMP);
        box([3.4, 3.4, 5], [side * 7, 6, 62.2], RIM);
      }
    },
  },
};
const FLOOR = 3;
const mm = 0.001;

/** What the grand prix car's running gear is, mm: narrow wheels out in the air, bigger at the back. */
const CIGAR = {
  /** How far along, half width, underside and top. */
  body: [
    [-55.5, 4.5, 8.5, 13],
    [-52, 7.6, 5.5, 16],
    [-44, 10, 4, 18],
    [-30, 11.6, 3.4, 19.4],
    [-14, 12.6, 3, 20.6],
    [10, 12.6, 3, 20.6],
    [24, 11.6, 3.4, 19.6],
    [38, 9, 5, 17],
    [47, 6.5, 6.4, 14.6],
  ],
  axles: [-37, 35],
  radius: [9.4, 10.4],
  tyres: [5.6, 7.4],
  wheels: [20.4, 20.4],
} as const;
/** The same for the modern open-wheeler, whose wheels are wide and all but one size. */
const FORMULA = {
  body: [
    [-78, 3.6, 6.4, 10],
    [-68, 5.4, 5.6, 12.4],
    [-46, 7.6, 4.2, 16.2],
    [-32, 8.8, 3.4, 18.4],
    [-16, 10, 3, 20.4],
    [10, 10, 3, 20.6],
    [30, 8, 3.4, 18.4],
    [50, 6, 4, 15],
    [68, 4, 6, 12.6],
  ],
  axles: [-45, 61],
  radius: [11, 11.1],
  tyres: [8.8, 11.4],
  wheels: [24.7, 23.4],
} as const;
/** Its sidepods, right across the car: how far along, half width and top. */
const PODS = [
  [-13, 18, 14.4],
  [-6, 21, 16.4],
  [16, 21, 16.4],
  [36, 14, 14],
  [54, 7, 11],
] as const;
const FORMULA_DOOR: Board = { z: 5, y: 11.6, radius: 1.4, half: [4.6, 2], tall: 5.4 };
const FORMULA_BONNET: Board = { z: -36, radius: 5.8, tall: 6.4 };
const CIGAR_DOOR: Board = { z: 13, y: 11.8, radius: 5.9, tall: 6.6 };
const CIGAR_BONNET: Board = { z: -25, radius: 6.4, tall: 7 };
const OVERALLS = 0x6f9cc4;

/** What makes one player's car look as it does. */
export interface CarLook {
  model: CarModel;
  paint: number;
  /** Race number, 1 to 99. */
  number: number;
  magnet: MagnetKind;
  /** Lamps are clipped on if it has none of its own. */
  night?: boolean;
}

/** Paint stands this far proud of the bodywork, mm: enough not to flicker, too little to see. */
const PAINT = 0.55;
/** Stencils held to the car's sides, and to its bonnet, where the figures' feet are towards the nose: they read from in front as the car comes. */
const sideways = (side: number): Facing => ({ out: [side, 0, 0], right: [0, 0, -side], up: [0, 1, 0] });
const DOWN: Facing = { out: [0, 1, 0], right: [-1, 0, 0], up: [0, 0, 1] };

/** The race number painted on both doors and the bonnet, bending with the bodywork. */
function numbered(body: readonly Part[], number: number, door: Board, bonnet: Board): Part[] {
  const board = (f: Facing, { radius, half = [0, 0], tall }: Board, u: number, v: number) =>
    paintOn(
      body,
      f,
      roundOutline([u * mm, v * mm], radius * mm, 16, [half[0] * mm, half[1] * mm]),
      STRIPE,
      numberStrokes(number, tall * mm, [u * mm, v * mm]),
      CARBON,
      PAINT * mm,
    );
  return [
    ...board(sideways(1), door, -door.z, door.y ?? 0),
    ...board(sideways(-1), door, door.z, door.y ?? 0),
    ...board(DOWN, bonnet, 0, bonnet.z),
  ];
}

/** Gap between a tyre and its arch, and between its inner side and the arch's far wall, mm. */
const ARCH = 0.9;
const ARCH_DEEP = 0.4;

/** Open wheel arches in the sides, dark inside, so the wheels stand in the body instead of through it. */
function arched(body: Part[], shape: Shape): Part[] {
  let parts = body;
  shape.axles.forEach((z, i) => {
    const r = (shape.radius[i] + ARCH) * mm;
    for (const side of [-1, 1]) {
      // A circle about the axle with its foot cut off level with the floor.
      const outline: Outline = roundOutline([-side * z * mm, shape.radius[i] * mm], r, 18).map(([u, v]) => [u, Math.max(v, FLOOR * mm)]);
      parts = cutHole(parts, sideways(side), outline, (shape.wheels[i] - shape.tyres[i] / 2 - ARCH_DEEP) * mm, ARCH_DARK);
    }
  });
  return parts;
}

/** A closed car's painted body, glass, wings and lamps. */
function shellParts(shape: Shape, paint: number, number: number): Part[] {
  const body = loft(
    shape.body.map(([z, w, top, inner, bonnet]) => ({
      z: z * mm,
      points: [
        [w * 0.93 * mm, FLOOR * mm],
        [w * mm, 7 * mm],
        [(w - 1.5) * mm, top * mm],
        [inner * mm, top * mm],
        [(inner - 3) * mm, bonnet * mm],
        [5 * mm, bonnet * mm],
        [0, bonnet * mm],
      ],
    })),
    (face) => (face === 0 ? CARBON : face === 5 ? STRIPE : face === 3 ? shade(paint, 0.75) : paint),
  );
  const cockpit = loft(
    shape.cockpit.map(([z, foot, half, top]) => ({
      z: z * mm,
      points: [
        [foot * mm, 12 * mm],
        [(foot - 0.5) * mm, 17 * mm],
        [half * mm, top * mm],
        [0, top * mm],
      ],
    })),
    (face, station) =>
      station === 0 || (face < 2 && station < shape.glassTo) || (face === 2 && station === shape.rearGlass)
        ? GLASS
        : face === 2 && station > 0
          ? STRIPE
          : paint,
  );
  const parts: Part[] = [...arched(body, shape), ...numbered(body, number, shape.door, shape.bonnet), ...cockpit];
  shape.trim(boxInto(parts), paint);
  return parts;
}

/** Boxes in millimetres, added to `parts`. */
function boxInto(parts: Part[]): Box {
  return (size, position, color, rotation) =>
    parts.push({
      geometry: new BoxGeometry(size[0] * mm, size[1] * mm, size[2] * mm),
      color,
      position: [position[0] * mm, position[1] * mm, position[2] * mm],
      rotation,
    });
}

/** A single-seater's rounded tub, from how far along it each station is, its half width, underside and top. */
function tub(body: readonly (readonly [number, number, number, number])[], paint: number): Part[] {
  return loft(
    body.map(([z, w, low, top]) => ({
      z: z * mm,
      points: [
        [w * 0.6 * mm, low * mm],
        [w * mm, (low + (top - low) * 0.34) * mm],
        [w * mm, (low + (top - low) * 0.68) * mm],
        [w * 0.62 * mm, top * mm],
        [w * 0.2 * mm, top * mm],
        [0, top * mm],
      ],
    })),
    (face, station) => (face === 0 ? shade(paint, 0.7) : face === 4 && station > 0 ? STRIPE : paint),
  );
}

/** The cigar-shaped grand prix car: driver in the open, engine behind, and the wheels on thin arms. */
function cigarParts(paint: number, number: number): Part[] {
  const parts = tub(CIGAR.body, paint);
  parts.push(...numbered([...parts], number, CIGAR_DOOR, CIGAR_BONNET));
  const box = boxInto(parts);
  const tube = (radius: number, length: number, at: [number, number, number], color: number, rotation?: [number, number, number]) =>
    parts.push({
      geometry: new CylinderGeometry(radius * mm, radius * mm, length * mm, 7),
      color,
      position: [at[0] * mm, at[1] * mm, at[2] * mm],
      rotation,
    });
  // The nose's air intake, the cockpit's opening, and the driver: shoulders, helmet and goggles.
  box([6, 3.4, 1.6], [0, 10.7, -55.6], CARBON);
  box([14, 1.6, 19], [0, 20.6, -1.5], CARBON);
  box([12.6, 4.4, 6], [0, 21.2, 2.4], OVERALLS);
  parts.push({ geometry: new SphereGeometry(4.3 * mm, 10, 8), color: STRIPE, position: [0, 23.4 * mm, 1.6 * mm] });
  box([5.4, 1.9, 2], [0, 23.2, -2.4], GLASS);
  // The windscreen wraps round in front of him.
  box([10, 5.4, 0.9], [0, 22.4, -11.4], GLASS, [-0.5, 0, 0]);
  for (const side of [-1, 1]) {
    box([0.9, 4.6, 8], [side * 7, 22, -7.4], GLASS, [0, side * 0.32, 0]);
    // The engine's intake trumpets, and a long exhaust down each side.
    for (let i = 0; i < 4; i++) tube(1.2, 5, [side * 3.6, 21.6, 13 + i * 4], RIM);
    tube(1.5, 34, [side * 8.4, 17.6, 40], RIM, [Math.PI / 2, 0, 0]);
    // Suspension arms, and the mirrors.
    for (const [axle, y] of [
      [CIGAR.axles[0], 9.4],
      [CIGAR.axles[1], 10.4],
    ]) {
      box([13, 0.9, 1.4], [side * 13, y + 3.4, axle - 2.4], CARBON, [0, side * 0.2, 0]);
      box([13, 0.9, 1.4], [side * 13, y - 3, axle + 2.4], CARBON, [0, side * -0.2, 0]);
    }
    box([3, 2, 0.9], [side * 11, 22.6, -9], RIM);
  }
  // The gearbox behind the tail.
  box([9, 7, 6], [0, 10.4, 49], CARBON);
  return parts;
}

/** The modern open-wheeler: sidepods, an airbox behind the driver, the halo over them, and wings at both ends. */
function formulaParts(paint: number, number: number): Part[] {
  const parts = tub(FORMULA.body, paint);
  parts.push(
    ...loft(
      PODS.map(([z, w, top]) => ({
        z: z * mm,
        points: [
          [w * 0.9 * mm, 3.4 * mm],
          [w * mm, 7 * mm],
          [w * 0.95 * mm, (top - 1.6) * mm],
          [w * 0.8 * mm, top * mm],
          [0, top * mm],
        ],
      })),
      (face) => (face === 0 ? CARBON : face === 3 ? shade(paint, 0.75) : paint),
    ),
  );
  parts.push(...numbered([...parts], number, FORMULA_DOOR, FORMULA_BONNET));
  // The engine cover, falling away behind the airbox.
  parts.push(
    ...loft(
      (
        [
          [10.5, 5.2, 29.6],
          [18, 5.4, 30.4],
          [34, 4.2, 25],
          [60, 1.6, 15],
        ] as const
      ).map(([z, w, top]) => ({
        z: z * mm,
        points: [
          [w * 1.2 * mm, 12 * mm],
          [w * mm, (12 + (top - 12) * 0.75) * mm],
          [w * 0.5 * mm, top * mm],
          [0, top * mm],
        ],
      })),
      (face) => (face === 2 ? STRIPE : paint),
    ),
  );
  const box = boxInto(parts);
  box([5.6, 4.4, 1.6], [0, 26.4, 10], CARBON);
  // The cockpit's opening, and the driver: shoulders, helmet and visor.
  box([13, 1.6, 20], [0, 20.4, -1], CARBON);
  box([12, 4.6, 5], [0, 20.6, 4], OVERALLS);
  parts.push({ geometry: new SphereGeometry(4 * mm, 10, 8), color: STRIPE, position: [0, 23 * mm, 2.4 * mm] });
  box([5, 1.9, 2], [0, 23, -1.3], GLASS);
  // The floor, and the pods' inlets.
  box([49, 1.4, 74], [0, 3.2, 9], CARBON);
  // What holds the guide under the raised nose.
  box([6.4, 3.4, 13], [0, 4, -CARS.formula.size.pin * 1000], CARBON);
  // Front wing: a carbon blade with a painted flap over it.
  box([57, 1.4, 7.4], [0, 4.4, -79.2], CARBON);
  box([55, 1.3, 5.4], [0, 7.4, -73.4], paint, [0.3, 0, 0]);
  // Rear wing, its pillar, the gearbox and the rain lamp behind it.
  box([32, 1.6, 9], [0, 26, 74.5], CARBON, [0.12, 0, 0]);
  box([32, 1.3, 5], [0, 29, 79], paint, [0.45, 0, 0]);
  box([2, 15, 5], [0, 18.6, 73], CARBON);
  box([6, 6, 14], [0, 9.6, 70.6], CARBON);
  box([3.8, 3.8, 2.4], [0, 9.5, 78.5], TAIL_LAMP);
  const at = (x: number, y: number, z: number) => [x * mm, y * mm, z * mm];
  // The halo: a pillar ahead of the driver, and a hoop back round to the airbox.
  parts.push(beam(at(0, 19.4, -15), at(0, 26.4, -8.4), 0.9 * mm, CARBON));
  for (const side of [-1, 1]) {
    parts.push(beam(at(0, 26.4, -8.8), at(side * 6.6, 26.6, -2), 0.95 * mm, CARBON));
    parts.push(beam(at(side * 6.6, 26.6, -2.4), at(side * 7, 20, 11), 0.95 * mm, CARBON));
    box([9, 7, 1.6], [side * 14.6, 10.2, -13.2], CARBON);
    box([1.6, 9.2, 13], [side * 28.6, 7.4, -76], paint);
    box([1.6, 15, 14], [side * 16.6, 23, 75.5], paint);
    for (const [axle, y] of [
      [FORMULA.axles[0], 11],
      [FORMULA.axles[1], 11.1],
    ]) {
      box([15, 0.9, 1.6], [side * 14.7, y + 3, axle - 2.6], CARBON, [0, side * 0.12, 0]);
      box([15, 0.9, 1.6], [side * 14.7, y - 3.4, axle + 2.6], CARBON, [0, side * -0.12, 0]);
    }
    box([4.4, 2.4, 1.4], [side * 12.6, 21.6, -13], paint);
  }
  return parts;
}

/** Running gear: what the wheels of every car need. */
const gearOf = (model: CarModel) => (model === 'grandprix' ? CIGAR : model === 'formula' ? FORMULA : SHAPES[model]);

/** The magnet's two halves: how wide each is, and how far along. Narrow under a single-seater. */
const MAGNET_AT: Partial<Record<CarModel, readonly [number, number]>> = { grandprix: [6, 16], formula: [6, 38] };

/** Lamps for a car that has none, clipped on for the night: each a small dark pod with its face proud of it. */
function clipLamps(box: Box, model: CarModel): void {
  const { head, tail } = clippedLamps(model);
  for (const { x, y, z } of head) {
    const at = [x / mm, y / mm, z / mm] as const;
    box([6.4, 6.4, 7], [at[0], at[1], at[2] + 4.1], CARBON);
    box([5, 5, 1.6], [at[0], at[1], at[2] + 0.8], LAMP);
  }
  for (const { x, y, z } of tail) {
    const at = [x / mm, y / mm, z / mm] as const;
    box([6.4, 4.4, 5], [at[0], at[1], at[2] - 3.1], CARBON);
    box([5, 3, 1.6], [at[0], at[1], at[2] - 0.8], TAIL_LAMP);
  }
}

function carParts({ model, paint, number, magnet, night }: CarLook): Part[] {
  const parts =
    model === 'grandprix'
      ? cigarParts(paint, number)
      : model === 'formula'
        ? formulaParts(paint, number)
        : shellParts(SHAPES[model], paint, number);
  const gear = gearOf(model);
  const box = boxInto(parts);
  const pin = CARS[model].size.pin;
  gear.axles.forEach((z, i) => {
    const wide = gear.tyres[i] * mm;
    const tall = gear.radius[i] * mm;
    for (const side of [-1, 1]) {
      const wheel = (radius: number, width: number, x: number, color: number) =>
        parts.push({
          geometry: new CylinderGeometry(radius, radius, width, 14).rotateZ(Math.PI / 2),
          color,
          position: [side * x, tall, z * mm],
        });
      wheel(tall, wide, gear.wheels[i] * mm, TYRE);
      // The rim, just proud of the tyre's outer side.
      wheel(tall * 0.62, wide / 2, (gear.wheels[i] + 0.5) * mm + wide / 4, RIM);
    }
  });
  // The magnet clipped under the floor, ahead of the rear axle: the strong one is longer.
  if (magnet !== 'none') {
    const long = magnet === 'strong' ? 15 : 9;
    const [wide, along] = MAGNET_AT[model] ?? [11, 22];
    for (const side of [-1, 1]) box([wide, 1.6, long], [(side * wide) / 2, 2.6, along], side > 0 ? 0xc8322a : 0x9aa3ad);
  }
  if (night) clipLamps(box, model);
  // The guide under the nose that runs in the slot, with the pickup braids beside it.
  parts.push({ geometry: new BoxGeometry(0.0024, 0.009, 0.012), color: CARBON, position: [0, -0.0015, -pin] });
  for (const side of [-1, 1]) {
    parts.push({ geometry: new BoxGeometry(0.0022, 0.0016, 0.012), color: 0xc98a4a, position: [side * 0.0036, 0.0012, -pin] });
  }
  return parts;
}

const paintwork = litByCars(new MeshLambertMaterial({ vertexColors: true, flatShading: true }), true);

export function carGeometry(look: CarLook): BufferGeometry {
  const parts = carParts(look);
  for (const { geometry, color } of parts) {
    if (color !== LAMP && color !== TAIL_LAMP) continue;
    const corners = geometry.getAttribute('position').count;
    geometry.setAttribute('glow', new BufferAttribute(new Float32Array(corners).fill(1), 1));
  }
  return mergeParts(parts);
}

export function createCar(look: CarLook): Mesh {
  const mesh = new Mesh(carGeometry(look), paintwork);
  mesh.name = 'Slot Car';
  return mesh;
}

/** The see-through car that shows where a held one would drop in. */
export function createGhostCar(color = 0x7dffb0, name = 'Ghost Car'): Mesh {
  const mesh = new Mesh(
    carGeometry({ model: 'hypercar', paint: 0xffffff, number: 1, magnet: 'none' }),
    new MeshBasicMaterial({ color, transparent: true, opacity: 0.4, depthWrite: false }),
  );
  mesh.name = name;
  mesh.visible = false;
  return mesh;
}

/** The ring on the track where a car came off, in its driver's colour. */
export function createCrashRing(): Mesh {
  const mesh = new Mesh(
    new RingGeometry(0.045, 0.058, 28).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }),
  );
  mesh.name = 'Crash Ring';
  mesh.visible = false;
  return mesh;
}

/** The arrow over a car set to change lane at the next changer, pointing along -Z. */
export function createChangeArrow(): Mesh {
  const parts: Part[] = [
    {
      geometry: new CylinderGeometry(0, 0.014, 0.022, 4)
        .rotateY(Math.PI / 4)
        .scale(1, 1, 0.4)
        .rotateX(-Math.PI / 2),
      color: 0xffc23c,
      position: [0, 0, -0.022],
    },
    { geometry: new BoxGeometry(0.009, 0.005, 0.024), color: 0xffc23c },
  ];
  const mesh = new Mesh(mergeParts(parts), new MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
  mesh.name = 'Change Arrow';
  mesh.visible = false;
  return mesh;
}

/** A soft dark patch under the car, in place of a real shadow, 1 m each way until it is scaled to the car. Black at the middle fading to nothing at the rim. */
export function createCarShadow(): Mesh {
  return softPatch('Car Shadow', 0.5, 0.5, [0, 0, 0, 0.6], false);
}

/** The faint light the sparks throw on the track. */
export function createSparkGlow(): Mesh {
  const mesh = softPatch('Spark Glow', 0.07, 0.07, [1, 0.6, 0.25, 0.5], true);
  mesh.visible = false;
  return mesh;
}

function softPatch(name: string, halfX: number, halfZ: number, rgba: [number, number, number, number], light: boolean): Mesh {
  const geometry = new CircleGeometry(1, 20).rotateX(-Math.PI / 2).scale(halfX, 1, halfZ);
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) colors.set([rgba[0], rgba[1], rgba[2], i === 0 ? rgba[3] : 0], i * 4);
  geometry.setAttribute('color', new BufferAttribute(colors, 4));
  const material = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  if (light) material.blending = AdditiveBlending;
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  return mesh;
}

/** One spark: a thin double-ended streak 1 m long along Z and 1 m thick, scaled as it flies. */
export function sparkGeometry(): BufferGeometry {
  return new OctahedronGeometry(0.5);
}
