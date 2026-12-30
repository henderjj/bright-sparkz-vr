import {
  CanvasTexture,
  createSystem,
  type InstancedMesh,
  InputComponent,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from '@iwsdk/core';
import { ObjectBuffer } from '../net/object-buffer.js';
import {
  createPoseSample,
  decodeObject,
  encodeObject,
  OBJECT_PACKET_BYTES,
  type ObjectStatePacket,
  PacketType,
} from '../net/pose-codec.js';
import {
  createEndMarkers,
  createOfferSign,
  createPartsRack,
  createTrackGhost,
  OFFER,
  looseBarrier,
  partLabel,
  partsRackGeometry,
  RACK,
  RACK_SCALE,
  RACK_SLOTS,
} from '../scene-assets/parts-rack.scene-asset.js';
import { barrierGeometry, trackGeometry } from '../scene-assets/track.scene-asset.js';
import { onSettingChange } from '../live-settings.js';
import { settings } from '../settings.js';
import { BARRIER, canFence, type Edge, LEFT, RIGHT } from '../sim/barriers.js';
import {
  alongEdge,
  bankRun,
  Builder,
  type Edit,
  edgeAt,
  fence,
  fits,
  flipped,
  groupOf,
  middleOf,
  moved,
  nearestSection,
  newSection,
  nextBank,
  offered,
  packed,
  QUICK,
  reportOn,
  setDown,
  snapped,
  unpacked,
} from '../sim/builder.js';
import { type Closing, closing, closingNow, settled } from '../sim/close-loop.js';
import {
  attach,
  canBank,
  chainsOf,
  decodeLayout,
  encodeLayout,
  type End,
  isBend,
  LEVEL,
  MAX_LEVEL,
  openEnds,
  type Section,
  SECTIONS,
  sixteenth,
  turnDir,
} from '../sim/layout.js';
import { frameDelta } from '../sim/frame-clock.js';
import { TABLE } from '../sim/play-area.js';
import { AIM, aimScore, KEEP_NEAR, offRay, sideways } from '../sim/pointing.js';
import { bankLift, Track, TRACK_THICKNESS } from '../sim/track.js';
import { keepDraft, savedTracks, trackWithCode } from '../saved-tracks.js';
import { building } from './build-state.js';
import { grip, handUse } from './grip-system.js';
import { buzz } from './haptics.js';
import { jumping } from './jump-state.js';
import { netLink } from './net-system.js';
import { anyPanelShown } from './panel-ui.js';
import { chooseCode, chooseTrack, course, TrackSystem } from './track-system.js';
import { worldPointer } from './world-pointer.js';

const SIDES = ['left', 'right'] as const;
type Side = (typeof SIDES)[number];

/** How near a hand must be to a section on the table, or a model on the rack, to take it, m. */
const REACH = 0.12;
const RACK_REACH = 0.1;
/** Pointing at a section on the table from this far off its middle line picks it, m. */
const POINT_REACH = 0.09;
const MAX_ENDS = 40;
/** A barrier in the hand goes to the edge of a section pointed at from this far off its middle line, m. */
const BARRIER_REACH = 0.11;
/** The table has changed since the ghost was made. */
const STALE = 'stale';
const BARRIER_TIPS = {
  on: {
    one: 'Trigger: clip it on\nStick left or right: all along this side',
    all: 'Trigger: clip on all along this side\nStick left or right: only one',
  },
  off: {
    one: 'Trigger: take this one off\nStick left or right: all along this side',
    all: 'Trigger: take off all along this side\nStick left or right: only one',
  },
} as const;
/** Tracks of fewer sections than this are only just begun: no offer to finish them. */
const OFFER_FROM = 4;
/** The search for a way to finish the loop may have this much of each frame, ms. */
const SEARCH_MS = 1.5;
/** The offer's own colour, and how solid it is, pointed at and not. */
const OFFERED = 0xffc23c;
const SOLID = 0.6;
const FAINT = 0.22;
/** The sign's face, pixels. */
const FACE = [768, 256] as const;
/** The colours of what would fit and what wouldn't. */
const FITS = 0x55e08a;
const CLASHES = 0xff5a3c;
/** What a hand is at, as the jump's spot and the sign are when pointed at. */
const POINTED = 0xffc23c;
/** Where the first section goes on an empty table: the middle of its near side. */
const START = new Vector3(TABLE.x, TABLE.height + TRACK_THICKNESS * 0.4, TABLE.z + TABLE.depth / 4);
/** What is held has its label this long, s. */
const HELD_LABEL_FOR = 3;
/** The held section's place is worked out again once the hand has moved this far, m. */
const REPLACE_AFTER = 0.004;
const SEND_EVERY = 1 / 30;
/** The practice opponent adds a piece this long after the player last did, s. */
const BOT_ADDS_AFTER = 8;

/** A barrier in a hand: the edge it is at, and what clipping it on there would do. */
interface BarrierHold {
  /** Pull the trigger for the whole of this side of the road, not only one section. */
  all: boolean;
  /** Something was clipped on or taken off since it was picked up, so letting go adds nothing more. */
  used: boolean;
  /** The section it is at, or -1, and which edge. */
  id: number;
  edge: Edge;
  change: ReturnType<typeof fence>;
  /** The hand is at the edge itself rather than pointing at it. */
  near: boolean;
  hits: boolean;
  /** Where on the table, and what the ghost was last made for. */
  point: Vector3;
  shown: string;
}

/** A section, or a joined group of them, in a hand; or a barrier, whose `sections` are only its shape. */
interface Hold {
  sections: Section[];
  /** The point it turns about, room space. */
  px: number;
  pz: number;
  /** Taken from the table rather than the rack. */
  taken: boolean;
  mesh: Mesh;
  ghost: Mesh;
  pos: Vector3;
  quat: Quaternion;
  /** Quarter turns added with the stick, sixteenths. */
  extra: number;
  /** Where it would go if let go now, or null for off the table. */
  place: Section[] | null;
  snaps: boolean;
  /** Where the hand was when that was worked out. */
  at: Vector3;
  /** Its label, and how long that has shown, s. */
  title: string;
  tip: string;
  shownFor: number;
  barrier: BarrierHold | null;
}

/** What a hand is at while it holds nothing. */
interface Pointing {
  /** In reach: a section on the table or a part on the rack. Pointed at: a plus, a bend that can be banked, or the sign. */
  kind: 'none' | 'section' | 'part' | 'end' | 'bend' | 'sign';
  /** Which plus, section (its id) or part (its place on the rack). */
  which: number;
  /** The trigger is held too, for everything joined to the section. */
  all: boolean;
  /** Which quick piece this hand offers at a plus, and whether it would fit. */
  choice: number;
  fits: boolean;
  /** Where the beam ends, and whether it meets anything. */
  at: Vector3;
  hits: boolean;
  /** The see-through copy over it, and what that was last made for. */
  mark: Mesh;
  shown: { kind: string; which: number; all: boolean; choice: number };
  key: string;
  title: string;
  tip: string;
  labelAt: Vector3;
  stickWas: number;
}

let active: EditorSystem | null = null;

/** Start building on the track that is on the table, or on the layout with this share code, finished or not. */
export function startBuilding(code = ''): void {
  active?.ask('start', code);
}
/** Start building on an empty table. */
export function startNewLayout(): void {
  active?.ask('new');
}
/** Race on what has been built, if it can be raced. */
export function finishBuilding(): void {
  active?.ask('finish');
}
/** Put the track back as it was before building. */
export function cancelBuilding(): void {
  active?.ask('cancel');
}
/** What is being built, as a share code, and a name to offer for it ('' for none). */
export function beingBuilt(): { code: string; name: string } {
  return active?.built() ?? { code: '', name: '' };
}
export function buildStep(what: 'undo' | 'redo' | 'close' | 'clear'): void {
  active?.ask(what);
}

type Ask = 'start' | 'new' | 'finish' | 'cancel' | 'undo' | 'redo' | 'close' | 'clear';
const ASKS: readonly string[] = ['start', 'new', 'finish', 'cancel', 'undo', 'redo', 'close', 'clear'];

/**
 * Building a track together on the table (docs/course-editor.md). The host's
 * layout is the one that counts. A guest's change shows at once on their own
 * page and goes to the host, which makes it or refuses it (two hands on one
 * section) and sends the whole layout back.
 */
export class EditorSystem extends createSystem({}) {
  private builder = new Builder();
  private tracks: TrackSystem | undefined;
  private rack!: Mesh;
  private labels: Mesh[] = [];
  private markers!: InstancedMesh;
  private wrong!: Mesh;
  private pointers!: Record<Side, Pointing>;
  /** Where the pluses are, and how many: one at each open end, or one alone on an empty table. */
  private plusAt = Array.from({ length: MAX_ENDS }, () => new Vector3());
  private pluses = 0;
  /** The way to finish the loop: the search for it, what it found and for which layout, and how it is shown. */
  private search: Generator<void, Closing | null> | null = null;
  private plan: Closing | null = null;
  private planFor: readonly Section[] | null = null;
  private sign!: Mesh;
  private signFace!: CanvasTexture<HTMLCanvasElement>;
  private offer!: Mesh;
  private offerOff!: Mesh;
  private offerAimed = false;
  private ends: End[] = [];
  private holds: Record<Side, Hold | null> = { left: null, right: null };
  private heldMeshes!: Record<Side, Mesh>;
  private heldGhosts!: Record<Side, Mesh>;
  private remote!: Record<Side, { mesh: Mesh; buffer: ObjectBuffer }>;
  /** Begun from an empty table, so what comes of it is a track of its own. */
  private fresh = false;
  private dirty = false;
  private nextId = 1000;
  private session = '';
  /** The open end the keys have picked, on a page without a headset. */
  private end = -1;
  private botIn = Infinity;
  private botEcho = false;
  private sendIn = 0;
  private sendBuffer = new ArrayBuffer(OBJECT_PACKET_BYTES);
  private packet: ObjectStatePacket = { id: 0, epoch: 0, flags: 1, timeMs: 0, pose: createPoseSample() };
  private sample = createPoseSample();
  private hand = new Vector3();
  private turn = new Quaternion();
  private inverse = new Quaternion();
  /** The roads with a steep bend, which stand up into the way of a beam. */
  private steepRoads: Track[] = [];
  private from = new Vector3();
  private along = new Vector3();
  private to = new Vector3();

  init(): void {
    active = this;
    const make = <T extends Object3D>(object: T): T => {
      this.world.createTransformEntity(object);
      return object;
    };
    this.rack = make(createPartsRack(settings.style));
    this.markers = make(createEndMarkers(MAX_ENDS));
    this.wrong = make(createTrackGhost('Track Problems', CLASHES, 0.4));
    const pointing = (name: string): Pointing => ({
      kind: 'none',
      which: -1,
      all: false,
      choice: 0,
      fits: false,
      at: new Vector3(),
      hits: false,
      mark: make(createTrackGhost(name, FITS, 0.5)),
      shown: { kind: 'none', which: -1, all: false, choice: 0 },
      key: '',
      title: '',
      tip: '',
      labelAt: new Vector3(),
      stickWas: 0,
    });
    this.pointers = { left: pointing('Pointed At L'), right: pointing('Pointed At R') };
    this.offer = make(createTrackGhost('Finishing Sections', OFFERED, FAINT));
    this.offerOff = make(createTrackGhost('Sections To Take Off', CLASHES, 0.45));
    const face = document.createElement('canvas');
    [face.width, face.height] = FACE;
    this.signFace = new CanvasTexture(face);
    this.signFace.colorSpace = SRGBColorSpace;
    this.signFace.anisotropy = 4;
    this.sign = make(createOfferSign(this.signFace));
    const track = this.world.scene.getObjectByName('Track') as Mesh;
    const held = (name: string) => {
      const mesh = new Mesh(trackGeometry([]), track.material);
      mesh.name = name;
      mesh.visible = false;
      mesh.frustumCulled = false;
      return make(mesh);
    };
    this.heldMeshes = { left: held('Held Section L'), right: held('Held Section R') };
    this.heldGhosts = {
      left: make(createTrackGhost('Section Ghost L', FITS, 0.5)),
      right: make(createTrackGhost('Section Ghost R', FITS, 0.5)),
    };
    this.remote = {
      left: { mesh: held('Opponent Section L'), buffer: new ObjectBuffer() },
      right: { mesh: held('Opponent Section R'), buffer: new ObjectBuffer() },
    };
    this.createLabels();

    const events: Record<string, (e: Record<string, unknown>) => void> = {
      build: (e) => this.onState(e),
      'build-ask': (e) => {
        if (netLink.isHost && ASKS.includes(e.what as string)) this.ask(e.what as Ask, typeof e.code === 'string' ? e.code : '');
      },
      'build-done': () => this.tellFinished(),
      'build-edit': (e) => this.onEdit(e),
      'build-no': (e) => this.onRefused(e),
      'build-held': (e) => this.onHeld(e),
    };
    for (const [name, handler] of Object.entries(events)) netLink.events.set(name, handler);
    netLink.handlers.set(PacketType.Section, (view) => this.onPacket(view));
    const onKey = (event: KeyboardEvent) => this.onKey(event);
    window.addEventListener('keydown', onKey);
    this.cleanupFuncs.push(
      onSettingChange((key) => {
        if (key !== 'style') return;
        this.rack.geometry.dispose();
        this.rack.geometry = partsRackGeometry(settings.style);
      }),
    );
    this.cleanupFuncs.push(() => {
      for (const name of Object.keys(events)) netLink.events.delete(name);
      netLink.handlers.delete(PacketType.Section);
      window.removeEventListener('keydown', onKey);
      if (active === this) active = null;
    });
    this.addHooks();
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    this.checkSession();
    building.sideways.left = building.sideways.right = false;
    if (!building.on) return;
    if (this.dirty) this.redraw();
    if (this.search) this.searchOn();
    for (const side of SIDES) {
      const hold = this.holds[side];
      if (hold && !grip[side].pressed) this.letGo(side, hold);
      else if (hold) {
        hold.shownFor += delta;
        this.carry(side, hold);
      }
      this.seek(side);
      if (grip[side].down) this.take(side);
      this.readControls(side);
      this.show(side);
      this.pull(side);
    }
    this.showAim();
    this.readUndo();
    this.drawRemote();
    if (netLink.connected) this.sendHeld(delta);
    if (settings.bot) this.playBot(delta);
  }

  // --- Starting, finishing and the menu's buttons ---------------------------

  ask(what: Ask, code = ''): void {
    if (netLink.connected && !netLink.isHost) {
      netLink.sendEvent({ t: 'build-ask', what, code } as { t: string });
      return;
    }
    if (what === 'start' || what === 'new') {
      if (building.on) return;
      // Picked up again half built, it is a track of its own, whatever is on the table now.
      const draft = code ? decodeLayout(code) : null;
      this.fresh = what === 'new' || draft !== null;
      this.builder.start(draft ?? (this.fresh ? [] : course.sections));
      this.setOn(true);
      this.publish();
    } else if (!building.on) return;
    else if (what === 'finish') this.finish();
    else if (what === 'cancel') {
      this.setOn(false);
      this.publish();
    } else if (what === 'undo' || what === 'redo') {
      if (this.builder[what]()) this.publish();
    } else if (what === 'clear') {
      this.builder.edit({ take: this.builder.sections.map((s) => s.id), put: [] });
      this.publish();
    } else {
      const { sections } = this.builder;
      const plan = this.planFor === sections ? this.plan : closingNow(sections);
      if (plan) this.finishLoop(plan);
      else if (openEnds(sections).length === 0) this.say('There are no open ends to join');
      else this.say('No way to join these ends: clear a path between them, or take a few sections off');
    }
  }

  private finishLoop({ take, put }: Closing): boolean {
    const id = this.newId(put.length);
    return this.change({ take, put: put.map((s, i) => ({ ...s, id: id + i })) });
  }

  private finish(): void {
    const [wrong] = reportOn(this.builder.sections).problems;
    if (wrong) {
      this.say(`Not ready to race: ${wrong.text.toLowerCase()}`);
      return;
    }
    const code = encodeLayout(this.builder.sections);
    this.setOn(false);
    this.publish();
    // Saved while it was being built, or not changed after all: it is the track of that name.
    const same = code === course.code;
    const name = (same && course.title) || (trackWithCode(savedTracks(), code)?.name ?? '');
    if (same && !name && course.ready >= 0) chooseTrack(course.ready);
    else chooseCode(code, name, this.fresh);
    this.tellFinished();
    if (netLink.connected) netLink.sendEvent({ t: 'build-done' });
  }

  /** It has been made into a track: there is nothing left half built. */
  private tellFinished(): void {
    if (!settings.bot) keepDraft('');
    for (const tell of building.finished) tell();
  }

  built(): { code: string; name: string } {
    return { code: encodeLayout(this.builder.sections), name: this.fresh ? '' : course.title || course.from };
  }

  private say(hint: string): void {
    building.hint = hint;
    this.tellMenu();
    if (netLink.connected && netLink.isHost) netLink.sendEvent({ t: 'build', on: building.on, hint } as { t: string });
  }

  private tellMenu(): void {
    for (const tell of building.changed) tell();
  }

  private setOn(on: boolean): void {
    if (building.on === on) return;
    building.on = on;
    building.hint = '';
    this.tracks ??= this.world.getSystem(TrackSystem);
    this.rack.visible = this.markers.visible = on;
    for (const label of this.labels) label.visible = on;
    if (on) {
      this.pointers.left.choice = this.pointers.right.choice = 0;
      this.dirty = true;
      this.botIn = Infinity;
      console.info('[Build] building');
    } else {
      this.dropAll();
      this.wrong.visible = false;
      for (const side of SIDES) this.forget(this.pointers[side]);
      this.dropOffer();
      for (const side of SIDES) this.remote[side].mesh.visible = false;
      this.tracks?.show(course.sections);
      console.info('[Build] done');
    }
    this.tellMenu();
  }

  /** Joining or leaving: the host's table is the one that stays. */
  private checkSession(): void {
    const key = !netLink.connected ? 'solo' : netLink.isHost ? 'host' : 'guest';
    if (key === this.session) return;
    const was = this.session;
    this.session = key;
    if (key === 'guest') this.setOn(false);
    else if (key === 'host') this.publish();
    else if (was === 'guest' && building.on) this.builder.start(this.builder.sections);
    for (const side of SIDES) this.remote[side].mesh.visible = false;
  }

  // --- Changing the layout --------------------------------------------------

  /** `count` fresh ids; the guest's are from a range of their own, so two people never use the same. */
  private newId(count = 1): number {
    const base = netLink.isHost ? 1000 : 1_000_000;
    if (this.nextId < base || (netLink.isHost && this.nextId >= 1_000_000)) this.nextId = base;
    while (this.builder.sections.some((s) => s.id >= this.nextId && s.id < this.nextId + count)) this.nextId += count;
    const id = this.nextId;
    this.nextId += count;
    return id;
  }

  /** Make a change here, and tell the other page. */
  private change(edit: Edit): boolean {
    if (!this.builder.edit(edit)) return false;
    this.dirty = true;
    building.hint = '';
    if (netLink.isHost) this.publish();
    else netLink.sendEvent({ t: 'build-edit', take: edit.take, put: packed(edit.put), follows: edit.follows === true } as { t: string });
    return true;
  }

  /** The host's layout to the guest. */
  private publish(): void {
    this.dirty = true;
    if (!netLink.connected || !netLink.isHost) return;
    netLink.sendEvent({
      t: 'build',
      on: building.on,
      s: packed(this.builder.sections),
      undo: this.builder.canUndo,
      redo: this.builder.canRedo,
    } as { t: string });
  }

  private onState(e: Record<string, unknown>): void {
    if (netLink.isHost) return;
    if (e.s !== undefined) {
      const sections = unpacked(e.s);
      if (!sections) return;
      this.builder.sections = sections;
      this.dirty = true;
      // The practice opponent answers the player's changes, not the host's echo of its own.
      if (this.botEcho) this.botEcho = false;
      else this.botIn = BOT_ADDS_AFTER;
    }
    building.canUndo = e.undo === true;
    building.canRedo = e.redo === true;
    if (e.on === true && !building.on) this.fresh = encodeLayout(this.builder.sections) !== course.code;
    this.setOn(e.on === true);
    if (typeof e.hint === 'string') {
      building.hint = e.hint.slice(0, 80);
      this.tellMenu();
    }
  }

  private onEdit(e: Record<string, unknown>): void {
    if (!netLink.isHost || !building.on) return;
    const put = unpacked(e.put);
    const take = Array.isArray(e.take) ? e.take.map(Number) : null;
    if (!put || !take || !this.builder.edit({ take, put, follows: e.follows === true })) {
      netLink.sendEvent({ t: 'build-no', take } as { t: string });
    }
    this.publish();
  }

  /** The opponent got there first: whatever this hand took is not in it. */
  private onRefused(e: Record<string, unknown>): void {
    const take = Array.isArray(e.take) ? (e.take as unknown[]) : [];
    for (const side of SIDES) {
      const hold = this.holds[side];
      if (hold?.taken && hold.sections.some((s) => take.includes(s.id))) this.freeHand(side);
    }
  }

  /** The table as it now stands: the track, the open ends, what is wrong and what the board says. */
  private redraw(): void {
    this.dirty = false;
    building.hint = '';
    const { sections } = this.builder;
    this.tracks ??= this.world.getSystem(TrackSystem);
    this.tracks?.show(sections);
    this.ends = openEnds(sections).slice(0, MAX_ENDS);
    this.end = Math.min(this.end, this.ends.length - 1);
    this.steepRoads = sections.some((s) => s.bank === 2)
      ? chainsOf(sections)
          .filter((c) => c.runs.some((r) => r.bank === 2))
          .map((c) => new Track(c.runs, c.closed))
      : [];
    const m = new Matrix4();
    this.ends.forEach((end, i) => {
      const yaw = end.dir * sixteenth;
      this.plusAt[i].set(
        end.x - Math.sin(yaw) * 0.045,
        TABLE.height + end.level * LEVEL + TRACK_THICKNESS * 0.4,
        end.z - Math.cos(yaw) * 0.045,
      );
    });
    this.pluses = this.ends.length;
    if (sections.length === 0) {
      this.plusAt[0].copy(START);
      this.pluses = 1;
    }
    for (let i = 0; i < this.pluses; i++) this.markers.setMatrixAt(i, m.makeTranslation(this.plusAt[i]));
    this.markers.count = this.pluses;
    this.markers.instanceMatrix.needsUpdate = true;

    const report = reportOn(sections);
    building.report = report;
    building.sections = sections.length;
    if (netLink.isHost) {
      building.canUndo = this.builder.canUndo;
      building.canRedo = this.builder.canRedo;
    }
    // Kept as it goes, so it is still there after a closed page, a flat battery or joining a friend's game.
    if (building.canUndo && sections.length > 0 && !settings.bot) keepDraft(encodeLayout(sections));
    // Open ends have their plus; everything else that is wrong glows.
    const bad = new Set(report.problems.filter((p) => !p.text.startsWith('Join')).flatMap((p) => p.sections));
    this.reshape(
      this.wrong,
      sections.filter((s) => bad.has(s.id)),
      0,
      0,
    );
    this.wrong.position.y = TABLE.height;
    this.wrong.visible = bad.size > 0;
    for (const side of SIDES) {
      this.forget(this.pointers[side]);
      const barrier = this.holds[side]?.barrier;
      if (barrier) barrier.shown = STALE;
    }
    this.dropOffer();
    if (sections.length >= OFFER_FROM && this.ends.length > 1) this.search = closing(sections);
    this.tellMenu();
  }

  /** The table has changed: what the hand was at is looked for and marked afresh. */
  private forget(p: Pointing): void {
    p.kind = p.shown.kind = 'none';
    p.which = p.shown.which = -1;
    p.mark.visible = false;
    p.key = p.title = p.tip = '';
  }

  // --- The offer to finish the loop -----------------------------------------

  private dropOffer(): void {
    this.search = this.plan = this.planFor = null;
    this.offerAimed = false;
    this.sign.visible = this.offer.visible = this.offerOff.visible = false;
  }

  /** A little more of the search each frame, so that a long one never drops any. */
  private searchOn(): void {
    const until = performance.now() + SEARCH_MS;
    while (this.search && performance.now() < until) {
      const { done, value } = this.search.next();
      if (!done) continue;
      this.search = null;
      this.plan = value;
      this.planFor = this.builder.sections;
      if (value) this.showOffer(value);
    }
  }

  /** The sign stands over the middle of the missing sections, which show faintly on the table. */
  private showOffer({ take, put, off, laid }: Closing): void {
    const { sections } = this.builder;
    const ids = new Set(put.map((s) => s.id));
    const after = settled([...sections.filter((s) => !take.includes(s.id)), ...put]).filter((s) => ids.has(s.id));
    this.reshape(this.offer, after, 0, 0);
    this.reshape(
      this.offerOff,
      sections.filter((s) => off.includes(s.id)),
      0,
      0,
    );
    this.offer.position.y = this.offerOff.position.y = TABLE.height;
    const middle = after[laid >> 1];
    const { x, z } = middleOf(middle);
    this.sign.position.set(x, TABLE.height + TRACK_THICKNESS + (middle.level + middle.rise / 2) * LEVEL + OFFER.up, z);
    this.sign.visible = true;
    this.lightOffer(false);
  }

  private lightOffer(aimed: boolean): void {
    this.offerAimed = aimed;
    if (!this.plan) return;
    const { off, laid, gantry, loop } = this.plan;
    (this.offer.material as MeshBasicMaterial).opacity = aimed ? SOLID : FAINT;
    // Sections that would come off are only marked once it is pointed at.
    this.offer.visible = aimed || off.length === 0;
    this.offerOff.visible = aimed && off.length > 0;
    const pieces = (n: number) => `${n} section${n === 1 ? '' : 's'}`;
    const lays = off.length > 0 ? `Takes off ${off.length}, lays ${pieces(laid)}` : `Lays ${pieces(laid)}`;
    const what = gantry ? `${lays}, moves the gantry` : lays;
    const how = this.world.session ? 'Point here, pull the trigger' : 'Press C';
    const does = this.world.session ? `Trigger: ${what[0].toLowerCase()}${what.slice(1)}` : what;
    const [w, h] = FACE;
    const ctx = this.signFace.image.getContext('2d')!;
    ctx.fillStyle = aimed ? '#ffc23c' : '#2b1d12';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#c89b3c';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, w - 14, h - 14);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = aimed ? '#2b1d12' : '#ffc23c';
    ctx.font = '800 84px sans-serif';
    ctx.fillText(loop ? 'Finish the loop' : 'Join these ends', w / 2, 92, w - 60);
    ctx.fillStyle = aimed ? '#2b1d12' : '#f2efe6';
    ctx.font = '600 50px sans-serif';
    ctx.fillText(aimed ? does : how, w / 2, 184, w - 60);
    this.signFace.needsUpdate = true;
  }

  /** Whether the ray from `from` along `along` meets the sign's board, or passes within `margin` of it, m: hands shake. Where is left in `at`. */
  private onSign(margin: number, at: Vector3): boolean {
    const { position: p, rotation } = this.sign;
    const nx = Math.sin(rotation.y);
    const nz = Math.cos(rotation.y);
    const facing = this.along.x * nx + this.along.z * nz;
    if (Math.abs(facing) < 0.05) return false;
    const t = ((p.x - this.from.x) * nx + (p.z - this.from.z) * nz) / facing;
    if (t <= 0) return false;
    at.copy(this.along).multiplyScalar(t).add(this.from);
    const across = (this.from.x + this.along.x * t - p.x) * nz - (this.from.z + this.along.z * t - p.z) * nx;
    const up = this.from.y + this.along.y * t - p.y;
    return Math.abs(across) < OFFER.width / 2 + margin && Math.abs(up) < OFFER.height / 2 + margin;
  }

  /** Give `mesh` the shape of `sections`, about (px, pz) on the table top. */
  private reshape(mesh: Mesh, sections: readonly Section[], px: number, pz: number, onlyBarriers = false): void {
    mesh.geometry.dispose();
    const shape = onlyBarriers ? barrierGeometry(sections, settings.style) : trackGeometry(sections, settings.style);
    mesh.geometry = shape.translate(-px, -TABLE.height, -pz);
  }

  // --- By hand --------------------------------------------------------------

  private readHand(side: Side): boolean {
    if (!this.input.xr.getPrimaryInputSource(side)) return false;
    this.player.gripSpaces[side].getWorldPosition(this.hand);
    this.player.gripSpaces[side].getWorldQuaternion(this.turn);
    return true;
  }

  /** Take what the hand is at: a section from the table (with the trigger too, everything joined to it), or a new one from the rack. */
  private take(side: Side): void {
    const p = this.pointers[side];
    const { sections } = this.builder;
    if (p.kind === 'section') {
      const near = sections.find((s) => s.id === p.which);
      if (!near) return;
      const taken = p.all ? groupOf(sections, near.id) : [near];
      if (this.change({ take: taken.map((s) => s.id), put: [] })) this.hold(side, taken, near, true);
    } else if (p.kind === 'part') {
      const { kind } = RACK_SLOTS[p.which];
      if (kind === 'barrier') {
        this.holdBarrier(side);
        return;
      }
      const section = newSection(kind, this.newId(), this.hand.x, this.hand.z);
      this.hold(side, [section], section, false);
    }
  }

  private holdBarrier(side: Side): void {
    const { x, z } = this.hand;
    this.hold(side, [looseBarrier(x, z)], { x, z }, false, {
      all: false,
      used: false,
      id: -1,
      edge: LEFT,
      change: null,
      near: false,
      hits: false,
      point: new Vector3(),
      shown: '',
    });
  }

  private hold(
    side: Side,
    sections: Section[],
    about: Section | { x: number; z: number },
    taken: boolean,
    barrier: BarrierHold | null = null,
  ): void {
    const { x, z } = 'kind' in about ? middleOf(about) : about;
    const mesh = this.heldMeshes[side];
    const ghost = this.heldGhosts[side];
    const hold: Hold = {
      sections,
      px: x,
      pz: z,
      taken,
      mesh,
      ghost,
      pos: new Vector3(),
      quat: new Quaternion(),
      extra: 0,
      place: null,
      snaps: false,
      at: new Vector3(Infinity, 0, 0),
      title: barrier ? partLabel('barrier') : sections.length === 1 ? SECTIONS[sections[0].kind].label : `${sections.length} sections`,
      tip: this.heldTip(sections),
      shownFor: 0,
      barrier,
    };
    this.holds[side] = hold;
    handUse[side] = 'section';
    this.forget(this.pointers[side]);
    this.shape(side, hold);
    // It stays where it was in the hand; a new one lies a little ahead of the fingers.
    this.inverse.copy(this.turn).invert();
    hold.pos
      .set(x, taken ? TABLE.height : this.hand.y, z)
      .sub(this.hand)
      .applyQuaternion(this.inverse);
    hold.quat.copy(this.inverse);
    mesh.visible = true;
    this.pulse(side, 0.4, 30);
  }

  private heldTip(sections: readonly Section[]): string {
    return `${this.turningTip(sections)}\nLet go off the table: put it away`;
  }

  private turningTip(sections: readonly Section[]): string {
    const [{ kind }] = sections;
    if (sections.length > 1) return 'Stick left or right: turn them';
    if (kind === 'ramp') return 'Stick left or right: tip it over';
    if (canBank(kind)) return `Stick: flip it. Trigger: ${['bank it 10°', 'bank it 30°', 'lay it flat'][sections[0].bank]}`;
    return isBend(kind) ? 'Stick left or right: flip it' : 'Stick left or right: turn it';
  }

  /** Draw what is held, here and on the other page. */
  private shape(side: Side, hold: Hold): void {
    const only = hold.barrier !== null;
    this.reshape(hold.mesh, hold.sections, hold.px, hold.pz, only);
    if (only) hold.ghost.visible = false;
    else this.reshape(hold.ghost, hold.sections, hold.px, hold.pz);
    hold.at.x = Infinity;
    if (netLink.connected) {
      netLink.sendEvent({ t: 'build-held', side, s: packed(hold.sections), px: hold.px, pz: hold.pz, barrier: only } as { t: string });
    }
  }

  private carry(side: Side, hold: Hold): void {
    if (!this.readHand(side)) return;
    const { mesh, ghost } = hold;
    mesh.position.copy(hold.pos).applyQuaternion(this.turn).add(this.hand);
    mesh.quaternion.copy(this.turn).multiply(hold.quat);
    if (hold.barrier) {
      this.aimBarrier(side, hold, hold.barrier);
      return;
    }
    if (mesh.position.distanceTo(hold.at) < REPLACE_AFTER) return;
    hold.at.copy(mesh.position);
    // Which way it is turned, seen from above.
    this.along.set(0, 0, -1).applyQuaternion(mesh.quaternion);
    const turn = Math.round(Math.atan2(-this.along.x, -this.along.z) / sixteenth) + hold.extra;
    const { x, z, y } = mesh.position;
    const here = moved(hold.sections, hold.px, hold.pz, turn, x, z);
    const reach = y - TABLE.height < 0.35;
    const snap = reach ? snapped(here, this.builder.sections) : null;
    const over = reach && Math.abs(x - TABLE.x) < TABLE.width / 2 && Math.abs(z - TABLE.z) < TABLE.depth / 2;
    if (snap && !hold.snaps) this.pulse(side, 0.3, 20);
    hold.snaps = snap !== null;
    hold.place = snap ?? (over ? setDown(here) : null);
    ghost.visible = hold.place !== null;
    if (!hold.place) return;
    // The ghost is the same shape moved bodily, so its place follows from its first section's.
    const a = hold.sections[0];
    const b = hold.place[0];
    const by = turnDir(b.dir - a.dir) * sixteenth;
    const dx = hold.px - a.x;
    const dz = hold.pz - a.z;
    ghost.position.set(
      b.x + dx * Math.cos(by) + dz * Math.sin(by),
      TABLE.height + (b.level - a.level) * LEVEL,
      b.z - dx * Math.sin(by) + dz * Math.cos(by),
    );
    ghost.rotation.set(0, by, 0);
    (ghost.material as MeshBasicMaterial).color.setHex(fits(hold.place, this.builder.sections) ? FITS : CLASHES);
  }

  /** Which edge a barrier in the hand is at, or points at, with a ghost of what the trigger would do there. */
  private aimBarrier(side: Side, hold: Hold, b: BarrierHold): void {
    const { sections } = this.builder;
    const { ghost } = hold;
    const { from, along } = this;
    const h = this.hand;
    let found = nearestSection(sections, h.x, h.z, REACH, h.y - TABLE.height);
    b.near = found !== null;
    b.hits = false;
    if (found) b.point.copy(h);
    else if (!anyPanelShown() && !(jumping.aiming && jumping.side === side)) {
      const ray = this.player.raySpaces[side];
      ray.getWorldPosition(from);
      ray.getWorldQuaternion(this.turn);
      along.set(0, 0, -1).applyQuaternion(this.turn);
      const top = TABLE.height + TRACK_THICKNESS;
      let steep = Number.POSITIVE_INFINITY;
      for (const road of this.steepRoads) {
        steep = Math.min(steep, road.meetsSteep(from.x, from.y - top, from.z, along.x, along.y, along.z));
      }
      // The highest road the beam comes to first, then the table.
      for (let level = MAX_LEVEL; level >= 0 && !found && along.y < -0.05; level--) {
        const t = (top + level * LEVEL - from.y) / along.y;
        if (t <= 0) continue;
        if (steep > 0 && steep <= t) {
          b.point.copy(along).multiplyScalar(steep).add(from);
          b.hits = true;
          found = nearestSection(
            sections.filter((s) => s.bank === 2),
            b.point.x,
            b.point.z,
            BARRIER_REACH,
          );
          break;
        }
        b.point.copy(along).multiplyScalar(t).add(from);
        b.hits = Math.abs(b.point.x - TABLE.x) < TABLE.width / 2 && Math.abs(b.point.z - TABLE.z) < TABLE.depth / 2;
        // On a ramp the road is between two levels.
        if (b.hits) found = nearestSection(sections, b.point.x, b.point.z, BARRIER_REACH, level * LEVEL);
      }
    }
    if (found && !canFence(found.kind)) found = null;
    b.id = found?.id ?? -1;
    if (found) b.edge = edgeAt(found, b.point.x, b.point.z);
    const shown = found ? `${b.id}:${b.edge}:${b.all}` : '';
    if (shown === b.shown) return;
    // A light tick at each new edge, but not over the buzz of clipping one on.
    if (found && b.shown !== STALE) this.pulse(side, 0.15, 12);
    b.shown = shown;
    b.change = found && fence(sections, b.all ? alongEdge(sections, b.id, b.edge) : [{ id: b.id, edge: b.edge }]);
    ghost.visible = b.change !== null;
    if (!b.change) return;
    const { edges, on } = b.change;
    const barriers = new Map(edges.map((e) => [e.id, e.edge]));
    this.reshape(
      ghost,
      sections.filter((s) => barriers.has(s.id)).map((s) => ({ ...s, barriers: barriers.get(s.id) })),
      0,
      0,
      true,
    );
    ghost.position.set(0, TABLE.height, 0);
    ghost.rotation.set(0, 0, 0);
    (ghost.material as MeshBasicMaterial).color.setHex(on ? FITS : CLASHES);
  }

  /** Clip barriers on where the ghost shows, or take them off, and keep hold of this one for the next. */
  private clip(side: Side, b: BarrierHold): void {
    if (this.dirty || !b.change) return;
    if (!this.change(b.change.edit)) return;
    b.used = true;
    this.pulse(side, b.change.on ? 0.8 : 0.4, 40);
  }

  /** It clicks on where the ghost shows; away from the table it is put away. */
  private letGo(side: Side, hold: Hold): void {
    const { place, taken, snaps, barrier } = hold;
    if (barrier && !barrier.used && barrier.change?.on) this.clip(side, barrier);
    this.freeHand(side);
    if (!place) return;
    this.change({ take: [], put: place, follows: taken });
    this.pulse(side, snaps ? 0.8 : 0.4, 40);
  }

  private freeHand(side: Side): void {
    const hold = this.holds[side];
    if (!hold) return;
    hold.mesh.visible = hold.ghost.visible = false;
    this.holds[side] = null;
    if (handUse[side] === 'section') handUse[side] = null;
    if (netLink.connected) netLink.sendEvent({ t: 'build-held', side } as { t: string });
  }

  private dropAll(): void {
    for (const side of SIDES) this.freeHand(side);
  }

  // --- What each hand is at (docs/pointing.md) -------------------------------

  /**
   * What a free hand's buttons would act on: something in reach to pick up,
   * or else what it points at. Either hand can, each by itself. Without a
   * headset the keys do the pointing, for the right.
   */
  private seek(side: Side): void {
    const p = this.pointers[side];
    const was = p.kind;
    const which = p.which;
    p.kind = 'none';
    p.which = -1;
    p.all = p.hits = false;
    if (!this.world.session) {
      if (side === 'right') this.seekByKeys(p);
      return;
    }
    const use = handUse[side];
    // Pulling the player along, or about to: only the first frame of a squeeze can pick something up.
    if (this.holds[side] || (use && use !== 'pull') || (grip[side].pressed && !grip[side].down) || !this.readHand(side)) return;
    if (this.seekNear(side, p, was)) return;
    if (anyPanelShown() || (jumping.aiming && jumping.side === side)) return;
    const { from, along, to } = this;
    const ray = this.player.raySpaces[side];
    ray.getWorldPosition(from);
    ray.getWorldQuaternion(this.turn);
    along.set(0, 0, -1).applyQuaternion(this.turn);
    if (this.sign.visible && this.onSign(was === 'sign' ? 0.05 : 0.02, p.at)) {
      p.kind = 'sign';
      p.hits = true;
      return;
    }
    let best = AIM;
    for (let i = 0; i < this.pluses; i++) {
      to.copy(this.plusAt[i]).sub(from);
      const score = aimScore(offRay(to.x, to.y, to.z, along.x, along.y, along.z), was === 'end' && which === i);
      if (score >= best) continue;
      best = score;
      p.kind = 'end';
      p.which = i;
      p.at.copy(this.plusAt[i]);
    }
    if (p.kind === 'end') {
      p.hits = true;
      return;
    }
    if (along.y > -0.05) return;
    const top = TABLE.height + TRACK_THICKNESS;
    let t = (top - from.y) / along.y;
    for (const road of this.steepRoads) t = Math.min(t, road.meetsSteep(from.x, from.y - top, from.z, along.x, along.y, along.z));
    if (t <= 0) return;
    p.at.copy(along).multiplyScalar(t).add(from);
    if (Math.abs(p.at.x - TABLE.x) > TABLE.width / 2 || Math.abs(p.at.z - TABLE.z) > TABLE.depth / 2) return;
    p.hits = true;
    const s = nearestSection(this.builder.sections, p.at.x, p.at.z, POINT_REACH);
    if (!s || !canBank(s.kind)) return;
    p.kind = 'bend';
    p.which = s.id;
  }

  /** On a page without a headset. */
  private seekByKeys(p: Pointing): void {
    this.end = Math.min(this.end, this.pluses - 1);
    // An empty table has only the one place to start.
    if (this.builder.sections.length === 0) this.end = 0;
    if (this.end < 0) return;
    p.kind = 'end';
    p.which = this.end;
    p.at.copy(this.plusAt[this.end]);
  }

  /** A section on the table or a part on the rack that a squeeze would pick up. */
  private seekNear(side: Side, p: Pointing, was: Pointing['kind']): boolean {
    const h = this.hand;
    if (
      h.y > TABLE.height + MAX_LEVEL * LEVEL + REACH * KEEP_NEAR ||
      Math.abs(h.x - TABLE.x) > TABLE.width / 2 + RACK.depth + RACK_REACH ||
      Math.abs(h.z - TABLE.z) > TABLE.depth / 2 + RACK.depth + RACK_REACH
    )
      return false;
    let slot = -1;
    let nearest = RACK_REACH * (was === 'part' ? KEEP_NEAR : 1);
    for (let i = 0; i < RACK_SLOTS.length; i++) {
      const { x, z } = RACK_SLOTS[i];
      const d = Math.sqrt((x - h.x) ** 2 + (z - h.z) ** 2 + (RACK.top - h.y) ** 2);
      if (d >= nearest) continue;
      nearest = d;
      slot = i;
    }
    // Over a part, the part, though the track may run close along the table's edge.
    const reach = Math.min(REACH * (was === 'section' ? KEEP_NEAR : 1), slot < 0 ? Infinity : nearest);
    const section = nearestSection(this.builder.sections, h.x, h.z, reach, h.y - TABLE.height);
    if (section) {
      p.kind = 'section';
      p.which = section.id;
      p.all = (this.input.xr.gamepads[side]?.getButtonValue(InputComponent.Trigger) ?? 0) > 0.5;
      return true;
    }
    if (slot < 0) return false;
    p.kind = 'part';
    p.which = slot;
    return true;
  }

  /** Mark what the hand is at, and say what its buttons do there. */
  private show(side: Side): void {
    const p = this.pointers[side];
    if (p.kind === 'end') this.pieceFor(p);
    if (p.kind !== p.shown.kind || p.which !== p.shown.which || p.all !== p.shown.all || p.choice !== p.shown.choice) this.mark(p);
    const pointer = worldPointer[side];
    const hold = this.holds[side];
    if (hold?.barrier) {
      const b = hold.barrier;
      pointer.look = b.near ? 'near' : b.hits ? 'hit' : 'search';
      pointer.point.copy(b.point);
      pointer.labelAt.copy(b.near ? hold.mesh.position : b.point);
      if (!b.hits && !b.near) pointer.labelAt.copy(hold.mesh.position);
      pointer.title = hold.title;
      pointer.tip = b.change ? BARRIER_TIPS[b.change.on ? 'on' : 'off'][b.all ? 'all' : 'one'] : 'Point at an edge of the track';
      return;
    }
    if (hold) {
      // How to turn it, for a moment after it is picked up.
      if (hold.shownFor > HELD_LABEL_FOR || !settings.tips) return;
      pointer.look = 'near';
      pointer.title = hold.title;
      pointer.tip = hold.tip;
      pointer.labelAt.copy(hold.mesh.position);
      return;
    }
    if (pointer.look !== 'off' || !this.world.session) return;
    if (p.kind === 'none' && (grip[side].pressed || handUse[side] || !this.input.xr.getPrimaryInputSource(side))) return;
    const near = p.kind === 'section' || p.kind === 'part';
    pointer.look = near ? 'near' : p.hits ? 'hit' : 'search';
    pointer.key = p.key;
    pointer.title = p.title;
    pointer.tip = p.tip;
    pointer.point.copy(p.at);
    pointer.labelAt.copy(near || p.kind === 'bend' ? p.labelAt : p.at);
  }

  /** The see-through copy over what the hand is at, and the words for its label. */
  private mark(p: Pointing): void {
    const { shown, mark } = p;
    const { sections } = this.builder;
    shown.kind = p.kind;
    shown.which = p.which;
    shown.all = p.all;
    shown.choice = p.choice;
    p.title = p.tip = p.key = '';
    if (!this.world.session && building.hint !== '') this.hint('');
    mark.visible = p.kind !== 'none' && p.kind !== 'sign';
    if (p.kind === 'none') return;
    p.key = `${p.kind}:${p.which}:${p.kind === 'end' ? p.choice : p.all}`;
    if (p.kind === 'sign') return;
    let color = POINTED;
    let opacity = 0.4;
    mark.position.set(0, TABLE.height, 0);
    mark.rotation.y = 0;
    mark.scale.setScalar(1);
    if (p.kind === 'end') {
      const section = this.sectionAt(p, -1);
      const { label } = sections.length === 0 ? { label: 'Start gantry' } : QUICK[p.choice];
      p.fits = fits([section], sections);
      this.reshape(mark, [section], 0, 0);
      color = p.fits ? FITS : CLASHES;
      opacity = 0.5;
      p.title = label;
      const changes = sections.length === 0 ? '' : '\nStick left or right: another piece';
      p.tip = `${p.fits ? 'Trigger: add it' : 'No room for it here'}${changes}`;
      // A page without a headset has no label, so the wall board says it.
      if (!this.world.session) this.hint(p.fits ? `${label}: Enter adds it, left and right change it` : `${label} doesn't fit there`);
    } else if (p.kind === 'part') {
      const slot = RACK_SLOTS[p.which];
      if (slot.kind === 'barrier') this.reshape(mark, [looseBarrier(0, 0)], 0, 0, true);
      else this.reshape(mark, [newSection(slot.kind, -1, 0, 0)], 0, 0);
      mark.position.set(slot.x, RACK.top + 0.0004 + (slot.kind === 'barrier' ? (BARRIER.skirt - TRACK_THICKNESS) * RACK_SCALE : 0), slot.z);
      mark.rotation.y = slot.side > 0 ? 0 : Math.PI;
      mark.scale.setScalar(RACK_SCALE);
      p.title = partLabel(slot.kind);
      p.tip = slot.kind === 'barrier' ? 'Squeeze the grip: take one\nIt clips along any edge' : 'Squeeze the grip: take one';
      p.labelAt.copy(mark.position);
    } else {
      const section = sections.find((s) => s.id === p.which);
      if (!section) return;
      const { x, z } = middleOf(section);
      p.labelAt.set(x, TABLE.height + (section.level + section.rise / 2) * LEVEL, z);
      if (p.kind === 'bend') {
        // Clear of the dot, which may be anywhere on the bend.
        p.labelAt.y += 0.04 + bankLift(section.bank);
        const put = bankRun(sections, p.which)?.put ?? [];
        this.reshape(mark, put, 0, 0);
        p.title = SECTIONS[section.kind].label;
        p.tip = ['Trigger: lay this bend flat', 'Trigger: bank this bend 10°', 'Trigger: bank this bend 30°'][put[0]?.bank ?? 0];
      } else {
        this.reshape(mark, p.all ? groupOf(sections, p.which) : [section], 0, 0);
        p.title = p.all ? 'All that is joined to it' : SECTIONS[section.kind].label;
        p.tip = p.all ? 'Squeeze the grip: lift it all' : 'Squeeze the grip: lift it out\nHold the trigger too: lift all of it';
      }
    }
    const material = mark.material as MeshBasicMaterial;
    material.color.setHex(color);
    material.opacity = opacity;
  }

  private hint(text: string): void {
    building.hint = text;
    this.tellMenu();
  }

  /** The offer to finish the loop lights up while a hand points at it, and stands back while one points at an end or holds a section to put there. */
  private showAim(): void {
    const free = !this.holds.left && !this.holds.right;
    this.sign.visible = this.plan !== null && free;
    if (this.sign.visible) {
      // Its face stays turned to whoever is looking, wherever round the table they are.
      this.world.camera.getWorldPosition(this.to);
      this.sign.rotation.y = Math.atan2(this.to.x - this.sign.position.x, this.to.z - this.sign.position.z);
    }
    if (!this.plan) return;
    const { left, right } = this.pointers;
    const aimed = left.kind === 'sign' || right.kind === 'sign';
    if (aimed !== this.offerAimed) this.lightOffer(aimed);
    // The piece on offer at an end would be lost among the ones that finish the loop.
    if (!aimed) this.offer.visible = free && left.kind !== 'end' && right.kind !== 'end' && this.plan.off.length === 0;
  }

  /** The trigger does what the beam points at, for the hand that points. */
  private pull(side: Side): void {
    const p = this.pointers[side];
    // Once a change is made, what the other hand points at may be gone.
    if (this.dirty || !this.world.session || !this.input.xr.gamepads[side]?.getButtonDown(InputComponent.Trigger)) return;
    if (p.kind === 'sign' && this.plan) {
      if (this.finishLoop(this.plan)) this.pulse(side, 0.8, 60);
    } else if (p.kind === 'end') this.addQuick(side);
    else if (p.kind === 'bend') this.bank(p.which, side);
  }

  private bank(id: number, side: Side): void {
    const edit = bankRun(this.builder.sections, id);
    if (edit && this.change(edit)) this.pulse(side, 0.6, 30);
  }

  /** Move the hand's choice on, if need be, to a quick piece that can go on the end it points at. */
  private pieceFor(p: Pointing, step: 1 | -1 = 1): void {
    const end = this.ends[p.which];
    for (let i = 0; end && i < QUICK.length && !offered(QUICK[p.choice], end, this.builder.sections); i++) {
      p.choice = (p.choice + step + QUICK.length) % QUICK.length;
    }
  }

  /** The section the trigger would lay at the plus the hand points at: the chosen piece, or the gantry on an empty table. */
  private sectionAt(p: Pointing, id: number): Section {
    const end = this.ends[p.which];
    return end ? attach(QUICK[p.choice], end, id) : newSection('start', id, START.x, START.z);
  }

  private addQuick(side: Side): void {
    const p = this.pointers[side];
    if (!p.fits) {
      this.pulse(side, 1, 120);
      return;
    }
    const put = this.sectionAt(p, this.newId());
    if (!this.change({ take: [], put: [put] })) return;
    this.pulse(side, 0.8, 40);
    // Without a headset, carry on from the piece just laid.
    if (this.world.session) return;
    this.redraw();
    this.end = this.ends.findIndex((e) => e.section.id === put.id);
  }

  private stepChoice(p: Pointing, by: 1 | -1): void {
    if (p.kind !== 'end' || !this.ends[p.which]) return;
    p.choice = (p.choice + by + QUICK.length) % QUICK.length;
    this.pieceFor(p, by);
  }

  /** Each hand's own stick and trigger turn, flip and bank what it holds, or its stick changes the piece it points at. */
  private readControls(side: Side): void {
    const p = this.pointers[side];
    const hold = this.holds[side];
    const pad = this.input.xr.gamepads[side];
    building.sideways[side] = hold !== null || (p.kind === 'end' && this.world.session !== undefined);
    const stick = pad?.getAxesValues(InputComponent.Thumbstick);
    const now = stick && !(jumping.aiming && jumping.side === side) ? sideways(stick.x, stick.y) : 0;
    const pushed = now === p.stickWas ? 0 : now;
    p.stickWas = now;
    if (!hold) {
      if (pushed) this.stepChoice(p, pushed);
      return;
    }
    if (hold.barrier) {
      if (pushed) hold.barrier.all = !hold.barrier.all;
      if (pad?.getButtonDown(InputComponent.Trigger)) this.clip(side, hold.barrier);
      return;
    }
    const lone = hold.sections.length === 1 ? hold.sections[0] : null;
    if (pushed && lone && (isBend(lone.kind) || lone.kind === 'ramp')) {
      hold.sections = [flipped(lone)];
      this.shape(side, hold);
    } else if (pushed) {
      hold.extra -= 2 * pushed;
      hold.at.x = Infinity;
    }
    if (lone && canBank(lone.kind) && pad?.getButtonDown(InputComponent.Trigger)) {
      hold.sections = [{ ...hold.sections[0], bank: nextBank(lone.bank) }];
      hold.tip = this.heldTip(hold.sections);
      this.shape(side, hold);
      this.pulse(side, 0.4, 30);
    }
  }

  /** The throttle hand's lower button, which changes lane in a race, takes back the last change here. */
  private readUndo(): void {
    const side = settings.throttleHand;
    const button = side === 'right' ? InputComponent.A_Button : InputComponent.X_Button;
    if (anyPanelShown() || this.holds.left || this.holds.right || !building.canUndo) return;
    if (!this.input.xr.gamepads[side]?.getButtonDown(button)) return;
    this.ask('undo');
    this.pulse(side, 0.5, 30);
  }

  /** On a page without a headset: barriers along every edge, or none. */
  private fenceAll(): void {
    const { sections } = this.builder;
    const made = fence(
      sections,
      sections.map((s) => ({ id: s.id, edge: LEFT | RIGHT })),
    );
    if (made) this.change(made.edit);
  }

  private onKey(event: KeyboardEvent): void {
    if (!building.on || event.repeat || anyPanelShown()) return;
    if ((event.target as Element | null)?.closest?.('input, textarea, select')) return;
    const keys: Record<string, () => void> = {
      Tab: () => {
        this.end = (this.end + 1) % Math.max(1, this.ends.length);
        this.seek('right');
      },
      ArrowLeft: () => this.stepChoice(this.pointers.right, -1),
      ArrowRight: () => this.stepChoice(this.pointers.right, 1),
      Enter: () => this.addQuick('right'),
      Backspace: () => this.ask('undo'),
      KeyC: () => this.ask('close'),
      KeyB: () => this.fenceAll(),
    };
    if (!keys[event.code]) return;
    if (this.world.session) return;
    if (this.end < 0 && this.pluses > 0) {
      this.end = 0;
      this.seek('right');
    }
    this.show('right');
    keys[event.code]();
    event.preventDefault();
  }

  // --- The opponent's hands -------------------------------------------------

  private onHeld(e: Record<string, unknown>): void {
    const side = e.side === 'left' ? 'left' : 'right';
    const { mesh, buffer } = this.remote[side];
    buffer.clear();
    mesh.visible = false;
    const sections = e.s === undefined ? null : unpacked(e.s);
    mesh.userData.holding = sections !== null;
    if (sections) this.reshape(mesh, sections, Number(e.px) || 0, Number(e.pz) || 0, e.barrier === true);
  }

  private sendHeld(delta: number): void {
    this.sendIn -= delta;
    if (this.sendIn > 0 || !(this.holds.left || this.holds.right)) return;
    this.sendIn = SEND_EVERY;
    const { pose } = this.packet;
    for (const side of SIDES) {
      const hold = this.holds[side];
      if (!hold) continue;
      const { position: p, quaternion: q } = hold.mesh;
      this.packet.id = side === 'left' ? 0 : 1;
      this.packet.timeMs = performance.now();
      pose.px = p.x;
      pose.py = p.y;
      pose.pz = p.z;
      pose.qx = q.x;
      pose.qy = q.y;
      pose.qz = q.z;
      pose.qw = q.w;
      netLink.send(this.sendBuffer, encodeObject(this.sendBuffer, this.packet, PacketType.Section));
    }
  }

  private onPacket(view: DataView): void {
    const s = this.packet;
    if (!decodeObject(view, s, PacketType.Section) || !netLink.clockSynced) return;
    this.remote[s.id === 0 ? 'left' : 'right'].buffer.push(netLink.toLocal(s.timeMs), s.pose, 1);
  }

  private drawRemote(): void {
    for (const side of SIDES) {
      const { mesh, buffer } = this.remote[side];
      const s = this.sample;
      mesh.visible = netLink.connected && mesh.userData.holding === true && buffer.sample(netLink.remoteAtMs, s) >= 0;
      if (!mesh.visible) continue;
      mesh.position.set(s.px, s.py, s.pz);
      mesh.quaternion.set(s.qx, s.qy, s.qz, s.qw);
    }
  }

  /** The practice opponent adds one piece for each change the player makes. */
  private playBot(delta: number): void {
    this.botIn -= delta;
    if (this.botIn > 0) return;
    this.botIn = Infinity;
    // The next section towards finishing the loop, if there is a way to.
    if (this.plan?.take.length === 0 && this.planFor === this.builder.sections) {
      this.botEcho = true;
      this.change({ take: [], put: [{ ...this.plan.put[0], id: this.newId() }] });
      return;
    }
    for (const end of this.ends) {
      for (const part of QUICK) {
        const put = attach(part, end, -1);
        if (!offered(part, end, this.builder.sections) || !fits([put], this.builder.sections)) continue;
        this.botEcho = true;
        this.change({ take: [], put: [{ ...put, id: this.newId() }] });
        return;
      }
    }
  }

  // --- Odds and ends --------------------------------------------------------

  /** Each section's name on the shelf in front of it. */
  private createLabels(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 32;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#4a2d17';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#f2efe6';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 21px sans-serif';
    for (const slot of RACK_SLOTS) {
      if (slot.side > 0) {
        ctx.fillText(partLabel(slot.kind), ((slot.x - TABLE.x) / TABLE.width + 0.5) * canvas.width, 17, 112);
      }
    }
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 4;
    const material = new MeshBasicMaterial({ map, toneMapped: false });
    for (const side of [1, -1]) {
      const label = new Mesh(new PlaneGeometry(TABLE.width, 0.05), material);
      label.name = 'Rack Labels';
      label.position.set(TABLE.x, RACK.top + 0.018, TABLE.z + side * (TABLE.depth / 2 + RACK.depth - 0.022));
      label.rotation.set(-0.9, side > 0 ? 0 : Math.PI, 0, 'YXZ');
      label.visible = false;
      this.world.createTransformEntity(label);
      this.labels.push(label);
    }
  }

  private pulse(side: Side, intensity: number, ms: number): void {
    buzz(this.input.xr.gamepads[side]?.gamepad, side, intensity, ms);
  }

  private addHooks(): void {
    const self = this;
    (window as unknown as { __build: unknown }).__build = {
      get on() {
        return building.on;
      },
      get count() {
        return self.builder.sections.length;
      },
      get report() {
        return building.report;
      },
      get hint() {
        return building.hint;
      },
      get sections() {
        return self.builder.sections.map((s) => ({ ...s, middle: middleOf(s) }));
      },
      /** The offer to finish the loop, once found: where its sign is and what it would do. */
      get offer() {
        const { plan, sign } = self;
        return plan && { at: sign.position.toArray(), off: plan.off.length, laid: plan.laid, aimed: self.offerAimed };
      },
      /** What a hand is at, by kind, and the name of it. */
      at: (side: Side) => ({ kind: this.pointers[side].kind, title: this.pointers[side].title }),
      ends: () => this.ends.map((e) => ({ x: e.x, z: e.z, dir: e.dir, level: e.level })),
      held: (side: Side) => {
        const h = this.holds[side];
        return (
          h && {
            count: h.sections.length,
            snaps: h.snaps,
            at: h.mesh.position.toArray(),
            ghost: h.ghost.visible,
            barrier: h.barrier && { id: h.barrier.id, edge: h.barrier.edge, all: h.barrier.all, on: h.barrier.change?.on ?? null },
          }
        );
      },
      remoteHeld: (side: Side) => {
        const { mesh } = this.remote[side];
        return mesh.visible ? mesh.position.toArray() : null;
      },
      rack: () => RACK_SLOTS.map((s) => ({ ...s, y: RACK.top, scale: RACK_SCALE })),
      ask: (what: Ask) => this.ask(what),
      /** Lay a whole layout from its share code, as one change. */
      lay: (code: string) => {
        const put = decodeLayout(code);
        if (!put) return false;
        const base = this.newId(put.length);
        return this.change({ take: this.builder.sections.map((s) => s.id), put: put.map((s, i) => ({ ...s, id: base + i })) });
      },
      /** Clip barriers on these edges (1 left, 2 right), or take them off if all are there. */
      fence: (edges: { id: number; edge: number }[]) => {
        const made = fence(this.builder.sections, edges);
        return made !== null && this.change(made.edit);
      },
      /** Take sections by id out of the layout, as a hand would. */
      remove: (ids: number[]) => this.change({ take: ids, put: [] }),
    };
  }
}
