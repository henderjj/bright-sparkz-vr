import { createSystem, Quaternion, Vector3, VisibilityState } from '@iwsdk/core';
import { onSettingChange } from '../live-settings.js';
import { settings } from '../settings.js';
import { LIGHTS, MAX_CARS } from '../sim/race.js';
import { createTrackPoint, LINE_AT } from '../sim/track.js';
import { TABLE } from '../sim/play-area.js';
import { audible, audioBus, moveListener, movePanner, placed, setSoundLevel, wakeAudio } from './audio-bus.js';
import { pause } from './pause-state.js';
import { gridWait, raceInfo } from './race-info.js';
import { CarVoice, voiceLoops } from './car-voice.js';
import { bump, type CarView, SlotCarSystem } from './slot-car-system.js';
import { course } from './track-system.js';
import { trial } from './trial-system.js';

/** How loud a car is beside the other sounds. */
const CAR_LOUDNESS = 0.7;

interface Motor {
  voice: CarVoice;
  panner: PannerNode;
  /** The section of track its guide was on last. */
  run: number;
}

let active: SoundSystem | null = null;

/** Two rising notes: a friend has joined. */
export function chime(): void {
  active?.chime();
}

/**
 * The race's sounds, all made here rather than loaded (docs/sounds.md): each
 * car running along (CarVoice), a clatter as a car comes off or two touch, the
 * click of a car going into a slot, the start lights, and a chime for a best
 * lap or a friend arriving. The sparks' crackle is Crackle's.
 */
export class SoundSystem extends createSystem({}) {
  private fleet: SlotCarSystem | undefined;
  private motors: Motor[] = [];
  private running = { speed: 0, throttle: 0, slide: 0 };
  private noise: AudioBuffer | null = null;
  private crashes = new Int32Array(MAX_CARS);
  private slotted = new Uint8Array(MAX_CARS).fill(1);
  private bumps = 0;
  private lit = 0;
  private waiting = false;
  private wentAt = 0;
  private bests = 0;
  private laps = 0;
  /** One-off sounds started since the page loaded, by name, for tests. */
  private played: Record<string, number> = {};
  private ear = new Vector3();
  private look = new Vector3();
  private up = new Vector3();
  private turn = new Quaternion();
  private line = new Vector3();
  private lineOf = -1;

  init(): void {
    active = this;
    // Browsers start sound only from a press; entering VR and the start screen both follow one.
    const wake = () => wakeAudio();
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
    this.cleanupFuncs.push(
      () => {
        if (active === this) active = null;
      },
      () => window.removeEventListener('pointerdown', wake),
      () => window.removeEventListener('keydown', wake),
      this.world.visibilityState.subscribe((v) => {
        if (v !== VisibilityState.NonImmersive) wake();
      }),
      onSettingChange((key) => {
        if (key === 'sounds') setSoundLevel(settings.sounds);
      }),
    );
    (window as unknown as { __sounds: unknown }).__sounds = {
      played: this.played,
      motors: () => this.motors.map((m) => ({ hz: m.voice.hz, gain: m.voice.loudness })),
    };
  }

  update(): void {
    this.fleet ??= this.world.getSystem(SlotCarSystem);
    const bus = audioBus();
    if (!this.fleet || !bus) return;
    const heard = audible();
    if (heard) {
      const head = this.world.session ? this.player.head : this.camera;
      head.getWorldPosition(this.ear);
      head.getWorldQuaternion(this.turn);
      this.look.set(0, 0, -1).applyQuaternion(this.turn);
      this.up.set(0, 1, 0).applyQuaternion(this.turn);
      moveListener(this.ear, this.look, this.up);
      if (this.motors.length === 0) this.build(bus);
    }
    for (const car of this.fleet.cars) this.listenTo(car, bus.ctx.currentTime, heard);
    if (bump.count !== this.bumps) {
      this.bumps = bump.count;
      this.knock('touch', bump.at, 1500, 0.05, 0.1 + 0.35 * Math.min(1, bump.strength));
    }
    this.startLights();
    if (trial.laps !== this.laps) {
      this.laps = trial.laps;
      const best = trial.bests !== this.bests;
      this.bests = trial.bests;
      this.beep(best ? 'best' : 'lap', best ? 1320 : 880, 0.12, 0.09);
      if (best) this.beep('best', 1760, 0.3, 0.1, 0.12);
    }
  }

  private listenTo(car: CarView, t: number, heard: boolean): void {
    const { id } = car;
    if (car.crashes !== this.crashes[id]) {
      this.crashes[id] = car.crashes;
      this.knock('crash', car.pickup, 700, 0.25, 0.5);
      this.knock('crash', car.pickup, 2200, 0.09, 0.25, 0.13);
    }
    const inSlot = car.place === 'slot' ? 1 : 0;
    if (inSlot && !this.slotted[id] && car.active) this.knock('click', car.pickup, 3200, 0.02, 0.35);
    this.slotted[id] = inSlot;

    const motor = this.motors[id];
    if (!motor || !heard) return;
    const running = car.active && car.place === 'slot' && !pause.on;
    const { voice } = motor;
    if (!running) {
      voice.update(null, t);
      return;
    }
    const slot = car.car;
    this.running.speed = slot.speed;
    this.running.throttle = car.throttle;
    this.running.slide = slot.slide;
    voice.update(this.running, t);
    const run = slot.path.runAt(slot.distance);
    if (run !== motor.run) {
      if (motor.run >= 0) voice.joint(run, slot.speed, slot.spec.size.axle, t);
      motor.run = run;
    }
    if (slot.speed > 0.02 || car.throttle > 0) movePanner(motor.panner, car.pickup, t);
  }

  /** Two low notes as the cars line up for a race, a pip as each light comes on, and a longer, higher note as they go out. */
  private startLights(): void {
    const now = performance.now();
    const waiting = gridWait(now);
    if (waiting && !this.waiting) {
      this.beep('ready', 294, 0.18, 0.12);
      this.beep('ready', 294, 0.3, 0.12, 0.3);
    }
    this.waiting = waiting;
    if (raceInfo.phase === 'lights') {
      const lit = Math.max(0, Math.min(LIGHTS, Math.floor((now - raceInfo.lightsFrom) / 1000)));
      if (lit > this.lit) this.beep('light', 440, 0.14, 0.12);
      this.lit = lit;
      return;
    }
    if (raceInfo.phase === 'racing' && this.lit > 0 && raceInfo.goAt !== this.wentAt) {
      this.wentAt = raceInfo.goAt;
      this.beep('go', 880, 0.5, 0.14);
    }
    this.lit = 0;
  }

  chime(): void {
    this.beep('friend', 659, 0.18, 0.12);
    this.beep('friend', 988, 0.45, 0.12, 0.16);
  }

  /** A note from the gantry. */
  private beep(name: string, hz: number, seconds: number, loud: number, after = 0): void {
    this.played[name] = (this.played[name] ?? 0) + 1;
    const bus = audible() ? audioBus() : null;
    if (!bus) return;
    if (this.lineOf !== course.version) {
      this.lineOf = course.version;
      const p = course.track.centre.at(LINE_AT, createTrackPoint());
      this.line.set(p.x, TABLE.height + p.y + 0.12, p.z);
    }
    const { ctx } = bus;
    const t = ctx.currentTime + after;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = hz;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(loud, t + 0.008);
    gain.gain.setValueAtTime(loud, t + seconds * 0.6);
    gain.gain.linearRampToValueAtTime(0, t + seconds);
    const panner = placed(bus, 1.2);
    movePanner(panner, this.line, 0);
    osc.connect(gain).connect(panner);
    osc.start(t);
    osc.stop(t + seconds + 0.02);
    osc.onended = () => panner.disconnect();
  }

  /** A knock of plastic: filtered noise dying away over `fade` s. */
  private knock(name: string, at: Vector3, hz: number, fade: number, loud: number, after = 0): void {
    this.played[name] = (this.played[name] ?? 0) + 1;
    const bus = audible() ? audioBus() : null;
    if (!bus || !this.noise) return;
    const { ctx } = bus;
    const t = ctx.currentTime + after;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const tone = ctx.createBiquadFilter();
    tone.type = 'bandpass';
    tone.frequency.value = hz;
    tone.Q.value = 1.6;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(loud, t);
    gain.gain.exponentialRampToValueAtTime(0.0005, t + fade);
    const panner = placed(bus);
    movePanner(panner, at, 0);
    source.connect(tone).connect(gain).connect(panner);
    source.start(t, 0.3 * Math.random());
    source.stop(t + fade + 0.02);
    source.onended = () => panner.disconnect();
  }

  private build(bus: { ctx: AudioContext; out: GainNode }): void {
    const { ctx } = bus;
    const loops = voiceLoops(ctx);
    this.noise = loops.hiss;
    for (let id = 0; id < MAX_CARS; id++) {
      const panner = placed(bus);
      const level = ctx.createGain();
      level.gain.value = CAR_LOUDNESS;
      level.connect(panner);
      // Each motor a little out of tune with the next, so two cars are heard as two.
      this.motors.push({ voice: new CarVoice(ctx, loops, level, id * 35), panner, run: -1 });
    }
  }
}
