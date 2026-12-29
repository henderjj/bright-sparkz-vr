import type { SessionState } from './net/net-session.js';

/**
 * How the player chose to play on the start screen
 * (src/systems/start-screen-system.ts). Pure TypeScript, so the words can be
 * tested.
 *
 * - `solo`: on their own.
 * - `practice`: a lobby whose second player is the practice opponent, a bot
 *   played by a page on a PC.
 * - `host`: started a lobby for a friend to join.
 * - `join`: joined a friend's lobby by its code.
 * - `link`: opened a link with a lobby code in it.
 */
export type PlayMode = 'solo' | 'practice' | 'host' | 'join' | 'link';

/** The start screen's pages. */
export type StartPage = 'home' | 'setup' | 'join' | 'lobby' | 'name';

/** What the start screen's lobby page says. */
export interface LobbyScreen {
  title: string;
  status: string;
  help: string;
}

/** How the lobby stands, as `lobbyControls` has it. */
export interface Lobby {
  state: SessionState;
  room: string;
  detail: string;
  opponent: string;
  /** This player's choices are the ones that count. */
  host: boolean;
}

/** Whose set-up it is: a player's own, a game's before the friend is here, or, with the friend here, the host's or the guest's. */
export type SetupRole = 'alone' | 'waiting' | 'host' | 'guest';

export function setupRole(l: Lobby): SetupRole {
  if (l.state === 'connected') return l.host ? 'host' : 'guest';
  return l.room ? 'waiting' : 'alone';
}

/** The top of the set-up screen: its title, the game's code, large, and what is going on beside it. */
export function setupHead(design: boolean, l: Lobby): { title: string; code: string; news: string } {
  const role = setupRole(l);
  if (role === 'alone') return { title: design ? 'Track designer' : 'Single player', code: '', news: '' };
  if (role !== 'waiting') return { title: `Playing ${l.opponent || 'your friend'}`, code: l.room, news: '' };
  return { title: 'Your game', code: l.room, news: waitingNews(l) };
}

function waitingNews({ state, detail }: Lobby): string {
  switch (state) {
    case 'waiting':
      return 'Give your friend this code. They press Join a game.';
    case 'connecting':
      return 'Your friend is joining...';
    case 'full':
      return 'Someone else has this code. Go back and host again.';
    case 'error':
      return `Can't open the game: ${detail || 'connection problem'}.`;
    default:
      return 'Opening your game...';
  }
}

/**
 * The lobby page's words for lobby `room` in session state `state` (with the
 * session's `detail`), for a lobby made or joined as `mode`. `gameUrl` is the
 * game's address without the scheme, for the practice opponent's page.
 */
export function lobbyScreen(
  mode: PlayMode,
  state: SessionState,
  room: string,
  detail: string,
  opponent: string,
  gameUrl: string,
): LobbyScreen {
  const title = room;
  const practiceHelp = `On a PC, open ${gameUrl}/?room=${room}&bot=1 or open the game, choose Join a game, press Join as practice opponent and type ${room}.`;
  switch (state) {
    case 'connected':
      return { title, status: `${opponent || 'Your friend'} is here.`, help: '' };
    case 'full':
      return {
        title,
        status: `Game ${room} already has two players.`,
        help: 'Check the code, or host a game of your own.',
      };
    case 'error':
      return {
        title,
        status: `Couldn't reach game ${room}: ${detail || 'connection problem'}.`,
        help: 'Go back and try again.',
      };
    case 'connecting':
      return {
        title,
        status: detail?.startsWith('reconnecting') ? 'Reconnecting to your friend...' : 'Connecting to your friend...',
        help: '',
      };
    case 'waiting':
      return {
        title,
        status: mode === 'practice' ? 'Waiting for the practice opponent.' : `Nobody else is in game ${room} yet.`,
        help: mode === 'practice' ? practiceHelp : 'Check the code with your friend, or wait here for them.',
      };
    case 'lobby':
      return { title, status: `Joining game ${room}...`, help: '' };
    case 'idle':
    case 'closed':
      return { title, status: 'Not in a game.', help: '' };
  }
}

/** The code typed so far on the join page, with blanks for the letters still to come. */
export function codeShown(typed: string): string {
  return [0, 1, 2, 3].map((i) => typed[i] ?? '_').join(' ');
}

/** `typed` with key `key` pressed: a letter is added (up to four, and the fourth joins), 'del' removes the last. */
export function typeCode(typed: string, key: string): string {
  if (key === 'del') {
    return typed.slice(0, -1);
  }
  return typed.length < 4 && /^[A-Z]$/.test(key) ? typed + key : typed;
}

/** The game menu's character height steps, m. */
export const HEIGHT_STEP = 0.05;

/**
 * The character height after one press of the menu's + (`direction` 1) or
 * − (-1): the next 5 cm step above or below, between `min` and `max`. From
 * "your own" (0) it steps from the player's own height `own` (NaN before it
 * is measured, then from `fallback`).
 */
export function stepHeight(height: number, own: number, direction: 1 | -1, min: number, max: number, fallback: number): number {
  const from = (height > 0 ? height : Number.isFinite(own) ? own : fallback) / HEIGHT_STEP;
  const steps = direction > 0 ? Math.floor(from + 1e-6) + 1 : Math.ceil(from - 1e-6) - 1;
  const stepped = Math.min(max, Math.max(min, steps * HEIGHT_STEP));
  return Number(stepped.toFixed(2));
}

/** What the menu shows for character height `height` (0 for their own, measured as `own` m or NaN). */
export function heightShown(height: number, own: number): string {
  if (height > 0) {
    return `${height.toFixed(2)} m`;
  }
  return Number.isFinite(own) ? `${own.toFixed(2)} m` : '-';
}
