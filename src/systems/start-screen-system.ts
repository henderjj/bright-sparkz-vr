import { createSystem, type UIKitMLAsset, VisibilityState } from '@iwsdk/core';
import { codeShown, lobbyScreen, type PlayMode, type StartPage, typeCode } from '../game-flow.js';
import { lobbyControls, onLobbyChange } from '../net/lobby-controls.js';
import { makeRoomCode, normaliseRoomCode } from '../net/lobby-protocol.js';
import { settings } from '../settings.js';
import { PanelUi } from './panel-ui.js';

/** Where the start screen stands in VR: ahead of the head and a little below the eyes, m. */
const DISTANCE = 1.0;
const DROP = 0.2;
/** Turned further than this from the screen, the player gets it put back in front of them, rad. */
const REPLACE_ANGLE = 1.2;
/** How long "your opponent has joined" shows before the game starts, ms. */
const READY_MS = 1500;
const KEYS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const PAGE_IDS: Record<StartPage, string> = { home: 'start-home', join: 'start-join-page', lobby: 'start-lobby-page' };

interface StartScreenDebug {
  readonly page: StartPage | null;
  readonly mode: PlayMode | null;
  readonly visible: boolean;
  readonly typed: string;
  click(id: string): boolean;
  text(id: string): string | undefined;
  shown(id: string): boolean;
  /** Where the screen stands in VR, floor space. */
  position(): number[];
}

/** Lets the game menu bring the start screen back, and others know whether it is up. */
export const startScreen = {
  up: false,
  show: (): void => undefined,
};

/**
 * The start screen: how to play, chosen in VR with a controller ray (or on
 * the flat page with the mouse) instead of on the browser page before VR.
 *
 * - Play solo.
 * - Solo with the practice opponent: starts a lobby and says how to bring the
 *   practice opponent (a bot page on a PC, src/systems/opponent-bot-system.ts)
 *   into it.
 * - Start a lobby: makes a four-letter code to give a friend.
 * - Join a lobby: a keypad for the friend's code (letters on a keyboard type
 *   it on the flat page). On the flat page, the code can also be joined as
 *   the practice opponent, which reloads the page as the bot.
 *
 * In a lobby it waits on the lobby page until the opponent has joined, then
 * gets out of the way by itself; "Start playing" doesn't wait. Once a game
 * has started nothing is shown in front of the player; the game menu (the
 * left controller's menu button) can bring this screen back. A page opened
 * from a link with a lobby code goes straight to the lobby page, and the
 * practice opponent's own page never shows it.
 */
export class StartScreenSystem extends createSystem({}) {
  private ui: PanelUi | null = null;
  private page: StartPage | null = 'home';
  private mode: PlayMode | null = null;
  private typed = '';
  private needsPlace = true;
  private readySince = 0;

  init(): void {
    const asset = this.world.getSceneObject<UIKitMLAsset>('start-panel');
    const entity = this.world.getSceneEntity('start-panel');
    if (asset == null || entity == null) {
      console.warn('[Start] no start screen in the scene');
      return;
    }
    const ui = new PanelUi(asset, entity, 'start-root', this.cleanupFuncs);
    this.ui = ui;

    ui.on('start-solo', () => this.playAs('solo'));
    ui.on('start-practice', () => this.startLobby('practice'));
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
    ui.on('start-join-back', () => this.go('home'));
    ui.on('start-join-go', () => this.joinTyped(false));
    ui.on('start-join-bot', () => this.joinTyped(true));
    ui.on('start-lobby-back', () => {
      lobbyControls.leave();
      this.mode = null;
      this.go('home');
    });
    ui.on('start-lobby-play', () => this.close());

    startScreen.show = () => {
      if (lobbyControls.room) {
        lobbyControls.leave();
      }
      this.mode = null;
      this.go('home');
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

    this.cleanupFuncs.push(
      () => window.removeEventListener('keydown', onKey, { capture: true }),
      onLobbyChange(() => this.showLobby()),
      this.world.visibilityState.subscribe((visibility) => {
        // Put the screen in front of the player each time VR starts.
        this.needsPlace = true;
        ui.show('start-join-bot', visibility === VisibilityState.NonImmersive);
      }),
    );

    if (settings.bot) {
      // The practice opponent's page plays from the PC; there's no one to choose.
      this.page = null;
    } else if (lobbyControls.room) {
      // Opened from a link with a lobby code: NetSystem has joined it already.
      this.mode = 'link';
      this.page = 'lobby';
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
      click: (id) => ui.click(id),
      text: (id) => ui.text(id),
      shown: (id) => ui.isShown(id),
      position: () => ui.object.position.toArray(),
    };
  }

  update(): void {
    const ui = this.ui;
    startScreen.up = this.page !== null;
    if (ui == null || this.page === null) {
      return;
    }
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

  private playAs(mode: PlayMode): void {
    this.mode = mode;
    console.info(`[Start] playing ${mode}`);
    this.close();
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
    this.readySince = 0;
    this.render();
  }

  private go(page: StartPage): void {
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
    ui.setVisible(true);
    for (const page of Object.keys(PAGE_IDS) as StartPage[]) {
      ui.show(PAGE_IDS[page], page === this.page);
    }
    if (this.page === 'join') {
      ui.setText('start-code', codeShown(this.typed));
    }
    this.showLobby();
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
