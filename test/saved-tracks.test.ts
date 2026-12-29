import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  aboutTrack,
  backupFileName,
  cleanName,
  draftCode,
  exportTracks,
  findTrack,
  freeName,
  keepDraft,
  keepTracks,
  MAX_NAME,
  mergeTracks,
  readBackup,
  type SavedTrack,
  savedTracks,
  trackLink,
  trackWithCode,
  typeName,
  withTrack,
} from '../src/saved-tracks.js';
import { mergeSettings, parseSettings } from '../src/settings.js';
import { encodeLayout } from '../src/sim/layout.js';
import { pictureOf } from '../src/sim/track-picture.js';
import { layReady, READY_TRACKS } from '../src/sim/tracks.js';

const CODES = READY_TRACKS.map((_, i) => encodeLayout(layReady(i)));
const track = (name: string, i = 0): SavedTrack => ({ name, code: CODES[i], saved: 5 });

function storage(limit = Infinity) {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > limit) throw new Error('full');
      kept.set(key, value);
    },
    removeItem: (key: string) => void kept.delete(key),
  };
}

describe('saved tracks', () => {
  beforeEach(() => vi.stubGlobal('localStorage', storage()));

  it('keeps the track half built, though it can not be raced', () => {
    expect(draftCode()).toBe('');
    const half = encodeLayout(layReady(0).slice(0, 5));
    keepDraft(half);
    expect(draftCode()).toBe(half);
    // It isn't one of the saved tracks.
    expect(savedTracks()).toEqual([]);
    // An empty table is nothing to come back to.
    keepDraft(encodeLayout([]));
    expect(draftCode()).toBe('');
    keepDraft('nonsense!');
    expect(draftCode()).toBe('');
    keepDraft(half);
    keepDraft('');
    expect(draftCode()).toBe('');
  });

  it('knows a layout that is saved already, under any name', () => {
    expect(trackWithCode([track('Monza', 1)], CODES[1])?.name).toBe('Monza');
    expect(trackWithCode([track('Monza', 1)], CODES[2])).toBeUndefined();
  });

  it('keeps any number, in order of name', () => {
    let list: SavedTrack[] = [];
    for (let i = 300; i > 0; i--) list = withTrack(list, track(`Track ${i}`, i % 6));
    expect(keepTracks(list)).toBe(true);
    const back = savedTracks();
    expect(back).toHaveLength(300);
    expect(back.slice(0, 3).map((t) => t.name)).toEqual(['Track 1', 'Track 2', 'Track 3']);
    expect(back[299].name).toBe('Track 300');
  });

  it('brings over the four numbered places of the first release', () => {
    localStorage.setItem('bright-sparkz.tracks', JSON.stringify([CODES[1], null, CODES[2], null]));
    expect(savedTracks().map((t) => [t.name, t.code])).toEqual([
      ['Track 1', CODES[1]],
      ['Track 3', CODES[2]],
    ]);
    keepTracks([]);
    expect(savedTracks()).toEqual([]);
  });

  it('says so when the browser is full, and loses nothing', () => {
    vi.stubGlobal('localStorage', storage(600));
    expect(keepTracks([track('One')])).toBe(true);
    expect(keepTracks(CODES.map((_, i) => track(`T${i}`, i)))).toBe(false);
    expect(savedTracks().map((t) => t.name)).toEqual(['One']);
  });

  it('takes the place of a track of the same name, whatever its capitals', () => {
    const list = withTrack([track('Monza'), track('Spa')], track('monza', 3));
    expect(list.map((t) => t.name)).toEqual(['monza', 'Spa']);
    expect(findTrack(list, 'MONZA')?.code).toBe(CODES[3]);
    expect(freeName(list, 'Monza')).toBe('Monza 2');
    expect(freeName([track('a'.repeat(MAX_NAME))], 'a'.repeat(MAX_NAME))).toHaveLength(MAX_NAME);
  });

  it('tidies names', () => {
    expect(cleanName('  My\n  track \u{1F3CE} ')).toBe('My track');
    expect(cleanName('Cafe\u0301 \u00c9t\u00e9')).toBe('Caf\u00e9 \u00c9t\u00e9');
    expect(cleanName('x'.repeat(99))).toHaveLength(MAX_NAME);
    expect(['T', 'O', 'space', 'space', 'B', 'E', 'del'].reduce(typeName, '')).toBe('To B');
    expect(typeName('x'.repeat(MAX_NAME), 'A')).toHaveLength(MAX_NAME);
  });
});

describe('backups', () => {
  it('come back as they went out', () => {
    const list = CODES.map((_, i) => track(READY_TRACKS[i].name, i));
    expect(readBackup(exportTracks(list))).toEqual({ tracks: list, bad: 0 });
  });

  it('refuse other files, and count tracks they cannot read', () => {
    expect(readBackup('hello')).toBeNull();
    expect(readBackup('null')).toBeNull();
    expect(readBackup('{"tracks":[]}')).toBeNull();
    const text = JSON.stringify({ kind: 'tracks', tracks: [track('Good'), { name: 'Bad', code: 'nope' }, null, 7] });
    expect(readBackup(text)).toEqual({ tracks: [track('Good')], bad: 3 });
  });

  it('add to what is there without replacing or doubling anything', () => {
    const mine = [track('Monza', 0), track('Spa', 1)];
    const theirs = [track('Monza', 2), track('Spa', 1), track('Imola', 3)];
    const once = mergeTracks(mine, theirs);
    expect(once).toMatchObject({ added: 2, had: 1 });
    expect(once.list.map((t) => [t.name, t.code])).toEqual([
      ['Imola', CODES[3]],
      ['Monza', CODES[0]],
      ['Monza 2', CODES[2]],
      ['Spa', CODES[1]],
    ]);
    expect(mergeTracks(once.list, theirs)).toMatchObject({ added: 0, had: 3 });
  });

  it('have a file name that says what is in them', () => {
    const day = new Date(2026, 0, 5);
    expect(backupFileName([track("John's Loop!")], day)).toBe('bright-sparkz-john-s-loop-2026-01-05.json');
    expect(backupFileName([track('A'), track('B')], day)).toBe('bright-sparkz-tracks-2026-01-05.json');
  });
});

describe('a link to a track', () => {
  it('carries its name, and never the name of the track saved before', () => {
    const link = new URL(trackLink(CODES[1], 'Tom & Jo', 'https://x.test/game/?room=ABCD#a'));
    expect(link.searchParams.has('room')).toBe(false);
    const saved = 'track=old&title=Old';
    expect(parseSettings(mergeSettings(saved, link.search))).toMatchObject({ track: CODES[1], title: 'Tom & Jo' });
    expect(parseSettings(mergeSettings(saved, '?track=2')).title).toBe('');
    expect(parseSettings(mergeSettings(saved, '')).title).toBe('Old');
  });
});

describe('the picture of a track', () => {
  it('draws every road of every ready-made track, higher ones last', () => {
    for (let i = 0; i < READY_TRACKS.length; i++) {
      const sections = layReady(i);
      const picture = pictureOf(sections);
      const second = sections.filter((s) => s.kind === 'cross').length;
      expect(picture.roads).toHaveLength(sections.length + second);
      expect(picture.start).not.toBeNull();
      const heights = picture.roads.map((r) => r.height);
      expect(heights).toEqual([...heights].sort((a, b) => a - b));
      expect(picture.maxX - picture.minX).toBeLessThan(3.2);
      expect(picture.maxZ - picture.minZ).toBeLessThan(1.6);
    }
  });

  it('has slots that meet from one section to the next', () => {
    const { roads } = pictureOf(layReady(2));
    const ends = roads.flatMap((r) => r.slots.slice(0, 2).flatMap((s) => [s[0], s[s.length - 1]]));
    for (const [x, z] of ends) {
      const near = ends.filter(([a, b]) => Math.hypot(a - x, b - z) < 0.012);
      expect(near.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('sums a track up', () => {
    expect(aboutTrack(CODES[1])).toMatch(/^\d+\.\d m a lap, \d+ sections, 3 lane changers$/);
    expect(aboutTrack('nope')).toBe('');
  });
});
