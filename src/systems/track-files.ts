import {
  backupFileName,
  exportTracks,
  keepTracks,
  MAX_FILE,
  mergeTracks,
  readBackup,
  type SavedTrack,
  savedTracks,
  trackLink,
} from '../saved-tracks.js';
import { NO_ROOM } from './name-page.js';

/** Sharing and backing up saved tracks (docs/saved-tracks.md) through the browser. Each tells the player how it went with `say`. */
type Say = (words: string) => void;

/** The clipboard, or failing that this page's own address, which can be copied from the browser. */
export function copyLink(code: string, name: string, say: Say): void {
  const link = trackLink(code, name, location.href);
  const inAddress = () => {
    history.replaceState(null, '', link);
    say("The link is in the browser's address bar.");
  };
  if (!navigator.clipboard) inAddress();
  else navigator.clipboard.writeText(link).then(() => say('Link copied. Anyone who opens it gets this track.'), inAddress);
}

export function exportFile(tracks: readonly SavedTrack[], say: Say): void {
  if (tracks.length === 0) return;
  const url = URL.createObjectURL(new Blob([exportTracks(tracks)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = backupFileName(tracks, new Date());
  a.click();
  // The browser may not have begun reading it yet.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  say(`Exported to ${a.download}, in your downloads.`);
}

export function pickFiles(say: Say): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.multiple = true;
  input.addEventListener('change', () => void importFiles([...(input.files ?? [])], say));
  input.click();
}

/** Add the tracks in these backup files to the saved ones. */
export async function importFiles(files: readonly File[], say: Say): Promise<void> {
  const incoming: SavedTrack[] = [];
  let bad = 0;
  let strange = 0;
  for (const file of files) {
    const backup = file.size <= MAX_FILE ? readBackup(await file.text().catch(() => '')) : null;
    if (!backup) {
      strange++;
      continue;
    }
    incoming.push(...backup.tracks);
    bad += backup.bad;
  }
  const { list, added, had } = mergeTracks(savedTracks(), incoming);
  if (added > 0 && !keepTracks(list)) {
    say(NO_ROOM);
    return;
  }
  const tracks = (n: number) => `${n} track${n === 1 ? '' : 's'}`;
  const said: string[] = [];
  if (added > 0 || strange === 0) said.push(`Added ${tracks(added)}.`);
  if (had > 0) said.push(`You already had ${had}.`);
  if (bad > 0) said.push(`${tracks(bad)} couldn't be read.`);
  if (strange > 0) said.push(strange === 1 ? "That file isn't a Bright Sparkz backup." : `${strange} files aren't Bright Sparkz backups.`);
  say(said.join(' '));
}
