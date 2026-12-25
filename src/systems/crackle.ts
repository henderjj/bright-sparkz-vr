import { rng } from '../sim/random.js';

interface Vec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Loudest the crackle gets: quiet, as from a real toy at arm's length. */
const LOUDNESS = 0.35;

/**
 * The sparks' crackle: a loop of short electric snaps, louder as the car
 * sparks harder, placed where its pickups touch the rails. Only the panner's
 * output is heard: a dry copy beside an HRTF panner's would comb-filter
 * (the co-op skill's sound rules).
 */
export class Crackle {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private panner: PannerNode | null = null;
  /** How loud it was last asked to be, 0 to 1. */
  level = 0;

  /** Start, or start again: browsers allow it only after a press. */
  resume(): void {
    if (!this.ctx) this.build();
    if (this.ctx?.state === 'suspended') void this.ctx.resume().catch(() => {});
  }

  /** Set the loudness, the source and the listener. Allocation free. */
  update(level: number, at: Vec3Like, ear: Vec3Like, look: Vec3Like, up: Vec3Like): void {
    this.level = level;
    const { ctx, gain, panner } = this;
    if (!ctx || !gain || !panner || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    gain.gain.setTargetAtTime(level * LOUDNESS, t, 0.015);
    if (level < 0.01) return;
    panner.positionX.setTargetAtTime(at.x, t, 0.01);
    panner.positionY.setTargetAtTime(at.y, t, 0.01);
    panner.positionZ.setTargetAtTime(at.z, t, 0.01);
    const l = ctx.listener;
    if (!l.positionX) return;
    l.positionX.setTargetAtTime(ear.x, t, 0.02);
    l.positionY.setTargetAtTime(ear.y, t, 0.02);
    l.positionZ.setTargetAtTime(ear.z, t, 0.02);
    l.forwardX.setTargetAtTime(look.x, t, 0.02);
    l.forwardY.setTargetAtTime(look.y, t, 0.02);
    l.forwardZ.setTargetAtTime(look.z, t, 0.02);
    l.upX.setTargetAtTime(up.x, t, 0.02);
    l.upY.setTargetAtTime(up.y, t, 0.02);
    l.upZ.setTargetAtTime(up.z, t, 0.02);
  }

  dispose(): void {
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  private build(): void {
    if (typeof AudioContext === 'undefined') return;
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    // Two seconds of snaps: each a burst of noise dying away in a millisecond or two, at uneven times.
    const rate = ctx.sampleRate;
    const buffer = ctx.createBuffer(1, rate * 2, rate);
    const data = buffer.getChannelData(0);
    const random = rng(1932);
    for (let start = 0; start < data.length; start += Math.floor(rate * (0.002 + 0.022 * random() * random()))) {
      const loud = 0.15 + 0.85 * random() ** 3;
      const fade = rate * (0.0003 + 0.0016 * random());
      for (let i = 0; i < fade * 6 && start + i < data.length; i++) {
        data[start + i] += (random() * 2 - 1) * loud * Math.exp(-i / fade);
      }
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const bright = ctx.createBiquadFilter();
    bright.type = 'highpass';
    bright.frequency.value = 1200;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 0.6;
    source.connect(bright).connect(gain).connect(panner).connect(ctx.destination);
    source.start();
    this.ctx = ctx;
    this.gain = gain;
    this.panner = panner;
  }
}
