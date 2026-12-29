import { DEFAULT_SETTINGS, SAVED_SETTINGS_KEY, type Settings, settings } from './settings.js';
import { carIn } from './sim/slot-car.js';

/**
 * One choice in the in-game Settings menu (src/systems/game-menu-system.ts):
 * a setting that takes effect straight away, without reloading the page.
 * `key` is the setting's name in the URL and in the saved settings, which for
 * these is also its name in `Settings`.
 */
export interface LiveItem {
  key: Extract<keyof Settings, string>;
  label: string;
  options: readonly (readonly [value: string, label: string])[];
  /** The value in effect, as the URL would spell it. */
  current: (s: Settings) => string;
}

const onOff = (s: boolean) => (s ? '1' : '0');

/**
 * The in-game menu's settings, in the order shown, each a row of buttons
 * with one per choice. Each is applied by the system that owns it, listening
 * with `onSettingChange`. Adding one here needs a row for it in
 * public/ui/menu.uikitml (`row-<key>`, with up to four choices).
 */
export const LIVE_ITEMS: readonly LiveItem[] = [
  {
    key: 'mode',
    label: 'Driving',
    options: [
      ['free', 'Free running'],
      ['race', 'Race'],
      ['trial', 'Time trial'],
    ],
    current: (s) => s.mode,
  },
  {
    key: 'laps',
    label: 'Laps',
    options: [
      ['5', '5'],
      ['10', '10'],
      ['25', '25'],
      ['50', '50'],
    ],
    current: (s) => String(s.laps),
  },
  {
    key: 'halves',
    label: 'Lanes',
    options: [
      ['0', 'Keep yours'],
      ['1', 'Swap halfway'],
    ],
    current: (s) => onOff(s.halves),
  },
  {
    key: 'laneButton',
    label: 'Lane button',
    options: [
      ['1', 'On'],
      ['0', 'Off (classic)'],
    ],
    current: (s) => onOff(s.laneButton),
  },
  {
    key: 'sameMagnet',
    label: 'Magnets',
    options: [
      ['0', 'Own choice'],
      ['1', "All the host's"],
    ],
    current: (s) => onOff(s.sameMagnet),
  },
  {
    key: 'rivals',
    label: 'Computer car',
    options: [
      ['0', 'Off'],
      ['1', 'On'],
    ],
    current: (s) => String(s.rivals),
  },
  {
    key: 'skill',
    label: 'It drives',
    options: [
      ['easy', 'Easy'],
      ['medium', 'Medium'],
      ['hard', 'Hard'],
    ],
    current: (s) => s.skill,
  },
  {
    key: 'style',
    label: 'Style',
    options: [
      ['traditional', 'Traditional'],
      ['modern', 'Modern'],
    ],
    current: (s) => s.style,
  },
  {
    // The menu shows the two that belong to the style.
    key: 'car',
    label: 'Car',
    options: [
      ['hypercar', 'Hypercar'],
      ['eighties', 'Eighties'],
      ['grandprix', 'Grand prix'],
      ['sixties', 'Coupe'],
    ],
    current: (s) => carIn(s.style, s.car),
  },
  {
    key: 'sounds',
    label: 'Sounds',
    options: [
      ['full', 'Full'],
      ['quiet', 'Quiet'],
      ['off', 'Off'],
    ],
    current: (s) => s.sounds,
  },
  {
    key: 'magnet',
    label: 'Magnet',
    options: [
      ['none', 'None'],
      ['standard', 'Standard'],
      ['strong', 'Strong'],
    ],
    current: (s) => s.magnet,
  },
  {
    key: 'throttleHand',
    label: 'Throttle hand',
    options: [
      ['left', 'Left'],
      ['right', 'Right'],
    ],
    current: (s) => s.throttleHand,
  },
  {
    key: 'crunch',
    label: 'Trigger feel',
    options: [
      ['full', 'Crunchy'],
      ['light', 'Light'],
      ['off', 'Smooth'],
    ],
    current: (s) => s.crunch,
  },
  {
    key: 'turn',
    label: 'Snap turn',
    options: [
      ['0', 'Off'],
      ['30', '30°'],
      ['45', '45°'],
      ['90', '90°'],
    ],
    current: (s) => String(s.turn),
  },
  {
    key: 'turnStick',
    label: 'Turning stick',
    options: [
      ['auto', 'Free hand'],
      ['left', 'Left'],
      ['right', 'Right'],
    ],
    current: (s) => s.turnStick,
  },
  {
    key: 'walk',
    label: 'Stick walking',
    options: [
      ['0', 'Off'],
      ['0.75', 'Slow'],
      ['1.5', 'Normal'],
      ['2.5', 'Fast'],
    ],
    current: (s) => String(s.walk),
  },
  {
    key: 'autoReturn',
    label: 'After a crash',
    options: [
      ['0', 'By hand'],
      ['1', 'After 5 s'],
    ],
    current: (s) => onOff(s.autoReturn),
  },
  {
    key: 'sparks',
    label: 'Sparks',
    options: [
      ['full', 'Full'],
      ['reduced', 'Reduced'],
      ['off', 'Off'],
    ],
    current: (s) => s.sparks,
  },
  {
    key: 'tips',
    label: 'Button hints',
    options: [
      ['1', 'On'],
      ['0', 'Off'],
    ],
    current: (s) => onOff(s.tips),
  },
  {
    key: 'hud',
    label: 'Perf HUD (X)',
    options: [
      ['1', 'On'],
      ['0', 'Off'],
    ],
    current: (s) => onOff(s.hud),
  },
  {
    key: 'hz',
    label: 'Frame rate (Hz)',
    options: [
      ['72', '72'],
      ['80', '80'],
      ['90', '90'],
      ['120', '120'],
    ],
    current: (s) => String(s.hz),
  },
  {
    key: 'foveation',
    label: 'Foveation',
    options: [
      ['0', 'Off'],
      ['0.5', 'Half'],
      ['1', 'Full'],
    ],
    current: (s) => String(s.foveation),
  },
];

/** Most choices a setting may offer: the buttons in a menu row. */
export const MAX_OPTIONS = 4;

/**
 * The saved settings query string with `key` set to `value`, or dropped when
 * `value` is the default, so a later change of default still reaches players
 * who never picked that setting.
 */
export function withSetting(saved: string, key: string, value: string, defaultValue: string): string {
  const params = new URLSearchParams(saved);
  if (value === defaultValue) {
    params.delete(key);
  } else {
    params.set(key, value);
  }
  return params.toString();
}

/** Turn `value`, as the URL spells it, into `key`'s type in `Settings`. */
function typed(key: keyof Settings, value: string): Settings[keyof Settings] {
  const d = DEFAULT_SETTINGS[key];
  if (typeof d === 'boolean') {
    return value === '1' || value === 'true' || value === 'on';
  }
  if (typeof d === 'number') {
    const n = Number(value);
    return Number.isFinite(n) ? n : d;
  }
  return value;
}

type Listener = (key: keyof Settings) => void;
const listeners = new Set<Listener>();

/** Call `listener` with the key whenever an in-game setting changes; returns the unsubscribe. */
export function onSettingChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Change `item`'s setting to `value` (as the URL spells it) while playing:
 * update the settings everyone reads, keep the choice in this browser for
 * next time, and tell the systems that apply it.
 */
export function changeSetting(item: Pick<LiveItem, 'key' | 'current'>, value: string): void {
  (settings as unknown as Record<string, unknown>)[item.key] = typed(item.key, value);
  try {
    const saved = localStorage.getItem(SAVED_SETTINGS_KEY) ?? '';
    const next = withSetting(saved, item.key, value, item.current(DEFAULT_SETTINGS));
    if (next) {
      localStorage.setItem(SAVED_SETTINGS_KEY, next);
    } else {
      localStorage.removeItem(SAVED_SETTINGS_KEY);
    }
  } catch {
    // Private browsing: the choice lasts for this visit only.
  }
  console.info(`[Settings] ${item.key} = ${value}`);
  for (const listener of listeners) {
    listener(item.key);
  }
}

/** Change setting `key` to `value`, as `changeSetting` does, if it isn't that already. */
export function setSetting<K extends LiveItem['key']>(key: K, value: Settings[K]): void {
  if (settings[key] === value) return;
  const spell = (v: Settings[keyof Settings]) => (typeof v === 'boolean' ? onOff(v) : String(v));
  changeSetting({ key, current: (s) => spell(s[key]) }, spell(value));
}

/** Take over settings the opponent chose, for this visit only, and tell the systems and the menu. */
export function adoptSettings(chosen: Partial<Settings>): void {
  Object.assign(settings, chosen);
  for (const key of Object.keys(chosen) as (keyof Settings)[]) {
    for (const listener of listeners) listener(key);
  }
}
