import {
  BoxGeometry,
  BufferAttribute,
  type BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Shape,
  Vector3,
} from '@iwsdk/core';
import { TABLE } from '../sim/play-area.js';
import { wristPlace } from './hand.scene-asset.js';
import { mergeParts, type Part, shade } from './lowpoly.js';

/**
 * The hand controller each driver holds (docs/hands.md), after the ones
 * slot racing had in the Sixties: a plastic pistol grip in the player's
 * colour with a yellow trigger, and a lead to the table.
 *
 * Built with the handle standing along Y, its middle at the origin and the
 * trigger towards -Z.
 */

const TRIGGER = 0xf2c230;
const RIB = 0x1d1f23;
const LEAD = 0x5b6067;
const PLUG = 0xc23b2e;
const mm = 0.001;

/**
 * Where the controller lies in a right hand, in the wrist's frame: the
 * handle's middle, m, and how far it points down from the back of the hand,
 * leans and rolls, rad. It points where the real VR controller does, and its
 * handle lies along the real one as nearly as the hand allows. The fingers
 * are posed for exactly this place (`ROUND_CONTROLLER` in
 * hand.scene-asset.ts).
 */
const IN_HAND = { middle: new Vector3(-0.009, -0.043, -0.084), down: 0.129, lean: 0.127, roll: 0.105 } as const;

/** The trigger's pivot, m, and how far it swings when pulled right in, rad. */
const PIVOT = new Vector3(0, 0.046, -0.03);
const SWING = 0.62;

/** How far the handle slopes back from square to the barrel, rad: towards the slope of a VR controller's. */
const RAKE = 0.436;

/** Where the lead leaves the handle, m. */
export const LEAD_FROM = new Vector3(0, -0.058, 0.0462);

/** A flat outline of [forward, up] points in mm, `thick` mm across with edges rounded by `round` mm. */
export interface SlabShape {
  outline: readonly (readonly [number, number])[];
  thick: number;
  round: number;
}
/** Handle and housing in one moulding, like a stubby pistol. */
export const BODY_SHAPE: SlabShape = {
  outline: [
    [-48.4, -52],
    [-27.3, -56],
    [-18.6, -48],
    [-6.5, -20],
    [8.6, 6],
    [20, 30],
    [40, 36],
    [52, 40],
    [54, 58],
    [48, 66],
    [-8, 66],
    [-20, 58],
    [-22, 42],
    [-15, 24],
    [-24.2, 0],
    [-40.2, -30],
  ],
  thick: 25,
  round: 6,
};
/** A curved finger-piece, about its pivot. */
export const TRIGGER_SHAPE: SlabShape = {
  outline: [
    [-5, 2],
    [6, 4],
    [14, -4],
    [18, -14],
    [20, -28],
    [23, -31],
    [17.5, -32],
    [13.8, -26],
    [9, -16],
    [2, -8],
  ],
  thick: 13,
  round: 2,
};

function slab({ outline, thick, round }: SlabShape): BufferGeometry {
  const shape = new Shape();
  outline.forEach(([z, y], i) => (i === 0 ? shape.moveTo(z, y) : shape.lineTo(z, y)));
  shape.closePath();
  return new ExtrudeGeometry(shape, {
    depth: thick - 2 * round,
    bevelEnabled: true,
    bevelThickness: round,
    bevelSize: round,
    bevelOffset: -round,
    bevelSegments: 3,
  })
    .translate(0, 0, round - thick / 2)
    .rotateY(Math.PI / 2)
    .scale(mm, mm, mm);
}

function bodyParts(color: number): Part[] {
  const parts: Part[] = [
    // Handle and housing in one moulding, like a stubby pistol.
    {
      geometry: slab(BODY_SHAPE),
      color,
    },
    // The seam where its two halves meet, and the vents over the resistor that gets hot.
    { geometry: new BoxGeometry(0.0012, 0.0016, 0.052), color: shade(color, 0.6), position: [0, 0.0664, -0.02] },
    { geometry: new CylinderGeometry(0.0042, 0.0055, 0.014, 10).rotateX(-RAKE), color: RIB, position: [0, -0.06, 0.0422] },
  ];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      parts.push({ geometry: new BoxGeometry(0.0014, 0.011, 0.0022), color: RIB, position: [side * 0.0125, 0.053, -0.006 - i * 0.0062] });
    }
    parts.push({
      geometry: new CylinderGeometry(0.0032, 0.0032, 0.0016, 10).rotateZ(Math.PI / 2),
      color: RIB,
      position: [side * 0.0127, 0.05, 0.012],
    });
  }
  return parts;
}

/** The moulding in colour `color` (hex). */
export function throttleGeometry(color: number): BufferGeometry {
  return mergeParts(bodyParts(color));
}

function triggerGeometry(): BufferGeometry {
  // A curved finger-piece hanging from the pivot.
  return mergeParts([
    {
      geometry: slab(TRIGGER_SHAPE),
      color: TRIGGER,
    },
  ]);
}

const plastic = () => new MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0 });

/** How many joints the lead is drawn with, and how many sides it has. */
const LEAD_JOINTS = 18;
const LEAD_SIDES = 5;
const LEAD_RADIUS = 0.0021;
/** How long the lead is, m: slack hangs, and it straightens as the driver steps back. */
const LEAD_LENGTH = 1.7;

/** One driver's controller, its trigger, and the lead to the table. */
export class Throttle {
  /** The moulding, with the trigger on it; place it with `hold`. */
  readonly mesh: Mesh;
  /** The lead and its plug, in the space of the room. */
  readonly lead: Mesh;
  private readonly trigger: Mesh;
  private readonly inGrip = new Matrix4();
  private readonly offset = new Vector3();
  private readonly turn = new Quaternion();
  private readonly from = new Vector3();
  private readonly along = new Vector3();
  private readonly across = new Vector3();
  private readonly over = new Vector3();

  constructor(
    color: number,
    readonly side: 'left' | 'right',
  ) {
    this.mesh = new Mesh(throttleGeometry(color), plastic());
    this.mesh.name = 'Hand Controller';
    this.trigger = new Mesh(triggerGeometry(), plastic());
    this.trigger.name = 'Trigger';
    this.trigger.position.copy(PIVOT);
    this.mesh.add(this.trigger);
    this.lead = createLead();
    this.setSide(side);
  }

  setSide(side: 'left' | 'right'): void {
    (this as { side: 'left' | 'right' }).side = side;
    // Up is towards the thumb and forwards the way the fingers point; a left hand holds it at the mirrored place.
    const inWrist = new Matrix4()
      .makeBasis(new Vector3(0, 1, 0), new Vector3(-1, 0, 0), new Vector3(0, 0, 1))
      .multiply(new Matrix4().makeRotationY(IN_HAND.down))
      .multiply(new Matrix4().makeRotationZ(-IN_HAND.roll))
      .multiply(new Matrix4().makeRotationX(-IN_HAND.lean));
    const place = wristPlace(side);
    const at = IN_HAND.middle.clone().applyMatrix4(place);
    const up = new Vector3().setFromMatrixColumn(inWrist, 1).transformDirection(place);
    const back = new Vector3().setFromMatrixColumn(inWrist, 2).transformDirection(place);
    this.inGrip.makeBasis(new Vector3().crossVectors(up, back), up, back).setPosition(at);
    this.inGrip.decompose(this.offset, this.turn, new Vector3());
  }

  setColor(color: number): void {
    this.mesh.geometry.dispose();
    this.mesh.geometry = throttleGeometry(color);
  }

  set visible(on: boolean) {
    this.mesh.visible = this.lead.visible = on;
  }
  get visible(): boolean {
    return this.mesh.visible;
  }

  /** Put it in the hand whose grip pose is `position` and `quaternion`, with the trigger `pull` (0 to 1) in. */
  hold(position: Vector3, quaternion: Quaternion, pull: number): void {
    this.mesh.position.copy(this.offset).applyQuaternion(quaternion).add(position);
    this.mesh.quaternion.copy(quaternion).multiply(this.turn);
    this.trigger.rotation.x = -SWING * pull;
  }

  /** Hang the lead from the handle to the plug at `to`, lying on the table or the floor where it is long enough to. No allocation. */
  hang(to: Vector3): void {
    const { from, along, across, over } = this;
    from.copy(LEAD_FROM).applyQuaternion(this.mesh.quaternion).add(this.mesh.position);
    const reach = from.distanceTo(to);
    const sag = Math.sqrt(Math.max(0.0004, (LEAD_LENGTH * LEAD_LENGTH - reach * reach) * 0.375)) * 0.62;
    // It leaves the handle the way the handle points, and bends down from there.
    along.set(0, -Math.cos(RAKE), Math.sin(RAKE)).applyQuaternion(this.mesh.quaternion).multiplyScalar(0.16);
    const position = this.lead.geometry.getAttribute('position') as BufferAttribute;
    const normal = this.lead.geometry.getAttribute('normal') as BufferAttribute;
    across.set(to.z - from.z, 0, from.x - to.x);
    if (across.lengthSq() < 1e-6) across.set(1, 0, 0);
    across.normalize();
    let v = 0;
    let lastY = 0;
    for (let i = 0; i <= LEAD_JOINTS; i++) {
      const t = i / LEAD_JOINTS;
      const start = t * (1 - t) * (1 - t) * (1 - t) * 4;
      const x = from.x + (to.x - from.x) * t + along.x * start;
      const z = from.z + (to.z - from.z) * t + along.z * start;
      const onTable = Math.abs(x - TABLE.x) < TABLE.width / 2 - 0.03 && Math.abs(z - TABLE.z) < TABLE.depth / 2 - 0.03;
      const y = Math.max(
        (onTable ? TABLE.height : 0) + LEAD_RADIUS,
        from.y + (to.y - from.y) * t + along.y * start - 4 * sag * t * (1 - t),
      );
      // Round, about the way it runs up or down here.
      const run = reach / LEAD_JOINTS;
      const climb = i === 0 ? along.y : y - lastY;
      lastY = y;
      const size = Math.sqrt(run * run + climb * climb) || 1;
      over.set((-across.z * climb) / size, run / size, (across.x * climb) / size);
      for (let s = 0; s < LEAD_SIDES; s++, v++) {
        const a = (s / LEAD_SIDES) * Math.PI * 2;
        const c = Math.cos(a);
        const d = Math.sin(a);
        const nx = across.x * c + over.x * d;
        const ny = over.y * d;
        const nz = across.z * c + over.z * d;
        normal.setXYZ(v, nx, ny, nz);
        position.setXYZ(v, x + nx * LEAD_RADIUS, y + ny * LEAD_RADIUS, z + nz * LEAD_RADIUS);
      }
    }
    position.needsUpdate = normal.needsUpdate = true;
    // The plug, standing in the table's edge.
    const plug = this.lead.children[0];
    plug.position.copy(to);
  }
}

function createLead(): Mesh {
  const geometry = new CylinderGeometry(1, 1, 1, LEAD_SIDES, LEAD_JOINTS, true);
  const rings = LEAD_JOINTS + 1;
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(rings * LEAD_SIDES * 3), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(rings * LEAD_SIDES * 3), 3));
  geometry.deleteAttribute('uv');
  const index: number[] = [];
  for (let i = 0; i < LEAD_JOINTS; i++) {
    for (let s = 0; s < LEAD_SIDES; s++) {
      const a = i * LEAD_SIDES + s;
      const b = i * LEAD_SIDES + ((s + 1) % LEAD_SIDES);
      index.push(a, b, a + LEAD_SIDES, b, b + LEAD_SIDES, a + LEAD_SIDES);
    }
  }
  geometry.setIndex(index);
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: LEAD, roughness: 0.6, side: 2 }));
  mesh.name = 'Controller Lead';
  mesh.frustumCulled = false;
  const plug = new Mesh(
    mergeParts([
      { geometry: new BoxGeometry(0.022, 0.016, 0.03), color: PLUG, position: [0, 0.006, 0] },
      { geometry: new CylinderGeometry(0.004, 0.005, 0.012, 8), color: RIB, position: [0, 0.019, 0] },
    ]),
    plastic(),
  );
  plug.name = 'Controller Plug';
  mesh.add(plug);
  return mesh;
}
