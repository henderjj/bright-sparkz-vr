import type { SessionState } from './net-session.js';

/**
 * Whether the opponent is here (spike S10). The game needs both players, so
 * when one of them can't play (headset off, Meta button, headset asleep,
 * network down, tab closed) the game pauses with a message saying why, and
 * carries on when they're back. Pure TypeScript.
 *
 * - `solo`: no opponent yet in this room; nothing pauses.
 * - `together`: both playing.
 * - `away`: the opponent's headset or tab is not showing the game.
 * - `silent`: connected, but nothing has arrived from the opponent for a
 *   while (a frozen page or a dying network).
 * - `reconnecting`: the connection dropped and is being made again.
 * - `waiting`: the opponent left the room (or closed the tab). After `LEFT_MS`
 *   it is `solo` again: they can still come back, but nothing waits for them.
 * - `lost`: reconnecting gave up.
 */
export type OpponentStatus = 'solo' | 'together' | 'away' | 'silent' | 'reconnecting' | 'waiting' | 'lost';

/** No packets from a connected opponent for this long counts as silent (they send at 45 Hz). */
export const SILENT_MS = 1500;

/** A player who left the room and isn't back after this long has gone: the other has the table to themselves again. */
export const LEFT_MS = 6000;
/** Alone in the room this long after a drop, the other is taken to have left rather than to be on their way back. */
export const ALONE_MS = 2000;

/** How many statuses `OpponentPresence.history` keeps. */
const HISTORY = 16;

export class OpponentPresence {
  status: OpponentStatus = 'solo';
  /** An opponent has been connected since this player joined the room. */
  hadOpponent = false;
  /**
   * The statuses this player has been through, the newest last. A status
   * can come and go between two frames (a reconnect takes a few hundred
   * milliseconds, a frame of the software-rendered tests as long), so
   * whoever needs to know that it happened reads this, not `status`.
   */
  readonly history: OpponentStatus[] = ['solo'];
  /** How many statuses `history` has ever held, to find the new ones once old ones have dropped off. */
  changes = 1;
  /** Since when this player has been in the room without the other. */
  private aloneSince = Number.NaN;

  /**
   * `state` is the session state, `reconnecting` says the session is getting
   * back after a drop, `opponentAway` is the opponent's last presence report and
   * `packetAgeMs` the time since anything arrived from them; `now` is any clock, ms.
   */
  update(state: SessionState, reconnecting: boolean, opponentAway: boolean, packetAgeMs: number, now = 0): OpponentStatus {
    const before = this.status;
    if (state !== 'waiting') this.aloneSince = Number.NaN;
    else if (Number.isNaN(this.aloneSince)) this.aloneSince = now;
    const alone = state === 'waiting' ? now - this.aloneSince : 0;
    if (alone > LEFT_MS) this.hadOpponent = false;
    this.decide(state, reconnecting && alone <= ALONE_MS, opponentAway, packetAgeMs);
    if (this.status !== before) {
      this.history.push(this.status);
      this.changes++;
      if (this.history.length > HISTORY) {
        this.history.shift();
      }
    }
    return this.status;
  }

  private decide(state: SessionState, reconnecting: boolean, opponentAway: boolean, packetAgeMs: number): void {
    if (state === 'connected') {
      this.hadOpponent = true;
      this.status = opponentAway ? 'away' : packetAgeMs > SILENT_MS ? 'silent' : 'together';
    } else if (state === 'idle' || state === 'closed' || state === 'full') {
      // This player left (or never got in): the old lobby no longer applies.
      this.hadOpponent = false;
      this.status = 'solo';
    } else if (!this.hadOpponent) {
      this.status = 'solo';
    } else if (state === 'error') {
      this.status = 'lost';
    } else if (reconnecting) {
      this.status = 'reconnecting';
    } else if (state === 'waiting') {
      this.status = 'waiting';
    } else {
      // Lobby or connecting again after the opponent came back.
      this.status = 'reconnecting';
    }
  }

  /** The shared game is on hold. */
  get paused(): boolean {
    return this.status !== 'solo' && this.status !== 'together';
  }

  /** What to tell this player while paused. */
  message(): string {
    switch (this.status) {
      case 'away':
        return 'Your opponent stepped away';
      case 'silent':
        return 'Your opponent is not responding';
      case 'reconnecting':
        return 'Reconnecting to your opponent';
      case 'waiting':
        return 'Your opponent has left';
      case 'lost':
        return 'Lost the connection to your lobby';
      default:
        return '';
    }
  }
}

/** This player's view of the opponent, shared by the systems that pause or show it. */
export const opponentPresence = new OpponentPresence();
