import { createSystem, type Mesh, type MeshBasicMaterial } from '@iwsdk/core';
import { onSettingChange } from '../live-settings.js';
import { carGeometry, createGhostCar } from '../scene-assets/slot-car.scene-asset.js';
import { myCar, settings } from '../settings.js';
import { frameDelta } from '../sim/frame-clock.js';
import { ghostAt, type GhostLap, LapTimer, readGhost } from '../sim/ghost-lap.js';
import { carIn, CARS } from '../sim/slot-car.js';
import { LINE_AT } from '../sim/track.js';
import { building } from './build-state.js';
import { pause } from './pause-state.js';
import { SlotCarSystem } from './slot-car-system.js';
import { course } from './track-system.js';

/** The time trial, for the wall board and the sounds. Times are seconds, 0 for none. */
export const trial = {
  on: false,
  last: 0,
  record: 0,
  /** The car came off, so the lap it is on won't count. */
  invalid: false,
  /** Laps that counted, and how many of them were records, since the page loaded. */
  laps: 0,
  bests: 0,
  changed: new Set<() => void>(),
};

/** Records are kept for each track, car and magnet. */
function recordKey(): string {
  return `bright-sparkz.best.${myCar()}.${settings.magnet}.${course.code}`;
}

function kept(): GhostLap | null {
  try {
    return readGhost(localStorage.getItem(recordKey()));
  } catch {
    return null;
  }
}

/** Forget the record for this track, car and magnet. */
export function clearRecord(): void {
  try {
    localStorage.removeItem(recordKey());
  } catch {
    // Nothing was kept.
  }
  active?.fresh();
}

let active: TrialSystem | null = null;

/**
 * Time trial (docs/racing.md): this player's laps against the clock, with a
 * see-through car replaying their own best lap on this track with this car
 * and magnet. It is each page's own business; nothing is sent.
 */
export class TrialSystem extends createSystem({}) {
  private fleet: SlotCarSystem | undefined;
  private timer = new LapTimer(1);
  private ghost!: Mesh;
  private shape = '';
  private gridded = -1;
  private progress = 0;
  private pose = { path: 0, distance: 0, angle: 0 };
  private shown = { path: 0, distance: 0, angle: 0 };

  init(): void {
    active = this;
    this.ghost = createGhostCar(0x9fd8ff, 'Record Ghost');
    (this.ghost.material as MeshBasicMaterial).opacity = 0.32;
    this.world.createTransformEntity(this.ghost);
    const again = () => this.fresh();
    course.changed.add(again);
    this.cleanupFuncs.push(
      () => course.changed.delete(again),
      onSettingChange((key) => {
        if (key === 'mode' || key === 'car' || key === 'style' || key === 'magnet') this.fresh();
        // Night only matters to the clock if it changes the car.
        else if (key === 'night' && carIn(settings.style, settings.car, true) !== carIn(settings.style, settings.car)) this.fresh();
      }),
      () => {
        if (active === this) active = null;
      },
    );
    this.fresh();
    (window as unknown as { __trial: unknown }).__trial = {
      state: () => ({
        on: trial.on,
        last: trial.last,
        record: trial.record,
        laps: trial.laps,
        bests: trial.bests,
        invalid: trial.invalid,
        time: this.timer.time,
      }),
      clear: clearRecord,
      ghost: () => (this.ghost.visible ? this.ghost.position.toArray() : null),
    };
  }

  /** Another track, car or magnet, or the mode picked: its own record, and a clean clock. */
  fresh(): void {
    trial.on = settings.mode === 'trial';
    this.timer.reset(course.track.lap, trial.on ? kept() : null);
    this.gridded = -1;
    trial.last = 0;
    trial.record = this.timer.best?.time ?? 0;
    trial.invalid = false;
    this.ghost.visible = false;
    for (const tell of trial.changed) tell();
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    this.ghost.visible = false;
    if (!trial.on || building.on) return;
    this.fleet ??= this.world.getSystem(SlotCarSystem);
    if (!this.fleet) return;
    const { car, place } = this.fleet.cars[this.fleet.me];
    const { track } = course;
    if (this.fleet.gridded !== this.gridded) {
      this.gridded = this.fleet.gridded;
      this.progress = car.progress;
      this.timer.restart(track.ahead(car.progress, LINE_AT));
    }
    const by = track.ahead(this.progress, car.progress);
    this.progress = car.progress;
    this.pose.path = place === 'slot' ? car.path.id : -1;
    this.pose.distance = car.distance;
    this.pose.angle = car.angle;
    const done = this.timer.move(by, pause.on ? 0 : delta, car.speed, this.pose);
    if (done) this.finished(done === 'best');
    if (trial.invalid !== this.timer.invalid) {
      trial.invalid = this.timer.invalid;
      for (const tell of trial.changed) tell();
    }
    const { best, time: now } = this.timer;
    if (!best || now < 0 || !ghostAt(best, now, this.shown)) return;
    const path = track.paths[this.shown.path];
    if (!path) return;
    if (this.shape !== myCar()) this.reshape();
    this.fleet.stand(this.ghost, path, this.shown.distance, this.shown.angle, CARS[myCar()].size);
    this.ghost.visible = true;
  }

  private finished(best: boolean): void {
    trial.last = this.timer.last;
    trial.laps++;
    if (best) {
      trial.bests++;
      trial.record = this.timer.last;
      try {
        localStorage.setItem(recordKey(), JSON.stringify(this.timer.best));
      } catch {
        // Private browsing, or full: the record lasts for this visit only.
      }
      console.info(`[Trial] record ${this.timer.last.toFixed(2)} s`);
    }
    for (const tell of trial.changed) tell();
  }

  private reshape(): void {
    const model = myCar();
    this.shape = model;
    this.ghost.geometry.dispose();
    this.ghost.geometry = carGeometry({ model, paint: 0xffffff, number: settings.number, magnet: 'none' }).translate(
      0,
      -CARS[model].size.height / 2,
      0,
    );
  }
}
