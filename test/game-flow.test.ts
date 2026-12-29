import { describe, expect, it } from 'vitest';
import { codeShown, type Lobby, lobbyScreen, heightShown, setupHead, setupRole, stepHeight, typeCode } from '../src/game-flow.js';

describe('start screen', () => {
  it('types a four-letter lobby code', () => {
    let typed = '';
    for (const key of ['A', 'B', 'del', 'C', 'D', 'E', 'F']) {
      typed = typeCode(typed, key);
    }
    expect(typed).toBe('ACDE');
    expect(codeShown('AC')).toBe('A C _ _');
    expect(typeCode('', 'del')).toBe('');
    expect(typeCode('A', '1')).toBe('A');
  });

  it('says how to bring in the practice opponent', () => {
    const s = lobbyScreen('practice', 'waiting', 'QRST', '', '', 'example.com/game');
    expect(s.status).toBe('Waiting for the practice opponent.');
    expect(s.help).toContain('example.com/game/?room=QRST&bot=1');
  });

  it('tells whoever joined an empty game to check the code', () => {
    const s = lobbyScreen('join', 'waiting', 'QRST', '', '', 'x');
    expect(s.status).toContain('QRST');
    expect(s.help).toContain('Check the code');
  });

  it('explains a full lobby or a failed join', () => {
    expect(lobbyScreen('join', 'full', 'QRST', '', '', 'x').status).toContain('already has two players');
    expect(lobbyScreen('join', 'error', 'QRST', 'lobby unreachable', '', 'x').status).toContain('lobby unreachable');
  });
});

describe('the top of the set-up screen', () => {
  const alone: Lobby = { state: 'idle', room: '', detail: '', opponent: '', host: true };
  const waiting: Lobby = { ...alone, state: 'waiting', room: 'QRST' };
  const here: Lobby = { ...waiting, state: 'connected', opponent: 'Ann' };

  it('knows whose set-up it is', () => {
    expect(setupRole(alone)).toBe('alone');
    expect(setupRole(waiting)).toBe('waiting');
    expect(setupRole(here)).toBe('host');
    expect(setupRole({ ...here, host: false })).toBe('guest');
  });

  it('shows the code from the moment the game is hosted', () => {
    expect(setupHead(false, alone)).toEqual({ title: 'Single player', code: '', news: '' });
    expect(setupHead(true, alone).title).toBe('Track designer');
    for (const state of ['lobby', 'waiting', 'connecting', 'full', 'error'] as const) {
      const head = setupHead(false, { ...waiting, state });
      expect(head.code).toBe('QRST');
      expect(head.news).not.toBe('');
    }
    expect(setupHead(false, { ...waiting, state: 'error', detail: 'lobby unreachable' }).news).toContain('lobby unreachable');
  });

  it('says who is here, and keeps the code up for when they drop out', () => {
    expect(setupHead(true, here)).toEqual({ title: 'Playing Ann', code: 'QRST', news: '' });
    expect(setupHead(false, { ...here, opponent: '' }).title).toBe('Playing your friend');
  });
});

describe('character height in the game menu', () => {
  const step = (height: number, own: number, direction: 1 | -1) => stepHeight(height, own, direction, 1.4, 2.0, 1.75);

  it('steps 5 cm at a time and stays in range', () => {
    expect(step(1.75, Number.NaN, 1)).toBe(1.8);
    expect(step(1.75, Number.NaN, -1)).toBe(1.7);
    expect(step(2.0, Number.NaN, 1)).toBe(2.0);
    expect(step(1.4, Number.NaN, -1)).toBe(1.4);
  });

  it("steps from the player's own height to the next step either side", () => {
    expect(step(0, 1.78, 1)).toBe(1.8);
    expect(step(0, 1.78, -1)).toBe(1.75);
    expect(step(0, 1.8, 1)).toBe(1.85);
    expect(step(0, Number.NaN, 1)).toBe(1.8);
  });

  it("shows the height, or the player's own once measured", () => {
    expect(heightShown(1.85, 1.7)).toBe('1.85 m');
    expect(heightShown(0, 1.776)).toBe('1.78 m');
    expect(heightShown(0, Number.NaN)).toBe('-');
  });
});
