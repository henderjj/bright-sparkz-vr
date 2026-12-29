import { createSystem, InputComponent, type UIKitMLAsset, VisibilityState } from '@iwsdk/core';
import { codeShown, lobbyScreen, type PlayMode, type StartPage, typeCode } from '../game-flow.js';
import { onSettingChange, setSetting } from '../live-settings.js';
import { lobbyControls, onLobbyChange } from '../net/lobby-controls.js';
import { makeRoomCode, normaliseRoomCode } from '../net/lobby-protocol.js';
import { draftCode } from '../saved-tracks.js';
import { settings } from '../settings.js';
import { againWords, QUICK_RACE, type SetupMode } from '../setup.js';
import { frameDelta } from '../sim/frame-clock.js';
import { building } from './build-state.js';
import { NamePage, type Naming } from './name-page.js';
import { OPEN_MENU_EVENT } from './net-system.js';
import { PanelCars } from './panel-car.js';
import { dress } from './panel-look.js';
import { PanelUi } from './panel-ui.js';
import { raceInfo } from './race-info.js';
import { startRace, stopRace } from './race-system.js';
import { SetupPages } from './setup-pages.js';
import { chime } from './sound-system.js';
import { importFiles } from './track-files.js';
import { chooseTrack, course } from './track-system.js';

/** Where the start screen stands in VR: ahead of the head and a little below the eyes, m. */
const DISTANCE = 1.3;
const DROP = 0.2;
/** Turned further than this from the screen, the player gets it put back in front of them, rad. */
const REPLACE_ANGLE = 1.2;
/** A friend who drops out and is back this soon finds the game as it was: no set-up screen comes up over it, ms. */
const BLIP_MS = 20000;
const KEYS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const PAGE_IDS: Record<StartPage, string> = {
  home: 'start-home',
  setup: 'start-setup-page',
  join: 'start-join-page',
  lobby: 'start-lobby-page',
  name: 'start-name-page',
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
  /** Import backup files, as picking them does. */
  importFiles(files: File[]): Promise<void>;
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
  /** Ask for a track's name, over whatever is going on, and go back to it. */
  name: (_naming: Naming): void => undefined,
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
 * - Host a game: the set-up screen too, with a four-letter code at the top to
 *   give a friend.
 * - Join a game: a keypad for the friend's code (letters on a keyboard type
 *   it on the flat page), which joins at the fourth letter. On the flat page,
 *   the code can also be joined as the practice opponent, which reloads the
 *   page as the bot (src/systems/opponent-bot-system.ts).
 * - Settings: the game menu's Settings, which this screen stands aside for.
 *
 * Whoever joins waits on the lobby page until the two are connected. Then the
 * set-up screen comes up for both, whatever the host was doing meanwhile, and
 * goes for both when the race is started or one of them starts building. Once a game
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
  /** A friend is here, and when the last one went. */
  private together = false;
  private leftAt = -Infinity;
  /** The code being typed is the practice opponent's to join. */
  private asBot = false;
  private setup: SetupPages | null = null;
  private cars: PanelCars | null = null;
  private naming: NamePage | null = null;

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
        else this.playAs(this.mode === 'host' ? 'host' : 'solo');
      },
      () => startScreen.show(),
      (naming) => startScreen.name(naming),
      this.cleanupFuncs,
    );
    this.setup = setup;
    const openSetup = (design: boolean, inGame = false) => {
      setup.open(design, inGame);
      this.go('setup');
    };

    const names = new NamePage(ui);
    this.naming = names;
    startScreen.name = (naming) => {
      const { page } = this;
      const { inGame } = startScreen;
      names.open({
        ...naming,
        done: (name) => {
          // Back to where the name was asked for.
          this.show(page, inGame);
          naming.done(name);
        },
      });
      this.show('name', inGame || page === null);
    };

    ui.on('start-again', () => this.again());
    ui.on('start-single', () => openSetup(false));
    ui.on('start-designer', () => openSetup(true));
    ui.on('start-settings', () => window.dispatchEvent(new Event(OPEN_MENU_EVENT)));
    ui.on('start-exit', () => this.world.exitXR());
    ui.on('setup-back', () => this.back());
    ui.on('start-host', () => {
      this.startLobby('host');
      openSetup(false);
    });
    ui.on('start-join', () => {
      this.typed = '';
      this.asBot = false;
      this.go('join');
    });
    for (const key of KEYS) {
      ui.on(`key-${key}`, () => this.type(key));
    }
    ui.on('key-del', () => this.type('del'));
    ui.on('start-join-back', () => this.back());
    ui.on('start-join-bot', () => {
      this.asBot = !this.asBot;
      this.render();
    });
    ui.on('start-lobby-back', () => {
      // A wrong letter can be put right.
      const retry = this.mode === 'join';
      lobbyControls.leave();
      this.mode = null;
      this.go(retry ? 'join' : 'home');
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
      this.go('lobby');
    };

    // Typing a lobby code on the flat page. Captured ahead of the game's own
    // keys (P, B, V and the rest), which would otherwise act on the letters.
    const onKey = (event: KeyboardEvent) => {
      if (this.page === 'name' && !startScreen.aside && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (!names.onKey(event.key)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (this.page !== 'join' || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const key = event.key.toUpperCase();
      if (key === 'BACKSPACE') {
        this.type('del');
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
    // When one of two players starts something, the other's set-up screen makes way for it.
    const onStarted = () => {
      if (this.page === 'setup' && lobbyControls.state === 'connected') this.close();
    };
    const onBuilding = () => {
      if (building.on) onStarted();
    };
    // Race on it: both players choose the race on what they built.
    const onFinished = () => {
      if (settings.bot) return;
      setup.open(false, settings.raced || !lobbyControls.host);
      this.show('setup', true);
    };
    building.finished.add(onFinished);
    raceInfo.started.add(onStarted);
    building.changed.add(onBuilding);
    this.cleanupFuncs.push(
      () => raceInfo.started.delete(onStarted),
      () => building.finished.delete(onFinished),
      () => building.changed.delete(onBuilding),
      () => window.removeEventListener('keydown', onKey, { capture: true }),
      onLobbyChange(() => {
        this.followFriend();
        this.showLobby();
      }),
      onSettingChange(onHome),
      this.world.visibilityState.subscribe((visibility) => {
        // Put the screen in front of the player each time VR starts.
        this.needsPlace = true;
        const flat = visibility === VisibilityState.NonImmersive;
        setup.flat = flat;
        if (this.page === 'setup') setup.render();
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
      importFiles: (files) => importFiles(files, setup.say),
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
    if (this.page === 'name') this.naming?.cancel();
    else if (startScreen.inGame) this.close();
    else if (this.page === 'setup' || this.page === 'join') {
      // A game nobody has joined yet: nothing to ask about.
      if (lobbyControls.room) lobbyControls.leave();
      this.mode = null;
      this.go('home');
    }
  }

  /** Notice a friend arriving: a chime, and the set-up screen for both, over whatever the host was doing while they waited. */
  private followFriend(): void {
    const { state } = lobbyControls;
    if (state === 'connected') {
      if (this.together) return;
      this.together = true;
      const back = performance.now() - this.leftAt < BLIP_MS;
      if (settings.bot) return;
      chime();
      // Already building: the friend joins in at the table, not here.
      if (building.on && lobbyControls.host) this.close();
      else if (this.page === 'setup') startScreen.inGame = true;
      else if (!back || this.page !== null) startScreen.setup(false);
    } else if (state === 'waiting' || state === 'error') {
      if (this.together) this.leftAt = performance.now();
      this.together = false;
    } else if (state === 'idle' || state === 'closed' || state === 'full') {
      this.together = false;
      this.leftAt = -Infinity;
    }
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
  }

  private type(key: string): void {
    const was = this.typed;
    this.typed = typeCode(was, key);
    this.ui?.setText('start-code', codeShown(this.typed));
    // The fourth letter joins: there is nothing else to say.
    if (this.typed.length > was.length) this.joinTyped();
  }

  private joinTyped(): void {
    const code = normaliseRoomCode(this.typed);
    if (code === null) return;
    if (this.asBot) {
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

  private close(): void {
    this.page = null;
    startScreen.inGame = false;
    this.render();
  }

  private go(page: StartPage): void {
    this.show(page, false);
  }

  /** `inGame`: over a game that goes on, which Back returns to. */
  private show(page: StartPage | null, inGame: boolean): void {
    startScreen.inGame = inGame && page !== null;
    this.page = page;
    this.render();
  }

  private render(): void {
    const ui = this.ui;
    // At once, not at the next frame: the game menu goes by it as it opens.
    startScreen.up = this.page !== null;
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
      this.setup?.choices.fill('start-join-bot', this.asBot);
    }
    this.showLobby();
  }

  /** Fill in the main menu's big button. */
  private showHome(): void {
    const { title, about } = againWords(settings.raced, building.on, settings, course.name);
    this.ui?.setText('start-again-title', title);
    this.ui?.setText('start-again-about', about);
    this.ui?.setText('start-designer-about', draftCode() ? 'Your unfinished track is waiting.' : 'Build a track, or change one.');
    this.setup?.renderAgain();
  }

  /** Fill in the lobby page. */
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
  }
}
