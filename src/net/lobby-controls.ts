import type { SessionState } from './net-session.js';

/**
 * The lobby as the start screen and the in-game menu see it, and what they
 * can do about it, without reaching into NetSystem (which fills in the
 * actions as it starts and calls `changed()` whenever anything here moves).
 */
export const lobbyControls = {
  state: 'idle' as SessionState,
  /** The lobby's code, '' when not in one. */
  room: '',
  detail: '',
  /** The opponent's name, '' before one connects. */
  opponent: '',
  /** This player's choices are the ones that count: they are alone, or the host. */
  host: true,
  /** This player's microphone is open (in a lobby, allowed) and whether it is muted. */
  micOn: false,
  micMuted: false,
  micError: '',
  /** This player has turned the opponent's voice off. */
  opponentMuted: false,
  /** This player's coat colour. */
  color: 0,
  join: (_room: string): void => undefined,
  leave: (): void => undefined,
  toggleMute: (): void => undefined,
  setOpponentMuted: (_muted: boolean): void => undefined,
  setColor: (_index: number): void => undefined,
  changed(): void {
    for (const listener of lobbyListeners) {
      listener();
    }
  },
};

const lobbyListeners = new Set<() => void>();

/** Call `listener` whenever the lobby changes; returns the unsubscribe. */
export function onLobbyChange(listener: () => void): () => void {
  lobbyListeners.add(listener);
  return () => lobbyListeners.delete(listener);
}
