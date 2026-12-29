/** The count before a paused game goes on, so nobody drives off a bend with the menu still in their eyes, s. */
export const COUNT = 3;

/**
 * Pausing a game played alone (docs/start-and-menu.md), engine-free. It
 * stands still while something stops it (a menu is open), and then either
 * goes straight on or, if a car was moving, counts down first.
 */
export class Pause {
  private stopped = false;
  private left = 0;

  /** Nothing moves and no clock runs. */
  get on(): boolean {
    return this.stopped || this.left > 0;
  }

  /** The number to show: 3, 2, 1, or 0 for none. */
  get count(): number {
    return this.stopped ? 0 : Math.ceil(this.left);
  }

  /** `stop`: something stops the game now. `moving`: a car is under way, so going on needs a count. */
  update(stop: boolean, moving: boolean, dt: number): void {
    if (stop) {
      this.stopped = true;
      this.left = 0;
    } else if (this.stopped) {
      this.stopped = false;
      this.left = moving ? COUNT : 0;
    } else if (this.left > 0) {
      this.left = Math.max(0, this.left - dt);
    }
  }

  /** It can't be paused after all: a friend has joined, or a new race has been started. */
  clear(): void {
    this.stopped = false;
    this.left = 0;
  }
}
