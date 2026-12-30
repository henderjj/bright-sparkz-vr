import {
  createSystem,
  InputComponent,
  type InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from '@iwsdk/core';
import { createJumpPins, createPickedPin } from '../scene-assets/jump-pin.scene-asset.js';
import { turnHand } from '../settings.js';
import { frameDelta } from '../sim/frame-clock.js';
import {
  aimOff,
  BLINK_IN,
  BLINK_OUT,
  blinkDark,
  JUMP_AIM,
  JUMP_SPOTS,
  type JumpSpot,
  landOn,
  PIN_HEIGHT,
  standingOn,
  wayOut,
} from '../sim/table-jump.js';
import { atTable } from '../sim/room-walk.js';
import { building } from './build-state.js';
import { buzz } from './haptics.js';
import { jumping } from './jump-state.js';
import { netLink } from './net-system.js';
import { anyPanelShown } from './panel-ui.js';
import { worldPointer } from './world-pointer.js';

/** The stick pushed this far forward shows the spots, and back inside STICK_BACK it jumps. */
const STICK_FORWARD = 0.7;
const STICK_BACK = 0.4;
/** The arrow's middle, where the beam ends, m. */
const BEAM_TO = PIN_HEIGHT - 0.15;
/** What the shared pointer calls each spot. */
const SPOT_KEYS = JUMP_SPOTS.map((_, i) => `jump:${i}`);

/**
 * Jumping to a preset spot round the table
 * (docs/moving.md#jumping-round-the-table). Push the turning stick forward
 * and a pin stands at each spot; point at one and let the stick go, and the
 * view blinks and the player is there, facing the table. Pointing away from
 * them all, or opening the menu, jumps nowhere. It uses no trigger or grip,
 * so it works while racing and building, and whatever a hand holds comes too.
 *
 * It also brings a player who is in the table when building ends out to the
 * nearest spot, in the same blink.
 */
export class JumpSystem extends createSystem({}) {
  private pins!: InstancedMesh;
  private picked!: Mesh;
  private dark!: Mesh<PlaneGeometry, MeshBasicMaterial>;
  /** The spot pointed at, or -1. */
  private spot = -1;
  private side: 'left' | 'right' = 'left';
  /** The spot being jumped to, and how far into the blink it is, s (below 0 for no blink). */
  private going: JumpSpot | null = null;
  private blink = -1;
  private compiled = false;
  private matrix = new Matrix4();
  private head = new Vector3();
  private from = new Vector3();
  private along = new Vector3();
  private quat = new Quaternion();
  private landing: [number, number, number] = [0, 0, 0];

  init(): void {
    this.pins = createJumpPins(JUMP_SPOTS.length);
    this.picked = createPickedPin();
    for (const mesh of [this.pins, this.picked]) this.world.createTransformEntity(mesh);
    this.dark = new Mesh(
      new PlaneGeometry(4, 4),
      new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false }),
    );
    this.dark.name = 'Jump Blink';
    this.dark.position.z = -0.2;
    this.dark.renderOrder = 1000;
    this.dark.frustumCulled = false;
    this.dark.visible = false;
    this.camera.add(this.dark);
    this.cleanupFuncs.push(() => {
      this.dark.removeFromParent();
      this.dark.geometry.dispose();
      this.dark.material.dispose();
      jumping.aiming = jumping.landed = jumping.inTable = false;
    });
    const self = this;
    (window as { __jump?: unknown }).__jump = {
      spots: JUMP_SPOTS,
      get aiming() {
        return jumping.aiming;
      },
      get spot() {
        return self.spot;
      },
      /** How many pins stand, the one pointed at among them. */
      get shown() {
        return self.pins.visible ? self.pins.count + (self.picked.visible ? 1 : 0) : 0;
      },
      get blinking() {
        return self.blink >= 0;
      },
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    jumping.landed = false;
    if (!this.world.session) {
      this.stopAiming();
      this.going = null;
      this.blink = -1;
      this.dark.visible = false;
      return;
    }
    if (!this.compiled) this.compile();
    this.readStick();
    if (jumping.aiming) this.aim();
    if (jumping.inTable && this.blink < 0) this.leaveTable();
    this.runBlink(Math.min(delta, 0.1));
  }

  /** Before they are first shown, so that showing them doesn't drop a frame. */
  private compile(): void {
    this.compiled = true;
    for (const mesh of [this.pins, this.picked, this.dark]) this.world.renderer.compile(mesh, this.camera, this.world.scene);
  }

  private readStick(): void {
    const side = jumping.aiming ? this.side : turnHand();
    const stick = this.input.xr.gamepads[side]?.getAxesValues(InputComponent.Thumbstick);
    if (!stick || anyPanelShown()) {
      this.stopAiming();
      return;
    }
    if (!jumping.aiming) {
      // Forward is negative; more across than forward is a turn.
      if (this.blink < 0 && -stick.y > STICK_FORWARD && -stick.y > Math.abs(stick.x)) {
        jumping.aiming = true;
        this.side = jumping.side = side;
      }
      return;
    }
    if (stick.x * stick.x + stick.y * stick.y > STICK_BACK * STICK_BACK) return;
    if (this.spot >= 0) {
      this.going = JUMP_SPOTS[this.spot];
      this.blink = 0;
      this.pulse(0.6, 30);
    }
    this.stopAiming();
  }

  /** Stand a pin at each free spot, and pick the one the hand points nearest to. */
  private aim(): void {
    const ray = this.player.raySpaces[this.side];
    ray.getWorldPosition(this.from);
    ray.getWorldQuaternion(this.quat);
    const { from, along, head } = this;
    along.set(0, 0, -1).applyQuaternion(this.quat);
    this.player.head.getWorldPosition(head);
    let spot = -1;
    let best = JUMP_AIM;
    for (let i = 0; i < JUMP_SPOTS.length; i++) {
      if (!this.free(i)) continue;
      const off = aimOff(JUMP_SPOTS[i], from.x, from.y, from.z, along.x, along.y, along.z);
      if (off >= best) continue;
      best = off;
      spot = i;
    }
    let count = 0;
    for (let i = 0; i < JUMP_SPOTS.length; i++) {
      if (i === spot || !this.free(i)) continue;
      this.pins.setMatrixAt(count++, this.matrix.makeTranslation(JUMP_SPOTS[i].x, 0, JUMP_SPOTS[i].z));
    }
    this.pins.count = count;
    this.pins.instanceMatrix.needsUpdate = true;
    this.pins.visible = true;
    this.spot = spot;
    this.picked.visible = spot >= 0;
    // The beam, and the tick on a new spot, are the same as on a menu.
    const pointer = worldPointer[this.side];
    pointer.look = spot >= 0 ? 'hit' : 'search';
    if (spot < 0) return;
    const { x, z } = JUMP_SPOTS[spot];
    this.picked.position.set(x, 0, z);
    pointer.point.set(x, BEAM_TO, z);
    pointer.key = SPOT_KEYS[spot];
    pointer.title = 'Jump here';
    pointer.tip = 'Let the stick go';
    pointer.labelAt.set(x, PIN_HEIGHT, z);
  }

  /** Neither where the player already is nor where the opponent stands. */
  private free(i: number): boolean {
    const spot = JUMP_SPOTS[i];
    if (standingOn(spot, this.head.x, this.head.z)) return false;
    const { px, pz } = netLink.remote.head;
    return !(netLink.connected && netLink.haveRemote && standingOn(spot, px, pz));
  }

  private stopAiming(): void {
    jumping.aiming = false;
    this.spot = -1;
    this.pins.visible = this.picked.visible = false;
  }

  /** Building is over with the player still in the table, or they have come out by themselves. */
  private leaveTable(): void {
    const { head } = this;
    this.player.head.getWorldPosition(head);
    if (!atTable(head.x, head.z)) jumping.inTable = false;
    else if (!building.on) {
      this.going = wayOut(head.x, head.z, netLink.connected && netLink.haveRemote ? netLink.remote.head : null, !netLink.isHost);
      this.blink = 0;
    }
  }

  /** The view goes dark, the player moves, and it comes back. */
  private runBlink(dt: number): void {
    if (this.blink < 0) return;
    this.blink += dt;
    if (this.going && this.blink >= BLINK_OUT) {
      // However long the frame was, the move is made in the dark.
      this.blink = BLINK_OUT;
      this.land(this.going);
      this.going = null;
    }
    if (this.blink >= BLINK_OUT + BLINK_IN) this.blink = -1;
    this.dark.visible = this.blink >= 0;
    this.dark.material.opacity = this.blink < 0 ? 0 : blinkDark(this.blink);
  }

  private land(spot: JumpSpot): void {
    const { player, head, along } = this;
    player.head.getWorldPosition(head);
    player.head.getWorldQuaternion(this.quat);
    along.set(0, 0, -1).applyQuaternion(this.quat);
    // Looking nearly straight down, the top of the head points the way they face.
    if (along.x * along.x + along.z * along.z < 0.05) along.set(0, along.y < 0 ? 1 : -1, 0).applyQuaternion(this.quat);
    landOn(spot, player.position.x, player.position.z, head.x, head.z, Math.atan2(-along.x, -along.z), this.landing);
    player.position.x = this.landing[0];
    player.position.z = this.landing[1];
    player.rotateY(this.landing[2]);
    player.updateMatrixWorld(true);
    jumping.landed = true;
  }

  private pulse(intensity: number, ms: number): void {
    buzz(this.input.xr.gamepads[this.side]?.gamepad, this.side, intensity, ms);
  }
}
