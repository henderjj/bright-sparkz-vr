import { describe, expect, it } from 'vitest';
import { rng } from '../src/sim/random.js';
import { SlotCar, SPIN_OFF } from '../src/sim/slot-car.js';
import { crackleRate, MAX_SPARKS, SHOWER, sparkIntensity, SparkPool, STREAM, streamRate } from '../src/sim/sparks.js';
import { createOval } from '../src/sim/track.js';

describe('when a car sparks', () => {
  it('crackles pulling away hard, not on a gentle throttle or at speed', () => {
    expect(crackleRate(1, 0)).toBeGreaterThan(100);
    expect(crackleRate(0.3, 0)).toBe(0);
    expect(crackleRate(0.6, 3)).toBe(0);
  });

  it('streams from a sliding tail, thicker nearer the limit', () => {
    expect(streamRate(0.05, 2)).toBe(0);
    expect(streamRate(-0.3, 2)).toBeGreaterThan(0);
    expect(streamRate(0.6, 2)).toBeGreaterThan(streamRate(0.3, 2));
    expect(streamRate(SPIN_OFF, 2)).toBeCloseTo(300, 6);
  });

  it('is quiet standing still or cruising', () => {
    const track = createOval(0, 0);
    const car = new SlotCar(track.lanes[0]);
    car.place(track.lanes[0], 0);
    expect(sparkIntensity(car)).toBe(0);
    for (let i = 0; i < 270; i++) car.update(1 / 90, 0.3);
    expect(sparkIntensity(car)).toBe(0);
  });
});

describe('the spark pool', () => {
  it('never holds more than its limit', () => {
    const pool = new SparkPool(rng(1));
    pool.emit(SHOWER, 1000, 0, 1, 0, 0, 0);
    expect(pool.count).toBe(MAX_SPARKS);
  });

  it('bounces a shower on the table and fades it within a second', () => {
    const pool = new SparkPool(rng(2));
    pool.emit(SHOWER, 100, 0, 0.81, 0, 2, 0);
    let lowest = 1;
    let rose = 0;
    for (let t = 0; t < 1; t += 1 / 90) {
      const before = pool.velocity.slice(0, pool.count * 3);
      const count = pool.count;
      pool.update(1 / 90, () => 0.8);
      for (let i = 0; i < pool.count; i++) {
        lowest = Math.min(lowest, pool.position[i * 3 + 1]);
        if (count === pool.count && before[i * 3 + 1] < 0 && pool.velocity[i * 3 + 1] > 0) rose++;
      }
    }
    expect(lowest).toBeGreaterThanOrEqual(0.7999);
    expect(rose).toBeGreaterThan(10);
    expect(pool.count).toBe(0);
  });

  it('cools each spark as it ages', () => {
    const pool = new SparkPool(rng(3));
    pool.emit(STREAM, 1, 0, 1, 0, 0, 0);
    const fresh = pool.heat(0);
    pool.update(0.1, () => 0);
    expect(pool.heat(0)).toBeLessThan(fresh);
  });
});
