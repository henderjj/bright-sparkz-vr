import type { Vector3 } from '@iwsdk/core';
import { rng } from '../sim/random.js';
import { audible, audioBus, movePanner, placed } from './audio-bus.js';

/** Loudest the crackle gets: quiet, as from a real toy at arm's length. */
const LOUDNESS = 0.35;

/**
 * The sparks' crackle: a loop of short electric snaps, louder as the car
 * sparks harder, placed where its pickups touch the rails. Only the panner's
 * output is heard: a dry copy beside an HRTF panner's would comb-filter
 * (the feature skill's sound rules).
 */
export class Crackle {
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  private panner: PannerNode | null = null;
  /** How loud it was last asked to be, 0 to 1. */
  level = 0;

  /** Set the loudness and the source. Allocation free. */
  update(level: number, at: Vector3): void {
    if (!this.ctx && audible()) this.build();
    this.level = level;
    const { ctx, gain, panner } = this;
    if (!ctx || !gain || !panner || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    gain.gain.setTargetAtTime(level * LOUDNESS, t, 0.015);
    if (level < 0.01) return;
    movePanner(panner, at, t);
  }

  dispose(): void {
    this.source?.stop();
    this.panner?.disconnect();
    this.ctx = null;
  }

  private build(): void {
    const bus = audioBus();
    if (!bus) return;
    const { ctx } = bus;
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
    const panner = placed(bus);
    source.connect(bright).connect(gain).connect(panner);
    source.start();
    this.source = source;
    this.ctx = ctx;
    this.gain = gain;
    this.panner = panner;
  }
}
