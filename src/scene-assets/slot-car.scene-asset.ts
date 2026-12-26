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
import { type CarModel, CARS, type MagnetKind } from '../sim/slot-car.js';
import { mergeParts, type Part, shade } from './lowpoly.js';

/**
 * The cars, 1:32 and of no real make: a modern closed Le Mans prototype with
 * a tail fin, a long-tailed one from the Eighties, and from the Sixties a
 * rounded coupe and a cigar-shaped grand prix car. Each one's origin is the middle of the body on the track's
 * surface, nose towards -Z. One mesh each, under 2,000 triangles.
 */

const GLASS = 0x141c26;
const TYRE = 0x17181a;
const RIM = 0xb8bcc4;
const CARBON = 0x202226;
const STRIPE = 0xf1ede2;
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
  /** Front and rear axles: how far along, and their wheels' radius and tyres' width. */
  axles: readonly [number, number];
  radius: readonly [number, number];
  tyres: readonly [number, number];
  /** The wheels' distance out, and the roundels'. */
  wheels: number;
  doors: number;
  /** Where the bonnet's number lies: how far along and how high. */
  bonnet: readonly [z: number, y: number, tilt: number];
  /** Wings, fins and lamps. */
  trim: (box: Box, paint: number) => void;
}
type Box = (size: [number, number, number], position: [number, number, number], color: number, rotation?: [number, number, number]) => void;

const SHAPES: Record<Exclude<CarModel, 'grandprix'>, Shape> = {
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
    radius: [11.2, 11.2],
    tyres: [11, 11],
    wheels: 26.2,
    doors: 29.6,
    bonnet: [-51, 13.6, 0.13],
    trim: (box, paint) => {
      // Splitter, tail fin, and the wing on its two posts.
      box([54, 1.6, 12], [0, 3.6, -74], CARBON);
      box([1.6, 13, 40], [0, 26, 53], paint);
      box([58, 1.8, 13], [0, 32.5, 71], CARBON, [0.12, 0, 0]);
      for (const side of [-1, 1]) {
        box([1.8, 8, 15], [side * 29.5, 31, 71], paint);
        box([1.8, 13, 5], [side * 11, 25, 70], CARBON);
        box([5, 2.4, 6], [side * 24, 17.5, -69.5], LAMP, [0.5, 0, 0]);
        box([8, 3, 2.4], [side * 22, 14.5, 77.6], TAIL_LAMP);
      }
    },
  },
  eighties: {
    body: [
      [-78, 27, 7, 16, 6.5],
      [-70, 30, 12, 18, 9.5],
      [-56, 31, 19.5, 18.5, 13],
      [-44, 31, 20.5, 18.5, 15],
      [-26, 31, 18.5, 18.5, 16.5],
      [0, 31, 18, 18.5, 17.4],
      [22, 31, 19.5, 18.5, 18.4],
      [40, 31, 21.5, 18.5, 19.4],
      [56, 30.5, 21, 18, 18.6],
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
    radius: [11.2, 11.2],
    tyres: [11, 11],
    wheels: 26,
    doors: 31.1,
    bonnet: [-55, 13.7, 0.17],
    trim: (box, paint) => {
      // A low wing across the very end of the long tail, between two fins.
      box([56, 1.6, 8], [0, 3.4, -75], CARBON);
      box([57, 1.8, 12], [0, 25.5, 71.5], paint, [0.1, 0, 0]);
      for (const side of [-1, 1]) {
        box([1.8, 11, 19], [side * 28.6, 21.6, 68.4], paint);
        box([10, 3, 5], [side * 21.5, 12.4, -68.5], LAMP, [0.55, 0, 0]);
        box([9, 3.4, 2.4], [side * 19, 9.5, 77.6], TAIL_LAMP);
        // Cooling slots behind the doors.
        box([1.8, 4, 10], [side * 31.2, 12.5, 25], CARBON);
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
    tyres: [9, 10.5],
    wheels: 23.3,
    doors: 26.2,
    bonnet: [-38, 18.2, 0.04],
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
  wheels: 20.4,
} as const;
const OVERALLS = 0x6f9cc4;

/** Which of a digit's seven strokes are drawn: top, upper left, upper right, middle, lower left, lower right, bottom. */
const STROKES = ['1110111', '0010010', '1011101', '1011011', '0111010', '1101011', '1101111', '1010010', '1111111', '1111011'];

/** `number` in strokes 0.7 mm thick, centred at the origin, reading along +X and standing up +Y, facing +Z; `tall` mm high. */
function digits(number: number, tall: number): { size: [number, number, number]; at: [number, number, number] }[] {
  const text = String(number);
  const wide = tall * 0.52;
  const line = tall * 0.17;
  const step = wide + tall * 0.24;
  const out: { size: [number, number, number]; at: [number, number, number] }[] = [];
  text.split('').forEach((digit, i) => {
    const x = (i - (text.length - 1) / 2) * step;
    const half = (tall - line) / 2;
    const side = (wide - line) / 2;
    const flat: [number, number, number] = [wide, line, 0.7];
    const lit = STROKES[Number(digit)];
    // The uprights stop short of a stroke across, so none lies in another, and run on where there is none.
    const upright = (sx: number, sy: number) => {
      const from = lit[3] === '1' ? line / 2 : 0;
      const to = half + (lit[sy > 0 ? 0 : 6] === '1' ? -line / 2 : line / 2);
      const size: [number, number, number] = [line, to - from, 0.7];
      const at: [number, number, number] = [x + sx * side, (sy * (from + to)) / 2, 0];
      return { size, at };
    };
    const strokes: { size: [number, number, number]; at: [number, number, number] }[] = [
      { size: flat, at: [x, half, 0] },
      upright(-1, 1),
      upright(1, 1),
      { size: flat, at: [x, 0, 0] },
      upright(-1, -1),
      upright(1, -1),
      { size: flat, at: [x, -half, 0] },
    ];
    strokes.forEach((s, k) => {
      if (lit[k] === '1') out.push(s);
    });
  });
  return out;
}

/** What makes one player's car look as it does. */
export interface CarLook {
  model: CarModel;
  paint: number;
  /** Race number, 1 to 99. */
  number: number;
  magnet: MagnetKind;
}

/** A closed car's painted body, glass, wings and lamps. */
function shellParts(shape: Shape, paint: number): Part[] {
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
    (face, station) => (station === 0 || (face < 2 && station < shape.glassTo) ? GLASS : face === 2 && station > 0 ? STRIPE : paint),
  );
  const parts: Part[] = [...body, ...cockpit];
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

/** The cigar-shaped grand prix car: driver in the open, engine behind, and the wheels on thin arms. */
function cigarParts(paint: number): Part[] {
  const parts = loft(
    CIGAR.body.map(([z, w, low, top]) => ({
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

function carParts({ model, paint, number, magnet }: CarLook): Part[] {
  const cigar = model === 'grandprix';
  const parts = cigar ? cigarParts(paint) : shellParts(SHAPES[model], paint);
  const gear = cigar ? CIGAR : SHAPES[model];
  const box = boxInto(parts);
  const pin = CARS[model].size.pin;
  // The race number on a roundel on each door, and on the bonnet for the driver behind the table.
  const plate = (place: (geometry: BufferGeometry) => BufferGeometry, radius: number, tall: number) => {
    parts.push({ geometry: place(new CylinderGeometry(radius * mm, radius * mm, 1.6 * mm, 14).rotateX(Math.PI / 2)), color: STRIPE });
    for (const { size, at } of digits(number, tall)) {
      const stroke = new BoxGeometry(size[0] * mm, size[1] * mm, size[2] * mm).translate(at[0] * mm, at[1] * mm, (1 + at[2]) * mm);
      parts.push({ geometry: place(stroke), color: CARBON });
    }
  };
  for (const side of [-1, 1]) {
    const [out, up, along] = cigar ? [12.8, 11.6, 14] : [SHAPES[model].doors, 12.6, 0];
    plate((g) => g.rotateY((side * Math.PI) / 2).translate(side * out * mm, up * mm, along * mm), cigar ? 5.8 : 6.6, cigar ? 6 : 7);
  }
  const [bz, by, tilt] = cigar ? [-25, 19.9, 0.07] : SHAPES[model].bonnet;
  plate((g) => g.rotateX(-Math.PI / 2 + tilt).translate(0, by * mm, bz * mm), cigar ? 6 : 7.4, cigar ? 6.4 : 8);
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
      wheel(tall, wide, gear.wheels * mm, TYRE);
      wheel(tall * 0.62, wide, (gear.wheels + 0.6) * mm, RIM);
    }
  });
  // The magnet clipped under the floor, ahead of the rear axle: the strong one is longer.
  if (magnet !== 'none') {
    const long = magnet === 'strong' ? 15 : 9;
    for (const side of [-1, 1])
      box([cigar ? 6 : 11, 1.6, long], [side * (cigar ? 3 : 5.5), 2.6, cigar ? 16 : 22], side > 0 ? 0xc8322a : 0x9aa3ad);
  }
  // The guide under the nose that runs in the slot, with the pickup braids beside it.
  parts.push({ geometry: new BoxGeometry(0.0024, 0.009, 0.012), color: CARBON, position: [0, -0.0015, -pin] });
  for (const side of [-1, 1]) {
    parts.push({ geometry: new BoxGeometry(0.0022, 0.0016, 0.012), color: 0xc98a4a, position: [side * 0.0036, 0.0012, -pin] });
  }
  return parts;
}

const paintwork = new MeshLambertMaterial({ vertexColors: true, flatShading: true });

export function carGeometry(look: CarLook): BufferGeometry {
  return mergeParts(carParts(look));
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
