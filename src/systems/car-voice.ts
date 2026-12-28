import { rng } from '../sim/random.js';

/**
 * The sound of one slot car running (docs/sounds.md). A real one is mostly
 * rattle: measured from a home set, its motor hardly shows above the noise of
 * a light plastic car, its tyres, guide and braids chattering along hollow
 * plastic track. So the rattle leads here, with a low rumble under it, taps
 * over the joints, and the whine of the gears coming and going in it. All of it quickens and
 * brightens with speed.
 *
 * Works on any audio context, so a lap can be rendered to a file. Nothing is
 * made while it runs: every sound is a loop turned up and down.
 */

/** Wheel turns a second for each m/s: tyres 21.6 mm across. */
export const TURNS = 1 / (Math.PI * 0.0216);
/** Motor turns for each turn of the wheels, and the teeth on its pinion. */
export const GEARING = 27 / 9;
const PINION = 9;
/**
 * The whine: the pinion's teeth meeting the gear's, and its second and fourth
 * harmonics, which is what stands out of a recording. Each is a band of noise
 * so narrow that it sings: it swells, fades and wanders by itself, as loose
 * plastic gears do. (An oscillator, however it is shaken, holds its harmonics
 * in step, and sounds like a synthesiser.)
 */
const WHINE: readonly (readonly [harmonic: number, loud: number])[] = [
  [1, 0.45],
  [2, 0.9],
  [4, 1],
];
/** Width of each band, Hz, and the noise's gain that makes up for how little passes. */
const SING = 24;
const MAKE_UP = 20;

/**
 * The rattle's tone, as filters one after another: a dip near 1 kHz, a broad
 * hump round 2.4 kHz from the car's shell, a smaller one at 6.5 kHz from the
 * braids and guide, and little above 9 kHz.
 */
const RATTLE: readonly (readonly [type: BiquadFilterType, hz: number, q: number, gain: number])[] = [
  ['highpass', 180, 0.6, 0],
  ['peaking', 1000, 1.6, -2],
  ['peaking', 2400, 0.9, 5],
  ['peaking', 4600, 2, -4],
  ['peaking', 6500, 2, 3],
  ['lowpass', 7600, 0.6, 0],
];

/** What a car is doing, for its sound. */
export interface Running {
  /** m/s */
  speed: number;
  /** 0 to 1 */
  throttle: number;
  /** The tail's slide, radians. */
  slide: number;
}

/** The loops the voices share, made once. */
export interface VoiceLoops {
  /** Even noise. */
  hiss: AudioBuffer;
  /** A plastic car shaken along: rough noise and small knocks, at uneven times. */
  chatter: AudioBuffer;
}

/** Slides less than this are silent, and at this much more the scrub is loudest, radians. */
const SCRUB_FROM = 0.1;
const SCRUB_FULL = 0.35;
/** How quickly the sounds follow the car, s. */
const FOLLOW = 0.03;

export class CarVoice {
  /** Two filters one after the other for each harmonic. */
  private readonly teeth: BiquadFilterNode[] = [];
  private readonly whineGain: GainNode;
  private readonly chatters: readonly [AudioBufferSourceNode, AudioBufferSourceNode];
  private readonly rattleGain: GainNode;
  private readonly rattleTilt: BiquadFilterNode;
  private readonly rumbleGain: GainNode;
  private readonly scrubTone: BiquadFilterNode;
  private readonly scrubGain: GainNode;
  private readonly tapGain: GainNode;
  private quiet = true;

  /** `cents` puts one car a little out of tune with the next, so two are heard as two. */
  constructor(ctx: BaseAudioContext, loops: VoiceLoops, out: AudioNode, cents = 0) {
    const gain = (value = 0) => {
      const g = ctx.createGain();
      g.gain.value = value;
      return g;
    };
    const filter = (type: BiquadFilterType, hz: number, q: number, db = 0) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = hz;
      f.Q.value = q;
      f.gain.value = db;
      return f;
    };
    const loop = (buffer: AudioBuffer, from: number, rate = 1) => {
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.loop = true;
      s.playbackRate.value = rate;
      s.start(0, from);
      return s;
    };
    const chain = (...nodes: readonly AudioNode[]) => nodes.reduce((a, b) => a.connect(b));
    const shell = gain(1);
    chain(shell, ...RATTLE.map((f) => filter(...f)), out);

    // The rattle: two readings of the same chatter at different speeds, so it never seems to repeat.
    const offset = (cents % 7) * 0.31;
    this.chatters = [loop(loops.chatter, offset), loop(loops.chatter, offset + 1.9)];
    this.rattleTilt = filter('highshelf', 1500, 1, -8);
    this.rattleGain = gain();
    for (const c of this.chatters) c.connect(this.rattleTilt);
    chain(this.rattleTilt, this.rattleGain, shell);

    // The track booming under it: the same shaking, heard through a hollow board.
    this.rumbleGain = gain();
    chain(this.chatters[0], filter('lowpass', 150, 0.9), filter('peaking', 92, 1.6, 7), filter('highpass', 55, 0.7), this.rumbleGain, out);
    const body = gain(0.26);
    chain(this.chatters[1], filter('lowpass', 520, 0.5), body, this.rumbleGain);

    // The gears' whine.
    this.whineGain = gain();
    this.whineGain.connect(out);
    const wander = gain(90);
    chain(loop(loops.hiss, 1.3, 0.002), filter('lowpass', 9, 0.5), wander);
    WHINE.forEach(([, loud], i) => {
      const first = filter('bandpass', 100, 10);
      const second = filter('bandpass', 100, 10);
      chain(loop(loops.hiss, 0.23 + 0.61 * i + offset / 7), first, second, gain(loud * MAKE_UP), this.whineGain);
      for (const f of [first, second]) {
        f.detune.value = cents;
        wander.connect(f.detune);
        this.teeth.push(f);
      }
    });

    // Rubber scrubbing sideways.
    this.scrubTone = filter('bandpass', 1300, 3.5);
    this.scrubGain = gain();
    chain(loop(loops.hiss, 1.1), this.scrubTone, this.scrubGain, shell);
    // Taps over the joints.
    this.tapGain = gain();
    chain(loop(loops.hiss, 1.5), this.tapGain, shell);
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
    const fast = Math.min(1, speed / 5);
    // A stalled motor under power still hums.
    const mesh = Math.max(40, speed * TURNS * GEARING * PINION + 50 * throttle);
    for (let i = 0; i < this.teeth.length; i++) {
      const hz = mesh * WHINE[i >> 1][0];
      set(this.teeth[i].frequency, hz);
      set(this.teeth[i].Q, hz / SING);
    }
    set(this.whineGain.gain, silent ? 0 : 0.01 + (0.05 + 0.08 * throttle) * fast);
    // The faster, the quicker the knocks and the brighter the rattle.
    const rate = 0.55 + 0.75 * fast;
    set(this.chatters[0].playbackRate, rate);
    set(this.chatters[1].playbackRate, rate * 1.13);
    set(this.rattleTilt.gain, -9 + 11 * fast);
    set(this.rattleGain.gain, (0.75 + 0.25 * throttle) * fast ** 1.1);
    set(this.rumbleGain.gain, 3 * fast ** 0.8);
    const scrub = Math.min(1, Math.max(0, ((car ? Math.abs(car.slide) : 0) - SCRUB_FROM) / SCRUB_FULL));
    set(this.scrubTone.frequency, 1000 + 700 * scrub);
    set(this.scrubGain.gain, silent ? 0 : 0.6 * Math.sqrt(scrub) * Math.min(1, speed / 2));
  }

  /**
   * The guide crosses the joint into section `run` at `t`, and the back
   * wheels, `axle` m behind it, just after. Some joints fit better than
   * others, and are the same every lap.
   */
  joint(run: number, speed: number, axle: number, t: number): void {
    if (speed < 0.05) return;
    const step = (run * 0.618) % 1;
    const loud = (0.1 + 0.9 * Math.min(1, speed / 5)) * (0.2 + 0.8 * step * step * step);
    this.tap(t, loud * 0.7);
    // (Closer together than a tap lasts, they are one.)
    this.tap(t + Math.max(0.018, axle / speed), loud);
  }

  private tap(t: number, loud: number): void {
    const { gain } = this.tapGain;
    gain.setTargetAtTime(loud, t, 0.0006);
    gain.setTargetAtTime(0, t + 0.0025, 0.0075);
  }

  /** The whine's pitch and the loudness of the rattle as they are now, for tests. */
  get hz(): number {
    return this.teeth[0].frequency.value;
  }
  get loudness(): number {
    return this.rattleGain.gain.value;
  }
}

/** How many small knocks a second the chatter has, and how long they ring, s. */
const KNOCKS = 130;

/** The loops every car's voice is made from; the same every time. */
export function voiceLoops(ctx: BaseAudioContext): VoiceLoops {
  const rate = ctx.sampleRate;
  const hiss = ctx.createBuffer(1, rate * 2, rate);
  const even = hiss.getChannelData(0);
  const random = rng(511);
  for (let i = 0; i < even.length; i++) even[i] = random() * 2 - 1;

  const chatter = ctx.createBuffer(1, rate * 4, rate);
  const data = chatter.getChannelData(0);
  // Noise that swells and fades unevenly, eight to thirty times a second...
  let from = 0.6;
  let to = 0.6;
  let at = 0;
  let span = 1;
  for (let i = 0; i < data.length; i++) {
    if (at >= span) {
      from = to;
      to = 0.45 + 0.55 * random();
      at = 0;
      span = rate * (0.006 + 0.04 * random());
    }
    data[i] = (random() * 2 - 1) * 0.3 * (from + ((to - from) * at++) / span);
  }
  // ...and knocks in it, most of them small.
  for (let k = 0; k < KNOCKS * 4; k++) {
    const start = Math.floor(random() * data.length);
    const loud = 0.05 + 0.4 * random() ** 4;
    const fade = rate * (0.0015 + 0.004 * random());
    for (let i = 0; i < fade * 5; i++) data[(start + i) % data.length] += (random() * 2 - 1) * loud * Math.exp(-i / fade);
  }
  return { hiss, chatter };
}
