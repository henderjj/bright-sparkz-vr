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
} from '@iwsdk/core';
import { CAR } from '../sim/slot-car.js';
import { mergeParts, type Part, shade } from './lowpoly.js';

/**
 * The hypercar: a modern closed Le Mans prototype with a tail fin, 1:32, no
 * real make. Its origin is the middle of the body on the track's surface,
 * nose towards -Z. One mesh, under 1,000 triangles.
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

/** Body: how far along, half width, wing-top height, where the wing's inner side is, bonnet height, mm. */
const BODY: readonly (readonly [number, number, number, number, number])[] = [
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
];
/** Cockpit: how far along, half width at its foot, half width and height of its roof, mm. */
const COCKPIT: readonly (readonly [number, number, number, number])[] = [
  [-34, 9, 6, 15.5],
  [-17, 15, 10, 28],
  [-2, 16, 10.5, 33],
  [14, 15, 9.5, 33.5],
  [34, 11, 6, 29.5],
  [62, 5, 2, 20.5],
];
const FLOOR = 3;
const mm = 0.001;

/** Where the axles are, m from the middle: the rear one is what the physics swings about the pin. */
const REAR_AXLE = CAR.axle - CAR.pin;
const FRONT_AXLE = -0.05;
const WHEEL_RADIUS = 0.0112;

function hypercarParts(paint: number): Part[] {
  const body = loft(
    BODY.map(([z, w, top, inner, bonnet]) => ({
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
    COCKPIT.map(([z, foot, half, top]) => ({
      z: z * mm,
      points: [
        [foot * mm, 12 * mm],
        [(foot - 0.5) * mm, 17 * mm],
        [half * mm, top * mm],
        [0, top * mm],
      ],
    })),
    (face, station) => (station === 0 || (face < 2 && station < 3) ? GLASS : face === 2 && station > 0 ? STRIPE : paint),
  );
  const parts: Part[] = [...body, ...cockpit];
  const box = (size: [number, number, number], position: [number, number, number], color: number, rotation?: [number, number, number]) =>
    parts.push({
      geometry: new BoxGeometry(size[0] * mm, size[1] * mm, size[2] * mm),
      color,
      position: [position[0] * mm, position[1] * mm, position[2] * mm],
      rotation,
    });
  // Splitter, tail fin, wing on its two posts, and the diffuser.
  box([54, 1.6, 12], [0, 3.6, -74], CARBON);
  box([1.6, 13, 40], [0, 26, 53], paint);
  box([58, 1.8, 13], [0, 32.5, 71], CARBON, [0.12, 0, 0]);
  for (const side of [-1, 1]) {
    box([1.8, 8, 15], [side * 29.5, 31, 71], paint);
    box([1.8, 13, 5], [side * 11, 25, 70], CARBON);
    box([5, 2.4, 6], [side * 24, 17.5, -69.5], LAMP, [0.5, 0, 0]);
    box([8, 3, 2.4], [side * 22, 14.5, 77.6], TAIL_LAMP);
    // Race number roundels on the doors (numbers come with the car shelf).
    parts.push({
      geometry: new CylinderGeometry(6.5 * mm, 6.5 * mm, 1.6 * mm, 12).rotateZ(Math.PI / 2),
      color: STRIPE,
      position: [side * 29.6 * mm, 11.5 * mm, 0],
    });
  }
  for (const z of [FRONT_AXLE, REAR_AXLE]) {
    for (const side of [-1, 1]) {
      const wheel = (radius: number, width: number, x: number, color: number) =>
        parts.push({
          geometry: new CylinderGeometry(radius, radius, width, 14).rotateZ(Math.PI / 2),
          color,
          position: [side * x, WHEEL_RADIUS, z],
        });
      wheel(WHEEL_RADIUS, 0.011, 0.0262, TYRE);
      wheel(WHEEL_RADIUS * 0.62, 0.011, 0.0268, RIM);
    }
  }
  // The guide under the nose that runs in the slot, with the pickup braids beside it.
  parts.push({ geometry: new BoxGeometry(0.0024, 0.009, 0.012), color: CARBON, position: [0, -0.0015, -CAR.pin] });
  for (const side of [-1, 1]) {
    parts.push({ geometry: new BoxGeometry(0.0022, 0.0016, 0.012), color: 0xc98a4a, position: [side * 0.0036, 0.0012, -CAR.pin] });
  }
  return parts;
}

const paintwork = new MeshLambertMaterial({ vertexColors: true, flatShading: true });

export function hypercarGeometry(paint: number): BufferGeometry {
  return mergeParts(hypercarParts(paint));
}

/** The car in `paint` (hex). */
export function createHypercar(paint: number): Mesh {
  const mesh = new Mesh(hypercarGeometry(paint), paintwork);
  mesh.name = 'Slot Car';
  return mesh;
}

/** The see-through car that shows where a held one would drop in. */
export function createGhostCar(): Mesh {
  const mesh = new Mesh(
    hypercarGeometry(0xffffff),
    new MeshBasicMaterial({ color: 0x7dffb0, transparent: true, opacity: 0.4, depthWrite: false }),
  );
  mesh.name = 'Ghost Car';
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

/** A soft dark patch under the car, in place of a real shadow. Black at the middle fading to nothing at the rim. */
export function createCarShadow(): Mesh {
  return softPatch('Car Shadow', CAR.width * 0.85, CAR.length * 0.68, [0, 0, 0, 0.6], false);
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
