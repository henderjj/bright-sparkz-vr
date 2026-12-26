import { settings } from '../settings.js';

interface Vec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** How loud the game's own sounds are at each setting. */
export const SOUND_LEVELS = { full: 1, quiet: 0.4, off: 0 } as const;
export type SoundLevel = keyof typeof SOUND_LEVELS;

/** The game's one sound output: every effect goes through `out`. Voice has its own (src/net/voice.ts). */
let ctx: AudioContext | null = null;
let out: GainNode | null = null;

/** The context and output, made on first use; null where there is no Web Audio. */
export function audioBus(): { ctx: AudioContext; out: GainNode } | null {
  if (!ctx) {
    if (typeof AudioContext === 'undefined') return null;
    ctx = new AudioContext({ latencyHint: 'interactive' });
    out = ctx.createGain();
    out.gain.value = SOUND_LEVELS[settings.sounds];
    out.connect(ctx.destination);
  }
  return { ctx, out: out! };
}

/** Start, or start again: browsers allow it only after a press. */
export function wakeAudio(): void {
  const bus = audioBus();
  if (bus?.ctx.state === 'suspended') void bus.ctx.resume().catch(() => {});
}

export function setSoundLevel(level: SoundLevel): void {
  if (ctx && out) out.gain.setTargetAtTime(SOUND_LEVELS[level], ctx.currentTime, 0.05);
}

/** Whether anything can be heard, so callers can skip the work. */
export function audible(): boolean {
  return ctx !== null && ctx.state === 'running' && settings.sounds !== 'off';
}

/** Where the player's ears are. Allocation free. */
export function moveListener(ear: Vec3Like, look: Vec3Like, up: Vec3Like): void {
  if (!ctx || ctx.state !== 'running') return;
  const l = ctx.listener;
  if (!l.positionX) return;
  const t = ctx.currentTime;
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

/** A panner on the bus, for one sound's place in the room. */
export function placed(bus: { ctx: AudioContext; out: GainNode }, near = 0.6): PannerNode {
  const panner = bus.ctx.createPanner();
  panner.panningModel = 'HRTF';
  panner.distanceModel = 'inverse';
  panner.refDistance = near;
  panner.connect(bus.out);
  return panner;
}

export function movePanner(panner: PannerNode, at: Vec3Like, t: number): void {
  panner.positionX.setTargetAtTime(at.x, t, 0.015);
  panner.positionY.setTargetAtTime(at.y, t, 0.015);
  panner.positionZ.setTargetAtTime(at.z, t, 0.015);
}
