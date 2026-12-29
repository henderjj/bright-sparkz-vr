import { createSystem, VisibilityState } from '@iwsdk/core';
import { settings } from '../settings.js';
import { frameDelta } from '../sim/frame-clock.js';
import { building } from './build-state.js';
import { FloatingSign } from './floating-sign.js';
import { netLink } from './net-system.js';
import { anyPanelShown } from './panel-ui.js';
import { LOOK } from './panel-look.js';
import { pause } from './pause-state.js';
import { raceInfo } from './race-info.js';
import { SlotCarSystem } from './slot-car-system.js';

/**
 * Playing alone, the game stands still while a menu is open, and counts down
 * from three when it goes on if a car was moving (docs/start-and-menu.md). A
 * friend's game never does: it can't stop for one of them. Registered before
 * the cars and the race, which read `pause`.
 */
export class PauseSystem extends createSystem({}) {
  private sign!: FloatingSign;
  private fleet: SlotCarSystem | undefined;
  private drawn = 0;

  init(): void {
    this.sign = new FloatingSign('Pause Count', 0.22, [256, 256], 1.2, 0.05);
    this.world.createTransformEntity(this.sign.mesh);
    (window as unknown as { __pause: unknown }).__pause = {
      get on() {
        return pause.on;
      },
      get count() {
        return pause.count;
      },
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    this.fleet ??= this.world.getSystem(SlotCarSystem);
    // Lining up for a race gives its own warning, and after the flag the cars bring themselves home behind the results.
    const { phase } = raceInfo;
    if (netLink.connected || settings.bot || building.on || phase === 'done') pause.clear();
    else pause.update(anyPanelShown(), phase !== 'lights' && this.moving(), Math.min(delta, 0.25));

    const { count } = pause;
    this.sign.setVisible(count > 0);
    if (count === 0) {
      this.drawn = 0;
      return;
    }
    if (count !== this.drawn) this.draw(count);
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    this.sign.follow(immersive ? this.player.head : this.camera, delta);
  }

  private moving(): boolean {
    for (const c of this.fleet?.cars ?? []) if (c.active && c.place === 'slot' && c.car.speed > 0.05) return true;
    return raceInfo.phase === 'racing';
  }

  private draw(count: number): void {
    this.drawn = count;
    const { ctx, width: w, height: h } = this.sign;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = LOOK.panel;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w / 2 - 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = LOOK.chosen;
    ctx.font = 'italic 800 180px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(count), w / 2 - 8, h / 2 + 12);
    this.sign.refresh();
  }
}
