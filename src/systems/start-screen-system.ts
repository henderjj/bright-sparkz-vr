import { createSystem, InputComponent, type UIKitMLAsset, VisibilityState } from '@iwsdk/core';
import { codeShown, lobbyScreen, type PlayMode, type StartPage, typeCode } from '../game-flow.js';
import { onSettingChange, setSetting } from '../live-settings.js';
import { lobbyControls, onLobbyChange } from '../net/lobby-controls.js';
import { makeRoomCode, normaliseRoomCode } from '../net/lobby-protocol.js';
import { settings } from '../settings.js';
import { againWords, QUICK_RACE, type SetupMode } from '../setup.js';
import { frameDelta } from '../sim/frame-clock.js';
import { building } from './build-state.js';
import { OPEN_MENU_EVENT } from './net-system.js';
import { PanelCars } from './panel-car.js';
import { dress } from './panel-look.js';
import { PanelUi } from './panel-ui.js';
import { startRace, stopRace } from './race-system.js';
import { SetupPages } from './setup-pages.js';
import { chooseTrack, course } from './track-system.js';

/** Where the start screen stands in VR: ahead of the head and a little below the eyes, m. */
const DISTANCE = 1.3;
const DROP = 0.2;
/** Turned further than this from the screen, the player gets it put back in front of them, rad. */
const REPLACE_ANGLE = 1.2;
/** How long "your opponent has joined" shows before the game starts, ms. */
const READY_MS = 1500;
const KEYS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const PAGE_IDS: Record<StartPage, string> = {
  home: 'start-home',
  setup: 'start-setup-page',
  join: 'start-join-page',
  lobby: 'start-lobby-page',
};

interface StartScreenDebug {
  readonly page: StartPage | null;
  readonly mode: PlayMode | null;
  readonly visible: boolean;
  readonly typed: string;
  /** The set-up screen's tab and slot, and how many cars stand on the panel. */
  readonly setup: { mode: SetupMode; stage: string; cars: number };
  /** Straight to the table, driving free, as Start driving does. */
  skip(): void;
  /** Whether button or card `id` shows as chosen. */
  chosen(id: string): boolean;
  click(id: string): boolean;
  text(id: string): string | undefined;
  shown(id: string): boolean;
  /** Where the screen stands in VR, floor space. */
  position(): number[];
}

/** Lets the game menu bring the main menu back, and others know whether it is up. */
export const startScreen = {
  up: false,
  /** The game menu is open: this screen stands aside for it. Set by the game menu. */
  aside: false,
  /** It is up over a game that goes on: Back returns to that. */
  inGame: false,
  /** The main menu, leaving any game with a friend. */
  show: (): void => undefined,
  /** The set-up screen over the game being played, on Design or as it stands. */
  setup: (_design: boolean): void => undefined,
  /** One screen back. */
  back: (): void => undefined,
  /** Start a game for the practice opponent to join. */
  practice: (): void => undefined,
};

/**
 * The main menu and the set-up screen (docs/start-and-menu.md), used in VR
 * with a controller ray, or on the flat page with the mouse.
 *
 * - Quick race, or Race again once they have raced: straight on to the grid.
 * - Single player and Track designer: the set-up screen (SetupPages).
 * - Host a game: makes a four-letter code to give a friend.
 * - Join a game: a keypad for the friend's code (letters on a keyboard type
 *   it on the flat page). On the flat page, the code can also be joined as
 *   the practice opponent, which reloads the page as the bot
 *   (src/systems/opponent-bot-system.ts).
 * - Settings: the game menu's Settings, which this screen stands aside for.
 *
 * With a code it waits on the lobby page until the opponent has joined, then
 * gets out of the way by itself; "Start playing" doesn't wait. Once a game
 * has started nothing is shown in front of the player; the game menu (the
 * left controller's menu button) can bring this screen back, or its set-up
 * screen over a game that goes on, with a friend or without. A page opened
 * from a link with a code goes straight to the lobby page, one with a track
 * in its link to the set-up screen, and the practice opponent's own page
 * never shows it.
 */
export class StartScreenSystem extends createSystem({}) {
  private ui: PanelUi | null = null;
  private page: StartPage | null = 'home';
  private mode: PlayMode | null = null;
  private typed = '';
  private needsPlace = true;
  private readySince = 0;
  private setup: SetupPages | null = null;
  private cars: PanelCars | null = null;

  init(): void {
    const asset = this.world.getSceneObject<UIKitMLAsset>('start-panel');
    const entity = this.world.getSceneEntity('start-panel');
    if (asset == null || entity == null) {
      console.warn('[Start] no start screen in the scene');
      return;
    }
    const ui = new PanelUi(asset, entity, 'start-root', this.cleanupFuncs);
    this.ui = ui;
    dress(ui, 'start-root');
    const cars = new PanelCars(ui, 'start-root', this.cleanupFuncs);
    this.cars = cars;
    const setup = new SetupPages(
      ui,
      cars,
      () => {
        if (startScreen.inGame) this.close();
        else this.playAs('solo');
      },
      this.cleanupFuncs,
    );
    this.setup = setup;
    const openSetup = (design: boolean, inGame = false) => {
      setup.open(design, inGame);
      this.go('setup');
    };

    ui.on('start-again', () => this.again());
    ui.on('start-single', () => openSetup(false));
    ui.on('start-designer', () => openSetup(true));
    ui.on('start-settings', () => window.dispatchEvent(new Event(OPEN_MENU_EVENT)));
    ui.on('start-exit', () => this.world.exitXR());
    ui.on('setup-back', () => this.back());
    ui.on('start-host', () => this.startLobby('host'));
    ui.on('start-join', () => {
      this.typed = '';
      this.showJoinError(false);
      this.go('join');
    });
    for (const key of KEYS) {
      ui.on(`key-${key}`, () => this.type(key));
    }
    ui.on('key-del', () => this.type('del'));
    ui.on('start-join-back', () => this.back());
    ui.on('start-join-go', () => this.joinTyped(false));
    ui.on('start-join-bot', () => this.joinTyped(true));
    ui.on('start-lobby-back', () => {
      lobbyControls.leave();
      this.mode = null;
      this.go('home');
    });
    ui.on('start-lobby-play', () => this.close());

    startScreen.setup = (design) => {
      openSetup(design, true);
      startScreen.inGame = true;
    };
    startScreen.back = () => this.back();
    startScreen.show = () => {
      if (lobbyControls.room) {
        lobbyControls.leave();
      }
      this.mode = null;
      // Nobody is driving any more.
      stopRace();
      this.go('home');
    };
    startScreen.practice = () => {
      if (lobbyControls.room) lobbyControls.leave();
      this.startLobby('practice');
    };

    // Typing a lobby code on the flat page. Captured ahead of the game's own
    // keys (P, B, V and the rest), which would otherwise act on the letters.
    const onKey = (event: KeyboardEvent) => {
      if (this.page !== 'join' || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const key = event.key.toUpperCase();
      if (key === 'BACKSPACE') {
        this.type('del');
      } else if (key === 'ENTER') {
        this.joinTyped(false);
      } else if (key === 'ESCAPE') {
        this.go('home');
      } else if (/^[A-Z]$/.test(key)) {
        this.type(key);
      } else {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, { capture: true });

    const onHome = () => {
      if (this.page === 'home') this.showHome();
    };
    for (const changed of [course.changed, course.renamed, building.changed]) {
      changed.add(onHome);
      this.cleanupFuncs.push(() => changed.delete(onHome));
    }
    this.cleanupFuncs.push(
      () => window.removeEventListener('keydown', onKey, { capture: true }),
      onLobbyChange(() => this.showLobby()),
      onSettingChange(onHome),
      this.world.visibilityState.subscribe((visibility) => {
        // Put the screen in front of the player each time VR starts.
        this.needsPlace = true;
        const flat = visibility === VisibilityState.NonImmersive;
        ui.show('start-join-bot', flat);
        ui.show('start-exit', !flat);
        ui.show('start-home-hint', !flat);
      }),
    );

    if (settings.bot) {
      // The practice opponent's page plays from the PC; there's no one to choose.
      this.page = null;
    } else if (lobbyControls.room) {
      // Opened from a link with a lobby code: NetSystem has joined it already.
      this.mode = 'link';
      this.page = 'lobby';
    } else if ((new URLSearchParams(location.search).get('track') ?? '').length > 1) {
      // Opened from a friend's link to a track of theirs: show it.
      setup.open(false);
      this.page = 'setup';
    }
    this.render();

    const self = this;
    (window as unknown as { __startScreen: StartScreenDebug }).__startScreen = {
      get page() {
        return self.page;
      },
      get mode() {
        return self.mode;
      },
      get visible() {
        return ui.visible;
      },
      get typed() {
        return self.typed;
      },
      get setup() {
        return { mode: setup.mode, stage: setup.stage, cars: cars.standing };
      },
      skip: () => {
        setSetting('mode', 'free');
        this.playAs('solo');
      },
      chosen: (id) => setup.choices.has(id),
      click: (id) => ui.click(id),
      text: (id) => ui.text(id),
      shown: (id) => ui.isShown(id),
      position: () => ui.object.position.toArray(),
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const ui = this.ui;
    startScreen.up = this.page !== null;
    if (ui == null) {
      return;
    }
    const shown = this.page !== null && !startScreen.aside;
    if (shown !== ui.visible) {
      // Back from the game menu, it stands where the player is looking now.
      this.needsPlace ||= shown;
      ui.setVisible(shown);
    }
    this.cars?.update(delta, shown && (this.page === 'home' || this.page === 'setup'));
    if (this.page === null) {
      return;
    }
    if (shown && this.input.xr.gamepads.right?.getButtonDown(InputComponent.B_Button)) this.back();
    if (this.readySince > 0 && performance.now() - this.readySince > READY_MS) {
      this.close();
      return;
    }
    if (this.world.visibilityState.peek() !== VisibilityState.Visible) {
      return;
    }
    const head = this.player.head;
    if (this.needsPlace || ui.angleFromHead(head) > REPLACE_ANGLE) {
      this.needsPlace = false;
      ui.place(head, DISTANCE, DROP);
    }
  }

  /** One screen back, as B does: to the main menu, or the game this is over. A lobby is left only with its own button. */
  private back(): void {
    if (startScreen.inGame) this.close();
    else if (this.page === 'setup' || this.page === 'join') this.go('home');
  }

  private playAs(mode: PlayMode): void {
    this.mode = mode;
    console.info(`[Start] playing ${mode}`);
    this.close();
  }

  /** The main menu's big button: the last race again, a first one, or back to a track half built. */
  private again(): void {
    if (building.on) {
      this.playAs('solo');
      return;
    }
    if (!settings.raced) {
      chooseTrack(0);
      for (const [key, value] of Object.entries(QUICK_RACE)) setSetting(key as keyof typeof QUICK_RACE, value);
      setSetting('raced', true);
    }
    this.playAs('solo');
    startRace();
  }

  private startLobby(mode: 'practice' | 'host'): void {
    this.mode = mode;
    console.info(`[Start] ${mode === 'practice' ? 'practice opponent' : 'new lobby'}`);
    lobbyControls.join(makeRoomCode());
    this.go('lobby');
  }

  private type(key: string): void {
    this.typed = typeCode(this.typed, key);
    this.showJoinError(false);
    this.ui?.setText('start-code', codeShown(this.typed));
  }

  private joinTyped(asBot: boolean): void {
    const code = normaliseRoomCode(this.typed);
    if (code === null) {
      this.showJoinError(true);
      return;
    }
    if (asBot) {
      // The practice opponent is set up as the page loads.
      const url = new URL(location.href);
      url.searchParams.set('room', code);
      url.searchParams.set('bot', '1');
      location.replace(url);
      return;
    }
    this.mode = 'join';
    lobbyControls.join(code);
    this.go('lobby');
  }

  private showJoinError(visible: boolean): void {
    this.ui?.show('start-join-error', visible);
  }

  private close(): void {
    this.page = null;
    startScreen.inGame = false;
    this.readySince = 0;
    this.render();
  }

  private go(page: StartPage): void {
    startScreen.inGame = false;
    this.page = page;
    this.readySince = 0;
    this.render();
  }

  private render(): void {
    const ui = this.ui;
    if (ui == null) {
      return;
    }
    if (this.page === null) {
      ui.setVisible(false);
      return;
    }
    if (!ui.visible) {
      this.needsPlace = true;
    }
    ui.setVisible(!startScreen.aside);
    for (const page of Object.keys(PAGE_IDS) as StartPage[]) {
      ui.show(PAGE_IDS[page], page === this.page);
    }
    if (this.page === 'setup') this.setup?.render();
    else this.setup?.hide();
    if (this.page === 'home') this.showHome();
    if (this.page === 'join') {
      ui.setText('start-code', codeShown(this.typed));
    }
    this.showLobby();
  }

  /** Fill in the main menu's big button. */
  private showHome(): void {
    const { title, about } = againWords(settings.raced, building.on, settings, course.name);
    this.ui?.setText('start-again-title', title);
    this.ui?.setText('start-again-about', about);
    this.setup?.renderAgain();
  }

  /** Fill in the lobby page, and start the game once the opponent has joined. */
  private showLobby(): void {
    const ui = this.ui;
    if (ui == null || this.page !== 'lobby') {
      return;
    }
    const c = lobbyControls;
    const screen = lobbyScreen(
      this.mode ?? 'link',
      c.state,
      c.room,
      c.detail,
      c.opponent,
      `${location.host}${location.pathname.replace(/\/$/, '')}`,
    );
    ui.setText('start-lobby-title', screen.title);
    ui.setText('start-lobby-status', screen.status);
    ui.setText('start-lobby-help', screen.help);
    ui.show('start-lobby-help', screen.help !== '');
    ui.setText('start-lobby-play', screen.ready ? 'Start playing' : 'Play while waiting');
    if (screen.ready && this.readySince === 0) {
      this.readySince = performance.now();
    } else if (!screen.ready) {
      this.readySince = 0;
    }
  }
}
