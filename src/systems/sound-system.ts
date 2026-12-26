import { createSystem, Quaternion, Vector3, VisibilityState } from '@iwsdk/core';
import { onSettingChange } from '../live-settings.js';
import { settings } from '../settings.js';
import { LIGHTS, MAX_CARS } from '../sim/race.js';
import { createTrackPoint, LINE_AT } from '../sim/track.js';
import { TABLE } from '../sim/play-area.js';
import { audible, audioBus, moveListener, movePanner, placed, setSoundLevel, wakeAudio } from './audio-bus.js';
import { raceInfo } from './race-info.js';
import { bump, type CarView, SlotCarSystem } from './slot-car-system.js';
import { course } from './track-system.js';
import { trial } from './trial-system.js';

/** A motor's whine: Hz standing still under power, and more for each m/s. */
const HUM = 85;
const HZ_PER_SPEED = 135;
const MOTOR_LOUDNESS = 0.055;

interface Motor {
  high: OscillatorNode;
  low: OscillatorNode;
  tone: BiquadFilterNode;
  gain: GainNode;
  panner: PannerNode;
}

/**
 * The race's sounds, all made here rather than loaded (docs/sounds.md): each
 * car's motor, wheels sliding, a clatter as a car comes off or two touch, the
 * click of a car going into a slot, the start lights, and a chime for a best
 * lap. The sparks' crackle is Crackle's.
 */
export class SoundSystem extends createSystem({}) {
  private fleet: SlotCarSystem | undefined;
  private motors: Motor[] = [];
  private noise: AudioBuffer | null = null;
  private crashes = new Int32Array(MAX_CARS);
  private slotted = new Uint8Array(MAX_CARS).fill(1);
  private bumps = 0;
  private lit = 0;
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
    // Browsers start sound only from a press; entering VR and the start screen both follow one.
    const wake = () => wakeAudio();
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
    this.cleanupFuncs.push(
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
      motors: () => this.motors.map((m) => ({ hz: m.high.frequency.value, gain: m.gain.gain.value })),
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
    const running = car.active && car.place === 'slot';
    const speed = running ? car.car.speed : 0;
    const hz = HUM + HZ_PER_SPEED * speed + 60 * car.throttle;
    motor.high.frequency.setTargetAtTime(hz, t, 0.03);
    motor.low.frequency.setTargetAtTime(hz * 0.502, t, 0.03);
    motor.tone.frequency.setTargetAtTime(500 + 500 * speed + 1200 * car.throttle, t, 0.04);
    const loud = running && (speed > 0.02 || car.throttle > 0) ? 0.25 + 0.45 * car.throttle + 0.08 * speed : 0;
    motor.gain.gain.setTargetAtTime(Math.min(1, loud) * MOTOR_LOUDNESS, t, 0.03);
    if (loud > 0) movePanner(motor.panner, car.pickup, t);
  }

  /** A pip as each light comes on, and a longer, higher note as they go out. */
  private startLights(): void {
    const now = performance.now();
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
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    for (let id = 0; id < MAX_CARS; id++) {
      const high = ctx.createOscillator();
      high.type = 'sawtooth';
      const low = ctx.createOscillator();
      low.type = 'square';
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.Q.value = 2;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const panner = placed(bus);
      high.connect(tone);
      low.connect(tone);
      tone.connect(gain).connect(panner);
      // Each motor a little out of tune with the next, so two cars are heard as two.
      high.detune.value = low.detune.value = id * 35;
      high.start();
      low.start();
      this.motors.push({ high, low, tone, gain, panner });
    }
  }
}
