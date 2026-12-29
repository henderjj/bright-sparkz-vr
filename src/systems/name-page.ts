import {
  cleanName,
  findTrack,
  freeName,
  keepTracks,
  MAX_NAME,
  type SavedTrack,
  savedTracks,
  typeName,
  withTrack,
} from '../saved-tracks.js';
import type { PanelUi } from './panel-ui.js';
import { course, nameCourse } from './track-system.js';

const TYPED = '1234567890QWERTYUIOPASDFGHJKLZXCVBNM'.split('');
export const NO_ROOM = "This browser has no room for it, or isn't allowed to keep anything.";

/** What a name is wanted for. */
export interface Naming {
  /** The track's share code. */
  code: string;
  /** The saved track being given another name, or '' to save this one. */
  was: string;
  /** The name to start from, or '' for the next free "Track 3". */
  name: string;
  /** Saved under `name`, or '' if the player went back. */
  done: (name: string) => void;
}

/** A name to offer for the track on the table: its own, the one it was made from, or the ready-made track's. */
export function nameForTable(): string {
  return course.title || course.from || (course.ready >= 0 ? freeName(savedTracks(), course.name) : '');
}

/**
 * The page with a keyboard on it for a track's name (docs/saved-tracks.md),
 * on the main menu's panel. On a page without a headset the real keyboard
 * works too.
 */
export class NamePage {
  private naming: Naming | null = null;
  private typed = '';
  /** The name is only a suggestion: the first letter typed replaces it. */
  private suggested = false;
  private note = '';

  constructor(private readonly ui: PanelUi) {
    for (const key of TYPED) ui.on(`type-${key.toLowerCase()}`, () => this.type(key));
    ui.on('type-dash', () => this.type('-'));
    ui.on('type-quote', () => this.type("'"));
    ui.on('type-space', () => this.type('space'));
    ui.on('type-del', () => this.type('del'));
    ui.on('type-clear', () => this.setTyped(''));
    ui.on('name-save', () => this.save());
    ui.on('name-cancel', () => this.cancel());
  }

  open(naming: Naming): void {
    const list = savedTracks();
    this.naming = naming;
    this.suggested = naming.name === '';
    this.typed = naming.name || freeName(list, `Track ${list.length + 1}`);
    this.note = '';
    this.render();
  }

  cancel(): void {
    this.finish('');
  }

  /** A key of a real keyboard; false if it means nothing here. */
  onKey(key: string): boolean {
    if (key === 'Backspace') this.type('del');
    else if (key === 'Enter') this.save();
    else if (key === 'Escape') this.cancel();
    else if (key === ' ') this.type('space');
    else if (key.length === 1) {
      if (this.suggested) this.setTyped('');
      if (this.typed.length < MAX_NAME) this.setTyped(this.typed + key);
    } else return false;
    return true;
  }

  private finish(name: string): void {
    const { naming } = this;
    this.naming = null;
    naming?.done(name);
  }

  private render(): void {
    const { ui, naming } = this;
    if (!naming) return;
    ui.setText('name-title', naming.was ? `A new name for ${naming.was}` : 'Name this track');
    ui.setText('name-value', `${this.typed}_`);
    const taken = this.taken(naming);
    ui.setText('name-save', !naming.was && taken ? 'Replace it' : 'Save');
    let note = `Up to ${MAX_NAME} letters and numbers.`;
    if (taken) {
      note = naming.was
        ? `You have another track called ${taken.name}. Choose a different name.`
        : `You have a track called ${taken.name}. This one will take its place.`;
    }
    ui.setText('name-note', this.note || note);
  }

  /** The other track that has the typed name already. */
  private taken({ code, was }: Naming): SavedTrack | undefined {
    const there = findTrack(savedTracks(), cleanName(this.typed));
    if (!there || (was ? there.name === was : there.code === code)) return undefined;
    return there;
  }

  private save(): void {
    const { naming } = this;
    if (!naming) return;
    const name = cleanName(this.typed);
    const { code, was } = naming;
    if (!name) {
      this.say('It needs a name.');
      return;
    }
    if (was && this.taken(naming)) return;
    const list = savedTracks();
    const before = was ? findTrack(list, was) : undefined;
    const rest = before ? list.filter((t) => t !== before) : list;
    if (!keepTracks(withTrack(rest, { name, code, saved: before?.saved ?? Date.now() }))) {
      this.say(NO_ROOM);
      return;
    }
    if (course.code === code && (!was || course.title === was)) nameCourse(name);
    this.finish(name);
  }

  private type(key: string): void {
    this.setTyped(typeName(this.suggested && key !== 'del' ? '' : this.typed, key));
  }

  private setTyped(text: string): void {
    this.typed = text;
    this.suggested = false;
    this.say('');
  }

  private say(note: string): void {
    this.note = note;
    this.render();
  }
}
