import { describe, expect, it } from 'vitest';
import {
  againWords,
  carBars,
  carPageOf,
  cardPage,
  designSummary,
  goLabel,
  opponentOf,
  QUICK_RACE,
  raceSummary,
  RULES,
  ruleApplies,
  rulesName,
  stepNumber,
  withOpponent,
} from '../src/setup.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { CAR_MODELS } from '../src/sim/slot-car.js';

const race = { ...DEFAULT_SETTINGS, ...QUICK_RACE };

describe('set-up screen', () => {
  it('shows only the rules the game has', () => {
    const shown = (mode: 'race' | 'trial' | 'free', laps: number, buttons: boolean) =>
      RULES.filter((r) => ruleApplies(r, mode, laps, buttons));
    expect(shown('race', 10, true)).toEqual(['opponent', 'laps', 'halves', 'laneButton']);
    // Two halves of five laps can't be raced, and the oval has no lane changer.
    expect(shown('race', 5, false)).toEqual(['opponent', 'laps']);
    expect(shown('trial', 10, true)).toEqual(['record']);
    expect(shown('free', 10, true)).toEqual(['opponent']);
  });

  it('makes one choice of the computer driver', () => {
    expect(opponentOf({ rivals: 0, skill: 'hard' })).toBe('none');
    expect(opponentOf({ rivals: 1, skill: 'hard' })).toBe('hard');
    expect(withOpponent('none')).toEqual({ rivals: 0 });
    expect(withOpponent('easy')).toEqual({ rivals: 1, skill: 'easy' });
  });

  it('says what is about to happen', () => {
    expect(rulesName(race)).toBe('5 laps, easy opponent');
    expect(rulesName({ ...race, mode: 'free', rivals: 0 })).toBe('No opponent');
    expect(raceSummary(race, 'Oval', 'eighties')).toBe('Oval, 5 laps, easy opponent, eighties prototype');
    expect(raceSummary({ ...race, mode: 'trial' }, 'Oval', 'hypercar')).toBe('Oval, against the clock, hypercar');
    expect(raceSummary({ ...race, mode: 'trial' }, 'Oval', 'gt')).toBe('Oval, against the clock, GT car');
    expect(rulesName({ ...race, night: true })).toBe('5 laps at night, easy opponent');
    expect(rulesName({ ...race, night: true, mode: 'trial' })).toBe('Beat your best lap at night');
    expect(rulesName({ ...race, night: true, mode: 'free', rivals: 0 })).toBe('No opponent at night');
    expect(raceSummary({ ...race, night: true }, 'Oval', 'eighties')).toBe('Oval at night, 5 laps, easy opponent, eighties prototype');
    expect(designSummary('new', 'Oval')).not.toContain('Oval');
    expect(designSummary('ready', 'Oval')).toContain('Oval');
    expect(designSummary('ready', 'Oval')).not.toContain('race');
    // Starting on another takes the place of the one left half built, so it says so.
    expect(designSummary('new', 'Oval', false, '', true)).toContain('unfinished');
    expect(designSummary('draft', 'Oval', false, '', true)).toBe('Your unfinished track, as you left it');
    expect(designSummary('ready', 'Oval', true, 'Ann')).toBe('A track that starts as Oval, built with Ann. This ends the race');
  });

  it('gives the red button to the host, and everyone Design', () => {
    expect(goLabel('race')).toBe('Start the race');
    expect(goLabel('race', 'host')).toBe('Start the race');
    expect(goLabel('race', 'waiting')).toBe('Drive while you wait');
    expect(goLabel('trial', 'guest')).toBe('Go to the table');
    for (const role of ['alone', 'waiting', 'host', 'guest'] as const) expect(goLabel('design', role)).toBe('Start building');
  });

  it('offers a first race, then the last one again, and unfinished building before either', () => {
    expect(againWords(false, false, race, 'Peanut').title).toBe('Quick race');
    expect(againWords(true, false, race, 'Peanut')).toEqual({ title: 'Race again', about: 'Peanut. 5 laps, easy opponent.' });
    expect(againWords(true, true, race, 'Peanut').title).toBe('Keep building');
  });

  it("draws each car's bars between a quarter and full", () => {
    const bars = CAR_MODELS.map(carBars);
    for (const key of ['grip', 'pull', 'speed'] as const) {
      expect(Math.max(...bars.map((b) => b[key]))).toBeCloseTo(1);
      expect(Math.min(...bars.map((b) => b[key]))).toBeCloseTo(0.25);
    }
  });

  it('has every car on a page of the strip, and finds the page a car is on', () => {
    expect(CAR_MODELS.map((m) => carPageOf(CAR_MODELS, m))).toEqual([0, 0, 0, 0, 1, 1, 1]);
    // A car that isn't offered (the friend's own, in the host's other style) opens the first page.
    expect(carPageOf(['grandprix', 'sixties'], 'formula')).toBe(0);
  });

  it('steps the race number round 1 to 99', () => {
    expect([stepNumber(1, -1), stepNumber(99, 1), stepNumber(95, 10), stepNumber(7, 1)]).toEqual([99, 1, 6, 8]);
  });

  it('turns pages only when the cards do not all fit', () => {
    expect(cardPage(6, 3, 6, 5)).toEqual({ page: 0, pages: 1, from: 0, size: 6 });
    expect(cardPage(7, 1, 6, 5)).toEqual({ page: 1, pages: 2, from: 5, size: 2 });
    expect(cardPage(7, -1, 6, 5).page).toBe(1);
    expect(cardPage(7, 2, 6, 5).page).toBe(0);
    expect(cardPage(0, 0, 6, 5).size).toBe(0);
  });

  it('names a friend instead of the computer, and shares the magnets', () => {
    const s = { mode: 'race', laps: 10, rivals: 1, skill: 'hard' } as const;
    expect(rulesName(s, 'Di')).toBe('10 laps, against Di');
    expect(raceSummary(s, 'Oval', 'hypercar', 'Di')).toContain('against Di');
    expect(ruleApplies('opponent', 'race', 10, true, true)).toBe(false);
    expect(ruleApplies('sameMagnet', 'race', 10, true, true)).toBe(true);
    expect(ruleApplies('sameMagnet', 'race', 10, true)).toBe(false);
    expect(ruleApplies('sameMagnet', 'free', 10, true, true)).toBe(false);
  });
});
