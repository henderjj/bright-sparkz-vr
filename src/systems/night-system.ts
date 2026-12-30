import {
  Color,
  createSystem,
  DirectionalLightComponent,
  type Entity,
  HemisphereLightComponent,
  type InstancedMesh,
  Matrix4,
  Vector3,
} from '@iwsdk/core';
import { carLight, createLampGlows } from '../scene-assets/car-light.js';
import { lampLight } from '../scene-assets/race-room.scene-asset.js';
import { settings } from '../settings.js';
import { HEADLAMP_WARM, HEADLAMP_WHITE, type Lamp, NIGHT_LAMPS, nightfall, TAIL_RED, tailGlow } from '../sim/car-lamps.js';
import { frameDelta } from '../sim/frame-clock.js';
import { MAX_CARS } from '../sim/race.js';
import { type CarModel, STYLES } from '../sim/slot-car.js';
import { building } from './build-state.js';
import { SlotCarSystem } from './slot-car-system.js';

/** The room at night: moonlight, enough to find your hands, the table's edge and a car that has come off. */
const NIGHT_SKY = [0.42, 0.55, 0.9] as const;
const NIGHT_GROUND = [0.2, 0.22, 0.32] as const;
const NIGHT_ROOM = 0.42;
const MOON = [0.55, 0.68, 1] as const;
const NIGHT_MOON = 0.3;
/** What is left of the lamps over the table once they are out. */
const LAMPS_OUT = 0.015;
/** How bright the lamps' own faces are. */
const FACES = 1.6;
/** The balls of haze round a car's headlamps and tail lamps: how big, m, and how bright. */
const HEAD_GLOW = 0.016;
const TAIL_GLOW = 0.012;
const HEAD_SHINE = 0.9;
const TAIL_SHINE = 0.55;
/** A car's light reaches this far below its wheels on the track, m: the table beside it, and not the one under a bridge. Off the track, all the way. */
const DOWN = -0.03;
const ALL_THE_WAY = -10;
/** The most lamps a car has. */
const LAMPS = 4;

const WARM = STYLES.traditional as readonly CarModel[];

/**
 * Night racing (docs/night.md): the room lights go down, and the cars' lamps
 * light the track. The number of lights never changes, so nothing has to be
 * compiled as night falls; the room's two are turned down, and the lamps'
 * light is worked out in the materials it falls on (car-light.ts). Building
 * is always done with the lights up.
 */
export class NightSystem extends createSystem({}) {
  /** 0 for day to 1 for night. */
  private dark = 0;
  private shown = -1;
  private room: Entity | undefined;
  private sun: Entity | undefined;
  /** The scene's own daylight. */
  private daySky = new Color();
  private dayGround = new Color();
  private daySun = new Color();
  private dayRoom = 0;
  private dayTable = 0;
  private fleet: SlotCarSystem | undefined;
  private glows!: InstancedMesh;
  private tail = new Float32Array(MAX_CARS).fill(1);
  private place = new Matrix4();
  private ball = new Matrix4();
  private at = new Vector3();
  private one = new Vector3(1, 1, 1);

  init(): void {
    this.room = this.world.getSceneEntity('room-light') ?? undefined;
    this.sun = this.world.getSceneEntity('table-lamp') ?? undefined;
    if (this.room && this.sun) {
      this.daySky.fromArray(this.room.getVectorView(HemisphereLightComponent, 'skyColor'));
      this.dayGround.fromArray(this.room.getVectorView(HemisphereLightComponent, 'groundColor'));
      this.dayRoom = Number(this.room.getValue(HemisphereLightComponent, 'intensity'));
      this.daySun.fromArray(this.sun.getVectorView(DirectionalLightComponent, 'color'));
      this.dayTable = Number(this.sun.getValue(DirectionalLightComponent, 'intensity'));
    } else console.warn('[Night] the room has no lights to turn down');
    this.glows = createLampGlows(MAX_CARS * LAMPS);
    this.world.createTransformEntity(this.glows);
    // As it was left: no dusk as the game loads.
    this.dark = settings.night ? 1 : 0;

    const self = this;
    (window as unknown as { __night: unknown }).__night = {
      /** 0 for day to 1 for night, as it is now. */
      get dark() {
        return self.dark;
      },
      /** Each car's headlamps and tail lamps, and how far below it they reach. */
      get lamps() {
        return carLight.power.value.map((p) => ({ head: p.x, tail: p.y, down: p.z }));
      },
      get glows() {
        return self.glows.visible ? self.glows.count : 0;
      },
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    this.fleet ??= this.world.getSystem(SlotCarSystem);
    this.dark = nightfall(this.dark, settings.night && !building.on, Math.min(delta, 0.1));
    if (this.dark !== this.shown) {
      this.shown = this.dark;
      this.dim(this.dark);
    }
    this.light(this.dark, Math.min(delta, 0.1));
  }

  /** Turn the room's lights down by `dark`. */
  private dim(dark: number): void {
    const { room, sun } = this;
    // Most of the change is at the bright end, where the eye hardly sees it: this keeps the fall even.
    const day = (1 - dark) * (1 - dark);
    lampLight.color.setScalar(LAMPS_OUT + (1 - LAMPS_OUT) * day);
    if (!room || !sun) return;
    mix(room.getVectorView(HemisphereLightComponent, 'skyColor'), this.daySky, NIGHT_SKY, day);
    mix(room.getVectorView(HemisphereLightComponent, 'groundColor'), this.dayGround, NIGHT_GROUND, day);
    mix(sun.getVectorView(DirectionalLightComponent, 'color'), this.daySun, MOON, day);
    room.setValue(HemisphereLightComponent, 'intensity', NIGHT_ROOM + (this.dayRoom - NIGHT_ROOM) * day);
    sun.setValue(DirectionalLightComponent, 'intensity', NIGHT_MOON + (this.dayTable - NIGHT_MOON) * day);
  }

  /** Point every car's lamps the way the car is, wherever that is: in its slot, in a hand or on its roof. */
  private light(dark: number, dt: number): void {
    // The headlamps come on early in the dusk.
    const on = Math.min(1, dark * 2.5);
    carLight.glow.value = FACES * on;
    let count = 0;
    for (let id = 0; id < MAX_CARS; id++) {
      const power = carLight.power.value[id];
      const view = this.fleet?.cars[id];
      if (!view || !view.active || on === 0) {
        power.set(0, 0, 0, 0);
        continue;
      }
      const { car, mesh } = view;
      this.tail[id] = tailGlow(this.tail[id], view.throttle, view.place === 'slot' ? car.speed : 0, dt);
      const tail = this.tail[id];
      power.set(on, on * tail, view.place === 'slot' ? DOWN : ALL_THE_WAY, 0);
      const { model } = view.look;
      const lamps = NIGHT_LAMPS[model];
      const tint = WARM.includes(model) ? HEADLAMP_WARM : HEADLAMP_WHITE;
      carLight.tint.value[id].setRGB(tint[0], tint[1], tint[2]);
      // The mesh's origin is the middle of the car; the lamps are measured from the road under it.
      const up = car.spec.size.height / 2;
      this.place.compose(mesh.position, mesh.quaternion, this.one);
      const space = carLight.space.value[id].copy(this.place).invert();
      space.elements[13] += up;
      count = this.glowing(lamps.head, up, HEAD_GLOW, false, tint, HEAD_SHINE * on, count);
      count = this.glowing(lamps.tail, up, TAIL_GLOW, true, TAIL_RED, TAIL_SHINE * on * tail, count);
      aim(carLight.head.value[id], lamps.head);
      aim(carLight.tail.value[id], lamps.tail);
    }
    this.glows.visible = count > 0;
    this.glows.count = count;
    if (count === 0) return;
    this.glows.instanceMatrix.needsUpdate = true;
    this.glows.instanceColor!.needsUpdate = true;
  }

  /** Put a ball of haze round each of `lamps` on the car at `place`; returns how many there are now. */
  private glowing(
    lamps: readonly Lamp[],
    up: number,
    size: number,
    backwards: boolean,
    color: readonly [number, number, number],
    shine: number,
    from: number,
  ): number {
    const colors = this.glows.instanceColor!.array as Float32Array;
    let i = from;
    for (const lamp of lamps) {
      this.at.set(lamp.x, lamp.y - up, lamp.z).applyMatrix4(this.place);
      // The same way round as the car, or for a tail lamp about face: a half turn about its upright.
      this.ball.copy(this.place);
      const e = this.ball.elements;
      const turned = backwards ? -size : size;
      for (let k = 0; k < 3; k++) {
        e[k] *= turned;
        e[4 + k] *= size;
        e[8 + k] *= turned;
      }
      this.ball.setPosition(this.at);
      this.glows.setMatrixAt(i, this.ball);
      colors[i * 3] = color[0] * shine;
      colors[i * 3 + 1] = color[1] * shine;
      colors[i * 3 + 2] = color[2] * shine;
      i++;
    }
    return i;
  }
}

/** Where the light of a row of lamps comes from: half the distance between the outer two, their height, and how far along they are. */
function aim(out: Vector3, lamps: readonly Lamp[]): void {
  const lamp = lamps[lamps.length - 1];
  if (lamp) out.set(Math.abs(lamp.x), lamp.y, lamp.z);
}

function mix(out: { [i: number]: number }, day: Color, night: readonly [number, number, number], share: number): void {
  out[0] = night[0] + (day.r - night[0]) * share;
  out[1] = night[1] + (day.g - night[1]) * share;
  out[2] = night[2] + (day.b - night[2]) * share;
}
