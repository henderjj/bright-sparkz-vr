import { createSystem, InputComponent, type UIKitMLAsset, VisibilityState } from '@iwsdk/core';
import {
  askingNote,
  MENU_BUTTONS,
  type MenuButton,
  menuButtons,
  menuCompany,
  type MenuState,
  menuTitle,
  type Result,
  resultLine,
} from '../game-menu.js';
import { heightShown, stepHeight } from '../game-flow.js';
import {
  changeSetting,
  LIVE_ITEMS,
  MAX_OPTIONS,
  onSettingChange,
  SETTINGS_PAGES,
  type SettingsPage,
  setSetting,
} from '../live-settings.js';
import { lobbyControls, onLobbyChange } from '../net/lobby-controls.js';
import { findTrack, savedTracks } from '../saved-tracks.js';
import { SKIN_TONES } from '../scene-assets/hand.scene-asset.js';
import { settings } from '../settings.js';
import { rulesName } from '../setup.js';
import { DEFAULT_CHARACTER_HEIGHT, EYES_BELOW_TOP, MAX_CHARACTER_HEIGHT, MIN_CHARACTER_HEIGHT } from '../sim/body-height.js';
import { compareLanes } from '../sim/builder.js';
import { frameDelta } from '../sim/frame-clock.js';
import { body, chooseBody } from './body-height-system.js';
import { building } from './build-state.js';
import { buildStep, cancelBuilding, finishBuilding } from './editor-system.js';
import { netLink, OPEN_MENU_EVENT } from './net-system.js';
import { Choices, dress, LOOK } from './panel-look.js';
import { anyPanelShown, PanelUi } from './panel-ui.js';
import { raceInfo } from './race-info.js';
import { lastLap, raceResults, startRace } from './race-system.js';
import { knockCarOff, putCarBack, SlotCarSystem } from './slot-car-system.js';
import { startScreen } from './start-screen-system.js';
import { TrackPages } from './track-pages.js';
import { course } from './track-system.js';

/** Where the menu stands in VR when opened: ahead of the head and a little below the eyes, m. */
const DISTANCE = 1.3;
const DROP = 0.2;
/** The red of a button that starts things, and of one that asks to be sure. */
const GO = '#d9372b';
/** The results come up this long after the race is over and this player's car is home, s. */
const RESULTS_AFTER = 1;
/** Presses on the version that turn the Developer page on or off. */
const DEV_PRESSES = 5;
const VERSION = ((import.meta.env.VITE_VERSION as string | undefined) ?? '').slice(0, 7) || 'not released';

/** The names of what is asked of the course editor by the menu's buttons. */
const BUILD_STEPS = {
  undo: 'undo',
  redo: 'redo',
  loop: 'close',
  clear: 'clear',
} as const;

/**
 * A row of choice buttons in Settings (`row-<id>-0` to `-3` in
 * public/ui/menu.uikitml): its choices, the one in effect, and what picking
 * one does.
 */
interface ChoiceRow {
  id: string;
  label: string;
  options: readonly (readonly [value: string, label: string])[];
  current: () => string;
  choose: (value: string) => void;
}

const yesNo = (on: boolean) => (on ? '1' : '0');

/** The rows of choice buttons: the two voices, standing or seated play, then the live settings. */
const CHOICE_ROWS: readonly ChoiceRow[] = [
  {
    id: 'mic',
    label: 'My microphone',
    options: [
      ['0', 'On'],
      ['1', 'Muted'],
    ],
    current: () => yesNo(lobbyControls.micMuted),
    choose: () => lobbyControls.toggleMute(),
  },
  {
    id: 'opponent',
    label: "Opponent's voice",
    options: [
      ['0', 'On'],
      ['1', 'Muted'],
    ],
    current: () => yesNo(lobbyControls.opponentMuted),
    choose: (value) => lobbyControls.setOpponentMuted(value === '1'),
  },
  {
    id: 'seated',
    label: 'Playing',
    options: [
      ['auto', 'Detect'],
      ['1', 'Seated'],
      ['0', 'Standing'],
    ],
    current: () => (body.choice.seated === null ? 'auto' : yesNo(body.choice.seated)),
    choose: (value) => chooseBody({ height: body.choice.height, seated: value === 'auto' ? null : value === '1' }),
  },
  ...LIVE_ITEMS.map((item): ChoiceRow => ({
    id: item.key,
    label: item.label,
    options: item.options,
    current: () => item.current(settings),
    choose: (value) => {
      changeSetting(item, value);
      if (item.reloads) location.reload();
    },
  })),
];

const PAGES = Object.keys(SETTINGS_PAGES) as SettingsPage[];
const SETTINGS_NOTES: Record<SettingsPage, string> = {
  moving: '',
  controls: '',
  look: '',
  developer: 'Voice position and shadows load the page again, which leaves VR and the game.',
};

/** The player's own height, m, from their upright eyes in VR (NaN before it is measured). */
function ownHeight(): number {
  return body.eye - body.offset + EYES_BELOW_TOP;
}

type Page = 'game' | 'settings' | 'tracks';

interface GameMenuDebug {
  readonly open: boolean;
  /** The page it is on, and which of Settings'. */
  readonly page: Page;
  readonly settingsPage: SettingsPage;
  toggle(open?: boolean): void;
  click(id: string): boolean;
  text(id: string): string | undefined;
  shown(id: string): boolean;
  /** Whether choice button or swatch `id` shows as the one in effect. */
  selected(id: string): boolean;
  position(): number[];
  /** Import backup files, as picking them does. */
  importFiles(files: File[]): Promise<void> | undefined;
}

/**
 * The game menu, opened and closed with Y on the left controller (the menu
 * button, ≡, does it too where the browser passes it on; SteamVR and others
 * often keep it), or M or the Game menu button on the flat page. B goes one
 * page back. It stands in front of the player where they were looking, and
 * a game played alone stands still while it is open (PauseSystem).
 *
 * Its first page offers what fits what the player is doing (src/game-menu.ts):
 * racing, building, or a race that is over, whose results open it by
 * themselves. Settings has a page each for moving, the controls, and sound
 * and look, and one for developers that shows only once it is turned on.
 * Over the main menu it is Settings alone. Saved tracks are on a panel of
 * their own (TrackPages).
 */
export class GameMenuSystem extends createSystem({}) {
  private ui: PanelUi | null = null;
  private tracks: PanelUi | null = null;
  private choices!: Choices;
  private trackPages: TrackPages | null = null;
  private fleet: SlotCarSystem | undefined;
  private open = false;
  private page: Page = 'game';
  private settingsPage: SettingsPage = 'moving';
  private asking: MenuState['asking'] = '';
  private presses = 0;
  private phase = raceInfo.phase;
  /** How long the race has been over with this player's car home, s; -1 once its results have been shown. */
  private homeFor = 0;
  private carOff = false;

  init(): void {
    const panel = (name: string, rootId: string) => {
      const asset = this.world.getSceneObject<UIKitMLAsset>(name);
      const entity = this.world.getSceneEntity(name);
      if (asset == null || entity == null) return null;
      return new PanelUi(asset, entity, rootId, this.cleanupFuncs);
    };
    const ui = panel('menu-panel', 'menu-root');
    const tracks = panel('tracks-panel', 'tracks-root');
    if (ui == null || tracks == null) {
      console.warn('[Menu] no game menu in the scene');
      return;
    }
    this.ui = ui;
    this.tracks = tracks;
    this.choices = new Choices(ui);
    dress(ui, 'menu-root');

    for (const button of MENU_BUTTONS) ui.on(`menu-${button}`, () => this.press(button));
    ui.on('settings-back', () => this.back());
    ui.on('settings-version', () => this.pressVersion());
    for (const page of PAGES) {
      ui.on(`settings-tab-${page}`, () => {
        this.settingsPage = page;
        this.render();
      });
    }
    this.addRows(ui);
    ui.on('menu-practice-bot', () => {
      this.setOpen(false);
      startScreen.practice();
    });
    ui.on('menu-crash', () => {
      this.setOpen(false);
      knockCarOff();
    });
    ui.on('menu-last-lap', () => {
      this.setOpen(false);
      lastLap();
    });

    this.trackPages = new TrackPages(
      tracks,
      () => this.render(),
      () => this.go('game'),
      this.cleanupFuncs,
    );

    const redraw = () => this.render();
    for (const changed of [building.changed, course.changed, course.renamed]) {
      changed.add(redraw);
      this.cleanupFuncs.push(() => changed.delete(redraw));
    }
    const onOpenEvent = () => this.setOpen(true);
    window.addEventListener(OPEN_MENU_EVENT, onOpenEvent);
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as Element | null)?.closest?.('input, textarea, select') || event.repeat) {
        return;
      }
      if (event.key === 'm' || event.key === 'M') this.toggle();
      else if (event.key === 'Escape' && this.open) this.back();
    };
    window.addEventListener('keydown', onKey);
    this.cleanupFuncs.push(
      () => window.removeEventListener(OPEN_MENU_EVENT, onOpenEvent),
      () => window.removeEventListener('keydown', onKey),
      onLobbyChange(redraw),
      onSettingChange(redraw),
      this.world.visibilityState.subscribe((visibility) => {
        if (visibility === VisibilityState.NonImmersive) {
          // Back on the flat page: a menu opened in VR closes with it.
          this.setOpen(false);
        } else if (visibility !== VisibilityState.Visible && !anyPanelShown() && !netLink.connected && !building.on && !settings.bot) {
          // The headset's own menu is up, or it has been taken off: a game played alone waits.
          this.setOpen(true);
        }
      }),
    );
    ui.setVisible(false);
    tracks.setVisible(false);

    const self = this;
    const of = (id: string) => (tracks.asset.getElementById(id) ? tracks : ui);
    (window as unknown as { __gameMenu: GameMenuDebug }).__gameMenu = {
      get open() {
        return self.open;
      },
      get page() {
        return self.page;
      },
      get settingsPage() {
        return self.settingsPage;
      },
      toggle: (open) => this.setOpen(open ?? !this.open),
      click: (id) => of(id).click(id),
      text: (id) => of(id).text(id),
      shown: (id) => of(id).isShown(id),
      selected: (id) => this.choices.has(id),
      position: () => ui.object.position.toArray(),
      importFiles: (files) => this.trackPages?.importFiles(files),
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const { left, right } = this.input.xr.gamepads;
    if (left && (left.getButtonDown(InputComponent.Y_Button) || left.getButtonDown(InputComponent.Menu))) this.toggle();
    else if (this.open && right?.getButtonDown(InputComponent.B_Button)) this.back();
    // A friend has just arrived: the set-up screen takes over from the game's menu.
    if (this.open && this.page === 'game' && startScreen.up) this.setOpen(false);
    this.watch(delta);
  }

  /** Follow the race and the player's car: the results come up by themselves, and close for both when one of them races again. */
  private watch(delta: number): void {
    this.fleet ??= this.world.getSystem(SlotCarSystem);
    const mine = this.fleet?.cars[this.fleet.me];
    if (!mine) return;
    const { phase } = raceInfo;
    const off = mine.active && mine.place !== 'slot';
    if (phase !== this.phase || off !== this.carOff) {
      const again = this.phase === 'done' && phase !== 'done';
      this.phase = phase;
      this.carOff = off;
      this.homeFor = 0;
      if (again && this.open && this.page === 'game') this.setOpen(false);
      else this.render();
    }
    if (phase !== 'done' || this.homeFor < 0 || (mine.place === 'slot' && mine.slow.state === 'going')) return;
    this.homeFor += delta;
    if (this.homeFor < RESULTS_AFTER || anyPanelShown()) return;
    this.homeFor = -1;
    if (!settings.bot && !building.on) this.setOpen(true);
  }

  private toggle(): void {
    // Over a game, the set-up screen is the menu: the same button puts it away.
    if (!this.open && startScreen.inGame) startScreen.back();
    else this.setOpen(!this.open);
  }

  /** One page back, and from the first one, closed. */
  private back(): void {
    if (this.asking) {
      this.asking = '';
      this.render();
    } else if (this.page === 'tracks') this.trackPages?.back();
    else if (this.page === 'settings' && !startScreen.up) this.go('game');
    else this.setOpen(false);
  }

  private go(page: Page): void {
    this.page = page;
    this.asking = '';
    this.presses = 0;
    this.render();
  }

  private setOpen(open: boolean): void {
    if (this.ui == null || this.tracks == null || open === this.open) {
      return;
    }
    this.open = open;
    startScreen.aside = open;
    if (open) {
      // Looked at now, they needn't come up again by themselves.
      if (this.phase === 'done') this.homeFor = -1;
      if (this.world.visibilityState.peek() !== VisibilityState.NonImmersive) {
        this.ui.place(this.player.head, DISTANCE, DROP);
        this.tracks.place(this.player.head, DISTANCE, DROP);
      }
      this.go(startScreen.up ? 'settings' : 'game');
    } else this.render();
    console.info(`[Menu] ${open ? 'opened' : 'closed'}`);
  }

  private state(): MenuState {
    const c = lobbyControls;
    return {
      mode: settings.mode,
      building: building.on,
      changed: building.canUndo,
      results: this.phase === 'done' && !building.on,
      together: c.state === 'connected',
      host: c.host,
      code: c.room,
      opponent: c.opponent,
      carOff: this.carOff && !building.on,
      unsaved: course.ready < 0 && findTrack(savedTracks(), course.title)?.code !== course.code,
      micOn: c.micOn,
      muted: c.micMuted,
      asking: this.asking,
    };
  }

  private press(button: MenuButton): void {
    const state = this.state();
    // Leaving a friend, or throwing away what has been built, takes a second press.
    const asks = (button === 'start' && state.together) || (button === 'cancel' && state.changed);
    if (asks && this.asking !== button) {
      this.asking = button;
      this.render();
      return;
    }
    this.asking = '';
    switch (button) {
      case 'undo':
      case 'redo':
      case 'loop':
      case 'clear':
        buildStep(BUILD_STEPS[button]);
        this.render();
        return;
      case 'settings':
        this.go('settings');
        return;
      case 'tracks':
        this.trackPages?.reset();
        this.go('tracks');
        if (state.unsaved) this.trackPages?.saveTable();
        return;
      case 'mute':
        lobbyControls.toggleMute();
        this.render();
        return;
      case 'finish':
        // With something wrong, it stays open to say what.
        if (building.report.problems.length === 0) this.setOpen(false);
        finishBuilding();
        return;
      default:
        this.setOpen(false);
    }
    if (button === 'again' || button === 'restart') startRace();
    else if (button === 'put-back') putCarBack();
    else if (button === 'cancel') cancelBuilding();
    else if (button === 'setup' || button === 'design') startScreen.setup(button === 'design');
    else if (button === 'start') startScreen.show();
  }

  private pressVersion(): void {
    this.presses++;
    if (this.presses < DEV_PRESSES) {
      this.render();
      return;
    }
    this.presses = 0;
    setSetting('dev', !settings.dev);
    this.settingsPage = settings.dev ? 'developer' : 'moving';
    this.render();
  }

  private addRows(ui: PanelUi): void {
    for (const row of CHOICE_ROWS) {
      ui.setText(`row-${row.id}-label`, row.label);
      for (let i = 0; i < MAX_OPTIONS; i++) {
        const option = row.options[i];
        ui.show(`row-${row.id}-${i}`, option !== undefined);
        if (option === undefined) {
          continue;
        }
        ui.setText(`row-${row.id}-${i}`, option[1]);
        ui.on(`row-${row.id}-${i}`, () => {
          if (row.current() !== option[0]) {
            row.choose(option[0]);
          }
          this.render();
        });
      }
    }
    SKIN_TONES.forEach((tone, i) => {
      ui.asset.getElementById(`skin-${i}-dot`)?.setProperties({
        backgroundColor: `#${tone.toString(16).padStart(6, '0')}`,
      });
      ui.on(`skin-${i}`, () => setSetting('skin', i));
    });
    const step = (direction: 1 | -1) => {
      const height = stepHeight(
        body.choice.height,
        ownHeight(),
        direction,
        MIN_CHARACTER_HEIGHT,
        MAX_CHARACTER_HEIGHT,
        DEFAULT_CHARACTER_HEIGHT,
      );
      chooseBody({ height, seated: body.choice.seated });
      this.render();
    };
    ui.on('height-down', () => step(-1));
    ui.on('height-up', () => step(1));
    ui.on('height-own', () => {
      chooseBody({ height: 0, seated: body.choice.seated });
      this.render();
    });
  }

  private render(): void {
    const { ui, tracks, open, page } = this;
    if (ui == null || tracks == null) {
      return;
    }
    ui.setVisible(open && page !== 'tracks');
    tracks.setVisible(open && page === 'tracks');
    this.trackPages?.render(open && page === 'tracks', this.world.visibilityState.peek() !== VisibilityState.NonImmersive);
    if (!open) return;
    ui.show('menu-page-main', page === 'game');
    ui.show('menu-page-settings', page === 'settings');
    if (page === 'game') this.renderGame(ui);
    else if (page === 'settings') this.renderSettings(ui);
  }

  private renderGame(ui: PanelUi): void {
    const state = this.state();
    const results = state.results ? raceResults() : [];
    ui.setText('menu-title', menuTitle(state, results));
    ui.setText('menu-company', menuCompany(state));
    ui.setText('menu-note', askingNote(state) || ' ');
    ui.show('menu-now', !state.results);
    ui.show('menu-results', state.results);
    if (state.results) this.renderResults(ui, results, state);
    else if (state.building) {
      const { report, hint } = building;
      const wrong = report.problems[0]?.text;
      const lanes = compareLanes(report);
      ui.setText(
        'menu-track',
        hint || (wrong ? `${wrong}.` : `Ready to race: ${report.lap.toFixed(1)} m, about ${report.seconds.toFixed(1)} s a lap.`),
      );
      ui.setText('menu-about', lanes ? `${lanes.lengths}. ${lanes.verdict}.` : 'Join parts up until the loop closes.');
    } else {
      ui.setText('menu-track', course.name);
      ui.setText('menu-about', `${rulesName(settings, state.together ? state.opponent || 'your friend' : '')}.`);
    }

    const buttons = menuButtons(state);
    const ready = building.report.problems.length === 0;
    for (const id of MENU_BUTTONS) {
      const words = buttons[id];
      ui.show(`menu-${id}`, words !== undefined);
      if (words === undefined) continue;
      ui.setText(`menu-${id}`, words);
      const starts = state.building ? id === 'finish' && ready : state.results ? id === 'again' : id === 'close';
      this.paint(id, starts || id === state.asking ? GO : LOOK.button);
    }
  }

  private readonly painted = new Map<MenuButton, string>();
  private paint(id: MenuButton, color: string): void {
    if (this.painted.get(id) === color) return;
    this.painted.set(id, color);
    this.ui?.asset.getElementById(`menu-${id}`)?.setProperties({ backgroundColor: color });
  }

  private renderResults(ui: PanelUi, results: readonly Result[], state: MenuState): void {
    const other = state.together ? state.opponent || 'Your friend' : 'Computer';
    for (let i = 0; i < 2; i++) {
      const result = results[i];
      ui.show(`result-${i}`, result !== undefined);
      if (!result) continue;
      const { place, name, time, best } = resultLine(result, other);
      ui.setText(`result-${i}-place`, place);
      ui.setText(`result-${i}-name`, name);
      ui.setText(`result-${i}-time`, time);
      ui.setText(`result-${i}-best`, best);
    }
  }

  private renderSettings(ui: PanelUi): void {
    const { choices } = this;
    const at = this.settingsPage === 'developer' && !settings.dev ? 'moving' : this.settingsPage;
    for (const page of PAGES) {
      ui.show(`settings-${page}`, page === at);
      choices.fill(`settings-tab-${page}`, page === at, LOOK.well);
    }
    ui.show('settings-tab-developer', settings.dev);
    ui.setText('settings-note', SETTINGS_NOTES[at] || ' ');
    const left = DEV_PRESSES - this.presses;
    ui.setText('settings-version', this.presses >= 2 ? `${left} more for Developer ${settings.dev ? 'off' : 'on'}` : `Version ${VERSION}`);
    // Mute is offered only while the microphone is open.
    const c = lobbyControls;
    const micNote = c.micError ? 'Unavailable' : !c.micOn ? 'On only with a friend, once allowed on the page' : '';
    ui.show('row-mic-note', micNote !== '');
    ui.setText('row-mic-note', micNote);
    for (const row of CHOICE_ROWS) {
      const current = row.current();
      row.options.forEach(([value], i) => {
        const id = `row-${row.id}-${i}`;
        ui.show(id, row.id !== 'mic' || micNote === '');
        choices.fill(id, value === current);
      });
    }
    SKIN_TONES.forEach((_, i) => {
      choices.ring(`skin-${i}-dot`, i === settings.skin);
    });
    ui.setText('height-value', heightShown(body.choice.height, ownHeight()));
    choices.fill('height-own', body.choice.height <= 0);
  }
}
