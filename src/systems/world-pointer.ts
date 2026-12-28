import { Vector3 } from '@iwsdk/core';

type Side = 'left' | 'right';

/**
 * What each hand points at out in the room, away from the menus
 * (docs/pointing.md). The system that acts on it fills this in every frame
 * and MenuPointerSystem draws it, with the same beam, dot and buzz as on a
 * menu, and then clears it. A hand has one pointer, so the first to claim it
 * in a frame has it: the jump, then the course editor or the cars.
 */
export interface WorldPointer {
  /** Nothing; a short beam that finds nothing; a beam to `point`; or something in reach, with no beam. */
  look: 'off' | 'search' | 'hit' | 'near';
  point: Vector3;
  /** Names what the hand's buttons would act on, '' for nothing. A new one gives a light tick. */
  key: string;
  /** The label over it: what it is, and what the buttons do ('' for no label). Lines of `tip` are split at \n. */
  title: string;
  tip: string;
  labelAt: Vector3;
}

const make = (): WorldPointer => ({ look: 'off', point: new Vector3(), key: '', title: '', tip: '', labelAt: new Vector3() });

export const worldPointer: Record<Side, WorldPointer> = { left: make(), right: make() };

export function clearWorldPointer(side: Side): void {
  const p = worldPointer[side];
  p.look = 'off';
  p.key = p.title = p.tip = '';
}
