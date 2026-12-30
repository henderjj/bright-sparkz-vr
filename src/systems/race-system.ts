import {
  CanvasTexture,
  Color,
  createSystem,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
  VisibilityState,
} from '@iwsdk/core';
import { adoptSettings, onSettingChange } from '../live-settings.js';
import { opponentPresence } from '../net/opponent-presence.js';
import { PLAYER_COLORS } from '../scene-assets/avatar.scene-asset.js';
import { FinishFlags } from '../scene-assets/finish-flag.scene-asset.js';
import { GANTRY_LAMPS, GANTRY_REACH, GANTRY_TOP } from '../scene-assets/track.scene-asset.js';
import { type Settings, settings, turnHand } from '../settings.js';
import { frameDelta } from '../sim/frame-clock.js';
import { MAX_SECTIONS } from '../sim/layout.js';
import { MAGNETS, type MagnetKind } from '../sim/slot-car.js';
import { ROOM, TABLE } from '../sim/play-area.js';
import { lapTime, LIGHTS, MAX_CARS, Race, type RacePhase } from '../sim/race.js';
import { createTrackPoint, LINE_AT, TRACK_THICKNESS } from '../sim/track.js';
import { compareLanes } from '../sim/builder.js';
import type { Result } from '../game-menu.js';
import { building } from './build-state.js';
import { drawSignBackground } from './floating-sign.js';
import { playerLook, netLink } from './net-system.js';
import { pause } from './pause-state.js';
import { gridWait, raceInfo } from './race-info.js';
import { SlotCarSystem } from './slot-car-system.js';
import { trial } from './trial-system.js';
import { course } from './track-system.js';

const LAMP_OFF = new Color(0x3a100e);
const LAMP_ON = new Color(0xff2a18);
const LAMP_GO = new Color(0x2fe06a);
/** The lamps glow green this long after the start, s. */
const GO_SECONDS = 1.5;
/** The board is drawn again at most this often, ms. */
const BOARD_EVERY = 250;
const BOARD = [1024, 512] as const;
/** The chequered band along the foot of the board at the finish: its squares, px, and rows of them. */
const BAND = 32;
const BAND_ROWS = 3;
/** The finish flags take this long to come up, s. */
const FLAGS_UP = 0.4;
/** The sign over the gantry before the first light, px and m, and its lower edge above the gantry's top, m. */
const READY = [512, 192] as const;
const READY_WIDTH = 0.32;
const READY_ABOVE = 0.03;

/** One car's line on the board, as the host sends it. */
interface Line {
  id: number;
  laps: number;
  last: number;
  best: number;
  finish: number;
  place: number;
  jumped: boolean;
  /** m behind the leader. */
  gap: number;
}

/** What the board and lights show: made by the host, sent to the guest. */
interface RaceNews {
  phase: RacePhase;
  laps: number;
  halves: boolean;
  half: number;
  lines: Line[];
}

/** The settings that are shared rather than each player's own. */
const RULES = ['mode', 'laps', 'halves', 'laneButton', 'sameMagnet', 'night', 'style'] as const;

function readRules(e: Record<string, unknown>): Pick<Settings, (typeof RULES)[number]> | null {
  const laps = Math.round(Number(e.laps));
  if (!(laps >= 1 && laps <= 50)) return null;
  const mode = e.mode === 'race' || e.mode === 'trial' ? e.mode : 'free';
  return {
    mode,
    laps,
    halves: e.halves === true,
    laneButton: e.laneButton !== false,
    sameMagnet: e.sameMagnet === true,
    night: e.night === true,
    style: e.style === 'traditional' ? 'traditional' : 'modern',
  };
}

const MAGNET_KINDS = Object.keys(MAGNETS) as MagnetKind[];

let active: RaceSystem | null = null;

/** Line up and start a race, or (in free running) go back to the grid. A guest asks the host. */
export function startRace(): void {
  active?.ask('start');
}
/** One lap to go for every car, starting a race if none is on (Practice). */
export function lastLap(): void {
  active?.ask('last');
}
/** How each car did in the race just run, the winner first, and which is this player's. */
export function raceResults(): Result[] {
  return active?.results() ?? [];
}
/** Give up the race and run free. */
export function stopRace(): void {
  active?.ask('stop');
}

/**
 * The race (docs/racing.md): the host counts laps and works the start
 * lights on its own clock (src/sim/race.ts), and tells the guest what the
 * wall boards show and when, on the shared clock, the lights go out, so they
 * go out at the same moment for both. It is registered after the cars, whose
 * movement it counts.
 */
export class RaceSystem extends createSystem({}) {
  private race = new Race();
  private fleet: SlotCarSystem | undefined;
  private progress = new Float64Array(MAX_CARS);
  private gridded = -1;
  private seenVersion = -1;
  private told = '';
  private toldAt = 0;
  private news: RaceNews = { phase: 'open', laps: 10, halves: false, half: 0, lines: [] };
  private lamps!: InstancedMesh;
  private lit = -1;
  private lampCourse = -1;
  private board!: CanvasTexture;
  private ctx!: CanvasRenderingContext2D;
  private drawnAt = 0;
  private ready!: Mesh;
  private readyCtx!: CanvasRenderingContext2D;
  private readyMap!: CanvasTexture;
  private flags = new FinishFlags();
  /** How long the flags have been out, s; less than 0 while they are away. */
  private flagsFor = -1;
  private eye = new Vector3();
  private stale = true;
  private point = createTrackPoint();
  private host = true;
  private joined = false;
  /** The shared rules are being taken over, not picked here. */
  private adopting = false;

  init(): void {
    active = this;
    this.lamps = new InstancedMesh(
      new CylinderGeometry(0.0078, 0.0078, 0.0068, 12).rotateX(Math.PI / 2),
      new MeshBasicMaterial({ toneMapped: false }),
      LIGHTS,
    );
    this.lamps.name = 'Start Lights';
    this.lamps.frustumCulled = false;
    for (let i = 0; i < LIGHTS; i++) this.lamps.setColorAt(i, LAMP_OFF);
    this.world.createTransformEntity(this.lamps);
    this.createBoards();
    this.createReady();
    for (const flag of this.flags.meshes) {
      flag.visible = false;
      this.world.createTransformEntity(flag);
    }

    const onCourse = () => {
      this.race.setLap(course.track.lap);
      this.gridded = -1;
      this.stale = true;
    };
    course.changed.add(onCourse);
    const onName = () => {
      this.stale = true;
    };
    course.renamed.add(onName);
    onCourse();
    const onBuild = () => {
      if (building.on && netLink.isHost) this.race.open();
      this.stale = true;
    };
    building.changed.add(onBuild);
    trial.changed.add(onBuild);
    netLink.events.set('race', (e) => this.onNews(e));
    netLink.events.set('race-ask', (e) => {
      if (netLink.isHost) this.ask(e.what === 'stop' || e.what === 'last' ? e.what : 'start');
    });
    netLink.events.set('race-go', () => this.tellStarted());
    netLink.events.set('race-rules', (e) => {
      // The host sets the race up, and the guest's set-up screen shows it.
      const rules = netLink.isHost ? null : readRules(e);
      if (!rules) return;
      this.adopting = true;
      adoptSettings(rules);
      this.adopting = false;
      raceInfo.magnet = rules.sameMagnet ? (MAGNET_KINDS.find((m) => m === e.magnet) ?? null) : null;
    });
    this.cleanupFuncs.push(
      () => course.changed.delete(onCourse),
      () => course.renamed.delete(onName),
      () => building.changed.delete(onBuild),
      () => trial.changed.delete(onBuild),
      () => netLink.events.delete('race'),
      () => netLink.events.delete('race-ask'),
      () => netLink.events.delete('race-go'),
      () => netLink.events.delete('race-rules'),
      onSettingChange((key) => {
        if (key === 'magnet' && netLink.isHost && settings.sameMagnet) this.sendRules();
        if (this.adopting || !netLink.isHost || !(RULES as readonly string[]).includes(key)) return;
        if (key === 'mode' || key === 'laps' || key === 'halves' || key === 'style') this.newRules();
        this.sendRules();
      }),
      () => {
        if (active === this) active = null;
      },
    );

    const self = this;
    (window as unknown as { __race: unknown }).__race = {
      get phase() {
        return raceInfo.phase;
      },
      get news() {
        return self.news;
      },
      get lit() {
        return self.lit;
      },
      /** Milliseconds until the lights go out (negative: since). */
      goIn: () => raceInfo.goAt - performance.now(),
      /** On the grid with no power, the sign up and the first light still to come. */
      get waiting() {
        return self.ready.visible && gridWait(performance.now());
      },
      /** The chequered flags are out, and which cars they are out for. */
      get flags() {
        return { out: self.flags.meshes[0].visible, cars: [...raceInfo.flagged] };
      },
      start: startRace,
      lastLap,
      stop: stopRace,
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const now = performance.now();
    this.fleet ??= this.world.getSystem(SlotCarSystem);
    if (!this.fleet) return;
    if (this.host !== netLink.isHost) {
      this.host = netLink.isHost;
      this.race.open();
      this.told = '';
    }
    if (this.joined !== netLink.connected) {
      this.joined = netLink.connected;
      raceInfo.magnet = null;
      if (netLink.isHost) {
        this.race.open();
        this.sendRules();
      }
    }
    raceInfo.held = pause.on || (opponentPresence.paused && raceInfo.phase !== 'open');
    if (netLink.isHost) this.judge(now, delta);
    this.drawLamps(now);
    this.drawReady(now);
    this.drawFlags(delta);
    if (this.stale && now - this.drawnAt > BOARD_EVERY) {
      this.stale = false;
      this.drawnAt = now;
      this.drawBoard();
    }
  }

  results(): Result[] {
    const me = this.fleet?.me ?? 0;
    return this.news.lines
      .map((l) => ({ me: l.id === me, place: l.place, finish: l.finish, best: l.best }))
      .sort((a, b) => a.place - b.place);
  }

  ask(what: 'start' | 'stop' | 'last'): void {
    if (netLink.connected && !netLink.isHost) {
      netLink.sendEvent({ t: 'race-ask', what } as { t: string });
      return;
    }
    if (building.on) return;
    if (what === 'last') {
      if (settings.mode !== 'race') return;
      if (this.race.phase === 'open' || this.race.phase === 'done') this.ask('start');
      this.race.lastLap();
      return;
    }
    if (what === 'stop' || settings.mode !== 'race') this.race.open();
    this.fleet?.grid(false);
    if (what !== 'start') return;
    if (settings.mode === 'race') this.beginRace();
    this.tellStarted();
    if (netLink.connected) netLink.sendEvent({ t: 'race-go' });
  }

  private tellStarted(): void {
    for (const tell of raceInfo.started) tell();
  }

  private sendRules(): void {
    if (!netLink.connected) return;
    const { mode, laps, halves, laneButton, sameMagnet, night, style, magnet } = settings;
    netLink.sendEvent({ t: 'race-rules', mode, laps, halves, laneButton, sameMagnet, night, style, magnet } as { t: string });
  }

  /** The rules changed: whatever race was on is off. */
  private newRules(): void {
    this.race.rules.laps = settings.laps;
    this.race.rules.halves = settings.halves;
    this.race.open();
    this.stale = true;
  }

  private beginRace(): void {
    const { race } = this;
    race.rules.laps = settings.laps;
    // A half needs a whole number of laps.
    race.rules.halves = settings.halves && settings.laps % 2 === 0;
    race.open();
    this.onGrid();
    const now = performance.now();
    race.start(now / 1000);
    // At once, here and to the guest: a frame later, a car would have had power for that frame and roll off the grid.
    this.publish();
    this.tell(now);
    console.info(`[Race] ${settings.laps} laps, get ready`);
  }

  /** Every car has just been put on the grid: count from there. */
  private onGrid(): void {
    const { fleet, race } = this;
    if (!fleet) return;
    this.gridded = fleet.gridded;
    for (const c of fleet.cars) {
      race.setActive(c.id, c.active);
      this.progress[c.id] = c.car.progress;
      race.placed(c.id, course.track.ahead(LINE_AT, c.car.progress));
    }
  }

  /** The host's part: follow every car round and tell the guest what changed. */
  private judge(now: number, delta: number): void {
    const { race, fleet } = this;
    const s = now / 1000;
    if (!fleet) return;
    if (fleet.gridded !== this.gridded) this.onGrid();
    if (raceInfo.held) race.hold(delta);
    for (const c of fleet.cars) {
      race.setActive(c.id, c.active);
      if (!c.active) continue;
      if (c.place !== 'slot') {
        if (settings.mode === 'trial') race.spoil(c.id);
        continue;
      }
      const at = c.car.progress;
      const by = course.track.ahead(this.progress[c.id], at);
      this.progress[c.id] = at;
      race.moved(c.id, by, s);
    }
    if (race.update(s) === 'halfway') {
      console.info('[Race] halfway: the cars change lanes');
      fleet.grid(true);
      this.onGrid();
      race.start(s);
    }
    this.publish();
    if (race.version === this.seenVersion && !(netLink.connected && now - this.toldAt > 2000)) return;
    this.seenVersion = race.version;
    this.tell(now);
  }

  /** What the race allows each car, for the systems that drive them. */
  private publish(): void {
    const { race } = this;
    raceInfo.phase = race.phase;
    raceInfo.goAt = race.goAt * 1000;
    raceInfo.lightsFrom = race.lightsFrom * 1000;
    for (let i = 0; i < MAX_CARS; i++) raceInfo.cutUntil[i] = race.cars[i].cutUntil * 1000;
    for (let i = 0; i < MAX_CARS; i++) raceInfo.flagged[i] = race.flagged(i);
  }

  private tell(now: number): void {
    const { race } = this;
    let lead = -Infinity;
    for (const c of race.cars) if (c.active) lead = Math.max(lead, c.distance);
    this.news = {
      phase: race.phase,
      laps: settings.mode === 'race' ? settings.laps : 0,
      halves: race.rules.halves,
      half: race.half,
      lines: race.cars.flatMap((c, id) =>
        c.active
          ? [{ id, laps: c.laps, last: c.last, best: c.best, finish: c.finish, place: c.place, jumped: c.jumped, gap: lead - c.distance }]
          : [],
      ),
    };
    this.stale = true;
    if (!netLink.connected) {
      this.told = '';
      return;
    }
    const text = JSON.stringify(this.news);
    if (text === this.told && now - this.toldAt < 2000) return;
    this.told = text;
    this.toldAt = now;
    netLink.sendEvent({
      t: 'race',
      news: this.news,
      from: raceInfo.lightsFrom,
      goAt: raceInfo.goAt,
      cut: Array.from(raceInfo.cutUntil),
      now,
    } as { t: string });
  }

  /** The guest: what the host says, with its times on this page's clock. */
  private onNews(e: Record<string, unknown>): void {
    if (netLink.isHost) return;
    const news = e.news as RaceNews | undefined;
    if (!news || !Array.isArray(news.lines) || !Array.isArray(e.cut)) return;
    this.news = news;
    raceInfo.phase = news.phase;
    raceInfo.goAt = netLink.toLocal(Number(e.goAt));
    raceInfo.lightsFrom = netLink.toLocal(Number(e.from));
    for (let i = 0; i < MAX_CARS; i++) {
      const cut = Number(e.cut[i]);
      raceInfo.cutUntil[i] = cut > 0 ? netLink.toLocal(cut) : 0;
      raceInfo.flagged[i] = news.phase === 'done' || (news.phase === 'racing' && news.lines.some((l) => l.id === i && l.finish > 0));
    }
    this.stale = true;
  }

  // --- Lights and boards ----------------------------------------------------

  private drawLamps(now: number): void {
    // They hang on the raced track's gantry. While building, that may be moved or gone, and the one being built has unlit lamps of its own.
    this.lamps.visible = !building.on;
    if (this.lampCourse !== course.version) {
      this.lampCourse = course.version;
      this.placeLamps();
    }
    // The guest's phase turns over by itself as the lights go out, rather than a trip later.
    if (!netLink.isHost && raceInfo.phase === 'lights' && now >= raceInfo.goAt) raceInfo.phase = 'racing';
    const since = (now - raceInfo.goAt) / 1000;
    let lit = 0;
    if (raceInfo.phase === 'lights' && since < 0) lit = Math.max(0, Math.min(LIGHTS, Math.floor((now - raceInfo.lightsFrom) / 1000)));
    else if (raceInfo.phase === 'racing' && since < GO_SECONDS) lit = LIGHTS + 1;
    if (lit === this.lit) return;
    this.lit = lit;
    for (let i = 0; i < LIGHTS; i++) this.lamps.setColorAt(i, lit > LIGHTS ? LAMP_GO : i < lit ? LAMP_ON : LAMP_OFF);
    this.lamps.instanceColor!.needsUpdate = true;
  }

  private createReady(): void {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = READY;
    this.readyCtx = canvas.getContext('2d')!;
    this.readyMap = new CanvasTexture(canvas);
    this.readyMap.colorSpace = SRGBColorSpace;
    const height = (READY_WIDTH * READY[1]) / READY[0];
    this.ready = new Mesh(
      new PlaneGeometry(READY_WIDTH, height).translate(0, height / 2, 0),
      new MeshBasicMaterial({ map: this.readyMap, toneMapped: false }),
    );
    this.ready.name = 'Get Ready Sign';
    this.ready.visible = false;
    this.world.createTransformEntity(this.ready);
  }

  /** "Get ready" stands over the gantry, facing the player, until the first light comes on. */
  private drawReady(now: number): void {
    const show = gridWait(now) && !building.on;
    if (show === this.ready.visible) return;
    this.ready.visible = show;
    this.stale = true;
    if (!show) return;
    const p = course.track.centre.at(LINE_AT, this.point);
    this.ready.position.set(p.x, TABLE.height + p.y + GANTRY_TOP + READY_ABOVE, p.z);
    this.ready.rotation.y = this.facing(p.x, p.z);
    const { news, readyCtx: ctx } = this;
    const [w, h] = READY;
    drawSignBackground(ctx, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffb43c';
    ctx.font = '800 84px sans-serif';
    ctx.fillText('Get ready', w / 2, 74, w - 40);
    ctx.fillStyle = '#f2efe6';
    ctx.font = '600 46px sans-serif';
    ctx.fillText(news.half ? 'Second half, lanes swapped' : `Race: ${news.laps} laps`, w / 2, 146, w - 40);
    this.readyMap.needsUpdate = true;
  }

  /** The turn that faces something at `x`, `z` towards where the player is now. */
  private facing(x: number, z: number): number {
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    (immersive ? this.player.head : this.camera).getWorldPosition(this.eye);
    return Math.atan2(this.eye.x - x, this.eye.z - z);
  }

  /** The chequered flags fly on the gantry's posts from the winner's finish until the next start. */
  private drawFlags(delta: number): void {
    let out = false;
    for (let i = 0; i < MAX_CARS; i++) out ||= raceInfo.flagged[i];
    out &&= !building.on;
    const { meshes } = this.flags;
    if (out !== meshes[0].visible) {
      for (const flag of meshes) flag.visible = out;
      this.flagsFor = 0;
      this.stale = true;
      if (out) this.placeFlags();
    }
    if (!out) return;
    this.flagsFor += delta;
    const up = Math.min(1, this.flagsFor / FLAGS_UP);
    for (const flag of meshes) flag.scale.setScalar(Math.max(0.01, up * (2 - up)));
    this.flags.wave(this.flagsFor);
  }

  /** One on each post, streaming outwards and turned broadside to where the player is as they come up. */
  private placeFlags(): void {
    const p = course.track.centre.at(LINE_AT, this.point);
    const facing = this.facing(p.x, p.z);
    // The post on the player's right streams to their right (across the track is (cos yaw, -sin yaw), and their right (cos facing, -sin facing)).
    const across = Math.cos(p.yaw - facing) < 0 ? -1 : 1;
    this.flags.meshes.forEach((flag, i) => {
      const side = i === 0 ? -1 : 1;
      const post = side * across * GANTRY_REACH;
      flag.position.set(p.x + Math.cos(p.yaw) * post, TABLE.height + p.y + GANTRY_TOP - 0.02, p.z - Math.sin(p.yaw) * post);
      flag.rotation.y = side > 0 ? facing : facing + Math.PI;
    });
  }

  private placeLamps(): void {
    const p = course.track.centre.at(LINE_AT, this.point);
    const m = new Matrix4();
    const turn = new Matrix4().makeRotationY(p.yaw);
    GANTRY_LAMPS.forEach(([x, y, z], i) => {
      m.makeTranslation(x, y, z + 0.0012).premultiply(turn);
      m.elements[12] += p.x;
      m.elements[13] += TABLE.height + TRACK_THICKNESS + p.y;
      m.elements[14] += p.z;
      this.lamps.setMatrixAt(i, m);
    });
    this.lamps.instanceMatrix.needsUpdate = true;
  }

  /** The same board on both end walls, so each player has one ahead of them. */
  private createBoards(): void {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = BOARD;
    this.ctx = canvas.getContext('2d')!;
    this.board = new CanvasTexture(canvas);
    this.board.colorSpace = SRGBColorSpace;
    const material = new MeshBasicMaterial({ map: this.board, toneMapped: false });
    for (const side of [-1, 1]) {
      const mesh = new Mesh(new PlaneGeometry(1.7, 0.85), material);
      mesh.name = 'Race Board';
      mesh.position.set(ROOM.x, 1.55, ROOM.z + side * (ROOM.length / 2 - 0.045));
      if (side > 0) mesh.rotation.y = Math.PI;
      this.world.createTransformEntity(mesh);
    }
  }

  private heading(): string {
    const { news } = this;
    if (trial.on) return trial.invalid ? "Off track: this lap won't count" : 'Time trial';
    if (news.phase === 'open') return course.name;
    const laps = `${news.laps} laps`;
    if (this.ready.visible) return `Get ready: ${laps}`;
    if (news.phase === 'done') return `Finished: ${laps}`;
    return news.halves ? `${laps}, half ${news.half + 1} of 2` : laps;
  }

  private nameOf(id: number): string {
    if (id === (this.fleet?.me ?? 0)) return 'You';
    return netLink.connected ? 'Opponent' : 'Computer';
  }

  /** While a track is being built: what is wrong with it, or how it will drive. */
  private drawBuilding(): void {
    const { ctx } = this;
    const [w] = BOARD;
    const { report, sections, hint } = building;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffb43c';
    ctx.font = '800 54px sans-serif';
    ctx.fillText('Building', 44, 62);
    ctx.textAlign = 'right';
    ctx.font = '500 34px sans-serif';
    ctx.fillStyle = '#aab2bd';
    ctx.fillText(`${sections} of ${MAX_SECTIONS} sections`, w - 44, 64);
    ctx.textAlign = 'left';
    ctx.font = '600 42px sans-serif';
    if (report.problems.length > 0) {
      ctx.fillStyle = '#ff8a6a';
      report.problems.slice(0, 3).forEach((p, i) => ctx.fillText(`• ${p.text}`, 44, 150 + i * 62, w - 88));
    } else {
      ctx.fillStyle = '#7fe0a0';
      ctx.fillText(`Ready to race: ${report.lap.toFixed(1)} m, about ${report.seconds.toFixed(1)} s a lap`, 44, 150, w - 88);
      const lanes = compareLanes(report);
      if (lanes) {
        ctx.fillStyle = '#f2efe6';
        ctx.fillText(lanes.lengths, 44, 212, w - 88);
        if (lanes.big) ctx.fillStyle = '#ffc23c';
        ctx.fillText(lanes.verdict, 44, 274, w - 88);
      }
    }
    ctx.fillStyle = '#cfd5dc';
    ctx.font = '500 34px sans-serif';
    const undo = settings.throttleHand === 'right' ? 'A' : 'X';
    const help = this.world.session
      ? [
          'Point with either hand. Trigger: use what the beam touches',
          "Grip: pick up. That hand's stick: turn it, or change the piece",
          `${undo}: undo.  ${turnHand() === 'left' ? 'Left' : 'Right'} stick forward: jump.  Y: menu, to race on it`,
        ]
      : [
          'Tab: pick an open end',
          'Left and right: change the piece.  Enter: add it',
          'Backspace: undo.  C: close the loop.  M: menu, to race on it',
        ];
    help.forEach((line, i) => ctx.fillText(line, 44, 336 + i * 46, w - 88));
    if (hint) {
      ctx.fillStyle = '#ffc23c';
      ctx.fillText(hint, 44, 474, w - 88);
    }
    this.board.needsUpdate = true;
  }

  private drawBand(): void {
    const { ctx } = this;
    const [w, h] = BOARD;
    const across = Math.floor((w - 32) / BAND);
    for (let row = 0; row < BAND_ROWS; row++) {
      for (let i = 0; i < across; i++) {
        ctx.fillStyle = (row + i) % 2 ? '#f2efe6' : '#050608';
        ctx.fillRect(16 + i * BAND, h - 16 - (row + 1) * BAND, BAND, BAND);
      }
    }
  }

  private drawBoard(): void {
    const { ctx, news } = this;
    const [w, h] = BOARD;
    ctx.fillStyle = '#15181d';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#c89b3c';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.textBaseline = 'middle';
    if (building.on) {
      this.drawBuilding();
      return;
    }
    if (this.flags.meshes[0].visible) this.drawBand();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffb43c';
    ctx.font = '800 54px sans-serif';
    ctx.fillText(this.heading(), 44, 62, 640);
    ctx.textAlign = 'right';
    ctx.font = '500 34px sans-serif';
    ctx.fillStyle = '#aab2bd';
    ctx.fillText(news.phase === 'open' && !trial.on ? `${course.track.lap.toFixed(1)} m a lap` : course.name, w - 44, 64, 300);
    ctx.font = '600 30px sans-serif';
    const columns = [560, 700, 850, w - 44];
    ['Laps', 'Last', 'Best', trial.on ? 'Record' : news.phase === 'open' ? '' : 'Gap'].forEach((t, i) => ctx.fillText(t, columns[i], 124));
    if (news.phase === 'done') {
      // The parked cars don't answer the trigger: say how to get going again.
      ctx.textAlign = 'left';
      ctx.font = '500 32px sans-serif';
      ctx.fillText('In the menu: race again, or change the set-up', 44, 352, w - 88);
      ctx.textAlign = 'right';
    }
    const lines = [...news.lines].sort((a, b) => a.place - b.place || a.id - b.id);
    lines.forEach((line, row) => {
      const y = 188 + row * 84;
      const paint = this.fleet?.cars[line.id].paint ?? PLAYER_COLORS[playerLook.color];
      ctx.fillStyle = `#${paint.toString(16).padStart(6, '0')}`;
      ctx.fillRect(44, y - 26, 52, 52);
      ctx.fillStyle = '#f2efe6';
      ctx.textAlign = 'left';
      ctx.font = '700 46px sans-serif';
      ctx.fillText(line.place > 0 ? `${line.place}  ${this.nameOf(line.id)}` : this.nameOf(line.id), 116, y, 340);
      ctx.textAlign = 'right';
      ctx.fillText(String(line.laps), columns[0], y);
      // This page's own time trial is timed here, to the frame.
      const own = trial.on && line.id === (this.fleet?.me ?? 0);
      ctx.fillText(lapTime(own ? trial.last : line.last), columns[1], y, 130);
      ctx.fillText(lapTime(line.best), columns[2], y, 130);
      ctx.font = '600 38px sans-serif';
      ctx.fillStyle = line.jumped && news.phase === 'lights' ? '#ff6a4d' : '#cfd5dc';
      const gap = own
        ? lapTime(trial.record)
        : line.finish > 0
          ? lapTime(line.finish)
          : line.jumped && news.phase === 'lights'
            ? 'jumped'
            : line.place > 1
              ? `${line.gap.toFixed(1)} m`
              : '';
      ctx.fillText(gap, columns[3], y, 150);
    });
    this.board.needsUpdate = true;
  }
}
