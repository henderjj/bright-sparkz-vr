import { chainsOf, decodeLayout, encodeLayout } from './sim/layout.js';
import { trackOf } from './sim/tracks.js';

/**
 * The player's own tracks (docs/saved-tracks.md): any number of them, each
 * with a name of its own, kept in this browser and moved in and out as files.
 */

export interface SavedTrack {
  name: string;
  /** The layout's share code (src/sim/layout.ts). */
  code: string;
  /** When it was saved, ms since 1970. */
  saved: number;
}

const KEY = 'bright-sparkz.library';
/** Where the first release kept four tracks without names. Read once, and left alone. */
const OLD_KEY = 'bright-sparkz.tracks';
/** The track being built, or left half built. */
const DRAFT_KEY = 'bright-sparkz.draft';
export const MAX_NAME = 24;
/** The biggest backup read, bytes: far more than a browser can keep. */
export const MAX_FILE = 10_000_000;

/** A name as it is kept: one line, no longer than MAX_NAME, only characters the menu's font can draw. */
export function cleanName(name: string): string {
  return name
    .normalize('NFC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^\x20-\x7e\u00a1-\u00ac\u00ae-\u00ff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME)
    .trim();
}

/** Two names a player would call the same. */
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function findTrack(list: readonly SavedTrack[], name: string): SavedTrack | undefined {
  return list.find((t) => same(t.name, name));
}

/** `name`, or with a number after it if that is taken. */
export function freeName(list: readonly SavedTrack[], name: string): string {
  if (!findTrack(list, name)) return name;
  for (let n = 2; ; n++) {
    const end = ` ${n}`;
    const tried = name.slice(0, MAX_NAME - end.length).trim() + end;
    if (!findTrack(list, tried)) return tried;
  }
}

/** The list with `track` in it, in place of any of the same name; in order of name. */
export function withTrack(list: readonly SavedTrack[], track: SavedTrack): SavedTrack[] {
  return [...list.filter((t) => !same(t.name, track.name)), track].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  );
}

/** The share code tidied to the one spelling the game writes, or null when it isn't a track that can be raced. */
function raceable(code: unknown): string | null {
  if (typeof code !== 'string') return null;
  const sections = decodeLayout(code);
  return sections && trackOf(sections) ? encodeLayout(sections) : null;
}

/** What a list from storage or a file holds that can be used, and how many entries could not. */
function readList(entries: readonly unknown[]): { tracks: SavedTrack[]; bad: number } {
  const tracks: SavedTrack[] = [];
  let bad = 0;
  for (const entry of entries) {
    const e = (entry ?? {}) as Partial<Record<keyof SavedTrack, unknown>>;
    const code = raceable(e.code);
    if (!code) {
      bad++;
      continue;
    }
    const name = (typeof e.name === 'string' && cleanName(e.name)) || 'Track';
    tracks.push({ name, code, saved: typeof e.saved === 'number' && Number.isFinite(e.saved) ? e.saved : 0 });
  }
  return { tracks, bad };
}

/** A backup file's text: every track given, with its name. */
export function exportTracks(tracks: readonly SavedTrack[]): string {
  return `${JSON.stringify({ game: 'Bright Sparkz', kind: 'tracks', version: 1, tracks }, null, 2)}\n`;
}

/** What a backup file holds, or null when it isn't one. */
export function readBackup(text: string): { tracks: SavedTrack[]; bad: number } | null {
  let file: { kind?: unknown; tracks?: unknown } | null;
  try {
    file = JSON.parse(text) as typeof file;
  } catch {
    return null;
  }
  return file?.kind === 'tracks' && Array.isArray(file.tracks) ? readList(file.tracks as unknown[]) : null;
}

/**
 * The list with a backup's tracks added. Nothing already there is lost: a
 * track that is there under the same name is left out, and a different one
 * whose name is taken gets a number after it.
 */
export function mergeTracks(
  list: readonly SavedTrack[],
  incoming: readonly SavedTrack[],
): { list: SavedTrack[]; added: number; had: number } {
  let out = [...list];
  let added = 0;
  for (const track of incoming) {
    if (out.some((t) => t.code === track.code && isCopyName(t.name, track.name))) continue;
    out = withTrack(out, { ...track, name: freeName(out, track.name) });
    added++;
  }
  return { list: out, added, had: incoming.length - added };
}

/** Whether `name` is `original`, or `original` with the number an import gave it. */
function isCopyName(name: string, original: string): boolean {
  if (same(name, original)) return true;
  const end = / \d+$/.exec(name)?.[0];
  return end !== undefined && same(name, original.slice(0, MAX_NAME - end.length).trim() + end);
}

/** The name as typing `key` leaves it: a character, 'space' or 'del'. The panel's letters come out small after the first of a word. */
export function typeName(name: string, key: string): string {
  if (key === 'del') return name.slice(0, -1);
  if (name.length >= MAX_NAME) return name;
  if (key === 'space') return name === '' || name.endsWith(' ') ? name : `${name} `;
  return name + (/[a-z]$/i.test(name) ? key.toLowerCase() : key);
}

/** A file name for a backup: of one track, or of them all. */
export function backupFileName(tracks: readonly SavedTrack[], now: Date): string {
  const slug =
    tracks.length === 1
      ? tracks[0].name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'track'
      : 'tracks';
  const two = (n: number) => String(n).padStart(2, '0');
  return `bright-sparkz-${slug}-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.json`;
}

/** How a layout is summed up beside its picture. */
export function aboutTrack(code: string): string {
  const sections = decodeLayout(code);
  const track = sections && trackOf(sections);
  if (!track) return '';
  const changers = chainsOf(sections)[0].runs.filter((r) => r.kind === 'change' || r.kind === 'changeCurve').length;
  const extra = changers ? `, ${changers} lane changer${changers > 1 ? 's' : ''}` : '';
  return `${track.lap.toFixed(1)} m a lap, ${sections.length} sections${extra}`;
}

/** A saved track with this very layout, under any name. */
export function trackWithCode(list: readonly SavedTrack[], code: string): SavedTrack | undefined {
  return list.find((t) => t.code === code);
}

/** A link that opens the game with this track on the table, under its name. */
export function trackLink(code: string, name: string, here: string): string {
  const url = new URL(here);
  url.search = '';
  url.hash = '';
  url.searchParams.set('track', code);
  if (name) url.searchParams.set('title', name);
  return url.toString();
}

// --- This browser's storage -------------------------------------------------

/** Every track kept in this browser, in order of name. */
export function savedTracks(): SavedTrack[] {
  try {
    const text = localStorage.getItem(KEY);
    if (text !== null) {
      const list = JSON.parse(text) as unknown;
      return Array.isArray(list) ? readList(list as unknown[]).tracks : [];
    }
    const old = JSON.parse(localStorage.getItem(OLD_KEY) ?? '[]') as unknown;
    if (!Array.isArray(old)) return [];
    return readList((old as unknown[]).map((code, i) => ({ name: `Track ${i + 1}`, code }))).tracks;
  } catch {
    // Nothing readable: nothing saved.
    return [];
  }
}

/** The share code of the track left half built in this browser, or ''. It may well not be one that can be raced. */
export function draftCode(): string {
  try {
    const code = localStorage.getItem(DRAFT_KEY) ?? '';
    return (decodeLayout(code)?.length ?? 0) > 0 ? code : '';
  } catch {
    return '';
  }
}

/** Keep this layout as the track half built, in place of any other; '' forgets it. */
export function keepDraft(code: string): void {
  try {
    if (code) localStorage.setItem(DRAFT_KEY, code);
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Full, or private browsing: it lasts as long as the page.
  }
}

/** Keep this list instead. Returns false, with what was kept unchanged, if the browser won't (full, or private browsing). */
export function keepTracks(list: readonly SavedTrack[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
