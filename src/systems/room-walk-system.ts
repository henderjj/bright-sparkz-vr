import { BackSide, Color, createSystem, CylinderGeometry, InputComponent, Mesh, Quaternion, ShaderMaterial, Vector3 } from '@iwsdk/core';
import { frameDelta } from '../sim/frame-clock.js';
import { ROOM } from '../sim/play-area.js';
import {
  GLIDE_MAX,
  glideLeft,
  limitStep,
  turnAboutHead,
  twist,
  WALK_DEAD_ZONE,
  WALK_HALF_LENGTH,
  WALK_HALF_WIDTH,
} from '../sim/room-walk.js';
import { settings, turnHand, walkHand } from '../settings.js';
import { building } from './build-state.js';
import { grip, handUse } from './grip-system.js';
import { jumping } from './jump-state.js';

const SIDES = ['left', 'right'] as const;
type Side = (typeof SIDES)[number];

/** Hands closer together than this don't turn the player, m. */
const TWIST_APART = 0.1;
/** A pull let go slower than this doesn't glide, m/s. */
const GLIDE_FROM = 0.2;

/** Thumbstick deflection that counts as a snap turn (as IWSDK's). */
const TURN_THRESHOLD = 0.8;
/** How dark the comfort vignette gets at full stick. */
const VIGNETTE_STRENGTH = 0.5;

/**
 * Moving about the race room in VR (docs/moving.md). Squeeze a grip on empty
 * space and pull, and the player slides the other way, as if hauling
 * themselves along the table; both grips together also turn them; letting go
 * with a flick glides on a little. One stick snap turns and the other
 * walks, as the You page of the menu sets. Replaces IWSDK's
 * locomotion, whose collision capsule sits at the play-space origin rather
 * than the head (see src/sim/room-walk.ts). The room and the table are fixed
 * rectangles, so this needs no physics. While a track is being built the
 * table doesn't stop anyone.
 *
 * A pull starts the frame after the squeeze, once the systems that pick
 * things up have had the chance to take the hand (handUse).
 */
export class RoomWalkSystem extends createSystem({}) {
  private stick = { x: 0, y: 0 };
  /** Which way the turning stick was pushed last frame: one push is one turn. */
  private pushed = 0;
  private head = new Vector3();
  private headQuat = new Quaternion();
  private forward = new Vector3();
  private turned: [number, number] = [0, 0];
  private step: [number, number] = [0, 0];
  private closed: [number, number] = [0, 0];
  private hand = new Vector3();
  /** Where each pulling hand took hold, and where it is now (x, z). */
  private held: Record<Side, [number, number]> = { left: [0, 0], right: [0, 0] };
  private at: Record<Side, [number, number]> = { left: [0, 0], right: [0, 0] };
  private squeezed: Record<Side, boolean> = { left: false, right: false };
  private glide: [number, number] = [0, 0];
  private vignette!: Mesh<CylinderGeometry, ShaderMaterial>;

  init(): void {
    this.vignette = createVignette();
    this.camera.add(this.vignette);
    this.cleanupFuncs.push(() => {
      this.vignette.removeFromParent();
      this.vignette.geometry.dispose();
      this.vignette.material.dispose();
    });
    (window as { __walk?: unknown }).__walk = {
      bounds: { x: ROOM.x, z: ROOM.z, halfWidth: WALK_HALF_WIDTH, halfLength: WALK_HALF_LENGTH },
      pulling: () => SIDES.filter((side) => handUse[side] === 'pull'),
      head: () => this.player.head.getWorldPosition(new Vector3()).toArray(),
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const alpha = this.vignette.material.uniforms.uAlpha;
    if (!this.world.session) {
      alpha.value = 0;
      this.vignette.visible = false;
      this.letGo('left');
      this.letGo('right');
      return;
    }
    const pads = this.input.xr.gamepads;
    const player = this.player;
    player.head.getWorldPosition(this.head);

    const across = pads[turnHand()]?.getAxesValues(InputComponent.Thumbstick)?.x ?? 0;
    const pushed = Math.abs(across) > TURN_THRESHOLD ? Math.sign(across) : 0;
    if (building.sideways[turnHand()] || jumping.aiming) {
      // The course editor or the jump round the table has the stick.
    } else if (pushed !== 0 && pushed !== this.pushed) {
      if (settings.turn > 0) this.turn((-pushed * settings.turn * Math.PI) / 180);
    }
    this.pushed = pushed;
    if (jumping.landed) {
      this.letGo('left');
      this.letGo('right');
      this.glide[0] = this.glide[1] = 0;
    }

    const walk = pads[walkHand()]?.getAxesValues(InputComponent.Thumbstick);
    // Forward and back still walk while sideways belongs to the course editor.
    this.stick.x = building.sideways[walkHand()] ? 0 : (walk?.x ?? 0);
    this.stick.y = walk?.y ?? 0;
    const tilt = Math.min(1, Math.hypot(this.stick.x, this.stick.y));
    let target = 0;
    if (tilt > WALK_DEAD_ZONE && settings.walk > 0) {
      // Stick up (y < 0) walks the way the head faces, flattened onto the floor.
      player.head.getWorldQuaternion(this.headQuat);
      this.forward.set(0, 0, -1).applyQuaternion(this.headQuat);
      const flat = Math.hypot(this.forward.x, this.forward.z);
      if (flat > 1e-3) {
        const fx = this.forward.x / flat;
        const fz = this.forward.z / flat;
        // Right is forward turned a quarter clockwise seen from above.
        const along = -this.stick.y / tilt;
        const across = this.stick.x / tilt;
        // Capped as IWSDK did before 1.2.0's own cap moved to frameDelta: a long frame never carries the player far.
        const step = settings.walk * tilt * Math.min(delta, 0.1);
        const dx = (fx * along - fz * across) * step;
        const dz = (fz * along + fx * across) * step;
        this.move(dx, dz);
        target = tilt * VIGNETTE_STRENGTH;
      }
    }
    this.pull(Math.min(delta, 0.1));
    alpha.value += (target - alpha.value) * Math.min(1, delta * 10);
    this.vignette.visible = alpha.value > 0.002;
  }

  /** Slide the player along with their pulling hands, or glide on after a flick. */
  private pull(dt: number): void {
    let hands = 0;
    let dx = 0;
    let dz = 0;
    for (const side of SIDES) {
      const pressed = grip[side].pressed;
      if (handUse[side] === 'pull' && !pressed) this.letGo(side);
      const start = pressed && this.squeezed[side] && !handUse[side];
      // Squeezed this frame: by the next, a system with something in reach has taken the hand.
      this.squeezed[side] = grip[side].down;
      if (handUse[side] !== 'pull' && !start) continue;
      this.player.gripSpaces[side].getWorldPosition(this.hand);
      const at = this.at[side];
      at[0] = this.hand.x;
      at[1] = this.hand.z;
      if (start) {
        handUse[side] = 'pull';
        this.held[side][0] = at[0];
        this.held[side][1] = at[1];
        this.glide[0] = this.glide[1] = 0;
      }
      hands++;
    }
    const { left, right } = this.at;
    if (hands === 2) {
      const heldL = this.held.left;
      const heldR = this.held.right;
      const apart = Math.sqrt((left[0] - right[0]) ** 2 + (left[1] - right[1]) ** 2);
      if (apart > TWIST_APART) {
        const angle = twist(left[0], left[1], right[0], right[1], heldL[0], heldL[1], heldR[0], heldR[1]);
        this.turn(angle);
        // The hands turn about the head with the player.
        turnAboutHead(left[0], left[1], this.head.x, this.head.z, angle, left);
        turnAboutHead(right[0], right[1], this.head.x, this.head.z, angle, right);
      }
      dx = (heldL[0] + heldR[0] - left[0] - right[0]) / 2;
      dz = (heldL[1] + heldR[1] - left[1] - right[1]) / 2;
    } else if (hands === 1) {
      const side = handUse.left === 'pull' ? 'left' : 'right';
      dx = this.held[side][0] - this.at[side][0];
      dz = this.held[side][1] - this.at[side][1];
    } else {
      // Gliding on after a flick.
      const g = this.glide;
      if (g[0] === 0 && g[1] === 0) return;
      this.move(g[0] * dt, g[1] * dt);
      const left = glideLeft(dt);
      g[0] = this.step[0] === 0 ? 0 : g[0] * left;
      g[1] = this.step[1] === 0 ? 0 : g[1] * left;
      if (g[0] * g[0] + g[1] * g[1] < 0.0025) g[0] = g[1] = 0;
      return;
    }
    this.move(dx, dz);
    for (const side of SIDES) {
      if (handUse[side] !== 'pull') continue;
      // Hold on from where the hand is now, so a wall or the table's edge is slid along, not fought.
      this.held[side][0] = this.at[side][0] + this.step[0];
      this.held[side][1] = this.at[side][1] + this.step[1];
    }
    if (dt > 0) {
      const ease = Math.min(1, dt / 0.04);
      this.glide[0] += (this.step[0] / dt - this.glide[0]) * ease;
      this.glide[1] += (this.step[1] / dt - this.glide[1]) * ease;
    }
  }

  private letGo(side: Side): void {
    if (handUse[side] !== 'pull') return;
    handUse[side] = null;
    const other = side === 'left' ? 'right' : 'left';
    const g = this.glide;
    const speed = Math.sqrt(g[0] * g[0] + g[1] * g[1]);
    // Only the last hand to let go flicks.
    const keep = handUse[other] === 'pull' || speed < GLIDE_FROM ? 0 : Math.min(1, GLIDE_MAX / speed);
    g[0] *= keep;
    g[1] *= keep;
  }

  /** Move the player by (dx, dz) as far as the room lets their head go, over the table too while building; what they moved is left in `step`. */
  private move(dx: number, dz: number): void {
    limitStep(this.head.x, this.head.z, dx, dz, this.step, building.on);
    if (building.on && !jumping.inTable) {
      // Further than the table's edge would have let them: in by the game's doing, not a lean of their own.
      limitStep(this.head.x, this.head.z, dx, dz, this.closed);
      if (this.closed[0] !== this.step[0] || this.closed[1] !== this.step[1]) jumping.inTable = true;
    }
    this.player.position.x += this.step[0];
    this.player.position.z += this.step[1];
    this.head.x += this.step[0];
    this.head.z += this.step[1];
  }

  private turn(angle: number): void {
    const player = this.player;
    turnAboutHead(player.position.x, player.position.z, this.head.x, this.head.z, angle, this.turned);
    player.rotateY(angle);
    player.position.x = this.turned[0];
    player.position.z = this.turned[1];
  }
}

/** A soft dark ring round the edge of view while walking, for comfort (like IWSDK's slide vignette). */
function createVignette(): Mesh<CylinderGeometry, ShaderMaterial> {
  const mesh = new Mesh(
    new CylinderGeometry(0.3, 0.15, 0.3, 16, 1, true),
    new ShaderMaterial({
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uAlpha;
        varying vec2 vUv;
        void main() {
          gl_FragColor = vec4(uColor, uAlpha * vUv.y);
        }`,
      uniforms: { uColor: { value: new Color(0x000000) }, uAlpha: { value: 0 } },
      depthTest: false,
      side: BackSide,
      transparent: true,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 999;
  mesh.rotateX(Math.PI / 2);
  mesh.position.z = -0.15;
  return mesh;
}
