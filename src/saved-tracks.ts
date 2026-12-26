/** The player's own tracks, kept in this browser as share codes in numbered places. */

export const SAVE_SLOTS = 4;
const KEY = 'bright-sparkz.tracks';

/** The code saved in each place, or null. */
export function savedTracks(): (string | null)[] {
  let list: unknown = null;
  try {
    list = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    // Nothing readable: nothing saved.
  }
  const codes = Array.isArray(list) ? (list as unknown[]) : [];
  return Array.from({ length: SAVE_SLOTS }, (_, i) => (typeof codes[i] === 'string' ? codes[i] : null));
}

/** Keep `code` in place `slot`. Returns false if the browser won't keep anything (private browsing). */
export function saveTrack(slot: number, code: string): boolean {
  const all = savedTracks();
  all[slot] = code;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

/** A link that opens the game with this track on the table. */
export function trackLink(code: string, here: string): string {
  const url = new URL(here);
  url.search = '';
  url.hash = '';
  url.searchParams.set('track', code);
  return url.toString();
}
