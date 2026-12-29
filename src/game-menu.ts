import type { Settings } from './settings.js';
import { lapTime } from './sim/race.js';

/**
 * What the in-game menu offers and says for whatever the player is doing
 * (docs/start-and-menu.md). Pure TypeScript, so it can be tested; the menu is
 * src/systems/game-menu-system.ts.
 */

export interface MenuState {
  mode: Settings['mode'];
  building: boolean;
  /** Something has been changed on the track being built, and not saved. */
  changed: boolean;
  /** The track being built can be raced, so it can be saved. */
  ready: boolean;
  /** The race is over and its results are up. */
  results: boolean;
  /** A friend is playing; `code` alone: waiting for one. */
  together: boolean;
  /** With a friend: this player set the game up, and chooses the race. */
  host: boolean;
  code: string;
  opponent: string;
  /** The player's car is lying off the track. */
  carOff: boolean;
  /** The track on the table isn't kept anywhere. */
  unsaved: boolean;
  micOn: boolean;
  muted: boolean;
  /** The button that has been pressed once and asks to be sure. */
  asking: MenuButton | '';
}

/** The buttons, in the order they stand. */
export const MENU_BUTTONS = [
  'close',
  'again',
  'put-back',
  'restart',
  'setup',
  'design',
  'undo',
  'redo',
  'loop',
  'clear',
  'finish',
  'save',
  'cancel',
  'later',
  'discard',
  'settings',
  'mute',
  'start',
] as const;
export type MenuButton = (typeof MENU_BUTTONS)[number];

/** The words on each button that is offered. The rest are hidden. */
export function menuButtons(s: MenuState): Partial<Record<MenuButton, string>> {
  const friend = s.code !== '';
  const leave = !friend ? 'Main menu' : s.asking === 'start' ? 'Yes, leave' : 'Leave this game';
  const mute = s.micOn ? { mute: s.muted ? 'Unmute me' : 'Mute me' } : {};
  if (s.building && s.asking === 'cancel') {
    return {
      close: 'Carry on building',
      ...(s.ready ? { save: 'Save it' } : {}),
      later: 'Finish it later',
      discard: 'Throw it away',
    };
  }
  if (s.building) {
    return {
      close: 'Carry on building',
      undo: 'Undo',
      redo: 'Redo',
      loop: 'Finish the loop',
      clear: 'Clear the table',
      finish: 'Race on it',
      ...(s.ready && s.changed ? { save: 'Save this track' } : {}),
      cancel: 'Stop building',
      settings: 'Settings',
      ...mute,
      start: leave,
    };
  }
  const setup = s.together && !s.host ? 'Change my car' : 'Change set-up';
  const save = s.unsaved ? { save: 'Save this track' } : {};
  if (s.results)
    return {
      again: 'Race again',
      setup,
      design: 'Design a track',
      ...save,
      ...mute,
      start: leave,
    };
  return {
    close: s.together ? 'Back to the game' : 'Carry on',
    ...(s.carOff ? { 'put-back': 'Put my car back' } : {}),
    restart: s.mode === 'race' ? 'Restart the race' : 'Back to the grid',
    setup,
    design: 'Design a track',
    ...save,
    settings: 'Settings',
    ...mute,
    start: leave,
  };
}

export interface Result {
  me: boolean;
  /** 1 for the winner. */
  place: number;
  /** Race time, s; 0 if it didn't finish. */
  finish: number;
  best: number;
}

/** The menu's title. */
export function menuTitle(s: MenuState, results: readonly Result[]): string {
  if (s.building) return 'Building';
  if (s.results) return resultTitle(results);
  return s.together ? { race: 'Racing', trial: 'Time trial', free: 'Practice' }[s.mode] : 'Paused';
}

function resultTitle(results: readonly Result[]): string {
  const mine = results.find((r) => r.me);
  if (!mine || mine.finish === 0) return 'Out of time';
  if (results.length < 2) return 'Finished';
  return mine.place === 1 ? 'You won!' : 'Second place';
}

/** Who else is here, beside the title. */
export function menuCompany(s: MenuState): string {
  if (s.together) return `${s.opponent || 'Your friend'} is here`;
  return s.code ? `Code ${s.code}: waiting for a friend` : '';
}

/** One line of the results: its place, whose it is, and its times. */
export function resultLine(r: Result, name: string): { place: string; name: string; time: string; best: string } {
  return {
    place: String(r.place || '-'),
    name: r.me ? 'You' : name,
    time: r.finish > 0 ? lapTime(r.finish) : 'Not home',
    best: r.best > 0 ? `best lap ${lapTime(r.best)}` : 'no full lap',
  };
}

/** What a button that asks first would lose. */
export function askingNote(s: MenuState): string {
  if (s.asking === 'cancel')
    return `The last track goes back on the table. Finish it later, and this one waits for you in Design.${s.ready ? '' : ' It can be saved once its loop is closed.'}`;
  if (s.asking === 'start') return `${s.opponent || 'Your friend'} keeps the table. You can come back with the code ${s.code}.`;
  return '';
}
