import { createSystem } from '@iwsdk/core';
import { type BodyChoice, clampCharacterHeight, glide, Posture, rigOffset, targetEyeHeight, UprightEye } from '../sim/body-height.js';
import { saveSettings, settings } from '../settings.js';
import { netLink } from './net-system.js';
import { startScreen } from './start-screen-system.js';
import { frameDelta } from '../sim/frame-clock.js';

/** How long after VR starts it still watches whether the player sits or stands, once the start screen has gone, s. */
const WATCH_SECONDS = 3;

/** Character height and seated play, for the HUD and menus. */
export const body = {
  /** The player's choice in effect. */
  choice: { height: settings.height, seated: settings.seated } as BodyChoice,
  /** Whether they are taken to be sitting: their choice, or how they started. */
  seated: settings.seated ?? true,
  /** How far the player's rig is raised (+) or lowered (-), m. */
  offset: 0,
  /** This player's upright eye height on the floor, offset included, m (NaN until measured in VR). */
  eye: Number.NaN,
  /** The opponent's upright eye height on the floor, as drawn, m (NaN with no opponent). */
  opponentEye: Number.NaN,
  /** Set by chooseBody: measure again and move straight to the new height. */
  changed: false,
};

/**
 * Change the character height (m, 0 for the player's own) or seated play (null to go by how they start)
 * while playing, from an in-game menu. Takes effect at once and is kept for
 * the next visit, as the Settings menu's choices are.
 */
export function chooseBody(choice: BodyChoice): void {
  const height = clampCharacterHeight(choice.height);
  body.choice = { height, seated: choice.seated };
  body.changed = true;
  settings.height = height;
  settings.seated = choice.seated;
  saveSettings({ height: height > 0 ? String(height) : null, seated: choice.seated === null ? null : choice.seated ? '1' : '0' });
}

/**
 * Puts the player's eyes at their character's height (src/sim/body-height.ts)
 * by raising or lowering the player rig, which carries the view and both
 * hands. Only in VR; the flat page's camera is
 * left alone. Runs before anything reads the head or hands this frame.
 */
export class BodyHeightSystem extends createSystem({}) {
  private own = new UprightEye();
  private posture = new Posture();
  private opponent = new UprightEye();
  private want = { height: 0, seated: true };
  private inVr = false;
  /** Jump to the next offset rather than glide (a new session or a new choice). */
  private snap = true;

  init(): void {
    (window as { __body?: unknown }).__body = {
      state: body,
      choose: chooseBody,
      upright: () => this.own.upright,
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    this.measureOpponent(delta);
    const player = this.player;
    if (!this.world.session) {
      if (this.inVr) {
        this.inVr = false;
        player.position.y = 0;
        body.offset = 0;
        body.eye = Number.NaN;
      }
      return;
    }
    if (!this.inVr || body.changed) {
      // Someone else may be wearing the headset now, or they've just sat down: measure afresh.
      this.inVr = true;
      body.changed = false;
      this.own.reset();
      this.snap = true;
    }
    this.own.push(player.head.position.y, delta);
    if (Number.isNaN(this.own.upright)) {
      player.position.y = body.offset;
      return;
    }
    // Sitting or standing goes by how they are while the start screen is up; a player who gets up mid-race keeps their view.
    if (body.choice.seated !== null) body.seated = body.choice.seated;
    else if (startScreen.up || this.own.seconds < WATCH_SECONDS) {
      const { smoothed } = this.own;
      // How high they were when they stood says nothing about them sitting.
      if (this.posture.judge(smoothed)) this.own.restart();
      body.seated = this.posture.seated;
    }
    const want = rigOffset(targetEyeHeight(this.asked()), this.own.upright);
    body.offset = this.snap ? want : glide(body.offset, want, delta);
    this.snap = false;
    player.position.y = body.offset;
    body.eye = this.own.upright + body.offset;
  }

  private asked(): { height: number; seated: boolean } {
    this.want.height = body.choice.height;
    this.want.seated = body.seated;
    return this.want;
  }

  /** The opponent's upright eye height as they're drawn, for the HUD. */
  private measureOpponent(delta: number): void {
    if (!netLink.haveRemote) {
      if (!Number.isNaN(this.opponent.upright)) {
        this.opponent.reset();
        body.opponentEye = Number.NaN;
      }
      return;
    }
    // Measured from their feet, in case your game lifts them off the floor (netLink.feet).
    this.opponent.push(netLink.remote.head.py - netLink.remote.feet, delta);
    body.opponentEye = this.opponent.upright;
  }
}
