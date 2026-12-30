import { WALK_SPEED } from './sim/room-walk.js';
import { clampCharacterHeight } from './sim/body-height.js';
import type { Skill } from './sim/driver.js';
import { CAR_MODELS, carIn, type CarModel, type MagnetKind, RACE_STYLES, type RaceStyle } from './sim/slot-car.js';
import type { SoundLevel } from './systems/audio-bus.js';
import type { SparkLevel } from './sim/sparks.js';
import type { Crunch } from './sim/throttle-feel.js';

/**
 * Runtime settings, read once when the page loads: first the ones saved from
 * the in-game menu (src/live-settings.ts), then any in the page URL on top,
 * so a test build can still be tuned from the address bar
 * without a rebuild. Example: `?hz=72&hud=1&netlag=75`.
 */
export interface Settings {
  /** Requested XR frame rate; the nearest supported rate at or below is used. */
  hz: number;
  /** One shadow-casting directional light limited to the play area. */
  shadows: boolean;
  /** Fixed foveation, 0 (off) to 1 (maximum). */
  foveation: number;
  /** WebXR framebuffer scale; 1 is the browser default. */
  framebufferScale: number;
  /** Loose physics blocks on the table: none in the game; the two-player tests throw them. */
  blocks: number;
  /** The perf HUD on the wrist (and the page). */
  hud: boolean;
  /** The Developer page is in Settings, and X shows the perf HUD. `?dev=1`, or five presses on the version there. */
  dev: boolean;
  /** Lobby room code to join on load (four letters), or '' to stay solo. */
  room: string;
  /** Lobby base URL (ws:// or wss://); '' uses the build default. */
  lobby: string;
  /** Player name shown to the opponent. */
  name: string;
  /** Simulated extra one-way latency on received packets, ms (testing only). */
  netLag: number;
  /** Simulated random extra delay on received packets, 0 to this many ms. */
  netJitter: number;
  /** Simulated loss of received pose packets, 0 to 1. */
  netLoss: number;
  /** Opponent voice: 'spatial' (HRTF at their head), 'plain' (not positioned) or 'off'. */
  voice: 'spatial' | 'plain' | 'off';
  /** Route spatial voice through a loopback peer connection so echo cancellation sees it. */
  voiceLoop: boolean;
  /** Tracked hands grip when the fingers' average curl falls below this (1 straight, about 0.4 a fist). */
  fist: number;
  /** Tracked hands grip when the thumb and index tips are closer than this, cm; 0 turns pinch-to-grip off. */
  pinch: number;
  /** A tag for this session (tester or variant) written into the perf log. */
  label: string;
  /**
   * This page plays as the practice opponent, a bot that joins the lobby as
   * the second player so one person can test the two-player parts.
   */
  bot: boolean;
  /** Character height, m: the player's eyes are put at this height less 0.13 m when upright; 0 keeps their own (src/sim/body-height.ts). */
  height: number;
  /** Playing seated: the view is raised to a little under an average standing eye height. Null goes by how high the player's eyes are as they start. */
  seated: boolean | null;
  /** The magnet under this player's car (src/sim/slot-car.ts). */
  magnet: MagnetKind;
  /** The hand whose trigger is the throttle. */
  throttleHand: 'left' | 'right';
  /** How strongly the trigger crunches like an old hand controller's (src/sim/throttle-feel.ts). */
  crunch: Crunch;
  /** Which stick snap turns; `auto` is the hand without the throttle. The other walks. */
  turnStick: 'auto' | 'left' | 'right';
  /** How far one push of it turns the player, degrees; 0 for not at all. */
  turn: number;
  /** Walking speed with the stick pushed right over, m/s; 0 for not at all. */
  walk: number;
  /** The labels over what a hand points at say what the buttons do, and not only what it is. */
  tips: boolean;
  /** How many sparks, and how bright (src/sim/sparks.ts). */
  sparks: SparkLevel;
  /** A car that came off goes back by itself (after how long: `returnAfter` in src/sim/put-back.ts), for anyone who would rather not reach. */
  autoReturn: boolean;
  /** The track on the table: 1 to 6 for a ready-made one, or a share code (src/sim/layout.ts). */
  track: string;
  /** The name of the track, if it is one of the player's own. */
  title: string;
  /** Whether a computer car (0 or 1) races a player who is alone, and how well it drives (src/sim/driver.ts). */
  rivals: number;
  skill: Skill;
  /** Free running, or races of `laps`, in two halves with a lane change between them if `halves`. */
  mode: 'free' | 'race' | 'trial';
  laps: number;
  halves: boolean;
  /** The button at a modern lane changer works; off, for purely classic racing. */
  laneButton: boolean;
  /** Every car has the host's magnet. */
  sameMagnet: boolean;
  /** The room lights are down, and the cars race by their own lamps (docs/night.md). */
  night: boolean;
  /** Small sixties cars on plain track, or today's bigger ones: everyone at the table races the same style. */
  style: RaceStyle;
  /** This player's car, and its race number, 1 to 99. */
  car: CarModel;
  number: number;
  /** This player's skin tone, by its number in SKIN_TONES (src/scene-assets/hand.scene-asset.ts). */
  skin: number;
  /** This player has raced before: the main menu offers their last race again, not a first one. */
  raced: boolean;
  /** How loud the game's own sounds are (src/systems/audio-bus.ts). */
  sounds: SoundLevel;
}

/** The hand whose stick turns the player (and turns and changes pieces while building): the one chosen, or else the one without the throttle. */
export function turnHand(): 'left' | 'right' {
  if (settings.turnStick !== 'auto') return settings.turnStick;
  return settings.throttleHand === 'left' ? 'right' : 'left';
}

/** The hand whose stick walks: the other one. */
export function walkHand(): 'left' | 'right' {
  return turnHand() === 'left' ? 'right' : 'left';
}

export const DEFAULT_SETTINGS: Settings = {
  hz: 90,
  shadows: false,
  foveation: 1,
  framebufferScale: 1,
  blocks: 0,
  hud: false,
  dev: false,
  room: '',
  lobby: '',
  name: '',
  netLag: 0,
  netJitter: 0,
  netLoss: 0,
  voice: 'spatial',
  voiceLoop: false,
  fist: 0.6,
  pinch: 2,
  label: '',
  bot: false,
  height: 0,
  seated: null,
  magnet: 'standard',
  throttleHand: 'right',
  crunch: 'full',
  turnStick: 'auto',
  turn: 45,
  walk: WALK_SPEED,
  tips: true,
  sparks: 'full',
  autoReturn: false,
  track: '1',
  title: '',
  rivals: 0,
  skill: 'medium',
  mode: 'free',
  laps: 10,
  halves: false,
  laneButton: true,
  sameMagnet: false,
  night: false,
  style: 'modern',
  car: 'hypercar',
  number: 7,
  skin: 1,
  raced: false,
  sounds: 'full',
};

function num(params: URLSearchParams, key: string, fallback: number, min: number, max: number): number {
  const raw = params.get(key);
  if (raw === null || raw.trim() === '') {
    return fallback;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function bool(params: URLSearchParams, key: string, fallback: boolean): boolean {
  const raw = params.get(key);
  if (raw === null) {
    return fallback;
  }
  return raw === '1' || raw === 'true' || raw === 'on' || raw === '';
}

/** One of `allowed`, or the fallback. */
function oneOf<T extends string>(params: URLSearchParams, key: string, allowed: readonly T[], fallback: T): T {
  const raw = params.get(key);
  return allowed.find((value) => value === raw) ?? fallback;
}

export function parseSettings(search: string): Settings {
  const params = new URLSearchParams(search);
  const d = DEFAULT_SETTINGS;
  return {
    hz: num(params, 'hz', d.hz, 60, 120),
    shadows: bool(params, 'shadows', d.shadows),
    foveation: num(params, 'foveation', d.foveation, 0, 1),
    framebufferScale: num(params, 'fbscale', d.framebufferScale, 0.5, 1.5),
    blocks: Math.round(num(params, 'blocks', d.blocks, 0, 30)),
    hud: bool(params, 'hud', d.hud),
    dev: bool(params, 'dev', d.dev),
    room: params.get('room') ?? d.room,
    lobby: params.get('lobby') ?? d.lobby,
    name: (params.get('name') ?? d.name).slice(0, 24),
    netLag: num(params, 'netlag', d.netLag, 0, 2000),
    netJitter: num(params, 'netjitter', d.netJitter, 0, 1000),
    netLoss: num(params, 'netloss', d.netLoss, 0, 1),
    voice: oneOf(params, 'voice', ['spatial', 'plain', 'off'], d.voice),
    voiceLoop: bool(params, 'voiceloop', d.voiceLoop),
    fist: num(params, 'fist', d.fist, 0.2, 0.95),
    pinch: num(params, 'pinch', d.pinch, 0, 6),
    label: (params.get('label') ?? d.label).slice(0, 40),
    bot: bool(params, 'bot', d.bot),
    height: clampCharacterHeight(num(params, 'height', d.height, 0, 3)),
    seated: params.has('seated') ? bool(params, 'seated', false) : d.seated,
    magnet: oneOf(params, 'magnet', ['none', 'standard', 'strong'], d.magnet),
    throttleHand: oneOf(params, 'throttleHand', ['left', 'right'], d.throttleHand),
    crunch: oneOf(params, 'crunch', ['full', 'light', 'off'], d.crunch),
    turnStick: oneOf(params, 'turnStick', ['auto', 'left', 'right'], d.turnStick),
    turn: num(params, 'turn', d.turn, 0, 90),
    walk: num(params, 'walk', d.walk, 0, 3),
    tips: bool(params, 'tips', d.tips),
    sparks: oneOf(params, 'sparks', ['full', 'reduced', 'off'], d.sparks),
    autoReturn: bool(params, 'autoReturn', d.autoReturn),
    track: (params.get('track') ?? d.track).slice(0, 2000),
    title: (params.get('title') ?? d.title).slice(0, 80),
    rivals: Math.round(num(params, 'rivals', d.rivals, 0, 1)),
    skill: oneOf(params, 'skill', ['easy', 'medium', 'hard'], d.skill),
    mode: oneOf(params, 'mode', ['free', 'race', 'trial'], d.mode),
    laps: Math.round(num(params, 'laps', d.laps, 1, 50)),
    halves: bool(params, 'halves', d.halves),
    laneButton: bool(params, 'laneButton', d.laneButton),
    sameMagnet: bool(params, 'sameMagnet', d.sameMagnet),
    night: bool(params, 'night', d.night),
    style: oneOf(params, 'style', RACE_STYLES, d.style),
    car: oneOf(params, 'car', CAR_MODELS, d.car),
    number: Math.round(num(params, 'number', d.number, 1, 99)),
    skin: Math.round(num(params, 'skin', d.skin, 0, 4)),
    raced: bool(params, 'raced', d.raced),
    sounds: oneOf(params, 'sounds', ['full', 'quiet', 'off'], d.sounds),
  };
}

/** Where the Settings menu keeps its choices, as a URL query string. */
export const SAVED_SETTINGS_KEY = 'bright-sparkz.settings';

/** The saved settings with the URL's on top, as one query string. */
export function mergeSettings(saved: string, search: string): string {
  const params = new URLSearchParams(saved);
  const url = new URLSearchParams(search);
  // The saved name is the saved track's, not this one's.
  if (url.has('track')) params.delete('title');
  url.forEach((value, key) => params.set(key, value));
  return params.toString();
}

/**
 * Keep settings chosen while playing (null drops one, back to its default)
 * for the next load, as the Settings menu would. The URL still wins.
 */
export function saveSettings(changes: Readonly<Record<string, string | null>>): void {
  try {
    const params = new URLSearchParams(savedSettings());
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) {
        params.delete(key);
      } else {
        params.set(key, value);
      }
    }
    localStorage.setItem(SAVED_SETTINGS_KEY, params.toString());
  } catch {
    // Private browsing: the choice lasts until the page is closed.
  }
}

function savedSettings(): string {
  try {
    return localStorage.getItem(SAVED_SETTINGS_KEY) ?? '';
  } catch {
    return '';
  }
}

export const settings: Settings =
  typeof location === 'undefined' ? DEFAULT_SETTINGS : parseSettings(mergeSettings(savedSettings(), location.search));

if (typeof window !== 'undefined') (window as { __settings?: Settings }).__settings = settings;

/** The car this player drives: the one they chose, or what stands in for it in the style being raced, or at night. */
export function myCar(): CarModel {
  return carIn(settings.style, settings.car, settings.night);
}
