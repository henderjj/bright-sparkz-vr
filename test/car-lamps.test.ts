import { Vector3 } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import { carGeometry } from '../src/scene-assets/slot-car.scene-asset.js';
import { BRAKE_GLOW, CAR_LAMPS, DUSK_SECONDS, nightfall, racesAtNight, tailGlow } from '../src/sim/car-lamps.js';
import { CAR_MODELS, type CarModel, carIn, isOffered, RACE_STYLES } from '../src/sim/slot-car.js';

/** The middles of the triangles of a car that glow, m. */
function glowing(model: CarModel): Vector3[] {
  const geometry = carGeometry({ model, paint: 0x2f6db3, number: 7, magnet: 'none' });
  const glow = geometry.getAttribute('glow');
  const p = geometry.getAttribute('position');
  const out: Vector3[] = [];
  if (!glow) return out;
  for (let i = 0; i < p.count; i += 3) {
    if (glow.getX(i) === 0) continue;
    const middle = new Vector3();
    for (let k = 0; k < 3; k++) middle.add(new Vector3().fromBufferAttribute(p, i + k));
    out.push(middle.divideScalar(3));
  }
  return out;
}

/** Lamps that glow and light nothing: the rally car's extra row, whose beam is its headlamps'. Middles of their faces, m. */
const EXTRA: Partial<Record<CarModel, Vector3[]>> = {
  rally: [-11.4, -3.9, 3.9, 11.4].map((x) => new Vector3(x / 1000, 0.0154, -0.0665)),
};

describe('lamps for night racing', () => {
  it.each(CAR_MODELS.filter(racesAtNight))('has the lamps of the %s on the faces that glow, and no face without one', (model) => {
    const { head, tail } = CAR_LAMPS[model];
    expect(head.length).toBeGreaterThan(0);
    expect(tail.length).toBeGreaterThan(0);
    // Two at each end at most: there are four to a car in the mesh of their glows.
    expect(Math.max(head.length, tail.length)).toBeLessThanOrEqual(2);
    const faces = glowing(model);
    const lamps = [...head, ...tail].map((l) => new Vector3(l.x, l.y, l.z));
    for (const lamp of lamps) expect(Math.min(...faces.map((f) => f.distanceTo(lamp)))).toBeLessThan(0.003);
    const known = [...lamps, ...(EXTRA[model] ?? [])];
    for (const face of faces) expect(Math.min(...known.map((l) => l.distanceTo(face)))).toBeLessThan(0.0085);
    // Head to the nose, tail to the tail, and the same on both sides.
    for (const l of head) expect(l.z).toBeLessThan(0);
    for (const l of tail) expect(l.z).toBeGreaterThan(0);
    for (const row of [head, tail]) expect(row.reduce((sum, l) => sum + l.x, 0)).toBeCloseTo(0);
  });

  it('leaves out only the single-seaters at night, and gives whoever chose one a car with headlamps', () => {
    expect(CAR_MODELS.filter((m) => !racesAtNight(m)).sort()).toEqual(['formula', 'grandprix']);
    for (const style of RACE_STYLES) {
      for (const model of CAR_MODELS) {
        const night = carIn(style, model, true);
        expect(isOffered(night, style, true)).toBe(true);
        // A car that can stay stays.
        if (racesAtNight(carIn(style, model))) expect(night).toBe(carIn(style, model));
      }
    }
    expect([carIn('modern', 'formula', true), carIn('traditional', 'grandprix', true)]).toEqual(['hypercar', 'sixties']);
    expect(isOffered('formula', 'modern', true)).toBe(false);
    expect(isOffered('formula', 'modern', false)).toBe(true);
  });

  it('brightens the tail lamps with the trigger let go at speed, and not on the grid', () => {
    let glow = 1;
    for (let i = 0; i < 30; i++) glow = tailGlow(glow, 0, 2, 1 / 90);
    expect(glow).toBeCloseTo(BRAKE_GLOW, 1);
    for (let i = 0; i < 40; i++) glow = tailGlow(glow, 0.5, 2, 1 / 90);
    expect(glow).toBeCloseTo(1, 1);
    expect(tailGlow(1, 0, 0, 1 / 90)).toBe(1);
  });

  it('goes dark and light again in the same time, and stays there', () => {
    let dark = 0;
    for (let t = 0; t < DUSK_SECONDS + 0.05; t += 0.02) dark = nightfall(dark, true, 0.02);
    expect(dark).toBe(1);
    expect(nightfall(dark, true, 0.1)).toBe(1);
    expect(nightfall(1, false, DUSK_SECONDS / 2)).toBeCloseTo(0.5);
    expect(nightfall(0.01, false, 0.1)).toBe(0);
  });
});
