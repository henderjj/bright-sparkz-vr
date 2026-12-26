import { createSystem, InputComponent, type UIKitMLAsset, VisibilityState } from '@iwsdk/core';
import { heightShown, menuLobbyLine, stepHeight } from '../game-flow.js';
import { changeSetting, type LiveItem, LIVE_ITEMS, MAX_OPTIONS, onSettingChange } from '../live-settings.js';
import { lobbyControls, onLobbyChange } from '../net/lobby-controls.js';
import { PLAYER_COLORS } from '../scene-assets/avatar.scene-asset.js';
import { SKIN_TONES } from '../scene-assets/hand.scene-asset.js';
import { myCar, settings } from '../settings.js';
import { DEFAULT_CHARACTER_HEIGHT, EYES_BELOW_TOP, MAX_CHARACTER_HEIGHT, MIN_CHARACTER_HEIGHT } from '../sim/body-height.js';
import { SAVE_SLOTS, savedTracks, saveTrack, trackLink } from '../saved-tracks.js';
import { CAR_MODELS, type CarModel, carIn, type RaceStyle } from '../sim/slot-car.js';
import { READY_TRACKS } from '../sim/tracks.js';
import { body, chooseBody } from './body-height-system.js';
import { OPEN_MENU_EVENT } from './net-system.js';
import { PanelUi } from './panel-ui.js';
import { buildStep, cancelBuilding, finishBuilding, startBuilding } from './editor-system.js';
import { building } from './build-state.js';
import { netLink } from './net-system.js';
import { clearRecord } from './trial-system.js';
import { startRace, stopRace } from './race-system.js';
import { knockCarOff, putCarBack } from './slot-car-system.js';
import { startScreen } from './start-screen-system.js';
import { chooseCode, chooseTrack, course } from './track-system.js';

/** Where the menu stands in VR when opened: ahead of the head and a little below the eyes, m. */
const DISTANCE = 1.3;
const DROP = 0.2;

/** The ring round the colour in effect, and round the others. */
const SWATCH_ON = '#1d1d1d';
const SWATCH_OFF = 'rgba(0, 0, 0, 0)';

/**
 * A row of choice buttons in the menu (`row-<id>-0` to `-3` in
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

/** The rows of choice buttons: the lobby's, standing or seated play, then the live settings. */
const CHOICE_ROWS: readonly ChoiceRow[] = [
  {
    id: 'mic',
    label: 'My microphone',
    options: [
      ['0', 'On'],
      ['1', 'Muted'],
    ],
    current: () => yesNo(lobbyControls.micMuted),
    choose: (value) => {
      if ((value === '1') !== lobbyControls.micMuted) {
        lobbyControls.toggleMute();
      }
    },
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
      ['0', 'Standing'],
      ['1', 'Seated'],
    ],
    current: () => yesNo(body.choice.seated),
    choose: (value) => chooseBody({ height: body.choice.height, seated: value === '1' }),
  },
  ...LIVE_ITEMS.map((item): ChoiceRow => ({
    id: item.key,
    label: item.label,
    options: item.options,
    current: () => item.current(settings),
    choose: (value) => changeSetting(item, value),
  })),
];

/** The player's own height, m, from their upright eyes in VR (NaN before it is measured). */
function ownHeight(): number {
  return body.eye - body.offset + EYES_BELOW_TOP;
}

const CAR_ABOUT: Record<CarModel, string> = {
  hypercar: 'Balanced. A good first car.',
  eighties: 'The fastest on a straight, and slower to change direction.',
  sixties: 'Slides early, and is easy to catch.',
  grandprix: 'Small and light. Quick away, and lively in a bend.',
};
const STYLE_ABOUT: Record<RaceStyle, string> = {
  traditional: 'Small sixties cars on plain track, for everyone at the table.',
  modern: "Today's bigger cars on track with kerbs, for everyone at the table.",
};
const CAR_ROW = LIVE_ITEMS.find((item) => item.key === 'car')!;
/** The race number is stepped rather than picked from a row. */
const NUMBER_ITEM: LiveItem = { key: 'number', label: 'Race number', options: [], current: (s) => String(s.number) };
const SKIN_ITEM: LiveItem = { key: 'skin', label: 'Your hands', options: [], current: (s) => String(s.skin) };
const joinedLobby = () => netLink.connected;

/** The menu's pages. */
const TABS = ['race', 'track', 'car', 'you', 'view'] as const;
type Tab = (typeof TABS)[number];

interface GameMenuDebug {
  readonly open: boolean;
  toggle(open?: boolean): void;
  click(id: string): boolean;
  text(id: string): string | undefined;
  shown(id: string): boolean;
  /** Whether choice button or swatch `id` shows as the one in effect. */
  selected(id: string): boolean;
  position(): number[];
}

/**
 * The game menu, opened and closed with Y on the left controller (the menu
 * button, ≡, does it too where the browser passes it on; SteamVR and others
 * often keep it), or M or the panel's Game menu button on the flat page.
 * Nothing pauses while it is open. It stands in front of the player where
 * they were looking when they opened it. Every setting shows all its
 * choices, the one in effect highlighted, so one press picks any of them,
 * on five pages: Race (and Practice, shortcuts straight to a situation to
 * test), Track, Car, You (colour, hands, standing or seated, height) and View. In a
 * lobby, the lobby's state and the two voices show under every page.
 */
export class GameMenuSystem extends createSystem({}) {
  private ui: PanelUi | null = null;
  private open = false;
  private tab: Tab = 'race';
  private trackNote = '';
  private selected = new Map<string, boolean>();

  init(): void {
    const asset = this.world.getSceneObject<UIKitMLAsset>('menu-panel');
    const entity = this.world.getSceneEntity('menu-panel');
    if (asset == null || entity == null) {
      console.warn('[Menu] no game menu in the scene');
      return;
    }
    const ui = new PanelUi(asset, entity, 'menu-root', this.cleanupFuncs);
    this.ui = ui;

    ui.on('menu-close', () => this.setOpen(false));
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
    PLAYER_COLORS.forEach((color, i) => {
      asset.getElementById(`coat-${i}-dot`)?.setProperties({ backgroundColor: `#${color.toString(16).padStart(6, '0')}` });
      ui.on(`coat-${i}`, () => {
        lobbyControls.setColor(i);
        this.render();
      });
    });
    SKIN_TONES.forEach((tone, i) => {
      asset.getElementById(`skin-${i}-dot`)?.setProperties({ backgroundColor: `#${tone.toString(16).padStart(6, '0')}` });
      ui.on(`skin-${i}`, () => changeSetting(SKIN_ITEM, String(i)));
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
    ui.on('menu-start', () => {
      this.setOpen(false);
      startScreen.show();
    });
    ui.on('menu-restart', () => {
      this.setOpen(false);
      startRace();
    });
    ui.on('menu-stop', () => {
      this.setOpen(false);
      stopRace();
    });
    ui.on('menu-clear', () => clearRecord());
    const stepNumber = (by: number) => {
      const item = NUMBER_ITEM;
      changeSetting(item, String(((settings.number - 1 + by + 99) % 99) + 1));
    };
    ui.on('number-down', () => stepNumber(-1));
    ui.on('number-up', () => stepNumber(1));
    ui.on('number-ten', () => stepNumber(10));
    for (const tab of TABS) ui.on(`tab-${tab}`, () => this.showTab(tab));
    READY_TRACKS.forEach((_, i) => ui.on(`track-${i}`, () => chooseTrack(i)));
    for (let i = 0; i < SAVE_SLOTS; i++) {
      ui.on(`own-${i}`, () => {
        const code = savedTracks()[i];
        if (code) chooseCode(code);
      });
      ui.on(`keep-${i}`, () => {
        this.trackNote = saveTrack(i, course.code) ? `Kept as track ${i + 1}.` : "This browser won't keep tracks.";
        this.render();
      });
    }
    ui.on('track-link', () => this.copyLink());
    ui.on('build-start', () => {
      this.setOpen(false);
      startBuilding();
    });
    for (const step of ['undo', 'redo', 'close', 'clear'] as const) ui.on(`build-${step}`, () => buildStep(step));
    ui.on('build-finish', () => {
      if (building.report.problems.length === 0) this.setOpen(false);
      finishBuilding();
    });
    ui.on('build-cancel', () => {
      this.setOpen(false);
      cancelBuilding();
    });
    const onCourse = () => {
      this.trackNote = '';
      this.render();
    };
    course.changed.add(onCourse);
    const onBuild = () => {
      if (this.open) this.render();
    };
    building.changed.add(onBuild);
    this.cleanupFuncs.push(
      () => course.changed.delete(onCourse),
      () => building.changed.delete(onBuild),
    );
    // Practice shortcuts: one per feature, straight to the situation a headset check needs.
    ui.on('menu-crash', () => {
      this.setOpen(false);
      knockCarOff();
    });
    ui.on('menu-put-back', () => {
      this.setOpen(false);
      putCarBack();
    });
    ui.on('menu-exit', () => {
      this.setOpen(false);
      this.world.exitXR();
    });

    const onOpenEvent = () => this.setOpen(true);
    window.addEventListener(OPEN_MENU_EVENT, onOpenEvent);
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as Element | null)?.closest?.('input, textarea, select') || event.repeat) {
        return;
      }
      if (event.key === 'm' || event.key === 'M') {
        this.setOpen(!this.open);
      } else if (event.key === 'Escape' && this.open) {
        this.setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    this.cleanupFuncs.push(
      () => window.removeEventListener(OPEN_MENU_EVENT, onOpenEvent),
      () => window.removeEventListener('keydown', onKey),
      onLobbyChange(() => this.render()),
      onSettingChange(() => this.render()),
      this.world.visibilityState.subscribe((visibility) => {
        const immersive = visibility !== VisibilityState.NonImmersive;
        ui.show('menu-exit', immersive);
        if (!immersive) {
          // Back on the flat page: a menu opened in VR closes with it.
          this.setOpen(false);
        }
      }),
    );
    ui.setVisible(false);
    this.render();

    const self = this;
    (window as unknown as { __gameMenu: GameMenuDebug }).__gameMenu = {
      get open() {
        return self.open;
      },
      toggle: (open) => this.setOpen(open ?? !this.open),
      click: (id) => ui.click(id),
      text: (id) => ui.text(id),
      shown: (id) => ui.isShown(id),
      selected: (id) => this.selected.get(id) ?? false,
      position: () => ui.object.position.toArray(),
    };
  }

  update(): void {
    const left = this.input.xr.gamepads.left;
    if (left && (left.getButtonDown(InputComponent.Y_Button) || left.getButtonDown(InputComponent.Menu))) {
      this.setOpen(!this.open);
    } else if (this.open && this.input.xr.gamepads.right?.getButtonDown(InputComponent.B_Button)) {
      // B backs out of the menu, as it does elsewhere on the headset.
      this.setOpen(false);
    }
  }

  /** The clipboard, or failing that this page's own address, which can be copied from the browser. */
  private copyLink(): void {
    const link = trackLink(course.code, location.href);
    const say = (note: string) => {
      this.trackNote = note;
      this.render();
    };
    const inAddress = () => {
      history.replaceState(null, '', link);
      say("The link is in the browser's address bar.");
    };
    if (!navigator.clipboard) inAddress();
    else navigator.clipboard.writeText(link).then(() => say('Link copied. Anyone who opens it gets this track.'), inAddress);
  }

  private showTab(tab: Tab): void {
    this.tab = tab;
    this.render();
  }

  private setOpen(open: boolean): void {
    const ui = this.ui;
    if (ui == null || open === this.open) {
      return;
    }
    this.open = open;
    if (open) {
      this.render();
      if (this.world.visibilityState.peek() !== VisibilityState.NonImmersive) {
        ui.place(this.player.head, DISTANCE, DROP);
      }
    }
    ui.setVisible(open);
    console.info(`[Menu] ${open ? 'opened' : 'closed'}`);
  }

  private render(): void {
    const ui = this.ui;
    if (ui == null) {
      return;
    }
    const c = lobbyControls;
    const lobbyLine = menuLobbyLine(c.state, c.room, c.opponent, settings.bot);
    ui.show('menu-lobby', lobbyLine !== '');
    ui.setText('menu-lobby-status', lobbyLine);
    // Mute is offered only while the microphone is open.
    const micNote = c.micError ? 'Unavailable' : !c.micOn ? 'Off (allow it on the page)' : '';
    ui.show('row-mic-note', micNote !== '');
    ui.setText('row-mic-note', micNote);
    for (const row of CHOICE_ROWS) {
      const current = row.current();
      row.options.forEach(([value], i) => {
        const id = `row-${row.id}-${i}`;
        ui.show(id, row.id !== 'mic' || micNote === '');
        this.select(id, value === current);
      });
    }
    for (const tab of TABS) {
      ui.show(`page-${tab}`, tab === this.tab && !(tab === 'track' && building.on));
      this.select(`tab-${tab}`, tab === this.tab);
    }
    ui.show('page-build', this.tab === 'track' && building.on);
    if (building.on) {
      const { report } = building;
      const wrong = report.problems[0]?.text;
      ui.setText(
        'build-about',
        building.hint || (wrong ? `${wrong}.` : `Ready to race: ${report.lap.toFixed(1)} m, about ${report.seconds.toFixed(1)} s a lap.`),
      );
    }
    savedTracks().forEach((code, i) => {
      ui.setText(`own-${i}`, code ? `Track ${i + 1}` : 'Empty');
      this.select(`own-${i}`, code !== null && code === course.code);
    });
    const racing = settings.mode === 'race';
    CAR_ROW.options.forEach(([model], i) => {
      ui.show(
        `row-car-${i}`,
        CAR_MODELS.some((m) => m === model && carIn(settings.style, m) === m),
      );
    });
    ui.setText('number-value', String(settings.number));
    ui.setText('style-about', STYLE_ABOUT[settings.style]);
    ui.setText('car-about', CAR_ABOUT[myCar()]);
    ui.show('menu-clear', settings.mode === 'trial');
    ui.show('row-rivals', settings.mode !== 'trial' && !joinedLobby());
    ui.show('row-laneButton', racing);
    ui.show('row-sameMagnet', racing && joinedLobby());
    ui.show('row-laps', racing);
    ui.show('row-halves', racing);
    ui.show('row-skill', settings.rivals > 0 && settings.mode !== 'trial' && !joinedLobby());
    ui.show('menu-stop', racing);
    ui.setText('menu-restart', racing ? 'Start the race' : 'Back to the grid');
    READY_TRACKS.forEach((_, i) => this.select(`track-${i}`, i === course.ready));
    ui.setText('track-about', this.trackNote || (READY_TRACKS[course.ready]?.about ?? 'A track of your own.'));
    PLAYER_COLORS.forEach((_, i) => this.select(`coat-${i}`, i === c.color));
    SKIN_TONES.forEach((_, i) => this.select(`skin-${i}`, i === settings.skin));
    const own = body.choice.height <= 0;
    ui.setText('height-value', heightShown(body.choice.height, ownHeight()));
    this.select('height-own', own);
  }

  /** Show choice `id` as the one in effect, or not. */
  private select(id: string, on: boolean): void {
    if (this.selected.get(id) === on) {
      return;
    }
    this.selected.set(id, on);
    const element = this.ui?.asset.getElementById(id);
    if (id.startsWith('coat-') || id.startsWith('skin-')) {
      element?.setProperties({ borderColor: on ? SWATCH_ON : SWATCH_OFF });
    } else {
      element?.setProperties({ variant: on ? 'primary' : 'secondary' } as never);
    }
  }
}
