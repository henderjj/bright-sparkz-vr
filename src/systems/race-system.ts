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
} from '@iwsdk/core';
import { adoptSettings, onSettingChange } from '../live-settings.js';
import { opponentPresence } from '../net/opponent-presence.js';
import { PLAYER_COLORS } from '../scene-assets/avatar.scene-asset.js';
import { GANTRY_LAMPS } from '../scene-assets/track.scene-asset.js';
import { type Settings, settings, turnHand } from '../settings.js';
import { frameDelta } from '../sim/frame-clock.js';
import { MAX_SECTIONS } from '../sim/layout.js';
import { MAGNETS, type MagnetKind } from '../sim/slot-car.js';
import { ROOM, TABLE } from '../sim/play-area.js';
import { lapTime, LIGHTS, MAX_CARS, Race, type RacePhase } from '../sim/race.js';
import { createTrackPoint, LINE_AT, TRACK_THICKNESS } from '../sim/track.js';
import { building } from './build-state.js';
import { playerLook, netLink } from './net-system.js';
import { raceInfo } from './race-info.js';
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
const RULES = ['mode', 'laps', 'halves', 'laneButton', 'sameMagnet', 'style'] as const;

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
    style: e.style === 'traditional' ? 'traditional' : 'modern',
  };
}

const MAGNET_KINDS = Object.keys(MAGNETS) as MagnetKind[];

let active: RaceSystem | null = null;

/** Line up and start a race, or (in free running) go back to the grid. A guest asks the host. */
export function startRace(): void {
  active?.ask('start');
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
      if (netLink.isHost) this.ask(e.what === 'stop' ? 'stop' : 'start');
    });
    netLink.events.set('race-rules', (e) => {
      // Either player may set the race up. The host's settings are the ones used, and the guest's menu shows them.
      const rules = readRules(e);
      if (!rules) return;
      this.adopting = true;
      adoptSettings(rules);
      this.adopting = false;
      if (netLink.isHost) {
        this.newRules();
        this.sendRules();
      } else raceInfo.magnet = rules.sameMagnet ? (MAGNET_KINDS.find((m) => m === e.magnet) ?? null) : null;
    });
    this.cleanupFuncs.push(
      () => course.changed.delete(onCourse),
      () => course.renamed.delete(onName),
      () => building.changed.delete(onBuild),
      () => trial.changed.delete(onBuild),
      () => netLink.events.delete('race'),
      () => netLink.events.delete('race-ask'),
      () => netLink.events.delete('race-rules'),
      onSettingChange((key) => {
        if (key === 'magnet' && netLink.isHost && settings.sameMagnet) this.sendRules();
        if (this.adopting || !(RULES as readonly string[]).includes(key)) return;
        if (netLink.isHost && (key === 'mode' || key === 'laps' || key === 'halves' || key === 'style')) this.newRules();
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
      start: startRace,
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
    raceInfo.held = opponentPresence.paused && raceInfo.phase !== 'open';
    if (netLink.isHost) this.judge(now, delta);
    this.drawLamps(now);
    if (this.stale && now - this.drawnAt > BOARD_EVERY) {
      this.stale = false;
      this.drawnAt = now;
      this.drawBoard();
    }
  }

  ask(what: 'start' | 'stop'): void {
    if (netLink.connected && !netLink.isHost) {
      netLink.sendEvent({ t: 'race-ask', what } as { t: string });
      return;
    }
    if (building.on) return;
    if (what === 'stop' || settings.mode !== 'race') this.race.open();
    this.fleet?.grid(false);
    if (what === 'start' && settings.mode === 'race') this.beginRace();
  }

  private sendRules(): void {
    if (!netLink.connected) return;
    const { mode, laps, halves, laneButton, sameMagnet, style, magnet } = settings;
    netLink.sendEvent({ t: 'race-rules', mode, laps, halves, laneButton, sameMagnet, style, magnet } as { t: string });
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
    race.start(performance.now() / 1000);
    console.info(`[Race] ${settings.laps} laps, lights on`);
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
      if (!c.active || c.place !== 'slot') continue;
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
    raceInfo.phase = race.phase;
    raceInfo.goAt = race.goAt * 1000;
    raceInfo.lightsFrom = race.lightsFrom * 1000;
    for (let i = 0; i < MAX_CARS; i++) raceInfo.cutUntil[i] = race.cars[i].cutUntil * 1000;
    if (race.version === this.seenVersion && !(netLink.connected && now - this.toldAt > 2000)) return;
    this.seenVersion = race.version;
    this.tell(now);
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
    if (trial.on) return 'Time trial';
    if (news.phase === 'open') return course.name;
    const laps = `${news.laps} laps`;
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
      ctx.fillText('Ready to race', 44, 150);
      ctx.fillStyle = '#f2efe6';
      ctx.fillText(`${report.lap.toFixed(1)} m a lap, about ${report.seconds.toFixed(1)} s`, 44, 212, w - 88);
      const cm = Math.round(report.difference * 100);
      ctx.fillText(cm > 0 ? `One lane is ${cm} cm longer` : 'Both lanes are the same length', 44, 274, w - 88);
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
