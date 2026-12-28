import type { Report } from '../sim/builder.js';

/** What the course editor shows the other systems and the menu (EditorSystem). */
export const building = {
  /** The table is being built on: no cars, no race. */
  on: false,
  report: { problems: [], lap: 0, seconds: 0, difference: 0 } as Report,
  sections: 0,
  /** The piece quick add would put down, or what the board says to do. */
  hint: '',
  canUndo: false,
  canRedo: false,
  /** The turning stick (the hand without the throttle) is choosing a piece or turning one, so it doesn't turn the player. */
  stick: false,
  /** Any of the above changed. */
  changed: new Set<() => void>(),
};
