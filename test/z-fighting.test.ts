import { type BufferGeometry, Mesh, MeshLambertMaterial, type Object3D, Texture, Vector3 } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import * as avatar from '../src/scene-assets/avatar.scene-asset.js';
import * as room from '../src/scene-assets/race-room.scene-asset.js';
import * as car from '../src/scene-assets/slot-car.scene-asset.js';
import { createOfferSign, createPartsRack, RACK_SCALE } from '../src/scene-assets/parts-rack.scene-asset.js';
import { createJumpPins, createPickedPin } from '../src/scene-assets/jump-pin.scene-asset.js';
import { Throttle } from '../src/scene-assets/throttle.scene-asset.js';
import { FinishFlags } from '../src/scene-assets/finish-flag.scene-asset.js';
import { createTrackMesh } from '../src/scene-assets/track.scene-asset.js';
import { TABLE } from '../src/sim/play-area.js';
import { CAR_MODELS, RACE_STYLES } from '../src/sim/slot-car.js';
import { layChain } from '../src/sim/layout.js';
import { TRACK_WIDTH } from '../src/sim/track.js';
import { layReady, READY_TRACKS } from '../src/sim/tracks.js';
import { coplanarOverlaps, describeOverlaps, trianglesOf } from './support/coplanar.js';

/**
 * Z-fighting: two differently coloured faces facing the same way, in (nearly)
 * the same plane and overlapping, flicker through each other in the headset
 * as the head moves (in the game this template came from, a crate's edges,
 * a hatch's edges and a jetty's root all did). Keep faces like that at least this
 * far apart: 3 mm on and around the deck (seen from 0.3 to 3 m), 8 mm out in
 * the world (seen from 5 m and further). Docs: docs/testing.md#z-fighting.
 */
const DECK_GAP = 0.003;
const WORLD_GAP = 0.008;
/**
 * The 1:32 car, the track and its gantry are real toy size, where 3 mm is a
 * tenth of a car. They are looked at from 0.2 to 2 m, where the headset's
 * 24-bit depth buffer with a 5 cm near plane tells 0.005 mm apart at 2 m, so
 * they get a rule of their own: 0.4 mm.
 */
const MINIATURE_GAP = 0.0004;

const material = new MeshLambertMaterial({ vertexColors: true });
function mesh(geometry: BufferGeometry, name: string): Mesh {
  const m = new Mesh(geometry, material);
  m.name = name;
  return m;
}

/** Faces flat on the floor or the table, facing down into it, can never be seen. */
const facingDown = (at: Vector3, n: Vector3) => n.y < -0.99 && (Math.abs(at.y) < 0.005 || Math.abs(at.y - TABLE.height) < 0.005);

function expectNone(objects: Object3D[], gap: number, ignore?: (at: Vector3, n: Vector3) => boolean, overlap = 2e-5): void {
  const found = coplanarOverlaps(
    objects.flatMap((o) => trianglesOf(o)),
    gap,
    overlap,
    ignore,
  );
  expect(found.length, `faces sharing a plane:\n${describeOverlaps(found)}`).toBe(0);
}

describe('no faces that flicker through each other (z-fighting)', () => {
  // Add every new model here: static scenery with what stands on it, and
  // each moving prop in each of the poses it is drawn in.
  it('in the race room', () => {
    expectNone([room.createRoom()], WORLD_GAP, facingDown);
  });

  it('on the table', () => {
    expectNone([room.createTable()], MINIATURE_GAP, facingDown, 4e-6);
  });

  it.each(READY_TRACKS.map((t, i) => [t.name, i] as const))('on the track and gantry: %s', (_, i) => {
    for (const style of RACE_STYLES) expectNone([createTrackMesh(layReady(i), style)], MINIATURE_GAP, facingDown, 4e-6);
  });

  it.each(READY_TRACKS.map((t, i) => [t.name, i] as const))('on the barriers along every edge: %s', (_, i) => {
    const fenced = layReady(i).map((s) => (s.kind === 'cross' ? s : { ...s, barriers: 3 }));
    for (const style of RACE_STYLES) expectNone([createTrackMesh(fenced, style)], MINIATURE_GAP, facingDown, 4e-6);
  });

  it('on barriers back to back, where two roads lie side by side', () => {
    const [a] = layChain(['straight'], 12);
    const b = { ...a, id: 2, z: a.z + TRACK_WIDTH, barriers: 3 };
    expectNone([createTrackMesh([{ ...a, barriers: 3 }, b])], MINIATURE_GAP, facingDown, 4e-6);
  });

  it('on the chequered flag as it waves', () => {
    const flags = new FinishFlags();
    for (const time of [0, 0.2, 0.45, 1.7]) {
      flags.wave(time);
      expectNone([flags.meshes[0]], MINIATURE_GAP);
    }
  });

  it('on the parts rack beside the table', () => {
    // The models are 36% of full size, and so are their gaps.
    expectNone([createPartsRack(), room.createTable()], MINIATURE_GAP * RACK_SCALE, facingDown, 4e-6);
    expectNone([createOfferSign(new Texture())], MINIATURE_GAP);
  });

  it.each(CAR_MODELS)('on the %s', (model) => {
    for (const number of [7, 28, 45, 96, 13]) {
      expectNone([car.createCar({ model, paint: 0x2f6db3, number, magnet: 'strong' })], MINIATURE_GAP, undefined, 4e-6);
    }
  });

  it('in each prop that moves about', () => {
    for (const prop of [room.createBlock(0), room.createBlock(1)]) expectNone([prop], DECK_GAP);
  });

  it('on the pins that mark where to jump to', () => {
    expectNone([mesh(createJumpPins(1).geometry, 'pin')], DECK_GAP, facingDown);
    expectNone([createPickedPin()], DECK_GAP, facingDown);
  });

  it('on a driver: the helmet and the hand controller', () => {
    // Toy-sized detail seen from an arm's length away, as the cars are.
    for (const index of [0, 1]) expectNone([avatar.createHelmet(index)], MINIATURE_GAP, undefined, 4e-6);
    expectNone([new Throttle(0x2f6db3, 'right').mesh], MINIATURE_GAP, undefined, 4e-6);
  });

  it('catches two boxes painted different colours sharing a face', async () => {
    const { BoxGeometry } = await import('@iwsdk/core');
    const { mergeParts } = await import('../src/scene-assets/lowpoly.js');
    const flush = mesh(
      mergeParts([
        { geometry: new BoxGeometry(1, 0.1, 1), color: 0x804020, position: [0, -0.05, 0] },
        { geometry: new BoxGeometry(0.2, 0.1, 0.2), color: 0x202020, position: [0, -0.05, 0] },
      ]),
      'flush',
    );
    expect(coplanarOverlaps(trianglesOf(flush), DECK_GAP).length).toBeGreaterThan(0);
    const proud = mesh(
      mergeParts([
        { geometry: new BoxGeometry(1, 0.1, 1), color: 0x804020, position: [0, -0.05, 0] },
        { geometry: new BoxGeometry(0.2, 0.108, 0.2), color: 0x202020, position: [0, -0.05, 0] },
      ]),
      'proud',
    );
    expect(coplanarOverlaps(trianglesOf(proud), DECK_GAP).length).toBe(0);
  });
});
