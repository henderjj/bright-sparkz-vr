import { BoxGeometry, type BufferGeometry, ConeGeometry, CylinderGeometry, InstancedMesh, Mesh, MeshBasicMaterial } from '@iwsdk/core';
import { PIN_HEIGHT } from '../sim/table-jump.js';
import { mergeParts } from './lowpoly.js';

/**
 * The pins that mark where the player can jump to round the table
 * (docs/moving.md#jumping-round-the-table): an arrow pointing down at a round
 * mat. The arrow is above the table's top, so the ones across the table show
 * over it. Unlit, so they read as signs rather than furniture.
 */

const BLUE = 0x3f8fe0;
const AMBER = 0xffb43c;
const DARK = 0x1c2530;

/** `wide` scales the pin across, never up. */
function pinGeometry(color: number, wide = 1): BufferGeometry {
  return mergeParts([
    { geometry: new CylinderGeometry(0.2 * wide, 0.2 * wide, 0.012, 24), color: DARK, position: [0, 0.006, 0] },
    { geometry: new CylinderGeometry(0.16 * wide, 0.16 * wide, 0.016, 24), color, position: [0, 0.012, 0] },
    // The arrow: a square shaft and a head with its point down.
    { geometry: new BoxGeometry(0.05 * wide, 0.14, 0.05 * wide), color, position: [0, PIN_HEIGHT - 0.07, 0] },
    {
      geometry: new ConeGeometry(0.085 * wide, 0.13, 4),
      color,
      position: [0, PIN_HEIGHT - 0.2, 0],
      rotation: [Math.PI, Math.PI / 4, 0],
    },
  ]);
}

function pinMaterial(): MeshBasicMaterial {
  return new MeshBasicMaterial({ vertexColors: true, toneMapped: false });
}

/** The spots that could be jumped to. */
export function createJumpPins(count: number): InstancedMesh {
  const mesh = new InstancedMesh(pinGeometry(BLUE), pinMaterial(), count);
  mesh.name = 'Jump Pins';
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  return mesh;
}

/** The one being pointed at. */
export function createPickedPin(): Mesh {
  const mesh = new Mesh(pinGeometry(AMBER, 1.4), pinMaterial());
  mesh.name = 'Jump Pin Picked';
  mesh.visible = false;
  return mesh;
}

/** The beam from the hand to it, 1 m long along -Z: scale it to length. */
export function createJumpBeam(): Mesh {
  const geometry = mergeParts([
    { geometry: new CylinderGeometry(0.0025, 0.0025, 1, 6), color: AMBER, position: [0, 0, -0.5], rotation: [Math.PI / 2, 0, 0] },
  ]);
  const mesh = new Mesh(geometry, pinMaterial());
  mesh.name = 'Jump Beam';
  mesh.frustumCulled = false;
  mesh.visible = false;
  return mesh;
}
