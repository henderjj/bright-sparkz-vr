import { chainsOf, layChain, type Section } from './layout.js';
import { Track } from './track.js';

/** The ready-made tracks (docs/track-sections.md), each a list of sections laid end to end from the start gantry. */
export interface ReadyTrack {
  name: string;
  about: string;
  words: readonly string[];
  /** The way the start section points, sixteenths of a turn: 12 runs to the right of a player at the near side. */
  dir: number;
}

const times = (n: number, ...words: string[]): string[] => Array.from({ length: n }, () => words).flat();

export const READY_TRACKS: readonly ReadyTrack[] = [
  {
    name: 'Oval',
    about: 'Two bends and two straights. Learn the car here.',
    dir: 12,
    words: ['start', ...times(2, 'straight'), ...times(4, 'r2:L'), ...times(5, 'straight'), ...times(4, 'r2:L'), ...times(2, 'straight')],
  },
  {
    name: 'Speed Bowl',
    about: 'A steep 30° banked end, and lane changers to pass at.',
    dir: 12,
    words: [
      'start',
      'change',
      'straight',
      ...times(4, 'r3:LB'),
      ...times(2, 'straight'),
      'change',
      ...times(2, 'straight'),
      'r3:L',
      'changeCurve:L',
      ...times(2, 'r3:L'),
      ...times(2, 'straight'),
    ],
  },
  {
    name: 'Peanut',
    about: 'Classic style: every car changes lane at the swap, and only one fits through the squeeze.',
    dir: 12,
    words: [
      'start',
      'r1:L',
      'r1:R',
      'r1:R',
      'r1:L',
      'swap',
      ...times(4, 'r2:L'),
      'straight',
      'squeeze',
      'r1:L',
      'r1:R',
      'r1:R',
      'r1:L',
      ...times(2, 'straight'),
      ...times(4, 'r2:L'),
      ...times(2, 'straight'),
    ],
  },
  {
    name: 'Crossroads',
    about: 'A figure of eight on the flat. Mind the crossing.',
    dir: 12,
    words: [
      'start',
      'r3:R',
      ...times(2, 'half'),
      'cross',
      'straight',
      'r3:L',
      ...times(2, 'r2:L'),
      ...times(2, 'half'),
      ...times(2, 'r2:L'),
      'r3:L',
      'straight',
      'across',
      'straight',
      'r3:R',
      ...times(2, 'straight'),
      ...times(2, 'r2:R'),
      ...times(2, 'half'),
      ...times(2, 'r2:R'),
      'straight',
    ],
  },
  {
    name: 'Grand Tour',
    about: 'A long sweeper, then three hairpins.',
    dir: 12,
    words: [
      'start',
      'change',
      ...times(2, 'straight'),
      ...times(8, 'r4:L'),
      ...times(2, 'straight'),
      'change',
      ...times(2, 'straight'),
      ...times(4, 'r1:L'),
      ...times(2, 'straight'),
      ...times(4, 'r1:R'),
      ...times(2, 'straight'),
      ...times(2, 'r1:L'),
      'quarter',
      ...times(2, 'r1:L'),
      'straight',
    ],
  },
  {
    name: 'Flyover',
    about: 'Up, over the bridge and round a banked end.',
    dir: 11,
    words: [
      'start',
      'ramp:U',
      'r2:Lb',
      'r2:Lb',
      'r3:Lb',
      'r2:Lb',
      'r2:Lb',
      ...times(2, 'ramp:U'),
      ...times(2, 'straight'),
      ...times(2, 'ramp:D'),
      'r2:R',
      'r2:R',
      'r3:R',
      'r2:R',
      'r2:R',
      'ramp:D',
      ...times(3, 'straight'),
    ],
  },
];

export function layReady(index: number): Section[] {
  const ready = READY_TRACKS[index] ?? READY_TRACKS[0];
  return layChain(ready.words, ready.dir);
}

/** The loop through a layout's start gantry, ready to drive, or null when it isn't one. */
export function trackOf(sections: readonly Section[]): Track | null {
  const chain = chainsOf(sections)[0];
  if (!chain?.closed || chain.runs[0]?.kind !== 'start') return null;
  return new Track(chain.runs, true);
}

/** A ready-made track, ready to drive. */
export function readyTrack(index: number): Track {
  const track = trackOf(layReady(index));
  if (!track) throw new Error(`ready-made track ${index} is not a loop`);
  return track;
}
