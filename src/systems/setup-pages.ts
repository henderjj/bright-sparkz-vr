import { onSettingChange, setSetting } from '../live-settings.js';
import { lobbyControls, onLobbyChange } from '../net/lobby-controls.js';
import { aboutTrack, savedTracks } from '../saved-tracks.js';
import { PLAYER_COLORS } from '../scene-assets/avatar.scene-asset.js';
import { myCar, settings } from '../settings.js';
import {
  CAR_ABOUT,
  carBars,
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
import { encodeLayout } from '../sim/layout.js';
import { lapTime } from '../sim/race.js';
import { CAR_MODELS, type CarModel, MAGNETS, type MagnetKind, RACE_STYLES, STYLES } from '../sim/slot-car.js';
import { layReady, READY_TRACKS } from '../sim/tracks.js';
import { DARK } from '../track-picture.js';
import { building } from './build-state.js';
import { cancelBuilding, startBuilding, startNewLayout } from './editor-system.js';
import type { PanelCar, PanelCars } from './panel-car.js';
import { Choices, LOOK } from './panel-look.js';
import type { PanelUi } from './panel-ui.js';
import { startRace } from './race-system.js';
import { chooseCode, chooseTrack, course } from './track-system.js';
import { TrackThumb } from './track-thumb.js';
import { clearRecord, trial } from './trial-system.js';

/** Who is playing too, '' for nobody. */
const opponentName = (): string => (lobbyControls.state === 'connected' ? lobbyControls.opponent || 'your friend' : '');

function setupTitle(design: boolean): string {
  if (design) return 'Track designer';
  const friend = opponentName();
  if (friend) return `Playing ${friend}`;
  return lobbyControls.room ? `Game ${lobbyControls.room}` : 'Single player';
}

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

/** Whether the track has a lane changer that works by the button. */
const hasButtons = () => course.sections.some((s) => s.kind === 'change' || s.kind === 'changeCurve');

/**
 * The set-up screen (docs/start-and-menu.md): a tab for each way to play, a
 * rail with a slot for each thing to choose, and one big stage that shows the
 * slot picked. Everything keeps its size whichever is picked. A track, car or
 * rule picked here is on the table at once, behind the screen.
 */
export class SetupPages {
  mode: SetupMode = 'race';
  private raceStage: RaceStage = 'track';
  private designStage: DesignStage = 'new';
  private list: List = 'ready';
  private page = 0;
  private cards: Card[] = [];
  private shown = false;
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

    for (const mode of SETUP_MODES) ui.on(`setup-mode-${mode}`, () => this.pickMode(mode));
    for (const stage of RACE_STAGES) {
      ui.on(`setup-tab-${stage}`, () => {
        this.raceStage = stage;
        this.render();
      });
    }
    for (const stage of DESIGN_STAGES) ui.on(`setup-from-${stage}`, () => this.pickDesign(stage));
    for (const list of ['ready', 'mine'] as const) ui.on(`setup-list-${list}`, () => this.pickList(list));
    for (let i = 0; i < CARDS; i++) ui.on(`setup-card-${i}`, () => this.cards[i]?.choose());
    ui.on('setup-cards-back', () => this.turnPage(-1));
    ui.on('setup-cards-on', () => this.turnPage(1));
    for (const model of CAR_MODELS) {
      ui.on(`setup-car-${model}`, () => {
        // Each style has its own cars: picking the car picks the style.
        const style = RACE_STYLES.find((s) => (STYLES[s] as readonly CarModel[]).includes(model));
        setSetting('car', model);
        if (style) setSetting('style', style);
      });
    }
    PLAYER_COLORS.forEach((color, i) => {
      ui.asset.getElementById(`setup-colour-${i}-dot`)?.setProperties({ backgroundColor: `#${color.toString(16).padStart(6, '0')}` });
      ui.on(`setup-colour-${i}`, () => {
        lobbyControls.setColor(i);
        this.render();
      });
    });
    for (const [id, by] of [
      ['down', -1],
      ['up', 1],
      ['ten', 10],
    ] as const) {
      ui.on(`setup-number-${id}`, () => setSetting('number', stepNumber(settings.number, by)));
    }
    for (const kind of Object.keys(MAGNETS) as MagnetKind[]) ui.on(`setup-magnet-${kind}`, () => setSetting('magnet', kind));
    for (const opponent of OPPONENTS) ui.on(`setup-opponent-${opponent}`, () => this.pickOpponent(opponent));
    for (const laps of LAPS) ui.on(`setup-laps-${laps}`, () => setSetting('laps', laps));
    for (const on of [false, true]) {
      ui.on(`setup-halves-${Number(on)}`, () => setSetting('halves', on));
      ui.on(`setup-laneButton-${Number(on)}`, () => setSetting('laneButton', on));
      ui.on(`setup-sameMagnet-${Number(on)}`, () => setSetting('sameMagnet', on));
    }
    ui.on('setup-record-clear', () => clearRecord());
    ui.on('setup-go', () => this.start());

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

  /** Open it as it was left, on its first slot; `inGame`: over a game being played, which it shows. */
  open(design: boolean, inGame = false): void {
    // A first game starts out as a race they can win, not the table's empty default.
    if (!inGame && !design && !settings.raced && settings.mode === 'free' && settings.rivals === 0) {
      for (const [key, value] of Object.entries(QUICK_RACE)) setSetting(key as keyof typeof QUICK_RACE, value);
    }
    this.mode = design ? 'design' : settings.mode;
    this.raceStage = 'track';
    this.designStage = 'new';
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
    const { ui, choices, stage } = this;
    this.shown = true;
    const design = this.mode === 'design';
    const car = myCar();
    ui.setText('setup-title', setupTitle(design));
    const friend = opponentName();
    for (const mode of SETUP_MODES) choices.fill(`setup-mode-${mode}`, mode === this.mode, LOOK.well);
    ui.show('setup-rail-race', !design);
    ui.show('setup-rail-design', design);
    for (const slot of RACE_STAGES) choices.ring(`setup-tab-${slot}`, slot === stage);
    for (const slot of DESIGN_STAGES) choices.ring(`setup-from-${slot}`, slot === stage);
    ui.show('setup-stage-track', stage === 'track' || stage === 'mine' || stage === 'ready');
    ui.show('setup-stage-car', stage === 'car');
    ui.show('setup-stage-rules', stage === 'rules');
    ui.show('setup-stage-new', stage === 'new');

    this.rail.show(course.code);
    ui.setText('setup-tab-track-name', course.name);
    ui.setText('setup-tab-car-name', carName(car));
    ui.setText('setup-tab-rules-name', rulesName(settings, friend));
    if (stage === 'car') this.renderCar(car);
    else if (stage === 'rules') this.renderRules();
    else if (stage !== 'new') this.renderTrack(design);

    this.dressCars();
    this.railCar.show(design ? '' : 'setup-tab-car-picture', car);
    this.turning.show(stage === 'car' ? 'setup-car-picture' : '', car);
    for (const model of CAR_MODELS) this.cardCars[model].show(stage === 'car' ? `setup-car-${model}-picture` : '', model);

    ui.setText('setup-summary', design ? designSummary(this.designStage, course.name) : raceSummary(settings, course.name, car, friend));
    ui.setText('setup-go', goLabel(this.mode));
  }

  /** Everything is chosen: on to the table. */
  start(): void {
    this.clearTable();
    if (this.mode === 'design') {
      if (this.designStage === 'new') startNewLayout();
      else startBuilding();
      this.go();
      return;
    }
    setSetting('raced', true);
    this.go();
    startRace();
  }

  private renderTrack(design: boolean): void {
    const { ui, choices } = this;
    this.hero.show(course.code);
    ui.setText('setup-track-name', course.name);
    ui.setText('setup-track-size', `${aboutTrack(course.code)}.`);
    ui.setText('setup-track-about', READY_TRACKS[course.ready]?.about ?? (course.title ? 'One of your own.' : 'Not saved yet.'));
    ui.show('setup-lists', !design);
    choices.fill('setup-list-ready', this.list === 'ready');
    choices.fill('setup-list-mine', this.list === 'mine');

    const all = this.list === 'ready' ? this.readyCards() : this.ownCards();
    const { page, pages, from, size } = cardPage(all.length, this.page, CARDS, CARDS_WITH_ARROWS);
    this.page = page;
    this.cards = all.slice(from, from + size);
    ui.show('setup-cards-back', pages > 1);
    ui.show('setup-cards-on', pages > 1);
    ui.show('setup-cards-none', all.length === 0);
    ui.setText('setup-cards-none', 'Nothing saved yet. Tracks you design and save are kept here.');
    this.thumbs.forEach((thumb, i) => {
      const card = this.cards[i];
      ui.show(`setup-card-${i}`, card !== undefined);
      if (!card) return;
      thumb.show(card.code);
      ui.setText(`setup-card-${i}-name`, card.name);
      choices.ring(`setup-card-${i}`, card.code === course.code && card.name === course.name);
    });
  }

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

  private renderCar(car: CarModel): void {
    const { ui, choices } = this;
    ui.setText('setup-car-name', carName(car));
    ui.setText('setup-car-about', CAR_ABOUT[car]);
    const bars = carBars(car);
    for (const key of ['grip', 'pull', 'speed'] as const) {
      ui.asset.getElementById(`setup-bar-${key}`)?.setProperties({ width: Math.round(BAR * bars[key]) });
    }
    for (const model of CAR_MODELS) choices.ring(`setup-car-${model}`, model === car);
    PLAYER_COLORS.forEach((_, i) => choices.ring(`setup-colour-${i}-dot`, i === lobbyControls.color));
    ui.setText('setup-number', String(settings.number));
    for (const kind of Object.keys(MAGNETS) as MagnetKind[]) choices.fill(`setup-magnet-${kind}`, kind === settings.magnet);
  }

  private renderRules(): void {
    const { ui, choices } = this;
    const { mode, laps } = settings;
    ui.setText('setup-rules-title', MODE_NAMES[mode]);
    ui.setText('setup-rules-about', MODE_ABOUT[mode]);
    const buttons = hasButtons();
    for (const rule of RULES)
      ui.show(
        rule === 'record' ? 'setup-record' : `setup-rule-${rule}`,
        ruleApplies(rule, mode, laps, buttons, lobbyControls.state === 'connected'),
      );
    const opponent = opponentOf(settings);
    for (const o of OPPONENTS) choices.fill(`setup-opponent-${o}`, o === opponent);
    for (const n of LAPS) choices.fill(`setup-laps-${n}`, n === laps);
    for (const on of [false, true]) {
      choices.fill(`setup-halves-${Number(on)}`, on === settings.halves);
      choices.fill(`setup-laneButton-${Number(on)}`, on === settings.laneButton);
      choices.fill(`setup-sameMagnet-${Number(on)}`, on === settings.sameMagnet);
    }
    ui.setText('setup-record-time', trial.record > 0 ? `${lapTime(trial.record)} s` : 'None yet');
    ui.show('setup-record-clear', trial.record > 0);
  }

  private dressCars(): void {
    this.cars.wear(PLAYER_COLORS[lobbyControls.color % PLAYER_COLORS.length], settings.number);
  }

  private pickMode(mode: SetupMode): void {
    const from = this.mode;
    this.mode = mode;
    if (mode === 'design') {
      if (from !== 'design') this.designStage = 'new';
    } else {
      this.listFor(course.ready < 0 ? 'mine' : 'ready');
      setSetting('mode', mode);
    }
    this.render();
  }

  private pickDesign(stage: DesignStage): void {
    this.designStage = stage;
    if (stage !== 'new') this.listFor(stage);
    this.render();
  }

  private pickList(list: List): void {
    this.listFor(list);
    this.render();
  }

  /** Show `list`, at the page with the track that is on the table. */
  private listFor(list: List): void {
    this.list = list;
    const at = list === 'mine' ? savedTracks().findIndex((t) => t.name === course.title) : 0;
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
  grandprix: 'Grand prix car',
  sixties: 'Sixties coupe',
};
const carName = (model: CarModel): string => SHORT[model];
