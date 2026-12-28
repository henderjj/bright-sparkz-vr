import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  type Texture,
  Vector2,
  Vector3,
} from '@iwsdk/core';
import type { FingerCurls } from '../sim/hand-pose.js';
import { HAND_MODEL, HAND_RESTS } from './hand-model.js';

/**
 * Realistic bare hands that take a pose (docs/hands.md): one smooth skinned
 * mesh of 2,314 triangles and 16 bones, with painted skin. The pose is three
 * curls (index, the other fingers, thumb), so posing a hand sets 15 bone
 * rotations.
 *
 * The model is in the WebXR hand-joint frame of a right wrist: origin at the
 * wrist, fingers towards -Z, back of the hand +Y, thumb on the -X side. The
 * mesh is drawn at a controller's (or tracked hand's) grip pose: the root
 * bone carries the wrist's place in grip space, and a left hand is the right
 * one mirrored, as the grip spaces are.
 */

type Vec3 = readonly [number, number, number];

/** Skin tones to choose from, from light to dark (sRGB). */
export const SKIN_TONES = [0xf0c9ae, 0xdba785, 0xb97f5a, 0x8a5a3c, 0x573624] as const;
/** The painted skin is stored at this fraction of its strength, so nails can be brighter than the skin round them. */
const SKIN_GAIN = 1.3;

/** Bone order: 0 wrist, then 3 per finger (index first), then 3 for the thumb. */
export const HAND_BONES = HAND_RESTS.length;
const FINGERS = 4;
const THUMB_BONE = 1 + FINGERS * 3;

/** Bend of each finger's joints when fully curled, rad: knuckle, middle and end joints. No two fingers close quite alike. */
const FINGER_BEND: readonly Vec3[] = [
  [1.2, 1.62, 0.92],
  [1.32, 1.68, 0.95],
  [1.38, 1.66, 0.92],
  [1.42, 1.5, 0.85],
];
/** How far each finger turns in towards the middle of the palm as it closes, rad. */
const FINGER_GATHER = [-0.04, 0.02, 0.1, 0.17] as const;
/** The open hand is never quite flat: each finger's rest bend at each joint, rad. */
const FINGER_REST = [0.1, 0.13, 0.16, 0.2] as const;

/**
 * The thumb's three joints lifted (out beside the palm), resting (beside open
 * fingers) and closed (across the outside of the curled fingers), as turns
 * about each bone's X, Y and Z, rad. The closed one was found by fitting the
 * thumb to the fist so that it lies on the fingers without passing through
 * them; test/hand-pose.test.ts measures the overlap.
 */
const THUMB_LIFTED: readonly Vec3[] = [
  [0.04, 0.1, 0],
  [-0.05, 0, 0],
  [-0.08, 0, 0],
];
const THUMB_RESTING: readonly Vec3[] = [
  [-0.25, -0.25, -0.25],
  [-0.5, 0, 0],
  [-0.6, 0, 0],
];
const THUMB_CLOSED: readonly Vec3[] = [
  [0.093, 0.488, 0.42],
  [-0.743, 0, 0],
  [-0.931, 0, 0],
];
/** How far the thumb lifts, of its whole way, to let the index fingertip pass under it. */
const THUMB_MAKES_WAY = 0.25;

/**
 * The hand round the hand controller, as turns about each bone's X, Y and Z,
 * rad (docs/hands.md): held like a pistol, with the handle against the palm
 * and the web of the thumb behind it, three fingers wrapped round the front,
 * and the thumb over the back and forwards along the far side. Found by
 * fitting the hand to the controller's shape so that skin and plastic touch
 * without passing through each other. It only fits the controller where
 * `IN_HAND` (throttle.scene-asset.ts) puts it: change them together, and
 * test/hand-pose.test.ts measures the overlap.
 */
const ROUND_CONTROLLER: readonly Vec3[] = [
  [-1.199, 0.12, 0],
  [-1.275, 0, 0],
  [-0.893, 0, 0],
  [-1.337, 0.069, 0],
  [-1.111, 0, 0],
  [-0.844, 0, 0],
  [-1.383, 0.175, 0],
  [-0.921, 0, 0],
  [-0.781, 0, 0],
  [0.451, 0.174, 0.212],
  [-0.628, 0, 0],
  [-0.7, 0, 0],
];
/** The index finger's bends on the trigger: lifted clear of it, resting on it and pulled right in, rad. */
const ON_TRIGGER = { lifted: [-0.3, -0.35, -0.2], resting: [-0.059, -1.034, -0.56], pulled: [-0.128, -1.388, -0.727] } as const;
const INDEX_GATHER = 0.037;

/**
 * Where a right wrist sits in its controller's grip space, from IWSDK's
 * controller-hand pose for a squeezed grip (AnimatedControllerHand). The grip
 * space has its origin in the middle of the fist, -Z along the handle
 * towards the thumb and +X out of the back of a right hand, so the wrist
 * leaves the fist up and back along +Y and +Z rather than straight back.
 */
const WRIST_IN_GRIP = new Matrix4().fromArray([
  -0.19326625764369965, -0.700115978717804, 0.6873756647109985, 0, 0.9811022877693176, -0.13126900792121887, 0.14215001463890076, 0,
  -0.009290123358368874, 0.7018587589263916, 0.7122553586959839, 0, 0.04728994518518448, 0.03910332918167114, 0.07807964831590652, 1,
]);
const MIRROR_X = new Matrix4().makeScale(-1, 1, 1);

/**
 * The closed fist in a right hand's grip space, for drawing it round a
 * handle (grip locking): the axis of the hole the curled fingers make, from
 * the little finger towards the thumb (the wrist's -X, about which the
 * fingers bend), and the middle of the hole, measured from the fingers'
 * joints in a fist. The hole runs 47° off the grip space's -Z. A left
 * hand's are these mirrored in X.
 */
export const FIST_AXIS: Vec3 = [0.19326625764369965, 0.700115978717804, -0.6873756647109985];
export const FIST_CENTRE: Vec3 = [0.016, -0.019, 0.011];

const ONE = new Vector3(1, 1, 1);

/** The right (or mirrored left) wrist in its controller's grip space. */
export function wristPlace(side: 'left' | 'right'): Matrix4 {
  return side === 'left' ? new Matrix4().multiplyMatrices(MIRROR_X, WRIST_IN_GRIP) : WRIST_IN_GRIP.clone();
}

/** A bone's rest turn, kept beside it so a pose is that turn and then the bend. */
interface PosableBone {
  bone: Bone;
  rest: Quaternion;
}

/** The hand's bones, in bone order, with the root at the wrist's grip-space pose for `side`. */
function createBones(side: 'left' | 'right'): PosableBone[] {
  const place = (i: number) => {
    const [x, y, z, qx, qy, qz, qw] = HAND_RESTS[i];
    return new Matrix4().compose(new Vector3(x, y, z), new Quaternion(qx, qy, qz, qw), ONE);
  };
  return HAND_RESTS.map((_, i) => i).reduce<PosableBone[]>((bones, i) => {
    const bone = new Bone();
    if (i === 0) {
      bone.name = 'wrist';
      wristPlace(side).decompose(bone.position, bone.quaternion, bone.scale);
    } else {
      // The first joint of a finger hangs from the wrist, the others from the one before.
      const parent = (i - 1) % 3 === 0 ? 0 : i - 1;
      place(parent).invert().multiply(place(i)).decompose(bone.position, bone.quaternion, bone.scale);
      bones[parent].bone.add(bone);
    }
    bones.push({ bone, rest: bone.quaternion.clone() });
    return bones;
  }, []);
}

const bend = new Quaternion();
const axis = new Vector3();

function turn({ bone, rest }: PosableBone, x: number, y: number, z: number): void {
  bone.quaternion.copy(rest);
  if (z !== 0) bone.quaternion.multiply(bend.setFromAxisAngle(axis.set(0, 0, 1), z));
  if (y !== 0) bone.quaternion.multiply(bend.setFromAxisAngle(axis.set(0, 1, 0), y));
  bone.quaternion.multiply(bend.setFromAxisAngle(axis.set(1, 0, 0), x));
}

/** Set the bones' rotations for a pose. No allocation. */
function poseBones(bones: readonly PosableBone[], curls: FingerCurls): void {
  for (let f = 0; f < FINGERS; f++) {
    // A relaxed hand's fingers curl more towards the little finger.
    const curl = f === 0 ? curls.index : curls.grip;
    const most = FINGER_BEND[f];
    const rest = FINGER_REST[f] * (1 - curl);
    for (let s = 0; s < 3; s++) {
      turn(bones[1 + f * 3 + s], -curl * most[s] - rest, s === 0 ? curl * FINGER_GATHER[f] : 0, 0);
    }
  }
  // The thumb goes over the fingers as they close, and gives way while the
  // index fingertip sweeps past it.
  const { index } = curls;
  const over = Math.max(smooth(curls.grip, 0.2, 0.6), smooth(index, 0.4, 0.6));
  const t = curls.thumb * (1 - THUMB_MAKES_WAY * smooth(index, 0.4, 0.6) * (1 - smooth(index, 0.9, 1)));
  for (let s = 0; s < 3; s++) {
    turn(bones[THUMB_BONE + s], thumbTurn(s, 0, over, t), thumbTurn(s, 1, over, t), thumbTurn(s, 2, over, t));
  }
}

/** 0 up to `from`, 1 from `to` on, and smooth between. */
function smooth(x: number, from: number, to: number): number {
  const k = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return k * k * (3 - 2 * k);
}

/** One turn of a thumb joint: down by `t`, `over` the closed fingers or beside open ones. */
function thumbTurn(joint: number, about: number, over: number, t: number): number {
  const down = THUMB_RESTING[joint][about] + (THUMB_CLOSED[joint][about] - THUMB_RESTING[joint][about]) * over;
  return THUMB_LIFTED[joint][about] + (down - THUMB_LIFTED[joint][about]) * t;
}

/** Close the bones round the hand controller, with the index finger at `reach` (`triggerFinger`). No allocation. */
function poseRoundController(bones: readonly PosableBone[], reach: number): void {
  const { resting } = ON_TRIGGER;
  const towards = reach < 0 ? ON_TRIGGER.lifted : ON_TRIGGER.pulled;
  const k = Math.abs(reach);
  for (let s = 0; s < 3; s++) {
    turn(bones[1 + s], resting[s] + (towards[s] - resting[s]) * k, s === 0 ? INDEX_GATHER : 0, 0);
  }
  for (let i = 0; i < ROUND_CONTROLLER.length; i++) {
    const t = ROUND_CONTROLLER[i];
    turn(bones[4 + i], t[0], t[1], t[2]);
  }
}

function bytes(base64: string): DataView {
  const text = atob(base64);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return new DataView(out.buffer);
}

/** The open hand in its bind pose, in the grip space of `side`. */
export function handGeometry(side: 'left' | 'right'): BufferGeometry {
  const place = wristPlace(side);
  const position = bytes(HAND_MODEL.position);
  const normal = bytes(HAND_MODEL.normal);
  const count = normal.byteLength / 3;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const v = new Vector3();
  for (let i = 0; i < count; i++) {
    const at = (k: number) => (position.getInt16((i * 3 + k) * 2, true) / 32767) * HAND_MODEL.scale;
    v.set(at(0), at(1), at(2))
      .applyMatrix4(place)
      .toArray(positions, i * 3);
    v.set(normal.getInt8(i * 3), normal.getInt8(i * 3 + 1), normal.getInt8(i * 3 + 2))
      .transformDirection(place)
      .toArray(normals, i * 3);
  }
  const uv = bytes(HAND_MODEL.uv);
  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < uvs.length; i++) uvs[i] = uv.getUint16(i * 2, true) / 65535;
  const index = bytes(HAND_MODEL.index);
  const triangles = new Uint16Array(index.byteLength / 2);
  for (let i = 0; i < triangles.length; i++) {
    // Mirrored: two corners of every triangle swap, so it faces outwards again.
    const from = side === 'left' && i % 3 > 0 ? i - (i % 3) + (3 - (i % 3)) : i;
    triangles[i] = index.getUint16(from * 2, true);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setAttribute('skinIndex', new BufferAttribute(new Uint8Array(bytes(HAND_MODEL.skinIndex).buffer), 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(new Uint8Array(bytes(HAND_MODEL.skinWeight).buffer), 4, true));
  geometry.setIndex(new BufferAttribute(triangles, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * One posable hand: a skinned mesh to place at a grip pose each frame, and
 * `pose()` to set its fingers.
 */
export class PosedHand {
  readonly mesh: SkinnedMesh;
  private readonly bones: PosableBone[];
  private readonly skin: MeshStandardMaterial;

  constructor(
    readonly side: 'left' | 'right',
    tone: number,
  ) {
    this.bones = createBones(side);
    this.skin = new MeshStandardMaterial({ roughness: 0.62, metalness: 0 });
    this.setTone(tone);
    this.mesh = new SkinnedMesh(handGeometry(side), this.skin);
    this.mesh.add(this.bones[0].bone);
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new Skeleton(this.bones.map((b) => b.bone)), new Matrix4());
    // Culling uses the open hand's bounds, which hold every pose.
    this.mesh.computeBoundingSphere();
  }

  /** Bend the fingers to `curls`. */
  pose(curls: FingerCurls): void {
    poseBones(this.bones, curls);
  }

  /** Close the hand round the hand controller, with the index finger at `reach`: -1 clear of the trigger, 0 resting on it, 1 pulled in. */
  holdController(reach: number): void {
    poseRoundController(this.bones, reach);
  }

  /** The skin tone, by its number in SKIN_TONES. */
  setTone(tone: number): void {
    this.skin.color.setHex(SKIN_TONES[tone] ?? SKIN_TONES[1]).multiplyScalar(this.skin.map ? SKIN_GAIN : 1);
  }

  /** The painted skin, once it has loaded: colours, and the bumps of creases, nails and knuckles. */
  setSkin(map: Texture, bumps: Texture): void {
    if (!this.skin.map) this.skin.color.multiplyScalar(SKIN_GAIN);
    this.skin.map = map;
    this.skin.normalMap = bumps;
    this.skin.normalScale = new Vector2(1, 1);
    this.skin.needsUpdate = true;
  }

  /** The middle of the closed fist, where a held handle runs, in the mesh's parent's space. */
  fistCentre(out: Vector3): Vector3 {
    out.set(FIST_CENTRE[0] * (this.side === 'left' ? -1 : 1), FIST_CENTRE[1], FIST_CENTRE[2]);
    return out.applyQuaternion(this.mesh.quaternion).add(this.mesh.position);
  }

  /** Where a bone is, in the mesh's space, for tests. */
  boneOrigin(bone: number, out: Vector3): Vector3 {
    this.mesh.updateMatrixWorld(true);
    return out.setFromMatrixPosition(this.bones[bone].bone.matrixWorld).applyMatrix4(this.mesh.matrixWorld.clone().invert());
  }
}
