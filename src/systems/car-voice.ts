import { rng } from '../sim/random.js';

/**
 * The sound of one slot car running, made from what makes it in a real one
 * (docs/sounds.md): a small three-pole motor turning a nine-tooth pinion on
 * a 27-tooth gear, tyres and pickup braids running over plastic, the guide
 * and the back wheels clicking over each joint in the track, and tyres
 * scrubbing as the tail slides. Everything turns with the wheels, so the
 * pitch is the car's speed.
 *
 * Works on any audio context, so a lap can be rendered to a file. Nothing is
 * made while it runs: every sound is a loop turned up and down.
 */

/** Wheel turns a second for each m/s: tyres 21.6 mm across. */
export const TURNS = 1 / (Math.PI * 0.0216);
/** Motor turns for each turn of the wheels, and the teeth on its pinion. */
export const GEARING = 27 / 9;
const PINION = 9;
/** Brush contacts a turn: a three-pole motor's commutator has three segments and two brushes. */
const CONTACTS = 6;

/** How strong each harmonic of the motor's turning is. The gears' teeth and the brushes lead, each with weaker notes either side from the motor being a little out of true. */
const WHINE: Readonly<Record<number, number>> = {
  1: 0.12,
  2: 0.12,
  3: 0.12,
  [CONTACTS - 1]: 0.09,
  [CONTACTS]: 0.42,
  [CONTACTS + 1]: 0.1,
  [PINION - 1]: 0.14,
  [PINION]: 0.62,
  [PINION + 1]: 0.16,
  [CONTACTS * 2]: 0.2,
  [PINION * 2 - 1]: 0.1,
  [PINION * 2]: 0.3,
  [PINION * 2 + 1]: 0.08,
  [CONTACTS * 4]: 0.09,
  [PINION * 3]: 0.13,
};

/** What a car is doing, for its sound. */
export interface Running {
  /** m/s */
  speed: number;
  /** 0 to 1 */
  throttle: number;
  /** The tail's slide, radians. */
  slide: number;
}

/** Slides less than this are silent, and at this much more the scrub is loudest, radians. */
const SCRUB_FROM = 0.1;
const SCRUB_FULL = 0.35;
/** How quickly the sounds follow the car, s. */
const FOLLOW = 0.025;

export class CarVoice {
  private readonly whine: OscillatorNode;
  private readonly brushes: OscillatorNode;
  private readonly wheel: OscillatorNode;
  private readonly mesh: OscillatorNode;
  private readonly raspGain: GainNode;
  private readonly bright: BiquadFilterNode;
  private readonly whineGain: GainNode;
  private readonly brushGain: GainNode;
  private readonly rollTone: BiquadFilterNode;
  private readonly rollGain: GainNode;
  private readonly rumbleGain: GainNode;
  private readonly braidGain: GainNode;
  private readonly scrubTone: BiquadFilterNode;
  private readonly scrubGain: GainNode;
  private readonly clickGain: GainNode;
  private quiet = true;

  /** `noise` from `noiseBuffer`; `cents` puts one car a little out of tune with the next, so two are heard as two. */
  constructor(ctx: BaseAudioContext, noise: AudioBuffer, out: AudioNode, cents = 0) {
    const gain = (value = 0) => {
      const g = ctx.createGain();
      g.gain.value = value;
      return g;
    };
    const filter = (type: BiquadFilterType, hz: number, q: number) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = hz;
      f.Q.value = q;
      return f;
    };
    const loop = (from: number, rate = 1) => {
      const s = ctx.createBufferSource();
      s.buffer = noise;
      s.loop = true;
      s.playbackRate.value = rate;
      s.start(0, from);
      return s;
    };
    /** A light plastic shell on a hollow plastic track rings a little at these, whatever shakes it. */
    const shell = filter('peaking', 1150, 1.4);
    shell.gain.value = 5;
    const deck = filter('peaking', 420, 1.2);
    deck.gain.value = 4;
    shell.connect(deck).connect(out);

    // The motor and gears: one note made of all their turning parts, wavering as the wheel turns.
    const top = Math.max(...Object.keys(WHINE).map(Number)) + 1;
    const real = new Float32Array(top);
    const imag = new Float32Array(top);
    const random = rng(27);
    for (const [k, loud] of Object.entries(WHINE)) {
      const phase = random() * Math.PI * 2;
      real[Number(k)] = Math.cos(phase) * loud;
      imag[Number(k)] = Math.sin(phase) * loud;
    }
    this.whine = ctx.createOscillator();
    this.whine.setPeriodicWave(ctx.createPeriodicWave(real, imag, { disableNormalization: true }));
    this.bright = filter('lowpass', 1500, 0.5);
    this.whineGain = gain();
    const waver = gain(0.75);
    this.whine.connect(this.bright).connect(waver).connect(this.whineGain).connect(shell);
    // The brushes' dry buzz under load.
    this.brushes = ctx.createOscillator();
    this.brushes.type = 'sawtooth';
    this.brushGain = gain();
    this.brushes
      .connect(filter('bandpass', 2600, 0.8))
      .connect(this.brushGain)
      .connect(shell);
    // The back axle is never quite true: louder and softer once a turn, and the pitch with it.
    this.wheel = ctx.createOscillator();
    this.wheel.connect(gain(0.22)).connect(waver.gain);
    const bend = gain(14);
    this.wheel.connect(bend).connect(this.whine.detune);
    // Slow, uneven drift: noise played hundreds of times too slowly.
    const drift = gain(45);
    loop(0.7, 0.0005).connect(drift);
    // And a quick shake, from loose gears: without it the motor is a flute, not a toy.
    const shake = gain(300);
    loop(1.3, 0.02)
      .connect(filter('lowpass', 70, 0.5))
      .connect(shake);
    for (const wobble of [drift, shake]) {
      wobble.connect(this.whine.detune);
      wobble.connect(this.brushes.detune);
    }
    this.whine.detune.value = cents;
    this.brushes.detune.value = cents;

    // Teeth rasping past each other: noise that comes and goes with each one.
    this.mesh = ctx.createOscillator();
    this.raspGain = gain();
    const teeth = gain(0.5);
    this.mesh.connect(gain(0.5)).connect(teeth.gain);
    loop(0.2)
      .connect(filter('bandpass', 2900, 0.6))
      .connect(teeth)
      .connect(this.raspGain)
      .connect(shell);

    // Tyres on plastic, the table's hollow rumble, and the braids' fine hiss along the rails.
    const hiss = loop(0);
    this.rollTone = filter('bandpass', 700, 0.7);
    this.rollGain = gain();
    hiss.connect(this.rollTone).connect(this.rollGain).connect(shell);
    this.rumbleGain = gain();
    hiss
      .connect(filter('lowpass', 260, 0.9))
      .connect(this.rumbleGain)
      .connect(deck);
    this.braidGain = gain();
    loop(0.4)
      .connect(filter('bandpass', 5200, 0.9))
      .connect(this.braidGain)
      .connect(out);
    // Rubber scrubbing sideways.
    this.scrubTone = filter('bandpass', 1300, 3.5);
    this.scrubGain = gain();
    loop(1.1).connect(this.scrubTone).connect(this.scrubGain).connect(shell);
    // Clicks over the joints.
    this.clickGain = gain();
    const click = filter('bandpass', 1900, 0.9);
    loop(1.5).connect(click).connect(this.clickGain).connect(shell);

    this.whine.start();
    this.brushes.start();
    this.wheel.start();
    this.mesh.start();
  }

  /** Follow the car, from `t` on the context's clock. Null when it isn't running in a slot. */
  update(car: Running | null, t: number): void {
    const speed = car ? car.speed : 0;
    const throttle = car ? car.throttle : 0;
    const silent = speed < 0.02 && throttle === 0;
    // Silent and already told so: nothing to do.
    if (silent && this.quiet) return;
    this.quiet = silent;
    const set = (param: AudioParam, value: number, follow = FOLLOW) => void param.setTargetAtTime(value, t, follow);
    const wheel = speed * TURNS;
    // A stalled motor under power still hums.
    const motor = wheel * GEARING + 6 * throttle;
    const fast = Math.min(1, speed / 5);
    set(this.whine.frequency, motor);
    set(this.brushes.frequency, motor * CONTACTS);
    set(this.wheel.frequency, wheel);
    set(this.mesh.frequency, motor * PINION);
    // Gears sing under power; off it the motor is a brake, and they run quieter and duller.
    set(this.bright.frequency, 900 + 2600 * fast + 2200 * throttle);
    set(this.whineGain.gain, silent ? 0 : 0.03 + (0.07 + 0.11 * throttle) * Math.sqrt(fast));
    set(this.brushGain.gain, silent ? 0 : throttle * (0.03 + 0.09 * fast));
    set(this.raspGain.gain, silent ? 0 : (0.25 + 0.55 * throttle) * fast ** 0.8);
    set(this.rollTone.frequency, 450 + 900 * fast);
    set(this.rollGain.gain, 0.75 * fast ** 1.2);
    set(this.rumbleGain.gain, 0.9 * fast ** 1.3);
    set(this.braidGain.gain, 0.22 * fast);
    const scrub = Math.min(1, Math.max(0, ((car ? Math.abs(car.slide) : 0) - SCRUB_FROM) / SCRUB_FULL));
    set(this.scrubTone.frequency, 1000 + 700 * scrub);
    set(this.scrubGain.gain, silent ? 0 : 0.5 * Math.sqrt(scrub) * Math.min(1, speed / 2));
  }

  /** The guide crosses a joint at `t`, and the back wheels, `axle` m behind it, just after. */
  joint(speed: number, axle: number, t: number): void {
    if (speed < 0.05) return;
    const loud = 0.3 + 1.4 * Math.min(1, speed / 5);
    this.click(t, loud * 0.6);
    // (Closer together than a click lasts, they are one.)
    this.click(t + Math.max(0.012, axle / speed), loud);
  }

  private click(t: number, loud: number): void {
    const { gain } = this.clickGain;
    gain.setTargetAtTime(loud, t, 0.0004);
    gain.setTargetAtTime(0, t + 0.0015, 0.005);
  }

  /** The motor's turns a second and the loudness of its note as they are now, for tests. */
  get hz(): number {
    return this.whine.frequency.value;
  }
  get loudness(): number {
    return this.whineGain.gain.value;
  }
}

/** Two seconds of even noise that every rubbing sound is cut from; the same every time. */
export function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  const random = rng(511);
  for (let i = 0; i < data.length; i++) data[i] = random() * 2 - 1;
  return buffer;
}
