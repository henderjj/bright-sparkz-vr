import { NO_REPORT, type Report } from '../sim/builder.js';

/** What the course editor shows the other systems and the menu (EditorSystem). */
export const building = {
  /** The table is being built on: no cars, no race. */
  on: false,
  report: NO_REPORT as Report,
  sections: 0,
  /** Something the player should be told: why a button did nothing or, on a page without a headset, what the keys do. */
  hint: '',
  canUndo: false,
  canRedo: false,
  /** Pushing this hand's stick sideways changes the piece it points at or turns what it holds, so it doesn't turn or walk the player. */
  sideways: { left: false, right: false },
  /** Any of the above changed. */
  changed: new Set<() => void>(),
  /** Either player chose Race on it: the track is on the table, for both to set a race up on. */
  finished: new Set<() => void>(),
};
