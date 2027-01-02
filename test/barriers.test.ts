import { readFileSync } from 'node:fs';
import HavokPhysics from '@babylonjs/havok';
import { Euler, Quaternion, Vector3 } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import { barrierCollider, trackColliders, trackGeometry } from '../src/scene-assets/track.scene-asset.js';
import { BARRIER, LEFT, otherWay, RIGHT } from '../src/sim/barriers.js';
import { alongEdge, Builder, edgeAt, fence, flipped, middleOf, packed, unpacked } from '../src/sim/builder.js';
import { estimateLaps } from '../src/sim/driver.js';
import { chainsOf, checkLayout, decodeLayout, encodeLayout, layChain, type Section } from '../src/sim/layout.js';
import { TABLE } from '../src/sim/play-area.js';
import { CAR_MODELS, type CarModel, CARS, HYPERCAR, type MagnetKind, SlotCar } from '../src/sim/slot-car.js';
import { createTrackPoint, Track, TRACK_THICKNESS } from '../src/sim/track.js';
import { layReady, READY_TRACKS, trackOf } from '../src/sim/tracks.js';

const both = LEFT | RIGHT;
const fenced = (sections: readonly Section[], barriers = both) => sections.map((s) => (s.kind === 'cross' ? s : { ...s, barriers }));
const trackOn = (sections: readonly Section[]) => new Track(chainsOf(sections)[0].runs, true);
const oval = (bend: string) => {
  const half = [...Array<string>(3).fill('straight'), ...Array<string>(4).fill(bend)];
  return layChain([...half, ...half], 12);
};
/** How far left of the middle of the road (x, z) is, m, measured on its slope. */
const point = createTrackPoint();
function leftOfRoad(track: Track, x: number, z: number): number {
  const segment = track.centre.segments[track.centre.runAt(track.nearest(track.centre, x, z))];
  track.along(segment, track.nearestIn(segment, x, z), point);
  return (-Math.cos(point.yaw) * (x - point.x) + Math.sin(point.yaw) * (z - point.z)) / Math.cos(point.bank);
}

/** The car's body as the game stands it on the road (`stand` in src/systems/slot-car-system.ts): its middle on the road, and its turn. */
function stood(car: SlotCar): { at: Vector3; turn: Quaternion } {
  const { pin, axle } = car.spec.size;
  const behind = (d: number) =>
    car.path.at(car.path.closed ? car.path.wrap(car.distance - d) : Math.max(0, car.distance - d), createTrackPoint());
  const p = behind(0);
  const middle = behind(axle / 2);
  const climb = Math.atan2(p.y - behind(axle).y, axle);
  const turn = new Quaternion().setFromEuler(new Euler(climb, middle.yaw, middle.bank, 'YXZ'));
  turn.multiply(new Quaternion().setFromEuler(new Euler(0, p.yaw + car.lies - middle.yaw, 0)));
  return { at: new Vector3(0, 0, pin).applyQuaternion(turn).add(new Vector3(p.x, p.y, p.z)), turn };
}

describe('barriers on a layout', () => {
  it('go through the share code and the network, and leave codes without any as they were', () => {
    for (let i = 0; i < READY_TRACKS.length; i++) {
      const plain = layReady(i);
      const code = encodeLayout(plain);
      expect(decodeLayout(code)!.some((s) => s.barriers)).toBe(false);
      const some = fenced(plain).map((s, k) => (s.barriers ? { ...s, barriers: k % 4 } : s));
      const back = decodeLayout(encodeLayout(some))!;
      expect(back.map((s) => s.barriers ?? 0)).toEqual(some.map((s) => s.barriers ?? 0));
      expect(back.map((s) => [s.kind, s.turn, s.bank, s.rise])).toEqual(plain.map((s) => [s.kind, s.turn, s.bank, s.rise]));
      expect(unpacked(packed(some))!.map((s) => s.barriers ?? 0)).toEqual(some.map((s) => s.barriers ?? 0));
      expect(packed(plain).every((p) => p.length === 9)).toBe(true);
      // They take no room: a track is as good with them as without.
      expect(checkLayout(some)).toEqual([]);
    }
  });

  it('never stand on a crossroads', () => {
    const cross = layChain(['cross'], 0)[0];
    expect(fence([cross], [{ id: cross.id, edge: LEFT }])).toBeNull();
    expect(decodeLayout(encodeLayout([{ ...cross, barriers: both }]))![0].barriers).toBeUndefined();
  });

  it('cost few triangles, even along every edge of the biggest track', () => {
    const triangles = (sections: readonly Section[]) => trackGeometry(sections).getAttribute('position').count / 3;
    const flyover = layReady(5);
    expect(triangles(fenced(flyover)) - triangles(flyover)).toBeLessThan(12000);
  });

  it('are red and white in turn all along a track, in either style', () => {
    const bare = oval('r2:L');
    for (const style of ['traditional', 'modern'] as const) {
      const from = trackGeometry(bare, style).getAttribute('position').count;
      const model = trackGeometry(fenced(bare, RIGHT), style);
      const [color, at] = [model.getAttribute('color'), model.getAttribute('position')];
      const track = trackOn(bare);
      // What colour the top of the rail is every few millimetres along the track.
      const reds = new Map<number, boolean>();
      for (let i = from; i < at.count; i += 3) {
        const [x, y, z] = [0, 1, 2].map((k) => (at.getComponent(i, k) + at.getComponent(i + 1, k) + at.getComponent(i + 2, k)) / 3);
        if (y < TABLE.height + TRACK_THICKNESS + BARRIER.height - 0.0001) continue;
        reds.set(Math.round(track.nearest(track.centre, x, z) * 1000), color.getY(i) < color.getX(i) / 2);
      }
      const inTurn = [...reds].sort((a, b) => a[0] - b[0]).map(([, red]) => red);
      const changes = inTurn.filter((red, i) => red !== inTurn[(i + 1) % inTurn.length]).length;
      // A panel about every 9 cm.
      expect(changes, style).toBeGreaterThan(track.lap / 0.11);
      expect(changes, style).toBeLessThan(track.lap / 0.07);
    }
  });

  it('stay on the outside of a bend that is flipped', () => {
    const [bend] = layChain(['r2:L'], 0);
    const other = flipped({ ...bend, barriers: RIGHT });
    expect([other.turn, other.barriers]).toEqual([-1, LEFT]);
    expect('barriers' in flipped(bend)).toBe(false);
  });

  it('are put on the edge pointed at', () => {
    for (const word of ['straight', 'r1:L', 'r1:R', 'r3:L', 'r3:R', 'r4:L', 'ramp:U']) {
      for (const dir of [0, 3, 9]) {
        const [s] = layChain([word], dir);
        const track = new Track(chainsOf([s])[0].runs, false);
        for (const u of [0.05, 0.5, 0.95]) {
          track.centre.at(track.lap * u, point);
          for (const d of [0.02, 0.07]) {
            const [x, z] = [Math.cos(point.yaw) * d, Math.sin(point.yaw) * d];
            expect(edgeAt(s, point.x - x, point.z + z)).toBe(LEFT);
            expect(edgeAt(s, point.x + x, point.z - z)).toBe(RIGHT);
          }
        }
      }
    }
  });

  it('go all along one side, whichever way round each section was laid', () => {
    const sections = oval('r2:L');
    // The same bend laid from its other end.
    const s = sections[4];
    const m = middleOf(s);
    const next = sections[5];
    const turned: Section = { ...s, x: next.x, z: next.z, dir: (next.dir + 8) % 16, turn: -1 };
    expect(middleOf(turned).x).toBeCloseTo(m.x, 6);
    const all = sections.map((a) => (a === s ? turned : a));
    const { edit, on } = fence(all, alongEdge(all, all[0].id, RIGHT))!;
    expect(on).toBe(true);
    const b = new Builder();
    b.start(all);
    expect(b.edit(edit)).toBe(true);
    expect(b.sections.find((a) => a.id === s.id)!.barriers).toBe(LEFT);
    const runs = chainsOf(b.sections)[0].runs;
    expect(new Set(runs.map((r) => r.barriers)).size).toBe(1);
    // Again takes them off, and off again there is nothing left to show there were any.
    const off = fence(b.sections, alongEdge(b.sections, all[0].id, RIGHT))!;
    expect(off.on).toBe(false);
    expect(b.edit(off.edit)).toBe(true);
    expect(b.sections.some((a) => 'barriers' in a)).toBe(false);
  });

  it('fill in what is missing before they come off', () => {
    const sections = fenced(oval('r2:L'), RIGHT).map((s, i) => (i === 2 ? { ...s, barriers: LEFT } : s));
    const made = fence(sections, alongEdge(sections, sections[0].id, RIGHT))!;
    expect(made.on).toBe(true);
    expect(made.edit.take).toEqual([sections[2].id]);
    expect(made.edit.put[0].barriers).toBe(both);
    expect(made.edges).toEqual([{ id: sections[2].id, edge: RIGHT }]);
    expect(otherWay(both)).toBe(both);
  });
});

describe('a car against a barrier', () => {
  /** Every corner and the middle of each side of the car's body. */
  const outline = (car: SlotCar): [number, number][] => {
    const { at, turn } = stood(car);
    const { length, width } = car.spec.size;
    return [-0.5, 0, 0.5].flatMap((f) =>
      [-0.5, 0.5].map((l): [number, number] => {
        const v = new Vector3(l * width, 0, f * length).applyQuaternion(turn).add(at);
        return [v.x, v.z];
      }),
    );
  };

  it.each(['r1:L', 'r2:R', 'r3:L', 'r3:Lb', 'r2:LB', 'r3:RB'])('never reaches through it, sliding or crawling round %s', (bend) => {
    const track = trackOn(fenced(oval(bend)));
    // Within the barrier's own thickness; the road twists under the car where a steep bend begins.
    const most = BARRIER.inner + (bend.includes('B') ? 0.003 : 0.0025);
    for (const model of CAR_MODELS) {
      for (const lane of track.lanes) {
        for (const throttle of [0.15, 1]) {
          const car = new SlotCar(lane, CARS[model]);
          car.place(lane, 0);
          for (let i = 0; i < 300; i++) {
            const stays = car.update(1 / 90, throttle);
            for (const [x, z] of outline(car)) expect(Math.abs(leftOfRoad(track, x, z))).toBeLessThan(most);
            if (!stays) break;
          }
        }
      }
    }
  });

  it('gains next to nothing in a bend: too fast still comes off', () => {
    const lasts = (barriers: number, model: CarModel, magnet: MagnetKind, bend: string) => {
      const track = trackOn(fenced(layChain(Array<string>(8).fill(bend), 0), barriers));
      const [lane] = track.lanes;
      const car = new SlotCar(lane, CARS[model]);
      car.magnet = magnet;
      car.place(lane, 0);
      // Slowly more and more throttle: the fastest it went before it came off.
      let fastest = 0;
      for (let u = 0; u < 1; u += 0.0005) {
        if (!car.update(1 / 90, u)) return fastest;
        fastest = Math.max(fastest, car.speed);
      }
      return Number.POSITIVE_INFINITY;
    };
    for (const model of CAR_MODELS) {
      for (const magnet of ['none', 'standard'] as const) {
        for (const bend of ['r1:L', 'r2:L', 'r3:L', 'r2:LB']) {
          const bare = lasts(0, model, magnet, bend);
          const walled = lasts(both, model, magnet, bend);
          expect(walled / bare, `${model} ${magnet} ${bend}`).toBeLessThan(1.02);
          expect(walled / bare, `${model} ${magnet} ${bend}`).toBeGreaterThan(0.94);
        }
      }
    }
  });

  it('driven well, laps as fast as without', () => {
    for (let i = 0; i < READY_TRACKS.length; i++) {
      const bare = estimateLaps(trackOf(layReady(i))!, HYPERCAR, 'standard');
      const walled = estimateLaps(trackOf(fenced(layReady(i)))!, HYPERCAR, 'standard');
      for (const lane of [0, 1]) expect(walled[lane] / bare[lane], READY_TRACKS[i].name).toBeCloseTo(1, 2);
    }
  });
});

describe('a car that comes off', async () => {
  const wasmBinary = readFileSync('node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm');
  const engine = await HavokPhysics({ wasmBinary } as never);
  const { DYNAMIC, STATIC } = engine.MotionType;

  /** The table and a track as the game gives them to the physics engine, and a car thrown on it: how far left of the middle of the road it ends. */
  function thrown(sections: Section[], car: SlotCar): number {
    const world = engine.HP_World_Create()[1];
    engine.HP_World_SetGravity(world, [0, -9.81, 0]);
    const add = (
      shape: ReturnType<typeof engine.HP_Shape_CreateBox>[1],
      at: number[],
      turn: number[],
      friction: number,
      bounce: number,
      density = 0,
    ) => {
      engine.HP_Shape_SetDensity(shape, density || 1);
      engine.HP_Shape_SetMaterial(shape, [friction, friction, bounce, engine.MaterialCombine.MINIMUM, engine.MaterialCombine.MAXIMUM]);
      const body = engine.HP_Body_Create()[1];
      engine.HP_Body_SetShape(body, shape);
      engine.HP_Body_SetQTransform(body, [at, turn] as never);
      if (density) engine.HP_Body_SetMassProperties(body, engine.HP_Shape_BuildMassProperties(shape)[1]);
      engine.HP_Body_SetMotionType(body, density ? DYNAMIC : STATIC);
      engine.HP_World_AddBody(world, body, false);
      return body;
    };
    const box = (size: readonly number[]) => engine.HP_Shape_CreateBox([0, 0, 0], [0, 0, 0, 1], size as never)[1];
    const facing = (pitch: number, yaw: number, bank: number) =>
      new Quaternion().setFromEuler(new Euler(pitch, yaw, bank, 'YXZ')).toArray();
    add(box([4, 0.1, 4]), [TABLE.x, TABLE.height - 0.05, TABLE.z], [0, 0, 0, 1], 0.5, 0);
    for (const c of trackColliders(sections)) add(box(c.size), c.center, facing(c.pitch, c.yaw, c.bank), 0.5, 0);
    const solid = barrierCollider(sections);
    if (solid) {
      const corners = solid.getAttribute('position').array as Float32Array;
      const count = corners.length / 3;
      const at = engine._malloc(corners.byteLength);
      new Float32Array(engine.HEAPU8.buffer, at, corners.length).set(corners);
      const order = engine._malloc(count * 4);
      new Int32Array(engine.HEAPU8.buffer, order, count).set(Int32Array.from({ length: count }, (_, i) => i));
      add(engine.HP_Shape_CreateMesh(at, count, order, count / 3)[1], [0, 0, 0], [0, 0, 0, 1], 0.15, 0.1);
    }
    const l = car.launch({ x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, spin: 0, roll: 0 });
    const { width, height, length } = car.spec.size;
    const { at, turn } = stood(car);
    const middle = at.add(new Vector3(0, height / 2, 0).applyQuaternion(turn));
    const place = [middle.x, TABLE.height + TRACK_THICKNESS + middle.y + 0.004, middle.z];
    const body = add(box([width, height, length]), place, turn.toArray(), 0.35, 0.25, car.spec.mass / (width * height * length));
    const speed = Math.sqrt(l.vx ** 2 + l.vz ** 2);
    engine.HP_Body_SetLinearVelocity(body, [l.vx, l.vy, l.vz]);
    engine.HP_Body_SetAngularVelocity(body, [(l.roll * l.vx) / speed, l.spin, (l.roll * l.vz) / speed]);
    for (let i = 0; i < 180; i++) engine.HP_World_Step(world, 1 / 60);
    const [[x, , z]] = engine.HP_Body_GetQTransform(body)[1];
    engine.HP_World_Release(world);
    return leftOfRoad(car.track, x, z);
  }

  /** Flat out until it comes off. */
  const crashed = (sections: Section[], model: CarModel, magnet: MagnetKind, lane: number): SlotCar => {
    const track = trackOn(sections);
    const car = new SlotCar(track.lanes[lane], CARS[model]);
    car.magnet = magnet;
    car.place(car.path, 0);
    let time = 0;
    while (car.update(1 / 90, 1)) expect((time += 1 / 90)).toBeLessThan(20);
    return car;
  };

  it('stays on the road where there are barriers, and flies off where there are none', () => {
    for (const bend of ['r1:L', 'r2:L', 'r3:R', 'r2:Lb', 'r2:LB', 'r3:RB']) {
      const bare = oval(bend);
      const walled = fenced(bare);
      for (const model of CAR_MODELS) {
        for (const magnet of ['none', 'standard'] as const) {
          for (const lane of [0, 1]) {
            const what = `${model}, ${magnet}, ${bend}, lane ${lane}`;
            // From a steep bend it slides back down, and in about 1 crash in 30 tumbles over a barrier onto the table beside it.
            const most = bend.includes('B') ? 0.25 : BARRIER.inner;
            expect(Math.abs(thrown(walled, crashed(walled, model, magnet, lane))), what).toBeLessThan(most);
            expect(Math.abs(thrown(bare, crashed(bare, model, magnet, lane))), what).toBeGreaterThan(0.2);
          }
        }
      }
    }
  });
});
