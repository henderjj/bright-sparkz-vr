import { BufferAttribute, BufferGeometry, CylinderGeometry, Mesh, MeshLambertMaterial, SphereGeometry } from '@iwsdk/core';
import { litByCars } from './car-light.js';
import { mergeParts, type Part } from './lowpoly.js';

/**
 * The chequered flags that come up on either side of the start gantry at the
 * end of a race (docs/racing.md). A flag stands on its pole at the origin and
 * streams towards +X. Both sides of the cloth are modelled, so it draws with
 * the same shader as the room and none has to be compiled as a race ends.
 */

const WHITE = 0xf1eee6;
const BLACK = 0x15161a;
const BRASS = 0xc89b3c;

/** Squares along and up the cloth, and their size, m. */
const ACROSS = 8;
const UP = 6;
const SQUARE = 0.016;
/** Strips to a square, for a smooth wave. */
const STRIPS = 2;
/** The cloth's length, and its lower edge above the foot of the pole, m. */
const LENGTH = ACROSS * SQUARE;
const HEM = 0.06;
const POLE = HEM + UP * SQUARE + 0.008;
const POLE_RADIUS = 0.0022;

/** How far the cloth's free end swings, m; the wave's length, radians a metre; and its pace, radians/s. */
const SWING = 0.016;
const RIPPLE = 55;
const PACE = 9;

const material = litByCars(new MeshLambertMaterial({ vertexColors: true, flatShading: true }));

function cloth(color: number, odd: number): Part {
  const at: number[] = [];
  const w = SQUARE / STRIPS;
  for (let i = 0; i < ACROSS; i++) {
    for (let j = 0; j < UP; j++) {
      if ((i + j) % 2 !== odd) continue;
      const y0 = HEM + j * SQUARE;
      const y1 = y0 + SQUARE;
      for (let k = 0; k < STRIPS; k++) {
        const x0 = i * SQUARE + k * w;
        const x1 = x0 + w;
        // The front, then the same square seen from behind.
        at.push(x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y0, 0, x1, y1, 0, x0, y1, 0);
        at.push(x0, y0, 0, x1, y1, 0, x1, y0, 0, x0, y0, 0, x0, y1, 0, x1, y1, 0);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(at), 3));
  return { geometry, color };
}

const CLOTH_VERTICES = ACROSS * UP * STRIPS * 12;

/** Both flags' shape: one geometry, waved once a frame for the two of them. */
export class FinishFlags {
  readonly meshes: Mesh[] = [];
  private readonly flat: Float32Array;
  private readonly position: BufferAttribute;

  constructor() {
    const geometry = mergeParts([
      cloth(WHITE, 0),
      cloth(BLACK, 1),
      { geometry: new CylinderGeometry(POLE_RADIUS, POLE_RADIUS, POLE, 7), color: BRASS, position: [0, POLE / 2, 0] },
      { geometry: new SphereGeometry(0.0045, 8, 6), color: BRASS, position: [0, POLE, 0] },
    ]);
    this.position = geometry.getAttribute('position') as BufferAttribute;
    this.flat = Float32Array.from(this.position.array);
    for (const side of ['Left', 'Right']) {
      const mesh = new Mesh(geometry, material);
      mesh.name = `Finish Flag ${side}`;
      // Its bounds are the still flag's; two small meshes aren't worth keeping them right.
      mesh.frustumCulled = false;
      this.meshes.push(mesh);
    }
    this.wave(0);
  }

  /** The cloth as it flies at `time` s: held at the pole, swinging more towards its free end, which droops a little. */
  wave(time: number): void {
    const { flat, position } = this;
    const out = position.array;
    for (let i = 0; i < CLOTH_VERTICES * 3; i += 3) {
      const x = flat[i];
      const y = flat[i + 1];
      const along = x / LENGTH;
      const phase = x * RIPPLE - time * PACE + y * 9;
      out[i] = x * (0.95 + 0.02 * Math.sin(phase));
      out[i + 1] = y - 0.012 * along * along + 0.003 * along * Math.sin(phase * 0.5);
      out[i + 2] = SWING * Math.sqrt(along) * Math.sin(phase);
    }
    position.needsUpdate = true;
  }
}
