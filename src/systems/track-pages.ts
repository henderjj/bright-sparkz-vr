import { CanvasTexture, SRGBColorSpace } from '@iwsdk/core';
import {
  aboutTrack,
  backupFileName,
  cleanName,
  exportTracks,
  findTrack,
  freeName,
  keepTracks,
  MAX_FILE,
  MAX_NAME,
  mergeTracks,
  readBackup,
  type SavedTrack,
  savedTracks,
  trackLink,
  typeName,
  withTrack,
} from '../saved-tracks.js';
import { decodeLayout } from '../sim/layout.js';
import { READY_TRACKS } from '../sim/tracks.js';
import { drawTrackPicture } from '../track-picture.js';
import type { PanelUi } from './panel-ui.js';
import { chooseCode, course, nameCourse } from './track-system.js';

/** Tracks shown at once in the library, and how many share a row. */
const CARDS = 6;
const ACROSS = 3;
/** The ring round the track that is on the table, and round the others. */
const CARD_ON = '#e8a33d';
const CARD_OFF = 'rgba(128, 128, 128, 0.35)';
const TYPED = '1234567890QWERTYUIOPASDFGHJKLZXCVBNM'.split('');
const NO_ROOM = "This browser has no room for it, or isn't allowed to keep anything.";
const FILES_IN_VR = 'To export or import backup files, exit VR and open this menu on the page.';

type View = 'table' | 'library' | 'saved' | 'name';
const PAGES: Record<View, string> = { table: 'page-track', library: 'page-library', saved: 'page-saved', name: 'page-name' };

/** A picture in the menu: its canvas is made when first shown and drawn on again for each track. */
class Picture {
  private texture: CanvasTexture<HTMLCanvasElement> | null = null;
  private code = '';

  constructor(
    private readonly ui: PanelUi,
    private readonly id: string,
    private readonly width: number,
    private readonly height: number,
  ) {}

  show(code: string): void {
    if (code === this.code) return;
    this.code = code;
    let { texture } = this;
    if (!texture) {
      const canvas = document.createElement('canvas');
      canvas.width = this.width;
      canvas.height = this.height;
      texture = this.texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 4;
      // The panel sets how the picture lies in its frame.
      texture.matrixAutoUpdate = false;
      this.ui.asset.getElementById(this.id)?.setProperties({ src: texture, keepAspectRatio: false } as never);
    }
    const ctx = texture.image.getContext('2d');
    if (ctx) drawTrackPicture(ctx, decodeLayout(code) ?? [], this.width, this.height);
    texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture?.dispose();
  }
}

/** What the name being typed is for: the track on the table, or a saved one's new name. */
type Naming = { code: string; was: null } | { code: string; was: string };

/**
 * The menu's Track pages (docs/saved-tracks.md): the track on the table,
 * the player's saved tracks as a page of pictures, one saved track with what
 * can be done with it, and a keyboard for its name. The game menu shows them
 * while nothing is being built.
 */
export class TrackPages {
  private view: View = 'table';
  private page = 0;
  /** The saved track being looked at, by name. */
  private looking = '';
  private naming: Naming = { code: '', was: null };
  private typed = '';
  /** The name was only a suggestion: the first letter typed replaces it. */
  private suggested = false;
  private deleting = false;
  private note = '';
  private shown = false;
  private inVr = false;
  private readonly table: Picture;
  private readonly big: Picture;
  private readonly cards: Picture[];

  constructor(
    private readonly ui: PanelUi,
    private readonly rerender: () => void,
    cleanups: (() => void)[],
  ) {
    this.table = new Picture(ui, 'track-picture', 384, 216);
    this.big = new Picture(ui, 'saved-picture', 952, 536);
    this.cards = Array.from({ length: CARDS }, (_, i) => new Picture(ui, `lib-${i}-picture`, 282, 158));

    ui.on('track-save', () => this.nameTable());
    ui.on('track-link', () => this.copyLink(course.code, course.ready >= 0 ? course.name : course.title));
    ui.on('lib-open', () => {
      const list = savedTracks();
      const at = list.findIndex((t) => t.name === course.title);
      this.page = Math.max(0, Math.floor(at / CARDS));
      this.go('library');
    });
    ui.on('lib-back', () => this.go('table'));
    ui.on('lib-previous', () => this.turn(-1));
    ui.on('lib-next', () => this.turn(1));
    for (let i = 0; i < CARDS; i++) {
      ui.on(`lib-${i}`, () => {
        const track = savedTracks()[this.page * CARDS + i];
        if (!track) return;
        this.looking = track.name;
        this.go('saved');
      });
    }
    ui.on('lib-export', () => this.exportFile(savedTracks()));
    ui.on('lib-import', () => this.pickFiles());

    ui.on('saved-back', () => this.go('library'));
    ui.on('saved-race', () => this.withLooking((t) => chooseCode(t.code, t.name)));
    ui.on('saved-link', () => this.withLooking((t) => this.copyLink(t.code, t.name)));
    ui.on('saved-export', () => this.withLooking((t) => this.exportFile([t])));
    ui.on('saved-rename', () =>
      this.withLooking((t) => {
        this.naming = { code: t.code, was: t.name };
        this.typed = t.name;
        this.suggested = false;
        this.go('name');
      }),
    );
    ui.on('saved-delete', () => this.withLooking((t) => this.remove(t)));

    for (const key of TYPED) ui.on(`type-${key.toLowerCase()}`, () => this.type(key));
    ui.on('type-dash', () => this.type('-'));
    ui.on('type-quote', () => this.type("'"));
    ui.on('type-space', () => this.type('space'));
    ui.on('type-del', () => this.type('del'));
    ui.on('type-clear', () => this.setTyped(''));
    ui.on('name-save', () => this.save());
    ui.on('name-cancel', () => this.go(this.naming.was === null ? 'table' : 'saved'));

    // Typing on a keyboard, ahead of the game's own keys (M, P, B, V and the rest).
    const onKey = (event: KeyboardEvent) => {
      if (!this.shown || this.view !== 'name' || event.ctrlKey || event.metaKey || event.altKey) return;
      if ((event.target as Element | null)?.closest?.('input, textarea, select')) return;
      if (event.key === 'Backspace') this.type('del');
      else if (event.key === 'Enter') this.save();
      else if (event.key === 'Escape') this.go(this.naming.was === null ? 'table' : 'saved');
      else if (event.key === ' ') this.type('space');
      else if (event.key.length === 1) {
        if (this.suggested) this.setTyped('');
        if (this.typed.length < MAX_NAME) this.setTyped(this.typed + event.key);
      } else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, { capture: true });
    const onCourse = () => {
      this.note = '';
      this.rerender();
    };
    course.changed.add(onCourse);
    course.renamed.add(this.rerender);
    cleanups.push(
      () => window.removeEventListener('keydown', onKey, { capture: true }),
      () => course.changed.delete(onCourse),
      () => course.renamed.delete(this.rerender),
      () => [this.table, this.big, ...this.cards].forEach((p) => p.dispose()),
    );
  }

  /** Back to the track on the table, for the next time the menu opens. */
  reset(): void {
    this.view = 'table';
    this.note = '';
    this.deleting = false;
  }

  /** Fill in the page in view; `shown` false hides them all. */
  render(shown: boolean, inVr: boolean): void {
    const { ui } = this;
    this.shown = shown;
    this.inVr = inVr;
    for (const view of Object.keys(PAGES) as View[]) ui.show(PAGES[view], shown && view === this.view);
    if (!shown) return;
    if (this.view === 'table') this.renderTable();
    else if (this.view === 'library') this.renderLibrary();
    else if (this.view === 'saved') this.renderSaved();
    else this.renderName();
  }

  private renderTable(): void {
    const { ui } = this;
    this.table.show(course.code);
    ui.setText('track-name', course.name);
    ui.setText('track-size', aboutTrack(course.code));
    const kept = findTrack(savedTracks(), course.title)?.code === course.code;
    ui.setText('track-about', this.note || (READY_TRACKS[course.ready]?.about ?? (kept ? 'One of your saved tracks.' : 'Not saved yet.')));
    const count = savedTracks().length;
    ui.setText('lib-open', count ? `Your saved tracks (${count})` : 'Your saved tracks');
  }

  private renderLibrary(): void {
    const { ui } = this;
    const list = savedTracks();
    const pages = Math.max(1, Math.ceil(list.length / CARDS));
    this.page = Math.min(this.page, pages - 1);
    const first = this.page * CARDS;
    ui.setText('lib-title', list.length ? `Your tracks (${list.length})` : 'Your tracks');
    for (let i = 0; i < CARDS; i++) {
      const track = list[first + i];
      ui.show(`lib-${i}`, track !== undefined);
      if (!track) continue;
      ui.setText(`lib-${i}-name`, track.name);
      this.cards[i].show(track.code);
      const on = track.code === course.code && track.name === course.title;
      ui.asset.getElementById(`lib-${i}`)?.setProperties({ borderColor: on ? CARD_ON : CARD_OFF });
    }
    for (let row = 0; row * ACROSS < CARDS; row++) ui.show(`lib-row-${row}`, list.length > first + row * ACROSS);
    ui.show('lib-pager', pages > 1);
    ui.setText('lib-page', `Page ${this.page + 1} of ${pages}`);
    ui.show('lib-files', !this.inVr);
    ui.show('lib-export', list.length > 0);
    const empty = list.length ? '' : 'Nothing saved yet. To keep the track on the table, go back and press Save it. ';
    const about = this.inVr
      ? FILES_IN_VR
      : 'Tracks are kept in this browser only. Export them for a backup, or to move them to another device.';
    ui.setText('lib-note', this.note || empty + about);
  }

  private renderSaved(): void {
    const { ui } = this;
    const track = findTrack(savedTracks(), this.looking);
    if (!track) {
      // Deleted in another tab.
      this.view = 'library';
      this.rerender();
      return;
    }
    this.big.show(track.code);
    ui.setText('saved-name', track.name);
    const when = track.saved ? `. Saved ${new Date(track.saved).toLocaleDateString()}` : '';
    ui.setText('saved-about', `${aboutTrack(track.code)}${when}.`);
    ui.show('saved-export', !this.inVr);
    ui.setText('saved-delete', this.deleting ? 'Yes, delete it' : 'Delete');
    ui.asset.getElementById('saved-delete')?.setProperties({ variant: this.deleting ? 'negative' : 'secondary' } as never);
    const on = track.code === course.code && track.name === course.title;
    ui.setText('saved-note', this.note || (on ? 'This track is on the table.' : ' '));
  }

  private renderName(): void {
    const { ui } = this;
    const { was } = this.naming;
    ui.setText('name-title', was === null ? 'NAME THIS TRACK' : `A NEW NAME FOR ${was.toUpperCase()}`);
    ui.setText('name-value', `${this.typed}_`);
    const taken = this.taken();
    ui.setText('name-save', was === null && taken ? 'Replace it' : 'Save');
    let note = `Up to ${MAX_NAME} letters and numbers.`;
    if (taken) {
      note =
        was === null
          ? `You have a track called ${taken.name}. This one will take its place.`
          : `You have another track called ${taken.name}. Choose a different name.`;
    }
    ui.setText('name-note', this.note || note);
  }

  /** The other track that has the typed name already. */
  private taken(): SavedTrack | undefined {
    const there = findTrack(savedTracks(), cleanName(this.typed));
    if (!there) return undefined;
    return this.naming.was === null
      ? there.code === this.naming.code
        ? undefined
        : there
      : there.name === this.naming.was
        ? undefined
        : there;
  }

  private nameTable(): void {
    const list = savedTracks();
    const known = course.title || course.from || (course.ready >= 0 ? freeName(list, course.name) : '');
    this.suggested = known === '';
    this.typed = known || freeName(list, `Track ${list.length + 1}`);
    this.naming = { code: course.code, was: null };
    this.go('name');
  }

  private save(): void {
    const name = cleanName(this.typed);
    const { code, was } = this.naming;
    if (!name) {
      this.say('It needs a name.');
      return;
    }
    if (was !== null && this.taken()) return;
    const list = savedTracks();
    const before = was === null ? undefined : findTrack(list, was);
    const rest = before ? list.filter((t) => t !== before) : list;
    if (!keepTracks(withTrack(rest, { name, code, saved: before?.saved ?? Date.now() }))) {
      this.say(NO_ROOM);
      return;
    }
    const onTable = course.code === code && (was === null || course.title === was);
    this.looking = name;
    this.go(was === null ? 'table' : 'saved');
    if (onTable) nameCourse(name);
    this.say(was === null ? `Saved as ${name}.` : 'Renamed.');
  }

  private remove(track: SavedTrack): void {
    if (!this.deleting) {
      this.deleting = true;
      this.say('It will be gone for good, unless you have exported it.');
      return;
    }
    const kept = keepTracks(savedTracks().filter((t) => t.name !== track.name));
    this.go('library');
    this.say(kept ? `${track.name} deleted.` : NO_ROOM);
  }

  private withLooking(act: (track: SavedTrack) => void): void {
    const track = findTrack(savedTracks(), this.looking);
    if (track) act(track);
  }

  private type(key: string): void {
    const from = this.suggested && key !== 'del' ? '' : this.typed;
    this.setTyped(typeName(from, key));
  }

  private setTyped(text: string): void {
    this.typed = text;
    this.suggested = false;
    this.say('');
  }

  private turn(by: number): void {
    const pages = Math.max(1, Math.ceil(savedTracks().length / CARDS));
    this.page = (this.page + by + pages) % pages;
    this.say('');
  }

  private go(view: View): void {
    this.view = view;
    this.deleting = false;
    this.say('');
  }

  private say(note: string): void {
    this.note = note;
    this.rerender();
  }

  /** The clipboard, or failing that this page's own address, which can be copied from the browser. */
  private copyLink(code: string, name: string): void {
    const link = trackLink(code, name, location.href);
    const inAddress = () => {
      history.replaceState(null, '', link);
      this.say("The link is in the browser's address bar.");
    };
    if (!navigator.clipboard) inAddress();
    else navigator.clipboard.writeText(link).then(() => this.say('Link copied. Anyone who opens it gets this track.'), inAddress);
  }

  private exportFile(tracks: readonly SavedTrack[]): void {
    if (tracks.length === 0) return;
    const url = URL.createObjectURL(new Blob([exportTracks(tracks)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = backupFileName(tracks, new Date());
    a.click();
    // The browser may not have begun reading it yet.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    this.say(`Exported to ${a.download}, in your downloads.`);
  }

  private pickFiles(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.multiple = true;
    input.addEventListener('change', () => void this.importFiles([...(input.files ?? [])]));
    input.click();
  }

  /** Add the tracks in these backup files to the saved ones. */
  async importFiles(files: readonly File[]): Promise<void> {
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
      this.say(NO_ROOM);
      return;
    }
    const tracks = (n: number) => `${n} track${n === 1 ? '' : 's'}`;
    const said: string[] = [];
    if (added > 0 || strange === 0) said.push(`Added ${tracks(added)}.`);
    if (had > 0) said.push(`You already had ${had}.`);
    if (bad > 0) said.push(`${tracks(bad)} couldn't be read.`);
    if (strange > 0)
      said.push(strange === 1 ? "That file isn't a Bright Sparkz backup." : `${strange} files aren't Bright Sparkz backups.`);
    this.say(said.join(' '));
  }
}
