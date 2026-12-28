import { Box3, type Mesh, type MeshStandardMaterial, Quaternion, Triangle, Vector3 } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import { lerpAvatar } from '../src/net/pose-buffer.js';
import { createAvatarPose, decodePose, encodePose, POSE_PACKET_BYTES, POSE_PACKET_MIN_BYTES } from '../src/net/pose-codec.js';
import { HAND_BONES, PosedHand, SKIN_TONES } from '../src/scene-assets/hand.scene-asset.js';
import { BODY_SHAPE, type SlabShape, Throttle, TRIGGER_SHAPE } from '../src/scene-assets/throttle.scene-asset.js';
import { JOINT_COUNT } from '../src/sim/hand-grip.js';
import {
  type ControllerFingers,
  createFingerCurls,
  curlsFromController,
  curlsFromJoints,
  easeCurls,
  type PoseName,
  poseName,
  triggerFinger,
} from '../src/sim/hand-pose.js';

const controller = (trigger: number, triggerTouched: boolean, squeeze: number, thumbTouched: boolean): ControllerFingers => ({
  trigger,
  triggerTouched,
  squeeze,
  thumbTouched,
});

const named = (input: ControllerFingers): PoseName => poseName(curlsFromController(input, createFingerCurls()));

describe('poses from a controller', () => {
  it('gives the named poses', () => {
    expect(named(controller(0, false, 0, false))).toBe('flat');
    expect(named(controller(1, true, 1, true))).toBe('fist');
    expect(named(controller(0, false, 1, true))).toBe('point');
    expect(named(controller(1, true, 1, false))).toBe('thumbs-up');
  });

  it('rests the index on the trigger and closes it with the pull', () => {
    const lifted = curlsFromController(controller(0, false, 0, false), createFingerCurls()).index;
    const resting = curlsFromController(controller(0, true, 0, false), createFingerCurls()).index;
    const half = curlsFromController(controller(0.5, true, 0, false), createFingerCurls()).index;
    const pulled = curlsFromController(controller(1, true, 0, false), createFingerCurls()).index;
    expect(lifted).toBeLessThan(resting);
    expect(resting).toBeLessThan(half);
    expect(half).toBeLessThan(pulled);
    expect(pulled).toBe(1);
    // A pulled trigger counts as touched even if the sensor says otherwise.
    expect(curlsFromController(controller(0.6, false, 0, false), createFingerCurls()).index).toBeGreaterThan(resting);
  });

  it('eases most of the way to a new pose in about 50 ms', () => {
    const current = createFingerCurls(0, 0, 0);
    const target = createFingerCurls(1, 1, 1);
    for (let i = 0; i < 5; i++) {
      easeCurls(current, target, 0.011); // five 90 Hz frames
    }
    expect(current.grip).toBeGreaterThan(0.85);
    expect(current.grip).toBeLessThan(1);
    // A single frame moves part of the way, so a pose never snaps.
    const one = easeCurls(createFingerCurls(0, 0, 0), target, 0.011);
    expect(one.grip).toBeGreaterThan(0.2);
    expect(one.grip).toBeLessThan(0.5);
  });
});

/** Bone lengths from each finger's metacarpal joint to its tip, m. */
const BONES = [0.065, 0.04, 0.025, 0.02];

/**
 * A right hand in its own space (fingers along -z, palm facing -y): the
 * index bent by `indexBend` and the other fingers by `bend` at each joint,
 * the thumb tip at `thumb`.
 */
function handJoints(indexBend: number, bend: number, thumb: readonly [number, number, number]): Float32Array {
  const m = new Float32Array(JOINT_COUNT * 16);
  const set = (joint: number, x: number, y: number, z: number) => {
    m[joint * 16 + 12] = x;
    m[joint * 16 + 13] = y;
    m[joint * 16 + 14] = z;
  };
  for (let finger = 0; finger < 4; finger++) {
    const base = 5 + finger * 5;
    let y = 0,
      z = 0,
      angle = 0;
    const x = -0.03 + finger * 0.02;
    set(base, x, y, z);
    for (let bone = 0; bone < 4; bone++) {
      if (bone > 0) angle += finger === 0 ? indexBend : bend;
      z -= BONES[bone] * Math.cos(angle);
      y -= BONES[bone] * Math.sin(angle);
      set(base + bone + 1, x, y, z);
    }
  }
  set(4, ...thumb);
  return m;
}

const fromJoints = (joints: Float32Array) => curlsFromJoints(joints, createFingerCurls());

describe('poses from tracked hands', () => {
  // The index knuckle (proximal joint) is at (-0.03, 0, -0.065).
  const thumbOut: [number, number, number] = [-0.11, 0.01, -0.04];
  const thumbIn: [number, number, number] = [-0.01, -0.03, -0.07];

  it('gives the named poses', () => {
    expect(poseName(fromJoints(handJoints(0, 0, thumbOut)))).toBe('flat');
    expect(poseName(fromJoints(handJoints(1.4, 1.4, thumbIn)))).toBe('fist');
    expect(poseName(fromJoints(handJoints(0, 1.4, thumbIn)))).toBe('point');
    expect(poseName(fromJoints(handJoints(1.4, 1.4, thumbOut)))).toBe('thumbs-up');
  });

  it('curls in between for a half-closed hand', () => {
    const half = fromJoints(handJoints(0.6, 0.6, thumbOut));
    expect(half.grip).toBeGreaterThan(0.2);
    expect(half.grip).toBeLessThan(0.8);
  });
});

describe('finger curls in pose packets', () => {
  it('round-trip within half a percent', () => {
    const buffer = new ArrayBuffer(POSE_PACKET_BYTES);
    const pose = createAvatarPose();
    pose.leftFingers = createFingerCurls(0.12, 0.5, 1);
    pose.rightFingers = createFingerCurls(1, 0.15, 0);
    expect(encodePose(buffer, 1, 10, pose)).toBe(POSE_PACKET_BYTES);
    const out = createAvatarPose();
    expect(decodePose(new DataView(buffer), { seq: 0, timeMs: 0 }, out)).toBe(true);
    for (const k of ['leftFingers', 'rightFingers'] as const) {
      for (const f of ['index', 'grip', 'thumb'] as const) {
        expect(Math.abs(out[k][f] - pose[k][f])).toBeLessThan(0.005);
      }
    }
  });

  it('draws fists for an opponent on a version without posed hands', () => {
    const buffer = new ArrayBuffer(POSE_PACKET_BYTES);
    const pose = createAvatarPose();
    pose.flags = 3;
    encodePose(buffer, 1, 10, pose);
    const out = createAvatarPose();
    out.leftFingers = createFingerCurls(0, 0, 0);
    const old = new DataView(buffer, 0, POSE_PACKET_MIN_BYTES);
    expect(decodePose(old, { seq: 0, timeMs: 0 }, out)).toBe(true);
    expect(out.flags).toBe(3);
    expect(poseName(out.leftFingers)).toBe('fist');
    expect(poseName(out.rightFingers)).toBe('fist');
  });

  it('stay small', () => {
    // Six finger curls, what each hand holds, and where the feet are (repairs).
    expect(POSE_PACKET_BYTES).toBe(POSE_PACKET_MIN_BYTES + 8);
  });

  it('interpolate between packets and stay within 0 to 1 when extrapolating', () => {
    const a = createAvatarPose();
    const b = createAvatarPose();
    a.rightFingers = createFingerCurls(0, 0, 0);
    b.rightFingers = createFingerCurls(1, 0.5, 1);
    const out = createAvatarPose();
    lerpAvatar(a, b, 0.5, out);
    expect(out.rightFingers.index).toBeCloseTo(0.5);
    expect(out.rightFingers.grip).toBeCloseTo(0.25);
    lerpAvatar(a, b, 1.5, out);
    expect(out.rightFingers.index).toBe(1);
  });
});

describe('the posed hand model', () => {
  const tip = new Vector3();
  const wrist = new Vector3();
  const knuckle = new Vector3();
  /** Index fingertip: the distal bone's origin plus its length isn't exposed, so use the distal joint. */
  const INDEX_DISTAL = 3;
  const MIDDLE_DISTAL = 6;

  it('is one smooth skinned mesh of 16 bones, light enough to draw four of', () => {
    const { mesh } = new PosedHand('right', 1);
    expect(HAND_BONES).toBe(16);
    expect(mesh.skeleton.bones.length).toBe(16);
    const triangles = mesh.geometry.getIndex()!.count / 3;
    expect(triangles).toBeGreaterThan(1500);
    expect(triangles).toBeLessThan(3000);
    // Every vertex is wholly held by its bones, and every triangle faces outwards.
    const weight = mesh.geometry.getAttribute('skinWeight');
    for (let v = 0; v < weight.count; v++) expect(weight.getX(v) + weight.getY(v) + weight.getZ(v) + weight.getW(v)).toBeCloseTo(1, 5);
  });

  it.each(['left', 'right'] as const)('faces outwards all round (%s)', (side) => {
    const g = new PosedHand(side, 1).mesh.geometry;
    const at = (name: string, i: number) => new Vector3().fromBufferAttribute(g.getAttribute(name) as BufferAttribute, i);
    const index = g.getIndex()!;
    let out = 0;
    for (let t = 0; t < index.count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => index.getX(t + k));
      const face = at('position', b)
        .sub(at('position', a))
        .cross(at('position', c).sub(at('position', a)));
      if (face.dot(at('normal', a)) > 0) out++;
    }
    expect(out / (index.count / 3)).toBeGreaterThan(0.98);
  });

  it('curls the fingers back towards the wrist in a fist', () => {
    const hand = new PosedHand('right', 1);
    hand.pose(createFingerCurls(0, 0, 0));
    hand.boneOrigin(0, wrist);
    const openReach = hand.boneOrigin(MIDDLE_DISTAL, tip).distanceTo(wrist);
    hand.pose(createFingerCurls(1, 1, 1));
    const fistReach = hand.boneOrigin(MIDDLE_DISTAL, tip).distanceTo(wrist);
    expect(openReach).toBeGreaterThan(0.15);
    expect(fistReach).toBeLessThan(0.1);
  });

  it('points with the index while the other fingers close', () => {
    const hand = new PosedHand('right', 1);
    hand.pose(createFingerCurls(0.12, 1, 1));
    hand.boneOrigin(0, wrist);
    const index = hand.boneOrigin(INDEX_DISTAL, tip).distanceTo(wrist);
    const middle = hand.boneOrigin(MIDDLE_DISTAL, knuckle).distanceTo(wrist);
    expect(index).toBeGreaterThan(middle + 0.04);
  });

  it('draws the left hand as the right one mirrored', () => {
    const left = new PosedHand('left', 1);
    const right = new PosedHand('right', 1);
    for (const hand of [left, right]) {
      hand.pose(createFingerCurls(0.3, 0.8, 0.5));
    }
    const l = left.boneOrigin(INDEX_DISTAL, tip).clone();
    const r = right.boneOrigin(INDEX_DISTAL, knuckle);
    expect(l.x).toBeCloseTo(-r.x, 5);
    expect(l.y).toBeCloseTo(r.y, 5);
    expect(l.z).toBeCloseTo(r.z, 5);
  });

  it.each(['left', 'right'] as const)('never passes the thumb through the fingers, however it closes (%s)', (side) => {
    const hand = new PosedHand(side, 1);
    let worst = { depth: 0, pose: '' };
    const all = side === 'right';
    for (const thumb of all ? [0.5, 0.8, 1] : [1]) {
      for (const grip of all ? [0.1, 0.4, 0.6, 1] : [1]) {
        for (const index of all ? [0.12, 0.4, 0.5, 0.6, 0.8, 0.95, 1] : [0.12, 1]) {
          hand.pose(createFingerCurls(index, grip, thumb));
          const depth = thumbOverlap(hand).depth;
          if (depth > worst.depth) worst = { depth, pose: `index ${index}, grip ${grip}, thumb ${thumb}` };
        }
      }
    }
    expect(worst.depth, worst.pose).toBeLessThan(0.001);
  });

  it('lays the thumb on the fingers in a fist', () => {
    const hand = new PosedHand('right', 1);
    hand.pose(createFingerCurls(1, 1, 1));
    expect(thumbOverlap(hand).gap).toBeLessThan(0.001);
  });

  it('changes skin tone, lighter to darker', () => {
    const hand = new PosedHand('right', 0);
    const skin = hand.mesh.material as MeshStandardMaterial;
    const light = SKIN_TONES.map((_, i) => {
      hand.setTone(i);
      return skin.color.r + skin.color.g + skin.color.b;
    });
    for (let i = 1; i < light.length; i++) expect(light[i]).toBeLessThan(light[i - 1]);
  });
});

describe('the hand controller', () => {
  it('has the index finger follow the trigger', () => {
    const reach = (trigger: number, touched: boolean) =>
      triggerFinger(curlsFromController(controller(trigger, touched, 0, false), createFingerCurls()));
    expect([reach(0, false), reach(0, true), reach(1, true)]).toEqual([-1, 0, 1]);
    expect(reach(0.5, true)).toBeCloseTo(0.5);
  });

  it('lies in the hand as the real VR controller does', () => {
    // How a Quest 3 controller points in a right hand's grip space (IWER's
    // measured offset between the two), and its handle, which runs along -Z.
    const points = new Vector3(-0.122, -0.702, -0.702).normalize();
    const handle = new Vector3(0, 0, -1);
    const [, low] = BODY_SHAPE.outline;
    const high = BODY_SHAPE.outline[4];
    for (const side of ['left', 'right'] as const) {
      const mirror = new Vector3(side === 'left' ? -1 : 1, 1, 1);
      const throttle = new Throttle(0x2f6db3, side);
      throttle.hold(new Vector3(), new Quaternion(), 0);
      const drawn = (v: Vector3) => v.normalize().applyQuaternion(throttle.mesh.quaternion);
      const degrees = (a: Vector3, b: Vector3) => (a.angleTo(b) * 180) / Math.PI;
      expect(degrees(drawn(new Vector3(0, 0, -1)), points.clone().multiply(mirror))).toBeLessThan(8);
      expect(degrees(drawn(new Vector3(0, high[1] - low[1], low[0] - high[0])), handle.clone().multiply(mirror))).toBeLessThan(20);
      // Its middle is in the middle of the real grip.
      expect(throttle.mesh.position.length()).toBeLessThan(0.02);
    }
  });

  // Skin gives a little, so it may sink this far into the plastic, m.
  const GIVE = 0.0015;
  const TOUCHING = 0.002;
  const BONES = { palm: [0], index: [3], middle: [5, 6], ring: [8, 9], little: [11, 12], thumb: [14, 15] } as const;

  for (const side of ['left', 'right'] as const) {
    it(`is held in the ${side} hand without the hand passing through it`, () => {
      const hand = new PosedHand(side, 1);
      const throttle = new Throttle(0x2f6db3, side);
      for (const reach of [-1, -0.5, 0, 0.15, 0.3, 0.45, 0.6, 0.7, 0.8, 0.9, 1]) {
        hand.holdController(reach);
        throttle.hold(new Vector3(), new Quaternion(), Math.max(0, reach));
        const gap = { body: gaps(hand, throttle.mesh, BODY_SHAPE), trigger: gaps(hand, throttle.mesh.children[0] as Mesh, TRIGGER_SHAPE) };
        expect(Math.min(...gap.body), `controller at ${reach}`).toBeGreaterThan(-GIVE);
        expect(Math.min(...gap.trigger), `trigger at ${reach}`).toBeGreaterThan(-GIVE);
        // Held, not floating: the palm, thumb and every finger touch it.
        for (const [part, bones] of Object.entries(BONES)) {
          if (part === 'index' && reach < 0) continue;
          const from = part === 'index' ? gap.trigger : gap.body;
          const nearest = Math.min(...from.filter((_, bone) => (bones as readonly number[]).includes(bone)));
          expect(nearest, `${part} at ${reach}`).toBeLessThan(TOUCHING);
        }
      }
    });
  }
});

/**
 * How the thumb's outer two joints lie against the rest of the hand, m: how
 * deep the skin of one is inside the other, and the smallest gap between them.
 */
function thumbOverlap(hand: PosedHand): { depth: number; gap: number } {
  const THUMB = 14;
  hand.mesh.updateMatrixWorld(true);
  const { position, skinIndex, skinWeight } = hand.mesh.geometry.attributes;
  const index = hand.mesh.geometry.getIndex()!;
  const at = Array.from({ length: position.count }, (_, i) => hand.mesh.getVertexPosition(i, new Vector3()));
  const bone = at.map((_, i) => {
    let most = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
    return skinIndex.getComponent(i, most);
  });
  const outward = at.map(() => new Vector3());
  const faces = Array.from({ length: index.count / 3 }, (_, t) => [0, 1, 2].map((k) => index.getX(t * 3 + k)));
  for (const [a, b, c] of faces) {
    const normal = at[b].clone().sub(at[a]).cross(at[c].clone().sub(at[a]));
    for (const i of [a, b, c]) outward[i].add(normal);
  }
  const thumbFaces = faces.filter((f) => f.every((i) => bone[i] >= THUMB));
  const handFaces = faces.filter((f) => !f.every((i) => bone[i] >= THUMB));
  // Skin joins the thumb's root (bone 13) to its outer joints, so that isn't measured.
  const others = handFaces.filter((f) => f.every((i) => bone[i] < THUMB - 1));
  const out = { depth: 0, gap: Number.POSITIVE_INFINITY };
  const p = new Vector3();
  const nearest = new Vector3();
  const triangle = new Triangle();
  /** `skin` against the surface `near`, which with `shell` makes the whole of the other part. */
  const measure = (skin: number[], near: number[][], shell: number[][]) => {
    const box = new Box3().setFromPoints(near.flat().map((i) => at[i])).expandByScalar(0.002);
    for (const i of skin) {
      if (!box.containsPoint(at[i])) continue;
      let gap = Number.POSITIVE_INFINITY;
      for (const [a, b, c] of near) {
        if (at[a].distanceTo(at[i]) > gap + 0.015) continue;
        gap = Math.min(gap, triangle.set(at[a], at[b], at[c]).closestPointToPoint(at[i], nearest).distanceTo(at[i]));
      }
      out.gap = Math.min(out.gap, gap);
      if (gap <= out.depth) continue;
      p.copy(outward[i]).setLength(1e-5).add(at[i]);
      if (turnsRound(p, shell, at) > 0.5) out.depth = gap;
    }
  };
  const vertices = at.map((_, i) => i);
  measure(
    vertices.filter((i) => bone[i] >= THUMB),
    others,
    handFaces,
  );
  measure(
    vertices.filter((i) => bone[i] > 0 && bone[i] < THUMB - 1),
    thumbFaces,
    thumbFaces,
  );
  return out;
}

/** How many times a surface wraps round a point (its winding number): about 1 inside it and 0 outside. */
function turnsRound(p: Vector3, faces: number[][], at: Vector3[]): number {
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const n = new Vector3();
  let angle = 0;
  for (const [i, j, k] of faces) {
    a.subVectors(at[i], p);
    b.subVectors(at[j], p);
    c.subVectors(at[k], p);
    const [la, lb, lc] = [a.length(), b.length(), c.length()];
    angle += 2 * Math.atan2(a.dot(n.crossVectors(b, c)), la * lb * lc + a.dot(b) * lc + b.dot(c) * la + c.dot(a) * lb);
  }
  return Math.abs(angle) / (4 * Math.PI);
}

/** The smallest gap between each bone's skin and a slab of the controller, m; negative is inside it. */
function gaps(hand: PosedHand, part: Mesh, shape: SlabShape): number[] {
  hand.mesh.updateMatrixWorld(true);
  part.parent?.updateMatrixWorld(true);
  part.updateMatrixWorld(true);
  const { position, skinIndex, skinWeight } = hand.mesh.geometry.attributes;
  const nearest = new Array<number>(HAND_BONES).fill(Number.POSITIVE_INFINITY);
  const v = new Vector3();
  for (let i = 0; i < position.count; i++) {
    hand.mesh.getVertexPosition(i, v);
    part.worldToLocal(hand.mesh.localToWorld(v));
    let most = 0;
    for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
    const bone = skinIndex.getComponent(i, most);
    nearest[bone] = Math.min(nearest[bone], slabGap(v, shape));
  }
  return nearest;
}

/** Signed distance from `p` to a slab (`SlabShape`), m. */
function slabGap(p: Vector3, { outline, thick, round }: SlabShape): number {
  const x = -p.z * 1000;
  const y = p.y * 1000;
  let edge = Number.POSITIVE_INFINITY;
  let inside = false;
  outline.forEach(([ax, ay], i) => {
    const [bx, by] = outline[(i + 1) % outline.length];
    const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
    edge = Math.min(edge, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)));
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
  });
  const a = (inside ? -edge : edge) + round;
  const b = Math.abs(p.x * 1000) - thick / 2 + round;
  return (Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - round) / 1000;
}
