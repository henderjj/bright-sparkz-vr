import { AssetManager, createSystem, Quaternion, SRGBColorSpace, Vector3, VisibilityState } from '@iwsdk/core';
import { onSettingChange } from '../live-settings.js';
import { settings } from '../settings.js';
import { copyCurls, createFingerCurls, poseName } from '../sim/hand-pose.js';
import { createAvatarHand, playerColor } from '../scene-assets/avatar.scene-asset.js';
import type { PosedHand } from '../scene-assets/hand.scene-asset.js';
import { forcedRelease, handCurls, handUse } from './grip-system.js';
import { HeldThrottle, holdsThrottle } from './held-throttle.js';
import { LOCK_SLIP, LockedHand } from './hand-lock.js';
import { playerLook, holdKindOf, NetSystem } from './net-system.js';
import { frameDelta } from '../sim/frame-clock.js';

const SIDES = ['left', 'right'] as const;

/**
 * This player's own hands in VR (hands only, no arms): the same hands the opponent
 * sees, in this player's skin tone, with the hand controller in the throttle
 * hand (held-throttle.ts), at each controller's (or tracked hand's) grip pose, posed by the fingers on the controller (or the tracked
 * hand's own; see GripSystem). While a hand holds a handle it is drawn
 * closed on the handle instead (grip locking, see hand-lock.ts), keeping the real hand's twist,
 * and lets go if the real hand strays more than LOCK_SLIP from it. The opponent's hands are locked here
 * too, through NetSystem, so this runs after the systems that move the
 * controls.
 *
 * The hands replace IWSDK's controller and hand models, which are never
 * loaded: on Quest 3 those are two 4,470-triangle controllers in six draw
 * calls each, downloaded from a CDN (about 430 KB) when a session starts.
 */
export class OwnHandsSystem extends createSystem({}) {
  private hands!: Record<(typeof SIDES)[number], PosedHand>;
  private shownColor = -1;
  private scale = new Vector3();
  private gripPos = new Vector3();
  private gripQuat = new Quaternion();
  private locks = { left: new LockedHand('left'), right: new LockedHand('right') };
  /** The fingers as drawn: the player's, closed round anything they hold. */
  private curls = { left: createFingerCurls(), right: createFingerCurls() };
  private throttle!: HeldThrottle;
  private pull = 0;
  private net: NetSystem | undefined;

  init(): void {
    const adapters = this.input.xr.visualAdapters;
    for (const side of SIDES) {
      for (const adapter of [adapters.controller[side], adapters.hand[side]]) {
        // toggleVisual(false) doesn't stick in IWSDK 1.0.1: its input manager
        // sets the model visible again every frame. Skip loading the model,
        // which every use of it already allows for (it may fail to download).
        (adapter as unknown as { connectVisual(): void }).connectVisual = () => {};
      }
    }
    this.shownColor = playerLook.color;
    this.hands = {
      left: createAvatarHand('Your', 'left', settings.skin),
      right: createAvatarHand('Your', 'right', settings.skin),
    };
    this.throttle = new HeldThrottle(playerColor(this.shownColor), settings.throttleHand);
    for (const mesh of this.throttle.meshes) this.world.createTransformEntity(mesh);
    this.cleanupFuncs.push(
      onSettingChange((key) => {
        if (key === 'skin') for (const side of SIDES) this.hands[side].setTone(settings.skin);
      }),
    );
    // The painted skin comes in the background; until then the hands are plain.
    void Promise.all([AssetManager.loadTextureById('hand-skin'), AssetManager.loadTextureById('hand-bumps')]).then(([skin, bumps]) => {
      skin.colorSpace = SRGBColorSpace;
      for (const texture of [skin, bumps]) {
        texture.flipY = false;
        texture.anisotropy = 4;
        texture.needsUpdate = true;
      }
      for (const side of SIDES) this.hands[side].setSkin(skin, bumps);
      this.net ??= this.world.getSystem(NetSystem);
      this.net?.setHandSkin(skin, bumps);
    }, console.warn);
    for (const side of SIDES) {
      this.hands[side].mesh.visible = false;
      this.world.createTransformEntity(this.hands[side].mesh);
    }
    (window as { __ownHands?: unknown }).__ownHands = {
      shown: () => SIDES.filter((side) => this.hands[side].mesh.visible),
      inputModels: () => SIDES.filter((side) => adapters.controller[side].visual ?? adapters.hand[side].visual),
      color: () => this.shownColor,
      position: (side: (typeof SIDES)[number]) => this.hands[side].mesh.position.toArray(),
      /** The middle of the drawn fist, where a held handle runs. */
      fist: (side: (typeof SIDES)[number]) => this.hands[side].fistCentre(new Vector3()).toArray(),
      curls: (side: (typeof SIDES)[number]) => ({ ...handCurls[side] }),
      /** How far each hand is eased onto what it holds (0 at the controller, 1 on the handle). */
      locked: (side: (typeof SIDES)[number]) => this.locks[side].blend,
      /** The hand controller: which hand has it, and how far its trigger is pulled. */
      throttle: () => (this.throttle.visible ? { side: this.throttle.side, pull: this.pull } : null),
      pose: (side: (typeof SIDES)[number]) => poseName(handCurls[side]),
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const dt = Math.min(delta, 0.1);
    if (playerLook.color !== this.shownColor) {
      this.shownColor = playerLook.color;
      this.throttle.setColor(playerColor(this.shownColor));
    }
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    let holding = false;
    for (const side of SIDES) {
      const hand = this.hands[side].mesh;
      hand.visible = immersive && this.input.xr.getPrimaryInputSource(side) !== undefined;
      if (hand.visible) {
        const grip = this.player.gripSpaces[side];
        grip.updateWorldMatrix(true, false);
        grip.matrixWorld.decompose(this.gripPos, this.gripQuat, this.scale);
        const curls = copyCurls(handCurls[side], this.curls[side]);
        const lock = this.locks[side];
        const kind = holdKindOf(handUse[side]);
        lock.update(dt, kind, this.gripPos, this.gripQuat, hand.position, hand.quaternion, curls);
        if (lock.strain > LOCK_SLIP) {
          forcedRelease[side] = true;
        }
        if (holdsThrottle(side)) {
          holding = true;
          this.pull = this.throttle.update(side, hand.position, hand.quaternion, curls);
        }
        this.hands[side].pose(curls);
      }
    }
    if (!holding) this.throttle.hide();
    this.net ??= this.world.getSystem(NetSystem);
    this.net?.lockOpponentHands(dt);
  }
}
