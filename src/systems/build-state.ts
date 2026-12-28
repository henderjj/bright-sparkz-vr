import type { Report } from '../sim/builder.js';

/** What the course editor shows the other systems and the menu (EditorSystem). */
export const building = {
  /** The table is being built on: no cars, no race. */
  on: false,
  report: { problems: [], lap: 0, seconds: 0, difference: 0 } as Report,
  sections: 0,
  /** Something the player should be told: why a button did nothing or, on a page without a headset, what the keys do. */
  hint: '',
  canUndo: false,
  canRedo: false,
  /** Pushing this hand's stick sideways changes the piece it points at or turns what it holds, so it doesn't turn or walk the player. */
  sideways: { left: false, right: false },
  /** Any of the above changed. */
  changed: new Set<() => void>(),
};
