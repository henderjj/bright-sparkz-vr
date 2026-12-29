import { describe, expect, it } from 'vitest';
import { askingNote, menuButtons, menuCompany, type MenuState, menuTitle, type Result, resultLine } from '../src/game-menu.js';

const alone: MenuState = {
  mode: 'race',
  building: false,
  changed: false,
  results: false,
  together: false,
  host: true,
  code: '',
  opponent: '',
  carOff: false,
  unsaved: false,
  micOn: false,
  muted: false,
  asking: '',
};
const friend: MenuState = {
  ...alone,
  together: true,
  code: 'KMPT',
  opponent: 'Racer 412',
  micOn: true,
};
const won: Result[] = [
  { me: true, place: 1, finish: 61.5, best: 5.8 },
  { me: false, place: 2, finish: 63, best: 6 },
];

describe('in-game menu', () => {
  it('fits what you are doing', () => {
    expect(Object.values(menuButtons(alone))).toEqual([
      'Carry on',
      'Restart the race',
      'Change set-up',
      'Design a track',
      'My tracks',
      'Settings',
      'Main menu',
    ]);
    expect(menuButtons({ ...alone, mode: 'free', carOff: true })).toMatchObject({
      'put-back': 'Put my car back',
      restart: 'Back to the grid',
    });
    expect(menuButtons(friend)).toMatchObject({
      close: 'Back to the game',
      mute: 'Mute me',
      start: 'Leave this game',
      setup: 'Change set-up',
    });
    // The host chooses the race; their friend can still change cars, and race again.
    expect(menuButtons({ ...friend, host: false })).toMatchObject({ setup: 'Change my car', restart: 'Restart the race' });
    const build = menuButtons({ ...friend, building: true });
    expect(build).toMatchObject({
      finish: 'Race on it',
      cancel: 'Stop building',
      start: 'Leave this game',
    });
    expect(build.restart ?? build.setup).toBeUndefined();
  });

  it('gives the results with one press to race again', () => {
    const s = { ...alone, results: true };
    expect(Object.values(menuButtons(s))).toEqual(['Race again', 'Change set-up', 'Design a track', 'Main menu']);
    expect(menuTitle(s, won)).toBe('You won!');
    expect(menuTitle(s, [{ ...won[1], me: true }, won[0]])).toBe('Second place');
    expect(menuTitle(s, [won[0]])).toBe('Finished');
    expect(menuTitle(s, [{ ...won[0], finish: 0 }])).toBe('Out of time');
    expect(resultLine(won[0], '')).toEqual({
      place: '1',
      name: 'You',
      time: '1:01.50',
      best: 'best lap 5.80',
    });
    expect(resultLine({ ...won[1], finish: 0 }, 'Computer')).toMatchObject({
      name: 'Computer',
      time: 'Not home',
    });
  });

  it('asks before a press that would lose something', () => {
    expect(menuButtons({ ...friend, asking: 'start' }).start).toBe('Yes, leave');
    expect(askingNote({ ...friend, asking: 'start' })).toContain('Racer 412 keeps the table');
    expect(menuButtons({ ...alone, building: true, asking: 'cancel' }).cancel).toBe('Yes, throw it away');
    expect(askingNote(alone)).toBe('');
  });

  it('says who is here', () => {
    expect(menuCompany(alone)).toBe('');
    expect(menuCompany({ ...alone, code: 'KMPT' })).toContain('KMPT');
    expect(menuCompany(friend)).toBe('Racer 412 is here');
    expect(menuTitle(alone, [])).toBe('Paused');
    expect(menuTitle(friend, [])).toBe('Racing');
  });
});
