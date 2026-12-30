import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import { carGeometry } from '../src/scene-assets/slot-car.scene-asset.js';
import { CAR_LAMPS } from '../src/sim/car-lamps.js';
import { CAR_MODELS, CARS, type CarModel } from '../src/sim/slot-car.js';

const PAINT = 0x2f6db3;
const near = (a: readonly number[], b: readonly number[]) => a.every((v, i) => Math.abs(v - b[i]) < 2e-3);
const linear = (hex: number) =>
  [16, 8, 0].map((shift) => {
    const c = ((hex >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
/** Colours as the model has them. */
const TYRE = linear(0x17181a);
const FIGURES = linear(0x202226);

function model(name: CarModel, number = 28) {
  const geometry = carGeometry({ model: name, paint: PAINT, number, magnet: 'none' });
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
  mesh.updateMatrixWorld(true);
  const color = geometry.getAttribute('color');
  const ray = new Raycaster();
  /** The colour and place of the first thing seen from `from` looking along `along`, mm. */
  const see = (from: [number, number, number], along: [number, number, number]) => {
    ray.set(new Vector3(...from).multiplyScalar(0.001), new Vector3(...along).normalize());
    const hit = ray.intersectObject(mesh)[0];
    if (!hit) return null;
    const i = hit.face!.a;
    return { color: [color.getX(i), color.getY(i), color.getZ(i)], at: hit.point.multiplyScalar(1000), normal: hit.face!.normal };
  };
  return { geometry, see };
}

const CLOSED = CAR_MODELS.filter((m) => m !== 'grandprix' && m !== 'formula');

describe("the cars' bodywork", () => {
  it.each(CLOSED)('keeps the wheels of the %s inside its body', (name) => {
    const { see } = model(name);
    const { width, length } = CARS[name].size;
    let tyresFromTheSide = 0;
    for (let z = -length * 500; z <= length * 500; z += 1.5) {
      // From straight above no wheel shows.
      for (let x = -width * 500 - 2; x <= width * 500 + 2; x += 1) {
        const seen = see([x, 100, z], [0, -1, 0]);
        expect(seen && near(seen.color, TYRE), `a tyre shows from above at ${x}, ${z}`).toBeFalsy();
      }
      // From the side they do, in their arches, and set in from the body beside them.
      for (const side of [-1, 1]) {
        for (let y = 4; y < 23; y += 2) {
          const seen = see([side * 100, y, z], [-side, 0, 0]);
          if (!seen || !near(seen.color, TYRE)) continue;
          tyresFromTheSide++;
          expect(Math.abs(seen.at.x), `a tyre stands out at ${z}, ${y}`).toBeLessThan(width * 500 - 1);
        }
      }
    }
    expect(tyresFromTheSide).toBeGreaterThan(40);
  });

  it.each(CAR_MODELS)('paints the number of the %s flat on its body', (name) => {
    const { geometry } = model(name, 88);
    const p = geometry.getAttribute('position');
    const c = geometry.getAttribute('color');
    const skin = new Raycaster();
    const mesh = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
    mesh.updateMatrixWorld(true);
    let figures = 0;
    for (let i = 0; i < p.count; i += 3) {
      if (!near([c.getX(i), c.getY(i), c.getZ(i)], FIGURES)) continue;
      const corners = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(p, i + k));
      const middle = corners[0].clone().add(corners[1]).add(corners[2]).divideScalar(3);
      const normal = corners[1].clone().sub(corners[0]).cross(corners[2].clone().sub(corners[0])).normalize();
      // Only the outward faces of the doors and bonnet, where a painted figure has the body right behind it.
      if (normal.y < 0.7 && Math.abs(normal.x) < 0.7) continue;
      const along = normal.y >= 0.7 ? new Vector3(0, -1, 0) : new Vector3(-Math.sign(normal.x), 0, 0);
      skin.set(middle.clone().addScaledVector(along, 1e-5), along);
      const under = skin.intersectObject(mesh)[0];
      if (under && under.distance < 0.0006) figures++;
    }
    expect(figures).toBeGreaterThan(20);
  });

  it.each(CAR_MODELS)("stands the %s's bonnet number feet to the nose, to read as the car comes", (name) => {
    // A 7 has its bar across the top: from above, the bar is nearer the windscreen than the foot is.
    const { see } = model(name, 7);
    const dark: { x: number; z: number }[] = [];
    // (From behind the nose's intake, which is as dark.)
    for (let z = 8 - CARS[name].size.length * 500; z < -18; z += 0.4) {
      for (let x = -7; x <= 7; x += 0.4) {
        const seen = see([x, 100, z], [0, -1, 0]);
        if (seen && near(seen.color, FIGURES)) dark.push({ x, z });
      }
    }
    const rows = new Map<number, number>();
    for (const { z } of dark) rows.set(z, (rows.get(z) ?? 0) + 1);
    const at = [...rows.keys()].sort((a, b) => a - b);
    expect(at.length).toBeGreaterThan(8);
    const wide = [...rows].sort((a, b) => b[1] - a[1])[0][0];
    expect(wide, 'the bar of the 7').toBeGreaterThan((at[0] + at[at.length - 1]) / 2);
  });

  it.each(CAR_MODELS)('has the lamps of the %s where the light comes from', (name) => {
    const { geometry } = model(name);
    const p = geometry.getAttribute('position');
    const c = geometry.getAttribute('color');
    for (const [lamps, color] of [
      [CAR_LAMPS[name].head, linear(0xfff3c4)],
      [CAR_LAMPS[name].tail, linear(0xd8281e)],
    ] as const) {
      for (const lamp of lamps) {
        let nearest = Infinity;
        const [a, b, d] = [new Vector3(), new Vector3(), new Vector3()];
        for (let i = 0; i < p.count; i += 3) {
          if (!near([c.getX(i), c.getY(i), c.getZ(i)], color)) continue;
          [a, b, d].forEach((v, k) => v.fromBufferAttribute(p, i + k));
          // Each face of a lamp is two triangles: the middle of the face is the middle of their long side.
          for (const [u, v] of [
            [a, b],
            [b, d],
            [d, a],
          ])
            nearest = Math.min(
              nearest,
              u
                .clone()
                .add(v)
                .divideScalar(2)
                .distanceTo(new Vector3(lamp.x, lamp.y, lamp.z)),
            );
        }
        expect(nearest, `${lamp.x}, ${lamp.y}, ${lamp.z}`).toBeLessThan(0.001);
      }
    }
  });
});
