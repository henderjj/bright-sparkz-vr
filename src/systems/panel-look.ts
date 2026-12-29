import type { PanelUi } from './panel-ui.js';

/**
 * The menus' look (docs/start-and-menu.md): dark petrol panels, yellow for
 * what is chosen, red for the one button that starts things, and two cuts of
 * Barlow Condensed, upright at weight 600 for reading and slanted at 700 for
 * names and buttons. The panels' own styles are in their UIKitML.
 */
export const LOOK = {
  panel: '#0f3c49',
  well: '#0a2b35',
  button: '#1c5564',
  chosen: '#f6cb1c',
  ink: '#0b2028',
  text: '#ffffff',
} as const;

const font = (cut: string) => `${import.meta.env.BASE_URL}fonts/barlow-condensed-${cut}.json`;

/** The panel's typeface, for everything on it. */
export function dress(ui: PanelUi, rootId: string): void {
  ui.asset
    .getElementById(rootId)
    ?.setProperties({ fontFamilies: { barlow: { 600: font('600'), 700: font('700-italic') } }, fontFamily: 'barlow' } as never);
}

/** How a panel's choices show which is chosen, remembering so only a change is drawn. */
export class Choices {
  private readonly now = new Map<string, boolean>();

  constructor(private readonly ui: PanelUi) {}

  /** A button that fills in yellow; `off` is its colour otherwise. */
  fill(id: string, on: boolean, off: string = LOOK.button): void {
    if (this.set(id, on)) {
      this.ui.asset.getElementById(id)?.setProperties({ backgroundColor: on ? LOOK.chosen : off, color: on ? LOOK.ink : LOOK.text });
    }
  }

  /** A card or a swatch that gets a yellow ring. */
  ring(id: string, on: boolean, off: string = LOOK.well): void {
    if (this.set(id, on)) this.ui.asset.getElementById(id)?.setProperties({ borderColor: on ? LOOK.chosen : off });
  }

  /** Grey out something that is only for looking at. */
  fade(id: string, on: boolean): void {
    if (this.set(`${id} faded`, on)) this.ui.asset.getElementById(id)?.setProperties({ opacity: on ? 0.4 : 1 });
  }

  /** Whether `id` shows as chosen (tests). */
  has(id: string): boolean {
    return this.now.get(id) ?? false;
  }

  private set(id: string, on: boolean): boolean {
    if (this.now.get(id) === on) return false;
    this.now.set(id, on);
    return true;
  }
}
