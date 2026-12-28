import type { SlotCar } from './slot-car.js';
import { createTrackPoint } from './track.js';

/**
 * The slow lap after the chequered flag, engine-free (docs/racing.md): the
 * game takes the trigger, brings the car down to a gentle pace, and drives it
 * round to its place behind the start line, where it stops.
 */

/** The pace of the slow lap, m/s: about a third of racing speed. */
export const SLOW_PACE = 0.9;
/** Coming up to its place or another car, no faster than this many m/s for each m left... */
const EASE = 1.5;
/** ...but never slower than this until it is there, m/s. */
const CRAWL = 0.06;
/** This near its place is there, m. */
const THERE = 0.004;
/** Going by its place faster than this, it is still racing past it, not arriving, m/s: the guest's flag can come a moment before its own car is over the line. */
const ARRIVING = 0.2;
/** It stops this far short of a car ahead in its lane, m. */
const BEHIND = 0.03;
/** Within this of its place, m, stopping behind a parked car is as near as it gets. */
const QUEUE = 1;
/** How hard it makes for its pace: m/s² for each m/s it is out. */
const KEEN = 10;
/** What rolling along costs, m/s². */
const DRAG = 0.35;
const GRAVITY = 9.81;
/** The trigger is thought about this often, s, however long the frame. */
const STEP = 1 / 60;

/** off: nobody has flagged it. going: on its way. home: stopped at the start, until the next one. */
export type SlowLapState = 'off' | 'going' | 'home';

export class SlowLap {
  state: SlowLapState = 'off';
  /** The trigger the car was last driven with, 0 to 1. */
  throttle = 0;
  /** How far there was left to go at the last step, m. */
  private left = Infinity;
  private point = createTrackPoint();

  /** The game has the car, driving it or parked: its driver's trigger does nothing. */
  get driving(): boolean {
    return this.state !== 'off';
  }

  /** The flag is out for this car. */
  begin(): void {
    this.state = 'going';
    this.left = Infinity;
  }

  reset(): void {
    this.state = 'off';
    this.throttle = 0;
  }

  /** The car was put somewhere else on the track by hand: it goes on to its place from there. */
  moved(): void {
    if (this.state === 'home') this.state = 'going';
    this.left = Infinity;
  }

  /**
   * Drive `car` for `dt` seconds towards `spot`, m round the lap. `gap` is the
   * clear road to the next car on its slow lap in the same lane, m, and
   * `parked` whether that one has stopped for good. Returns false if the car
   * has left the slot.
   */
  drive(car: SlotCar, dt: number, spot: number, gap: number, parked: boolean): boolean {
    const steps = Math.max(1, Math.ceil(dt / STEP - 1e-6));
    const h = dt / steps;
    const { lap } = car.track;
    for (let i = 0; i < steps; i++) {
      this.throttle = 0;
      if (this.state === 'going') {
        const left = car.track.wrapLap(spot - car.progress);
        // There, a hair past it, or just gone by it since the last step.
        const there = car.speed < ARRIVING && (left < THERE || left > lap - THERE || (this.left < lap / 4 && left > this.left + lap / 2));
        this.left = left;
        if (there || (parked && gap < BEHIND + THERE && left < QUEUE)) this.state = 'home';
        else this.throttle = this.trigger(car, Math.min(left, gap - BEHIND));
      }
      if (!car.update(h, this.throttle)) return false;
      gap -= car.speed * h;
    }
    return true;
  }

  /** The trigger for a car with `room` m to stop in. */
  private trigger(car: SlotCar, room: number): number {
    if (room <= 0) return 0;
    const target = Math.max(CRAWL, Math.min(SLOW_PACE, room * EASE));
    const { pitch } = car.path.at(car.distance, this.point);
    const wanted = DRAG + GRAVITY * Math.sin(pitch) + KEEN * (target - car.speed);
    return Math.max(0, Math.min(1, car.speed / car.spec.topSpeed + (wanted * car.spec.mass) / car.spec.pull));
  }
}
