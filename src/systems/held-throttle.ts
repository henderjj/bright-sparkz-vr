import { type Mesh, Vector3 } from '@iwsdk/core';
import type { PosedHand } from '../scene-assets/hand.scene-asset.js';
import { Throttle } from '../scene-assets/throttle.scene-asset.js';
import { settings } from '../settings.js';
import { type FingerCurls, triggerFinger } from '../sim/hand-pose.js';
import { TABLE } from '../sim/play-area.js';
import { building } from './build-state.js';
import { handUse } from './grip-system.js';

/**
 * Whether this player has the hand controller in `side` hand (docs/hands.md):
 * always in the throttle hand, but put down while that hand holds a car or a
 * piece of track, and while the track is being built.
 */
export function holdsThrottle(side: 'left' | 'right'): boolean {
  return side === settings.throttleHand && !building.on && (handUse[side] === null || handUse[side] === 'pull');
}

/** Where the lead can plug in: along the top of the table's edge, m. */
const SOCKETS = [-0.36, 0, 0.36].flatMap((k) =>
  [-1, 1].flatMap((side) => [
    new Vector3(TABLE.x + TABLE.width * k, TABLE.height + 0.052, TABLE.z + side * (TABLE.depth / 2 - 0.015)),
    ...(Math.abs(k) < 0.4 && k !== 0
      ? [new Vector3(TABLE.x + side * (TABLE.width / 2 - 0.015), TABLE.height + 0.052, TABLE.z + TABLE.depth * k * 0.7)]
      : []),
  ]),
);
/** The plug moves to another socket only when it is this much nearer, m. */
const MOVE_PLUG = 0.35;

/** One player's hand controller as drawn: in their hand, plugged in at the nearest socket. */
export class HeldThrottle {
  private socket = SOCKETS[0];
  private shown: Throttle;

  constructor(color: number, side: 'left' | 'right') {
    this.shown = new Throttle(color, side);
    this.shown.visible = false;
  }

  /** What to add to the room. */
  get meshes(): Mesh[] {
    return [this.shown.mesh, this.shown.lead];
  }
  get visible(): boolean {
    return this.shown.visible;
  }
  get side(): 'left' | 'right' {
    return this.shown.side;
  }

  setColor(color: number): void {
    this.shown.setColor(color);
  }

  hide(): void {
    this.shown.visible = false;
  }

  /** Put it in `hand` where that is drawn, and close the hand round it with the index finger doing what `curls` says. Returns how far the trigger is pulled, 0 to 1. */
  update(hand: PosedHand, curls: FingerCurls): number {
    const { shown } = this;
    const { side } = hand;
    const { position, quaternion } = hand.mesh;
    if (shown.side !== side) shown.setSide(side);
    const reach = triggerFinger(curls);
    const pull = Math.max(0, reach);
    hand.holdController(reach);
    shown.hold(position, quaternion, pull);
    let nearest = this.socket;
    let best = shown.visible ? position.distanceTo(nearest) - MOVE_PLUG : Number.POSITIVE_INFINITY;
    for (let i = 0; i < SOCKETS.length; i++) {
      const d = position.distanceTo(SOCKETS[i]);
      if (d < best) {
        best = d;
        nearest = SOCKETS[i];
      }
    }
    this.socket = nearest;
    shown.hang(nearest);
    shown.visible = true;
    return pull;
  }
}
