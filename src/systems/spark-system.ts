import {
  createSystem,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  type Mesh,
  type MeshBasicMaterial as BasicMaterial,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
  VisibilityState,
} from '@iwsdk/core';
import { createSparkGlow, sparkGeometry } from '../scene-assets/slot-car.scene-asset.js';
import { settings } from '../settings.js';
import { frameDelta } from '../sim/frame-clock.js';
import { TABLE } from '../sim/play-area.js';
import {
  CRACKLE,
  crackleRate,
  MAX_SPARKS,
  SHOWER,
  SPARK_LEVELS,
  sparkIntensity,
  type SparkKind,
  SparkPool,
  STREAM,
  streamRate,
} from '../sim/sparks.js';
import { TRACK_THICKNESS } from '../sim/track.js';
import { Crackle } from './crackle.js';
import { SlotCarSystem } from './slot-car-system.js';

/** Sparks in the shower as a car leaves the slot. */
const SHOWER_COUNT = 130;
/** A streak is this thick, m, and as long as it flies in this long, s, within these limits, m. */
const THICK = 0.0016;
const STREAK_SECONDS = 0.011;
const SHORTEST = 0.003;
const LONGEST = 0.022;

/** The surface a spark bounces on: the track's height over the whole table, or the floor beyond it. */
function floorUnder(x: number, z: number): number {
  const over = Math.abs(x - TABLE.x) < TABLE.width / 2 && Math.abs(z - TABLE.z) < TABLE.depth / 2;
  return over ? TABLE.height + TRACK_THICKNESS * 0.6 : 0;
}

/**
 * The sparks at the car's pickups (docs/sparks.md): blue-white as it pulls
 * away hard, an orange stream as its tail slides, a shower as it leaves the
 * slot. They come from the car's own state, so they show how hard it is
 * working. All of them are one instanced mesh of thin streaks, stretched
 * along the way they fly (real shapes, so both eyes agree), shrinking and
 * reddening as they cool: one draw call, no lights. A faint
 * glow on the track stands in for the light they would throw.
 */
export class SparkSystem extends createSystem({}) {
  private pool = new SparkPool();
  private mesh!: InstancedMesh;
  private glow!: Mesh;
  private crackle = new Crackle();
  private cars: SlotCarSystem | undefined;
  private crashes = 0;
  /** Fractions of a spark still owed. */
  private owedCrackle = 0;
  private owedStream = 0;
  /** The shower's own flash and noise, fading, 0 to 1. */
  private flash = 0;
  private ear = new Vector3();
  private look = new Vector3();
  private up = new Vector3();
  private turn = new Quaternion();
  private made = 0;
  private most = 0;

  init(): void {
    // Solid colour: added to the scene's light instead, orange sparks read as pale yellow over the green table.
    this.mesh = new InstancedMesh(sparkGeometry(), new MeshBasicMaterial({ toneMapped: false }), MAX_SPARKS);
    this.mesh.name = 'Sparks';
    this.mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(MAX_SPARKS * 3), 3);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.instanceColor.setUsage(DynamicDrawUsage);
    // They are wherever the cars are; working out their bounds costs more than drawing them.
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.world.createTransformEntity(this.mesh);
    this.glow = createSparkGlow();
    this.world.createTransformEntity(this.glow);

    // Browsers start sound only from a press; entering VR and the start screen both follow one.
    const wake = () => this.crackle.resume();
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
    this.cleanupFuncs.push(
      () => window.removeEventListener('pointerdown', wake),
      () => window.removeEventListener('keydown', wake),
      this.world.visibilityState.subscribe((v) => {
        if (v !== VisibilityState.NonImmersive) wake();
      }),
      () => this.crackle.dispose(),
    );
    const self = this;
    (window as unknown as { __sparks: unknown }).__sparks = {
      get alive() {
        return self.pool.count;
      },
      /** Sparks thrown since the page loaded, and the most alive at once. */
      get made() {
        return self.made;
      },
      get most() {
        return self.most;
      },
      get sound() {
        return self.crackle.level;
      },
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const dt = Math.min(delta, 0.1);
    this.cars ??= this.world.getSystem(SlotCarSystem);
    if (!this.cars) return;
    const view = this.cars.view;
    const level = SPARK_LEVELS[settings.sparks];
    let intensity = 0;
    if (view.crashes !== this.crashes) {
      this.crashes = view.crashes;
      const l = view.launch;
      this.throwOff(SHOWER, SHOWER_COUNT * level.count, l.vx, l.vz, 0);
      this.flash = 1;
    }
    if (view.place === 'slot') {
      const car = view.car;
      intensity = sparkIntensity(car);
      const speed = car.speed;
      this.owedCrackle += crackleRate(car.current, speed) * level.count * dt;
      this.owedStream += streamRate(car.slide, speed) * level.count * dt;
      const crackles = Math.floor(this.owedCrackle);
      const streams = Math.floor(this.owedStream);
      this.owedCrackle -= crackles;
      this.owedStream -= streams;
      if (crackles > 0) this.throwOff(CRACKLE, crackles, view.heading.x * speed, view.heading.z * speed, dt);
      if (streams > 0) this.throwOff(STREAM, streams, view.heading.x * speed, view.heading.z * speed, dt);
    }
    this.pool.update(dt, floorUnder);
    this.draw(level.brightness);

    this.flash *= Math.exp(-dt / 0.12);
    const glow = Math.max(intensity, this.flash) * level.brightness;
    this.glow.visible = glow > 0.03;
    if (this.glow.visible) {
      this.glow.position.copy(view.pickup);
      this.glow.position.y = TABLE.height + TRACK_THICKNESS + 0.0014;
      (this.glow.material as BasicMaterial).opacity = glow;
    }

    const head = this.world.session ? this.player.head : this.camera;
    head.getWorldPosition(this.ear);
    head.getWorldQuaternion(this.turn);
    this.look.set(0, 0, -1).applyQuaternion(this.turn);
    this.up.set(0, 1, 0);
    this.crackle.update(Math.max(intensity, this.flash), view.pickup, this.ear, this.look, this.up);
  }

  private throwOff(kind: SparkKind, n: number, vx: number, vz: number, dt: number): void {
    const at = this.cars!.view.pickup;
    const before = this.pool.count;
    this.pool.emit(kind, n, at.x, at.y, at.z, vx, vz, dt);
    this.made += this.pool.count - before;
    this.most = Math.max(this.most, this.pool.count);
  }

  /** Lay each spark along its path, straight into the instance buffers. */
  private draw(brightness: number): void {
    const pool = this.pool;
    const n = pool.count;
    this.mesh.visible = n > 0;
    this.mesh.count = n;
    if (n === 0) return;
    const m = this.mesh.instanceMatrix.array as Float32Array;
    const c = this.mesh.instanceColor!.array as Float32Array;
    const p = pool.position;
    const v = pool.velocity;
    for (let i = 0; i < n; i++) {
      const a = i * 3;
      const o = i * 16;
      const speed = Math.sqrt(v[a] * v[a] + v[a + 1] * v[a + 1] + v[a + 2] * v[a + 2]) || 1e-6;
      const heat = pool.heat(i);
      const thick = THICK * (0.35 + 0.65 * heat);
      const length = Math.min(LONGEST, Math.max(SHORTEST, speed * STREAK_SECONDS)) * (0.3 + 0.7 * heat);
      const dx = v[a] / speed;
      const dy = v[a + 1] / speed;
      const dz = v[a + 2] / speed;
      // Any two directions across the path: one level, one square to both.
      const flat = Math.sqrt(dx * dx + dz * dz);
      const sx = flat > 1e-4 ? dz / flat : 1;
      const sz = flat > 1e-4 ? -dx / flat : 0;
      m[o] = sx * thick;
      m[o + 1] = 0;
      m[o + 2] = sz * thick;
      m[o + 3] = 0;
      m[o + 4] = dy * sz * thick;
      m[o + 5] = (dz * sx - dx * sz) * thick;
      m[o + 6] = -dy * sx * thick;
      m[o + 7] = 0;
      m[o + 8] = dx * length;
      m[o + 9] = dy * length;
      m[o + 10] = dz * length;
      m[o + 11] = 0;
      m[o + 12] = p[a];
      m[o + 13] = p[a + 1];
      m[o + 14] = p[a + 2];
      m[o + 15] = 1;
      c[a] = pool.color[a] * brightness;
      c[a + 1] = pool.color[a + 1] * brightness * (0.3 + 0.7 * heat);
      c[a + 2] = pool.color[a + 2] * brightness * (0.3 + 0.7 * heat);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}
