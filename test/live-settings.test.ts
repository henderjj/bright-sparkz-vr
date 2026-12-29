import { describe, expect, it } from 'vitest';
import { LIVE_ITEMS, MAX_OPTIONS, SETTINGS_PAGES, withSetting } from '../src/live-settings.js';
import { DEFAULT_SETTINGS, mergeSettings, parseSettings, settings, turnHand, walkHand } from '../src/settings.js';

describe('in-game settings', () => {
  it('fit a row of the menu', () => {
    for (const item of LIVE_ITEMS) {
      expect(item.options.length).toBeLessThanOrEqual(MAX_OPTIONS);
      expect(item.options.map(([value]) => value)).toContain(item.current(DEFAULT_SETTINGS));
    }
  });

  it('each have one place in Settings, and only the Developer page has ones that load the page again', () => {
    const placed = Object.values(SETTINGS_PAGES).flat();
    expect([...placed].sort()).toEqual(LIVE_ITEMS.map((item) => item.key).sort());
    const reloading = LIVE_ITEMS.filter((item) => item.reloads).map((item) => item.key);
    expect(SETTINGS_PAGES.developer).toEqual(expect.arrayContaining(reloading));
  });

  it('are set over by the URL', () => {
    const s = parseSettings(mergeSettings('hud=1&dev=1&voice=plain', '?voice=off&hud=0&room=ABCD'));
    expect([s.hud, s.dev, s.voice, s.room]).toEqual([false, true, 'off', 'ABCD']);
  });

  it('turn with the hand that has no throttle unless told otherwise, and walk with the other', () => {
    const { throttleHand, turnStick } = settings;
    const hands = [];
    for (const throttle of ['right', 'left'] as const) {
      for (const stick of ['auto', 'left', 'right'] as const) {
        settings.throttleHand = throttle;
        settings.turnStick = stick;
        hands.push(`${throttle} ${stick}: ${turnHand()} turns, ${walkHand()} walks`);
      }
    }
    Object.assign(settings, { throttleHand, turnStick });
    expect(hands).toEqual([
      'right auto: left turns, right walks',
      'right left: left turns, right walks',
      'right right: right turns, left walks',
      'left auto: right turns, left walks',
      'left left: left turns, right walks',
      'left right: right turns, left walks',
    ]);
  });

  it('are saved with the others, and dropped when back to the default', () => {
    expect(withSetting('voice=plain', 'hud', '1', '0')).toBe('voice=plain&hud=1');
    expect(withSetting('voice=plain&hud=1', 'hud', '0', '0')).toBe('voice=plain');
    const s = parseSettings(mergeSettings(withSetting('', 'hz', '72', '90'), ''));
    expect(s.hz).toBe(72);
  });
});
