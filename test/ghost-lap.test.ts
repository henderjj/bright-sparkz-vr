import { describe, expect, it } from 'vitest';
import { ghostAt, LapTimer, readGhost } from '../src/sim/ghost-lap.js';

const LAP = 6;

/** Drive `laps` laps at `speed` with frames of `dt`, starting 0.2 m before the line. */
function drive(timer: LapTimer, speed: number, laps: number, dt = 1 / 72): (string | null)[] {
  const done: (string | null)[] = [];
  let travelled = -0.2;
  while (travelled < laps * LAP + 0.05) {
    const by = speed * dt;
    travelled += by;
    const distance = ((travelled % LAP) + LAP) % LAP;
    const result = timer.move(by, dt, speed, { path: 0, distance, angle: 0.1 });
    if (result) done.push(result);
  }
  return done;
}

describe('time trial', () => {
  it('times laps between the crossings, whatever the frame rate', () => {
    for (const dt of [1 / 90, 1 / 24]) {
      const timer = new LapTimer(LAP);
      timer.restart(0.2);
      expect(drive(timer, 2, 2, dt)[0]).toBe('best');
      expect(timer.last).toBeCloseTo(3, 2);
    }
  });

  it('keeps the best lap, and plays it back where the car was', () => {
    const timer = new LapTimer(LAP);
    timer.restart(0.2);
    drive(timer, 2, 1);
    timer.restart(0.2);
    expect(drive(timer, 1.5, 1)).toEqual(['lap']);
    timer.restart(0.2);
    expect(drive(timer, 3, 1)).toEqual(['best']);
    expect(timer.best!.time).toBeCloseTo(2, 2);
    const pose = { path: 0, distance: 0, angle: 0 };
    expect(ghostAt(timer.best!, 1, pose)).toBe(true);
    expect(pose.distance).toBeCloseTo(3, 0);
    expect(pose.angle).toBeCloseTo(0.1, 3);
    expect(ghostAt(timer.best!, 9, pose)).toBe(false);
  });

  it('does not count a lap the car came off in, and times the next from the line', () => {
    const timer = new LapTimer(LAP);
    timer.restart(0);
    const at = { path: 0, distance: 0, angle: 0 };
    timer.move(3, 1, 3, { ...at, distance: 3 });
    timer.move(0, 0, 0, at);
    for (let i = 0; i < 20; i++) timer.move(0, 0.1, 0, { path: -1, distance: 0, angle: 0 });
    // Put back a little behind.
    timer.move(-0.2, 0.01, 0, { ...at, distance: 2.8 });
    expect(timer.invalid).toBe(true);
    expect(timer.move(3.21, 1, 3.21, { ...at, distance: 0 })).toBeNull();
    expect(timer.invalid).toBe(false);
    expect([timer.best, timer.last]).toEqual([null, 0]);
    expect(timer.move(LAP, 2, 3, at)).toBe('best');
    expect(timer.last).toBeCloseTo(2, 1);
  });

  it('starts the lap afresh for a car put back behind the line it had just crossed', () => {
    const timer = new LapTimer(LAP);
    const at = { path: 0, distance: 0, angle: 0 };
    timer.restart(0.1);
    timer.move(0.3, 0.1, 3, at);
    timer.move(0, 2, 0, { ...at, path: -1 });
    timer.move(-0.4, 0.01, 0, at);
    expect(timer.invalid).toBe(true);
    timer.move(0.25, 0.1, 2, at);
    expect(timer.invalid).toBe(false);
    expect(timer.move(LAP, 2, 3, at)).toBe('best');
    expect(timer.last).toBeCloseTo(2, 1);
  });

  it('forgives a crash before the line is first crossed, and on going back to the grid', () => {
    const timer = new LapTimer(LAP);
    const off = { path: -1, distance: 0, angle: 0 };
    timer.restart(0.2);
    timer.move(0, 0.1, 0, off);
    expect(timer.invalid).toBe(false);
    timer.move(0.3, 0.1, 3, { ...off, path: 0 });
    timer.move(0, 0.1, 0, off);
    expect(timer.invalid).toBe(true);
    timer.restart(0.2);
    expect(timer.invalid).toBe(false);
  });

  it('reads back a kept lap and refuses anything else', () => {
    const lap = { time: 3.21, steps: [0, 10, 0, 0, 200, 5] };
    expect(readGhost(JSON.stringify(lap))).toEqual(lap);
    for (const bad of [null, 'x', '{}', '{"time":0,"steps":[]}', '{"time":3,"steps":[1]}']) expect(readGhost(bad)).toBeNull();
  });
});
