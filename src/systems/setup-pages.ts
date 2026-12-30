import { setupHead, type SetupRole, setupRole } from '../game-flow.js';
import { onSettingChange, setSetting } from '../live-settings.js';
import { lobbyControls, onLobbyChange } from '../net/lobby-controls.js';
import { aboutTrack, draftCode, keepDraft, keepTracks, type SavedTrack, savedTracks, trackWithCode } from '../saved-tracks.js';
import { PLAYER_COLORS } from '../scene-assets/avatar.scene-asset.js';
import { myCar, settings } from '../settings.js';
import {
  CAR_ABOUT,
  CAR_CARDS,
  carBars,
  carPageOf,
  cardPage,
  DESIGN_STAGES,
  designSummary,
  type DesignStage,
  goLabel,
  MODE_ABOUT,
  MODE_NAMES,
  type Opponent,
  opponentOf,
  OPPONENTS,
  QUICK_RACE,
  RACE_STAGES,
  type RaceStage,
  raceSummary,
  RULES,
  ruleApplies,
  rulesName,
  SETUP_MODES,
  type SetupMode,
  stepNumber,
  withOpponent,
} from '../setup.js';
import { decodeLayout, encodeLayout } from '../sim/layout.js';
import { lapTime } from '../sim/race.js';
import { CAR_MODELS, type CarModel, CARS, isOffered, MAGNETS, type MagnetKind, RACE_STYLES } from '../sim/slot-car.js';
import { layReady, READY_TRACKS } from '../sim/tracks.js';
import { DARK } from '../track-picture.js';
import { building } from './build-state.js';
import { cancelBuilding, startBuilding, startNewLayout } from './editor-system.js';
import { type Naming, nameForTable, NO_ROOM } from './name-page.js';
import type { PanelCar, PanelCars } from './panel-car.js';
import { Choices, LOOK } from './panel-look.js';
import type { PanelUi } from './panel-ui.js';
import { raceInfo } from './race-info.js';
import { startRace } from './race-system.js';
import { chooseCode, chooseTrack, course } from './track-system.js';
import { copyLink, exportFile, pickFiles } from './track-files.js';
import { TrackThumb } from './track-thumb.js';
import { clearRecord, trial } from './trial-system.js';

/** Who the game is with, here yet or not; '' for nobody. */
const friendName = (): string => (setupRole(lobbyControls) === 'alone' ? '' : lobbyControls.opponent || 'your friend');
/** It is the friend's game: they choose the race, and this player watches it change. */
const watching = (): boolean => setupRole(lobbyControls) === 'guest';
const GO_RED = '#d9372b';

/** The strip's cards, and how many show between the arrows when there are more tracks than that. */
const CARDS = 6;
const CARDS_WITH_ARROWS = 5;
/** The pictures are drawn at twice their size on the panel, for a sharp look close to. */
const FINE = 2;
const BAR = 150;
const LAPS = [5, 10, 25, 50];

type List = 'ready' | 'mine';
interface Card {
  code: string;
  name: string;
  choose: () => void;
}

/** The style a car this player may pick belongs to, if they may: a friend has the host's style, and at night there are only cars with headlamps. */
const styleOf = (model: CarModel) => (watching() ? [settings.style] : RACE_STYLES).find((style) => isOffered(model, style, settings.night));

/** Whether the track has a lane changer that works by the button. */
const hasButtons = () => course.sections.some((s) => s.kind === 'change' || s.kind === 'changeCurve');

/**
 * The set-up screen (docs/start-and-menu.md): a tab for each way to play, a
 * rail with a slot for each thing to choose, and one big stage that shows the
 * slot picked. Everything keeps its size whichever is picked. A track, car or
 * rule picked here is on the table at once, behind the screen.
 *
 * For a game with a friend it is the same screen on both pages, with the
 * game's code at the top. The host chooses the race; the friend sees it
 * change, picks their own car, and either can go to Design.
 */
export class SetupPages {
  mode: SetupMode = 'race';
  private raceStage: RaceStage = 'track';
  private designStage: DesignStage = 'new';
  private list: List = 'ready';
  private page = 0;
  /** The page of the car cards. */
  private carPage = 0;
  private cards: Card[] = [];
  private shown = false;
  /** Leave this game, or Delete, has been pressed once, and asks to be sure. */
  private asking: 'setup-leave' | 'setup-delete' | '' = '';
  /** How the last thing done with a saved track went, on the line beside the red button. */
  private note = '';
  /** On the browser's page, which can save and pick files. */
  flat = true;
  readonly choices: Choices;
  private readonly again: TrackThumb;
  private readonly rail: TrackThumb;
  private readonly hero: TrackThumb;
  private readonly thumbs: TrackThumb[];
  private readonly turning: PanelCar;
  private readonly railCar: PanelCar;
  private readonly cardCars: Record<CarModel, PanelCar>;
  private readonly readyCodes = READY_TRACKS.map((_, i) => encodeLayout(layReady(i)));

  constructor(
    private readonly ui: PanelUi,
    private readonly cars: PanelCars,
    /** Leave the menu for the table. */
    private readonly go: () => void,
    /** Leave the friend's company, for the main menu. */
    leave: () => void,
    /** Ask for a track's name, and come back here. */
    private readonly askName: (naming: Naming) => void,
    cleanups: (() => void)[],
  ) {
    this.choices = new Choices(ui);
    const thumb = (id: string, w: number, h: number) => new TrackThumb(ui, id, w * FINE, h * FINE, DARK);
    this.again = thumb('start-again-track', 330, 186);
    this.rail = thumb('setup-tab-track-picture', 104, 58);
    this.hero = thumb('setup-track-picture', 388, 218);
    this.thumbs = Array.from({ length: CARDS }, (_, i) => thumb(`setup-card-${i}-picture`, 92, 52));
    this.turning = cars.add(true);
    this.railCar = cars.add();
    this.cardCars = Object.fromEntries(CAR_MODELS.map((m) => [m, cars.add()])) as Record<CarModel, PanelCar>;

    ui.on('setup-mute', () => lobbyControls.toggleMute());
    ui.on('setup-leave', () => {
      if (this.asking === 'setup-leave') leave();
      else this.ask('setup-leave');
    });
    const on = (id: string, choose: () => void) =>
      ui.on(id, () => {
        // Anything else pressed takes back a first press on a button that asks, and what was said.
        const was = this.asking !== '' || this.note !== '';
        this.asking = this.note = '';
        choose();
        if (was && this.shown) this.render();
      });
    /** A choice about the race: the host's alone. */
    const rule = (id: string, choose: () => void) =>
      on(id, () => {
        if (!watching()) choose();
      });

    for (const mode of SETUP_MODES) on(`setup-mode-${mode}`, () => this.pickMode(mode));
    for (const stage of RACE_STAGES) {
      on(`setup-tab-${stage}`, () => {
        this.raceStage = stage;
        this.carPage = carPageOf(this.carChoices(), myCar());
        this.render();
      });
    }
    for (const stage of DESIGN_STAGES) on(`setup-from-${stage}`, () => this.pickDesign(stage));
    for (const list of ['ready', 'mine'] as const) on(`setup-list-${list}`, () => this.pickList(list));
    for (let i = 0; i < CARDS; i++) on(`setup-card-${i}`, () => this.cards[i]?.choose());
    on('setup-cards-back', () => this.turnPage(-1));
    on('setup-cards-on', () => this.turnPage(1));
    for (const model of CAR_MODELS) {
      on(`setup-car-${model}`, () => {
        // Each style has its own cars: picking the car picks the style.
        const style = styleOf(model);
        if (!style) return;
        setSetting('car', model);
        setSetting('style', style);
      });
    }
    for (const [id, by] of [
      ['back', -1],
      ['on', 1],
    ] as const) {
      on(`setup-cars-${id}`, () => {
        this.carPage += by;
        this.render();
      });
    }
    PLAYER_COLORS.forEach((color, i) => {
      ui.asset.getElementById(`setup-colour-${i}-dot`)?.setProperties({ backgroundColor: `#${color.toString(16).padStart(6, '0')}` });
      on(`setup-colour-${i}`, () => {
        lobbyControls.setColor(i);
        this.render();
      });
    });
    for (const [id, by] of [
      ['down', -1],
      ['up', 1],
      ['ten', 10],
    ] as const) {
      on(`setup-number-${id}`, () => setSetting('number', stepNumber(settings.number, by)));
    }
    for (const kind of Object.keys(MAGNETS) as MagnetKind[]) on(`setup-magnet-${kind}`, () => setSetting('magnet', kind));
    for (const opponent of OPPONENTS) rule(`setup-opponent-${opponent}`, () => this.pickOpponent(opponent));
    for (const laps of LAPS) rule(`setup-laps-${laps}`, () => setSetting('laps', laps));
    for (const on of [false, true]) {
      rule(`setup-halves-${Number(on)}`, () => setSetting('halves', on));
      rule(`setup-laneButton-${Number(on)}`, () => setSetting('laneButton', on));
      rule(`setup-sameMagnet-${Number(on)}`, () => setSetting('sameMagnet', on));
      rule(`setup-night-${Number(on)}`, () => this.pickNight(on));
    }
    on('setup-record-clear', () => clearRecord());
    on('setup-go', () => this.start());

    // What can be done with the tracks kept in this browser.
    on('setup-save', () =>
      this.askName({ code: course.code, name: nameForTable(), was: '', done: (name) => this.named(name, 'Saved as') }),
    );
    on('setup-rename', () =>
      this.withMine(({ code, name }) => this.askName({ code, name, was: name, done: (now) => this.named(now, 'Now called') })),
    );
    ui.on('setup-delete', () => {
      if (this.asking === 'setup-delete') this.remove();
      else this.ask('setup-delete');
    });
    on('setup-link', () => copyLink(course.code, course.ready >= 0 ? course.name : course.title, this.say));
    on('setup-export', () => this.withMine((t) => exportFile([t], this.say)));
    on('setup-export-all', () => exportFile(savedTracks(), this.say));
    on('setup-import', () => pickFiles(this.say));

    const redraw = () => {
      if (this.shown) this.render();
    };
    course.changed.add(redraw);
    course.renamed.add(redraw);
    trial.changed.add(redraw);
    cleanups.push(
      onSettingChange(redraw),
      onLobbyChange(redraw),
      () => course.changed.delete(redraw),
      () => course.renamed.delete(redraw),
      () => trial.changed.delete(redraw),
      () => [this.again, this.rail, this.hero, ...this.thumbs].forEach((t) => t.dispose()),
    );
  }

  /** What the stage shows. */
  get stage(): RaceStage | DesignStage {
    return this.mode === 'design' ? this.designStage : this.raceStage;
  }

  /** Open it as it was left, on its first slot (the car, for whoever only chooses that); `inGame`: over a game being played, which it shows. */
  open(design: boolean, inGame = false): void {
    this.asking = this.note = '';
    // A first game starts out as a race they can win, not the table's empty default.
    if (!inGame && !design && !settings.raced && settings.mode === 'free' && settings.rivals === 0) {
      for (const [key, value] of Object.entries(QUICK_RACE)) setSetting(key as keyof typeof QUICK_RACE, value);
    }
    this.mode = design ? 'design' : settings.mode;
    this.raceStage = watching() ? 'car' : 'track';
    this.carPage = carPageOf(this.carChoices(), myCar());
    this.designStage = draftCode() ? 'draft' : 'new';
    this.listFor(course.ready < 0 ? 'mine' : 'ready');
  }

  /** The main menu's picture of the last race: its track and car. */
  renderAgain(): void {
    this.shown = false;
    this.dressCars();
    this.again.show(course.code);
    this.turning.show('start-again-car', myCar());
  }

  /** Neither page that has cars on it is up. */
  hide(): void {
    this.shown = false;
  }

  render(): void {
    const { ui, choices } = this;
    this.shown = true;
    // The way to play can be changed by the host.
    if (this.mode !== 'design') this.mode = settings.mode;
    const { stage } = this;
    const design = this.mode === 'design';
    const car = myCar();
    const role = setupRole(lobbyControls);
    const friend = friendName();
    const together = role === 'host' || role === 'guest';
    if (!together && this.asking === 'setup-leave') this.asking = '';
    const head = setupHead(design, lobbyControls);
    ui.setText('setup-title', head.title);
    ui.setText('setup-code', head.code || ' ');
    ui.setText('setup-news', head.news || ' ');
    ui.show('setup-mute', lobbyControls.micOn);
    ui.setText('setup-mute', lobbyControls.micMuted ? 'Unmute me' : 'Mute me');
    ui.show('setup-leave', together);
    ui.setText('setup-leave', this.asking === 'setup-leave' ? 'Yes, leave' : 'Leave this game');
    this.warn('setup-leave');
    for (const mode of SETUP_MODES) {
      choices.fill(`setup-mode-${mode}`, mode === this.mode, LOOK.well);
      choices.fade(`setup-mode-${mode}`, role === 'guest' && mode !== 'design' && mode !== this.mode);
    }
    ui.show('setup-rail-race', !design);
    ui.show('setup-rail-design', design);
    for (const slot of RACE_STAGES) choices.ring(`setup-tab-${slot}`, slot === stage);
    for (const slot of DESIGN_STAGES) choices.ring(`setup-from-${slot}`, slot === stage);
    const draft = draftCode();
    ui.show('setup-from-draft', draft !== '' || stage === 'draft');
    ui.show('setup-stage-track', stage === 'track' || stage === 'mine' || stage === 'ready' || stage === 'draft');
    ui.show('setup-stage-car', stage === 'car');
    ui.show('setup-stage-rules', stage === 'rules');
    ui.show('setup-stage-new', stage === 'new');

    this.rail.show(course.code);
    ui.setText('setup-tab-track-name', course.name);
    ui.setText('setup-tab-car-name', carName(car));
    ui.setText('setup-tab-rules-name', rulesName(settings, friend));
    if (stage === 'car') this.renderCar(car);
    else if (stage === 'rules') this.renderRules();
    else if (stage !== 'new') this.renderTrack(design, draft);
    this.renderFiles(stage === 'mine');

    this.dressCars();
    this.railCar.show(design ? '' : 'setup-tab-car-picture', car);
    this.turning.show(stage === 'car' ? 'setup-car-picture' : '', car);
    const cards = stage === 'car' ? this.carsOnPage() : [];
    for (const model of CAR_MODELS) this.cardCars[model].show(cards.includes(model) ? `setup-car-${model}-picture` : '', model);

    ui.setText('setup-summary', this.note || this.summary(design, role, friend, draft !== ''));
    ui.setText('setup-go', goLabel(this.mode, role));
  }

  /** The line beside the red button: everything about to happen. */
  private summary(design: boolean, role: SetupRole, friend: string, draft: boolean): string {
    if (this.asking === 'setup-delete') return 'It will be gone for good.';
    if (this.asking) return `${friend} keeps the table. You can come back with the code ${lobbyControls.room}.`;
    const racing = raceInfo.phase === 'lights' || raceInfo.phase === 'racing';
    if (design) return designSummary(this.designStage, course.name, racing, friend, draft);
    const race =
      settings.night && this.stage === 'car'
        ? 'Only cars with headlamps race at night.'
        : raceSummary(settings, course.name, myCar(), friend);
    return role === 'guest' ? `${friend} starts it. ${race}` : race;
  }

  private ask(id: 'setup-leave' | 'setup-delete'): void {
    this.asking = id;
    this.note = '';
    this.render();
  }

  private readonly warned = new Set<string>();
  /** Red while the button asks to be sure. */
  private warn(id: 'setup-leave' | 'setup-delete'): void {
    const on = this.asking === id;
    if (this.warned.has(id) === on) return;
    if (on) this.warned.add(id);
    else this.warned.delete(id);
    this.ui.asset.getElementById(id)?.setProperties({ backgroundColor: on ? GO_RED : LOOK.button });
  }

  /** Everything is chosen: on to the table. */
  start(): void {
    if (watching() && this.mode !== 'design') {
      this.go();
      return;
    }
    this.clearTable();
    if (this.mode === 'design') {
      if (this.designStage === 'new') startNewLayout();
      else startBuilding(this.designStage === 'draft' ? draftCode() : '');
      this.go();
      return;
    }
    setSetting('raced', true);
    this.go();
    startRace();
  }

  private renderTrack(design: boolean, draft: string): void {
    const { ui, choices, stage } = this;
    const unfinished = stage === 'draft';
    const mine = this.mine();
    const own = course.ready < 0 && !unfinished;
    const manage = stage === 'mine' && mine !== undefined;
    this.hero.show(unfinished ? draft : course.code);
    ui.setText('setup-track-name', unfinished ? 'Unfinished track' : course.name);
    const about = aboutTrack(course.code);
    ui.setText(
      'setup-track-size',
      unfinished ? `${decodeLayout(draft)?.length ?? 0} sections so far.` : manage ? about.split(', ').slice(0, 2).join(', ') : `${about}.`,
    );
    ui.setText(
      'setup-track-about',
      unfinished ? 'Kept in this browser.' : (READY_TRACKS[course.ready]?.about ?? (mine ? 'One of your own.' : 'Not saved yet.')),
    );
    ui.show('setup-track-about', !manage);
    ui.show('setup-save', own && !mine);
    ui.show('setup-rename', manage);
    ui.show('setup-delete', manage || unfinished);
    ui.setText('setup-delete', this.asking === 'setup-delete' ? 'Yes, delete' : unfinished ? 'Throw it away' : 'Delete');
    this.warn('setup-delete');
    ui.show('setup-keep', (own && !mine) || manage || unfinished);
    ui.show('setup-link', design && !unfinished);
    ui.show('setup-export', manage && this.flat);
    ui.show('setup-share', design && !unfinished);
    // The host's to pick; what to design from is either player's.
    const watch = !design && watching();
    ui.show('setup-lists', !design && !watch);
    choices.fill('setup-list-ready', this.list === 'ready');
    choices.fill('setup-list-mine', this.list === 'mine');

    const all = watch || unfinished ? [] : this.list === 'ready' ? this.readyCards() : this.ownCards();
    const { page, pages, from, size } = cardPage(all.length, this.page, CARDS, CARDS_WITH_ARROWS);
    this.page = page;
    this.cards = all.slice(from, from + size);
    ui.show('setup-cards-back', pages > 1);
    ui.show('setup-cards-on', pages > 1);
    ui.show('setup-cards-none', all.length === 0);
    ui.setText(
      'setup-cards-none',
      watch
        ? `${friendName()} picks the track for a race. To make one together, press Design.`
        : unfinished
          ? 'Start building picks up where you left off, with every part where it was.'
          : 'Nothing saved yet. Tracks you design and save are kept here.',
    );
    this.thumbs.forEach((thumb, i) => {
      const card = this.cards[i];
      ui.show(`setup-card-${i}`, card !== undefined);
      if (!card) return;
      thumb.show(card.code);
      ui.setText(`setup-card-${i}-name`, card.name);
      choices.ring(`setup-card-${i}`, card.code === course.code);
    });
  }

  /** Backups: files are the browser's to save and pick, so not in VR. */
  private renderFiles(mine: boolean): void {
    this.ui.show('setup-import', mine && this.flat);
    this.ui.show('setup-export-all', mine && this.flat && savedTracks().length > 0);
  }

  /** The saved track that is on the table. */
  private mine(): SavedTrack | undefined {
    return course.ready < 0 ? trackWithCode(savedTracks(), course.code) : undefined;
  }

  private withMine(act: (track: SavedTrack) => void): void {
    const track = this.mine();
    if (track) act(track);
  }

  private remove(): void {
    this.asking = '';
    if (this.designStage === 'draft') {
      keepDraft('');
      this.designStage = 'new';
      this.say('Thrown away.');
      return;
    }
    this.withMine((track) => {
      const kept = keepTracks(savedTracks().filter((t) => t.name !== track.name));
      this.say(kept ? `${track.name} deleted.` : NO_ROOM);
    });
  }

  private named(name: string, how: string): void {
    if (!name) return;
    this.listFor('mine');
    this.say(`${how} ${name}.`);
  }

  readonly say = (note: string): void => {
    this.note = note;
    if (this.shown) this.render();
  };

  private readyCards(): Card[] {
    return READY_TRACKS.map((t, i) => ({
      code: this.readyCodes[i],
      name: t.name,
      choose: () => {
        this.clearTable();
        chooseTrack(i);
      },
    }));
  }

  private ownCards(): Card[] {
    return savedTracks().map(({ code, name }) => ({
      code,
      name,
      choose: () => {
        this.clearTable();
        chooseCode(code, name);
      },
    }));
  }

  /** The cars this player may pick. */
  private carChoices(): CarModel[] {
    return CAR_MODELS.filter((model) => styleOf(model) !== undefined);
  }

  private carsOnPage(): CarModel[] {
    const all = this.carChoices();
    const { page, from, size } = cardPage(all.length, this.carPage, CAR_CARDS, CAR_CARDS);
    this.carPage = page;
    return all.slice(from, from + size);
  }

  private renderCar(car: CarModel): void {
    const { ui, choices } = this;
    ui.setText('setup-car-name', carName(car));
    ui.setText('setup-car-about', CAR_ABOUT[car]);
    const bars = carBars(car);
    for (const key of ['grip', 'pull', 'speed'] as const) {
      ui.asset.getElementById(`setup-bar-${key}`)?.setProperties({ width: Math.round(BAR * bars[key]) });
    }
    const cards = this.carsOnPage();
    for (const model of CAR_MODELS) {
      choices.ring(`setup-car-${model}`, model === car);
      ui.show(`setup-car-${model}`, cards.includes(model));
    }
    const more = this.carChoices().length > CAR_CARDS;
    ui.show('setup-cars-back', more);
    ui.show('setup-cars-on', more);
    PLAYER_COLORS.forEach((_, i) => choices.ring(`setup-colour-${i}-dot`, i === lobbyControls.color));
    ui.setText('setup-number', String(settings.number));
    for (const kind of Object.keys(MAGNETS) as MagnetKind[]) choices.fill(`setup-magnet-${kind}`, kind === settings.magnet);
  }

  private renderRules(): void {
    const { ui, choices } = this;
    const { mode, laps } = settings;
    ui.setText('setup-rules-title', MODE_NAMES[mode]);
    ui.setText('setup-rules-about', watching() ? `${MODE_ABOUT[mode]} ${friendName()} sets the rules.` : MODE_ABOUT[mode]);
    const buttons = hasButtons();
    for (const rule of RULES)
      ui.show(
        rule === 'record' ? 'setup-record' : `setup-rule-${rule}`,
        ruleApplies(rule, mode, laps, buttons, setupRole(lobbyControls) !== 'alone'),
      );
    const opponent = opponentOf(settings);
    const option = (id: string, on: boolean) => {
      choices.fill(id, on);
      // Whoever can't choose sees only what has been chosen.
      ui.show(id, on || !watching());
    };
    for (const o of OPPONENTS) option(`setup-opponent-${o}`, o === opponent);
    for (const n of LAPS) option(`setup-laps-${n}`, n === laps);
    for (const on of [false, true]) {
      option(`setup-halves-${Number(on)}`, on === settings.halves);
      option(`setup-laneButton-${Number(on)}`, on === settings.laneButton);
      option(`setup-sameMagnet-${Number(on)}`, on === settings.sameMagnet);
      option(`setup-night-${Number(on)}`, on === settings.night);
    }
    ui.setText('setup-record-time', trial.record > 0 ? `${lapTime(trial.record)} s` : 'None yet');
    ui.show('setup-record-clear', trial.record > 0);
  }

  private dressCars(): void {
    this.cars.wear(PLAYER_COLORS[lobbyControls.color % PLAYER_COLORS.length], settings.number);
  }

  /** Day or night; at night a car without headlamps gives way to one that has them, and the line below says so. */
  private pickNight(night: boolean): void {
    const was = myCar();
    setSetting('night', night);
    const now = myCar();
    if (night && now !== was)
      this.say(`The ${CARS[was].name.toLowerCase()} has no headlamps. Tonight you drive the ${CARS[now].name.toLowerCase()}.`);
  }

  private pickMode(mode: SetupMode): void {
    const from = this.mode;
    // Back from Design to the race the host has chosen; no other.
    if (mode !== 'design' && watching()) {
      this.mode = settings.mode;
      this.render();
      return;
    }
    this.mode = mode;
    if (mode === 'design') {
      if (from !== 'design') this.designStage = draftCode() ? 'draft' : 'new';
    } else {
      this.listFor(course.ready < 0 ? 'mine' : 'ready');
      setSetting('mode', mode);
    }
    this.render();
  }

  private pickDesign(stage: DesignStage): void {
    this.designStage = stage;
    if (stage === 'mine' || stage === 'ready') this.listFor(stage);
    this.render();
  }

  private pickList(list: List): void {
    this.listFor(list);
    this.render();
  }

  /** Show `list`, at the page with the track that is on the table. */
  private listFor(list: List): void {
    this.list = list;
    const at = list === 'mine' ? savedTracks().findIndex((t) => t.code === course.code) : 0;
    this.page = Math.max(0, Math.floor(at / CARDS_WITH_ARROWS));
  }

  private turnPage(by: number): void {
    this.page += by;
    this.render();
  }

  private pickOpponent(opponent: Opponent): void {
    const { rivals, skill } = withOpponent(opponent);
    if (skill) setSetting('skill', skill);
    setSetting('rivals', rivals);
  }

  /** A track left half built makes way for the one now chosen. */
  private clearTable(): void {
    if (building.on) cancelBuilding();
  }
}

/** The short names, as on the cards. */
const SHORT: Record<CarModel, string> = {
  hypercar: 'Hypercar',
  eighties: 'Eighties prototype',
  gt: 'GT car',
  rally: 'Rally car',
  formula: 'Open-wheeler',
  grandprix: 'Grand prix car',
  sixties: 'Sixties coupe',
};
const carName = (model: CarModel): string => SHORT[model];
