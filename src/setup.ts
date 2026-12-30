import type { SetupRole } from './game-flow.js';
import type { Settings } from './settings.js';
import type { Skill } from './sim/driver.js';
import { CARS, type CarModel } from './sim/slot-car.js';

/**
 * What the set-up screen offers and says (docs/start-and-menu.md): the four
 * ways to play, the rules each one has, and its words. Pure TypeScript, so
 * it can be tested; the screen is src/systems/setup-pages.ts.
 */

/** The tabs along the top: the three ways to drive (`Settings.mode`), and building a track. */
export const SETUP_MODES = ['race', 'trial', 'free', 'design'] as const;
export type SetupMode = (typeof SETUP_MODES)[number];
export type DriveMode = Settings['mode'];

/** What the stage shows: a slot of the rail on its left. The last four are Design's: `draft` is the track left half built. */
export const RACE_STAGES = ['track', 'car', 'rules'] as const;
export const DESIGN_STAGES = ['new', 'draft', 'mine', 'ready'] as const;
export type RaceStage = (typeof RACE_STAGES)[number];
export type DesignStage = (typeof DESIGN_STAGES)[number];

/** The computer driver, as one choice: whether there is one and how well it drives. */
export const OPPONENTS = ['none', 'easy', 'medium', 'hard'] as const;
export type Opponent = (typeof OPPONENTS)[number];

export function opponentOf(s: Pick<Settings, 'rivals' | 'skill'>): Opponent {
  return s.rivals > 0 ? s.skill : 'none';
}

/** The settings that make `opponent` so. With none, how well it would drive is kept for next time. */
export function withOpponent(opponent: Opponent): { rivals: number; skill?: Skill } {
  return opponent === 'none' ? { rivals: 0 } : { rivals: 1, skill: opponent };
}

export const RULES = ['opponent', 'laps', 'halves', 'laneButton', 'sameMagnet', 'record'] as const;
export type Rule = (typeof RULES)[number];

/** Whether `rule` means anything in this game: the others aren't shown. `buttons`: the track has lane changers worked by a button. `together`: it is for a friend too. */
export function ruleApplies(rule: Rule, mode: DriveMode, laps: number, buttons: boolean, together = false): boolean {
  switch (rule) {
    case 'opponent':
      return mode !== 'trial' && !together;
    case 'laps':
      return mode === 'race';
    case 'halves':
      // Two halves need an even number of laps.
      return mode === 'race' && laps % 2 === 0;
    case 'laneButton':
      return mode === 'race' && buttons;
    case 'sameMagnet':
      return mode === 'race' && together;
    case 'record':
      return mode === 'trial';
  }
}

export const MODE_NAMES: Record<SetupMode, string> = { race: 'Race', trial: 'Time trial', free: 'Practice', design: 'Design' };
export const MODE_ABOUT: Record<DriveMode, string> = {
  race: 'Five lights, then first over the line.',
  trial: 'You against the clock, chasing a see-through copy of your best lap.',
  free: 'Drive for as long as you like. Nothing is counted.',
};
const GO: Record<SetupMode, string> = {
  race: 'Start the race',
  trial: 'Start the clock',
  free: 'Start driving',
  design: 'Start building',
};
/** The red button. The host starts the race; the friend's goes to the table, where the race finds them. */
export function goLabel(mode: SetupMode, role: SetupRole = 'alone'): string {
  if (mode === 'design' || role === 'alone' || role === 'host') return GO[mode];
  return role === 'waiting' ? 'Drive while you wait' : 'Go to the table';
}

const DRIVERS: Record<Opponent, string> = { none: 'no opponent', easy: 'easy opponent', medium: 'medium opponent', hard: 'hard opponent' };
type Game = Pick<Settings, 'mode' | 'laps' | 'rivals' | 'skill'> & { night?: boolean };
/** Who it is against: `friend` by name, or the computer. */
const against = (s: Game, friend: string): string => (friend ? `against ${friend}` : DRIVERS[opponentOf(s)]);

/** The Rules slot: the rules in a few words. `friend`: who is playing too, '' for nobody. */
export function rulesName(s: Game, friend = ''): string {
  const night = s.night ? ' at night' : '';
  if (s.mode === 'trial') return `Beat your best lap${night}`;
  const driver = against(s, friend);
  return s.mode === 'race' ? `${s.laps} laps${night}, ${driver}` : `${driver[0].toUpperCase()}${driver.slice(1)}${night}`;
}

/** The line beside the Start button: everything about to happen. */
export function raceSummary(s: Game, track: string, car: CarModel, friend = ''): string {
  const what = { race: `${s.laps} laps`, trial: 'against the clock', free: 'no lap limit' }[s.mode];
  const who = s.mode === 'trial' ? '' : `, ${against(s, friend)}`;
  const { name } = CARS[car];
  return `${track}${s.night ? ' at night' : ''}, ${what}${who}, ${name.startsWith('GT') ? name : name.toLowerCase()}`;
}

/** `racing`: a race is on, which building would end. `friend`: who builds too, '' for nobody. `draft`: a track was left half built, and there is room for one. */
export function designSummary(stage: DesignStage, track: string, racing = false, friend = '', draft = false): string {
  const what =
    stage === 'new'
      ? 'A new track, from nothing'
      : stage === 'draft'
        ? 'Your unfinished track, as you left it'
        : `A track that starts as ${track}`;
  const lost = draft && stage !== 'draft' ? '. It takes the place of your unfinished one' : '';
  return `${what}${friend ? `, built with ${friend}` : ''}${racing ? '. This ends the race' : ''}${lost}`;
}

/** What Quick race sets up for a player who hasn't raced yet: something they can win while they learn the trigger. */
export const QUICK_RACE = { mode: 'race', laps: 5, halves: false, rivals: 1, skill: 'easy' } as const satisfies Partial<Settings>;

/** The big button on the main menu. */
export function againWords(raced: boolean, building: boolean, s: Game, track: string): { title: string; about: string } {
  if (building) return { title: 'Keep building', about: 'Your unfinished track is still on the table.' };
  if (!raced) return { title: 'Quick race', about: 'Straight on to the oval: 5 laps against an easy driver.' };
  const title = { race: 'Race again', trial: 'Beat the clock', free: 'Keep practising' }[s.mode];
  return { title, about: `${track}. ${rulesName(s)}.` };
}

export const CAR_ABOUT: Record<CarModel, string> = {
  hypercar: 'Balanced. A good first car.',
  eighties: 'The fastest on a straight, and slower to change direction.',
  gt: 'Heavy and steady, but quick to go once it slides.',
  rally: 'Loose and slidy. Big slides you can hold.',
  formula: 'Light and quick, above all with a magnet.',
  sixties: 'Slides early, and is easy to catch.',
  grandprix: 'Small and light. Quick away, and lively in a bend.',
};

const span = (value: number, low: number, high: number) => 0.25 + (0.75 * (value - low)) / (high - low);

/** The car's bars, as shares of a full one: the best of them fills it, the least a quarter of it. */
export function carBars(model: CarModel): { grip: number; pull: number; speed: number } {
  const all = Object.values(CARS);
  const share = (of: (c: (typeof all)[number]) => number) => {
    const values = all.map(of);
    return span(of(CARS[model]), Math.min(...values), Math.max(...values));
  };
  return { grip: share((c) => c.grip), pull: share((c) => c.pull), speed: share((c) => c.topSpeed) };
}

/** `number` stepped by `by`, round and round 1 to 99. */
export const stepNumber = (number: number, by: number): number => ((((number - 1 + by) % 99) + 99) % 99) + 1;

/** How many car cards the strip has room for beside the number and magnet. */
export const CAR_CARDS = 4;

/** The page of the strip with `model` on it, of `models` in order. */
export const carPageOf = (models: readonly CarModel[], model: CarModel): number =>
  Math.max(0, Math.floor(models.indexOf(model) / CAR_CARDS));

/** Which of `count` cards are on show: `from`, and how many, when at most `most` fit and `fewer` once there are arrows to turn the page. */
export function cardPage(
  count: number,
  page: number,
  most: number,
  fewer: number,
): { page: number; pages: number; from: number; size: number } {
  if (count <= most) return { page: 0, pages: 1, from: 0, size: count };
  const pages = Math.ceil(count / fewer);
  const at = ((page % pages) + pages) % pages;
  return { page: at, pages, from: at * fewer, size: Math.min(fewer, count - at * fewer) };
}
