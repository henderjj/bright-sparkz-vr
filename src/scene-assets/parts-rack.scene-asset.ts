import { BoxGeometry, type BufferGeometry, CylinderGeometry, InstancedMesh, Mesh, MeshBasicMaterial, type Texture } from '@iwsdk/core';
import { BARRIER, LEFT } from '../sim/barriers.js';
import { newSection } from '../sim/builder.js';
import { type Section, type SectionKind, SECTIONS } from '../sim/layout.js';
import { TABLE } from '../sim/play-area.js';
import type { RaceStyle } from '../sim/slot-car.js';
import { TRACK_THICKNESS } from '../sim/track.js';
import { mergeParts, type Part } from './lowpoly.js';
import { createTrackMaterial } from './track-material.js';
import { barrierGeometry, trackGeometry } from './track.scene-asset.js';

/**
 * The parts rack (docs/course-editor.md): a shelf along each long side of the
 * table with a small model of every section, and the marks shown while
 * building.
 */

const WOOD = 0x8a5a2f;
const WOOD_DARK = 0x4a2d17;
const BRASS = 0xc89b3c;

/** The models on the rack are this much of full size; a section taken from it is full size. */
export const RACK_SCALE = 0.36;
/** The shelf: its top below the table's, its depth out from the table, and the middle of the models on it, m. */
export const RACK = { top: TABLE.height - 0.055, depth: 0.15, parts: 0.048, spacing: 0.183 } as const;

/** What the rack holds: every section, and a barrier to clip along their edges. */
export type PartKind = SectionKind | 'barrier';

export const partLabel = (kind: PartKind): string => (kind === 'barrier' ? 'Barrier' : SECTIONS[kind].label);

/** A loose barrier the length of a straight, its middle at (x, z): the edge of a straight that isn't drawn. */
export function looseBarrier(x: number, z: number): Section {
  // It runs along the table, so its left is further away.
  return { ...newSection('straight', -1, x, z + BARRIER.inner + BARRIER.thickness / 2), barriers: LEFT };
}

export interface RackSlot {
  kind: PartKind;
  /** Room space. */
  x: number;
  z: number;
  /** 1 on the near side of the table, -1 across it. */
  side: 1 | -1;
}

/**
 * The rack from left to right: straights to the left of the middle and bends to the right,
 * the ones a track needs most of in the middle and the ones it needs one of, or none, at the ends.
 */
export const RACK_ORDER: readonly PartKind[] = [
  'swap',
  'squeeze',
  'ramp',
  'change',
  'start',
  'barrier',
  'quarter',
  'half',
  'straight',
  'r2',
  'r3',
  'r1',
  'r2half',
  'r3half',
  'r4',
  'changeCurve',
  'cross',
];

/** Where each section sits on the two racks, left to right as each side sees it. */
export const RACK_SLOTS: readonly RackSlot[] = ([1, -1] as const).flatMap((side) =>
  RACK_ORDER.map((kind, i) => ({
    kind,
    x: TABLE.x + side * (i - (RACK_ORDER.length - 1) / 2) * RACK.spacing,
    z: TABLE.z + side * (TABLE.depth / 2 + RACK.parts),
    side,
  })),
);

export function partsRackGeometry(style: RaceStyle): BufferGeometry {
  const parts: Part[] = [];
  for (const side of [1, -1]) {
    const z = TABLE.z + side * (TABLE.depth / 2 + RACK.depth / 2);
    parts.push({ geometry: new BoxGeometry(TABLE.width, 0.016, RACK.depth), color: WOOD, position: [TABLE.x, RACK.top - 0.008, z] });
    // A lip on the outside keeps the parts on.
    parts.push({
      geometry: new BoxGeometry(TABLE.width, 0.034, 0.012),
      color: WOOD_DARK,
      position: [TABLE.x, RACK.top - 0.004, z + side * (RACK.depth / 2 + 0.006)],
    });
    for (const x of [-1.2, 0, 1.2]) {
      parts.push({
        geometry: new BoxGeometry(0.02, 0.05, RACK.depth - 0.02),
        color: BRASS,
        position: [TABLE.x + x, RACK.top - 0.041, z],
      });
    }
  }
  for (const slot of RACK_SLOTS) {
    const model =
      slot.kind === 'barrier'
        ? // Standing on the shelf, not hanging off a road.
          barrierGeometry([looseBarrier(0, 0)], style).translate(0, BARRIER.skirt - TRACK_THICKNESS, 0)
        : trackGeometry([newSection(slot.kind, 1, 0, 0)], style);
    parts.push({
      geometry: model.translate(0, -TABLE.height, 0),
      color: 'own',
      position: [slot.x, RACK.top + 0.0004, slot.z],
      rotation: [0, slot.side > 0 ? 0 : Math.PI, 0],
      scale: [RACK_SCALE, RACK_SCALE, RACK_SCALE],
    });
  }
  return mergeParts(parts);
}

export function createPartsRack(style: RaceStyle = 'modern'): Mesh {
  const mesh = new Mesh(partsRackGeometry(style), createTrackMaterial());
  mesh.name = 'Parts Rack';
  mesh.visible = false;
  return mesh;
}

/** A round button with a plus on it, one for each open end. */
export function createEndMarkers(count: number): InstancedMesh {
  const mesh = new InstancedMesh(
    mergeParts([
      { geometry: new CylinderGeometry(0.02, 0.022, 0.008, 18), color: 0x1f7a44, position: [0, 0.004, 0] },
      { geometry: new BoxGeometry(0.024, 0.004, 0.006), color: 0xf2efe6, position: [0, 0.0095, 0] },
      { geometry: new BoxGeometry(0.006, 0.004, 0.024), color: 0xf2efe6, position: [0, 0.0095, 0] },
    ]),
    new MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    count,
  );
  mesh.name = 'Open Ends';
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  return mesh;
}

/** The board on a pole that offers to finish the loop: its size, and its middle's height above the road, m. */
export const OFFER = { width: 0.3, height: 0.1, up: 0.2 } as const;

/** The board, its face on both sides, with the pole as its child. */
export function createOfferSign(face: Texture): Mesh {
  const mesh = new Mesh(new BoxGeometry(OFFER.width, OFFER.height, 0.006), new MeshBasicMaterial({ map: face, toneMapped: false }));
  mesh.name = 'Finish Sign';
  mesh.visible = false;
  const length = OFFER.up - OFFER.height / 2;
  const pole = new Mesh(new CylinderGeometry(0.003, 0.003, length, 8), new MeshBasicMaterial({ color: BRASS, toneMapped: false }));
  pole.name = 'Finish Sign Pole';
  pole.position.y = -OFFER.height / 2 - length / 2;
  mesh.add(pole);
  return mesh;
}

/** A see-through copy of track in one colour, drawn over the road it lies on. */
export function createTrackGhost(name: string, color: number, opacity: number): Mesh {
  const mesh = new Mesh(
    trackGeometry([]),
    new MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -8,
      toneMapped: false,
    }),
  );
  mesh.name = name;
  mesh.visible = false;
  return mesh;
}
