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
  partsRackGeometry,
  RACK,
  RACK_SCALE,
  RACK_SLOTS,
} from '../scene-assets/parts-rack.scene-asset.js';
import { trackGeometry } from '../scene-assets/track.scene-asset.js';
import { onSettingChange } from '../live-settings.js';
import { settings, turnHand } from '../settings.js';
import {
  bankRun,
  Builder,
  type Edit,
  fits,
  flipped,
  groupOf,
  middleOf,
  moved,
  nearestSection,
  newSection,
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
  decodeLayout,
  encodeLayout,
  type End,
  isBend,
  LEVEL,
  openEnds,
  type Section,
  SECTIONS,
  sixteenth,
  turnDir,
} from '../sim/layout.js';
import { frameDelta } from '../sim/frame-clock.js';
import { TABLE } from '../sim/play-area.js';
import { TRACK_THICKNESS } from '../sim/track.js';
import { building } from './build-state.js';
import { grip, handUse } from './grip-system.js';
import { buzz } from './haptics.js';
import { jumping } from './jump-state.js';
import { netLink } from './net-system.js';
import { anyPanelShown } from './panel-ui.js';
import { chooseCode, course, TrackSystem } from './track-system.js';

const SIDES = ['left', 'right'] as const;
type Side = (typeof SIDES)[number];

/** How near a hand must be to a section on the table, or a model on the rack, to take it, m. */
const REACH = 0.12;
const RACK_REACH = 0.1;
/** Pointing within this angle of an open end picks it, radians. */
const AIM = 0.09;
/** Pointing at a section on the table from this far off its middle line picks it, m. */
const POINT_REACH = 0.09;
const MAX_ENDS = 40;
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
const STICK = 0.6;
/** The colours of what would fit and what wouldn't. */
const FITS = 0x55e08a;
const CLASHES = 0xff5a3c;
/** The held section's place is worked out again once the hand has moved this far, m. */
const REPLACE_AFTER = 0.004;
const SEND_EVERY = 1 / 30;
/** The practice opponent adds a piece this long after the player last did, s. */
const BOT_ADDS_AFTER = 8;

/** A section, or a joined group of them, in a hand. */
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
}

let active: EditorSystem | null = null;

/** Start building on the track that is on the table. */
export function startBuilding(): void {
  active?.ask('start');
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
  private aimed!: Mesh;
  private quick!: Mesh;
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
  /** The open end being pointed at, and which quick piece is offered there. */
  private end = -1;
  private choice = 0;
  private quickKey = '';
  private quickFits = false;
  private bendAimed = -1;
  private stickWas = 0;
  private botIn = Infinity;
  private botEcho = false;
  private sendIn = 0;
  private sendBuffer = new ArrayBuffer(OBJECT_PACKET_BYTES);
  private packet: ObjectStatePacket = { id: 0, epoch: 0, flags: 1, timeMs: 0, pose: createPoseSample() };
  private sample = createPoseSample();
  private hand = new Vector3();
  private turn = new Quaternion();
  private inverse = new Quaternion();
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
    this.aimed = make(createTrackGhost('Pointed Bend', 0xffc23c, 0.35));
    this.quick = make(createTrackGhost('Quick Piece', FITS, 0.5));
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
        if (netLink.isHost && ASKS.includes(e.what as string)) this.ask(e.what as Ask);
      },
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
    building.stick = false;
    if (!building.on) return;
    if (this.dirty) this.redraw();
    if (this.search) this.searchOn();
    for (const side of SIDES) {
      const hold = this.holds[side];
      if (hold && !grip[side].pressed) this.letGo(side, hold);
      else if (hold) this.carry(side, hold);
      else if (grip[side].down && (!handUse[side] || handUse[side] === 'pull')) this.take(side);
    }
    this.aim();
    this.readStick();
    this.drawRemote();
    if (netLink.connected) this.sendHeld(delta);
    if (settings.bot) this.playBot(delta);
  }

  // --- Starting, finishing and the menu's buttons ---------------------------

  ask(what: Ask): void {
    if (netLink.connected && !netLink.isHost) {
      netLink.sendEvent({ t: 'build-ask', what } as { t: string });
      return;
    }
    if (what === 'start' || what === 'new') {
      if (building.on) return;
      this.fresh = what === 'new';
      this.builder.start(this.fresh ? [] : course.sections);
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
    // Nothing changed after all: it is still the track of that name.
    chooseCode(code, code === course.code ? course.title : '', this.fresh);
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
      this.choice = 0;
      this.dirty = true;
      this.botIn = Infinity;
      console.info('[Build] building');
    } else {
      this.dropAll();
      this.wrong.visible = this.aimed.visible = this.quick.visible = false;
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
    const { sections } = this.builder;
    this.tracks ??= this.world.getSystem(TrackSystem);
    this.tracks?.show(sections);
    this.ends = openEnds(sections).slice(0, MAX_ENDS);
    this.end = Math.min(this.end, this.ends.length - 1);
    const m = new Matrix4();
    this.ends.forEach((end, i) => {
      const yaw = end.dir * sixteenth;
      m.makeTranslation(
        end.x - Math.sin(yaw) * 0.045,
        TABLE.height + end.level * LEVEL + TRACK_THICKNESS * 0.4,
        end.z - Math.cos(yaw) * 0.045,
      );
      this.markers.setMatrixAt(i, m);
    });
    this.markers.count = this.ends.length;
    this.markers.instanceMatrix.needsUpdate = true;

    const report = reportOn(sections);
    building.report = report;
    building.sections = sections.length;
    if (netLink.isHost) {
      building.canUndo = this.builder.canUndo;
      building.canRedo = this.builder.canRedo;
    }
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
    this.quickKey = '';
    this.bendAimed = -1;
    this.dropOffer();
    if (sections.length >= OFFER_FROM && this.ends.length > 1) this.search = closing(sections);
    this.tellMenu();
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
    ctx.fillText(aimed ? what : how, w / 2, 184, w - 60);
    this.signFace.needsUpdate = true;
    building.hint = aimed ? `${what} to ${loop ? 'close the loop' : 'join these ends'}: pull the trigger` : '';
    this.tellMenu();
  }

  /** Whether the ray from `from` along `along` meets the sign's board. */
  private onSign(): boolean {
    const { position: p, rotation } = this.sign;
    const nx = Math.sin(rotation.y);
    const nz = Math.cos(rotation.y);
    const facing = this.along.x * nx + this.along.z * nz;
    if (Math.abs(facing) < 0.05) return false;
    const t = ((p.x - this.from.x) * nx + (p.z - this.from.z) * nz) / facing;
    if (t <= 0) return false;
    const across = (this.from.x + this.along.x * t - p.x) * nz - (this.from.z + this.along.z * t - p.z) * nx;
    const up = this.from.y + this.along.y * t - p.y;
    // A little past its edges counts, as hands shake.
    return Math.abs(across) < OFFER.width / 2 + 0.02 && Math.abs(up) < OFFER.height / 2 + 0.02;
  }

  /** Give `mesh` the shape of `sections`, about (px, pz) on the table top. */
  private reshape(mesh: Mesh, sections: readonly Section[], px: number, pz: number): void {
    mesh.geometry.dispose();
    mesh.geometry = trackGeometry(sections, settings.style).translate(-px, -TABLE.height, -pz);
  }

  // --- By hand --------------------------------------------------------------

  private readHand(side: Side): boolean {
    if (!this.input.xr.getPrimaryInputSource(side)) return false;
    this.player.gripSpaces[side].getWorldPosition(this.hand);
    this.player.gripSpaces[side].getWorldQuaternion(this.turn);
    return true;
  }

  /** Take a section from the table (with the trigger too, everything joined to it), or a new one from the rack. */
  private take(side: Side): void {
    if (!this.readHand(side)) return;
    const h = this.hand;
    const near = nearestSection(this.builder.sections, h.x, h.z, REACH, h.y - TABLE.height);
    if (near) {
      const all = (this.input.xr.gamepads[side]?.getButtonValue(InputComponent.Trigger) ?? 0) > 0.5;
      const sections = all ? groupOf(this.builder.sections, near.id) : [near];
      if (this.change({ take: sections.map((s) => s.id), put: [] })) this.hold(side, sections, near, true);
      return;
    }
    for (const slot of RACK_SLOTS) {
      const d = Math.sqrt((slot.x - h.x) ** 2 + (slot.z - h.z) ** 2 + (RACK.top - h.y) ** 2);
      if (d > RACK_REACH) continue;
      const section = newSection(slot.kind, this.newId(), h.x, h.z);
      this.hold(side, [section], section, false);
      return;
    }
  }

  private hold(side: Side, sections: Section[], about: Section, taken: boolean): void {
    const { x, z } = middleOf(about);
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
    };
    this.holds[side] = hold;
    handUse[side] = 'section';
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

  /** Draw what is held, here and on the other page. */
  private shape(side: Side, hold: Hold): void {
    this.reshape(hold.mesh, hold.sections, hold.px, hold.pz);
    this.reshape(hold.ghost, hold.sections, hold.px, hold.pz);
    hold.at.x = Infinity;
    if (netLink.connected) {
      netLink.sendEvent({ t: 'build-held', side, s: packed(hold.sections), px: hold.px, pz: hold.pz } as { t: string });
    }
  }

  private carry(side: Side, hold: Hold): void {
    if (!this.readHand(side)) return;
    const { mesh, ghost } = hold;
    mesh.position.copy(hold.pos).applyQuaternion(this.turn).add(this.hand);
    mesh.quaternion.copy(this.turn).multiply(hold.quat);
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

  /** It clicks on where the ghost shows; away from the table it is put away. */
  private letGo(side: Side, hold: Hold): void {
    const { place, taken, snaps } = hold;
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

  // --- Pointing: quick add and banking --------------------------------------

  /** Which open end or bend a hand points at, the piece that would go on it, and the buttons that act on them. */
  private aim(): void {
    const blocked = anyPanelShown();
    let sign: Side | null = null;
    if (this.sign.visible) {
      // Its face stays turned to whoever is looking, wherever round the table they are.
      this.world.camera.getWorldPosition(this.to);
      this.sign.rotation.y = Math.atan2(this.to.x - this.sign.position.x, this.to.z - this.sign.position.z);
    }
    let end = -1;
    let hand: Side = 'right';
    let best = AIM;
    let bend = -1;
    let bendHand: Side = 'right';
    for (const side of SIDES) {
      if (blocked || this.holds[side] || !this.world.session || !this.input.xr.getPrimaryInputSource(side)) continue;
      const ray = this.player.raySpaces[side];
      ray.getWorldPosition(this.from);
      ray.getWorldQuaternion(this.turn);
      this.along.set(0, 0, -1).applyQuaternion(this.turn);
      if (this.sign.visible && this.onSign()) {
        sign = side;
        continue;
      }
      for (let i = 0; i < this.ends.length; i++) {
        const e = this.ends[i];
        this.to.set(e.x, TABLE.height + e.level * LEVEL + 0.01, e.z).sub(this.from);
        const angle = this.to.angleTo(this.along);
        if (angle < best) {
          best = angle;
          end = i;
          hand = side;
        }
      }
      if (this.along.y > -0.05) continue;
      const t = (TABLE.height + 0.01 - this.from.y) / this.along.y;
      const s = nearestSection(this.builder.sections, this.from.x + this.along.x * t, this.from.z + this.along.z * t, POINT_REACH);
      if (s && canBank(s.kind)) {
        bend = s.id;
        bendHand = side;
      }
    }
    // On a page without a headset the keys pick the end.
    if (!this.world.session) end = Math.min(this.end, this.ends.length - 1);
    if (sign) end = bend = -1;
    this.end = end;
    this.showQuick();
    if (this.plan && (sign !== null) !== this.offerAimed) this.lightOffer(sign !== null);
    // The piece on offer at an end would be lost among the ones that finish the loop.
    if (this.plan && !this.offerAimed) this.offer.visible = end < 0 && this.plan.off.length === 0;
    if (sign && this.plan && this.input.xr.gamepads[sign]?.getButtonDown(InputComponent.Trigger)) {
      if (this.finishLoop(this.plan)) this.pulse(sign, 0.8, 60);
      return;
    }
    if (end >= 0) {
      building.stick = true;
      if (this.world.session && this.input.xr.gamepads[hand]?.getButtonDown(InputComponent.Trigger)) this.addQuick(hand);
      bend = -1;
    }
    if (bend !== this.bendAimed) {
      this.bendAimed = bend;
      this.aimed.visible = bend >= 0;
      const run = bend < 0 ? null : bankRun(this.builder.sections, bend);
      if (run) {
        this.reshape(this.aimed, run.put, 0, 0);
        this.aimed.position.y = TABLE.height;
        building.hint = run.put[0].bank ? 'Press A or X to bank this bend' : 'Press A or X to lay this bend flat';
      } else building.hint = '';
      this.tellMenu();
    }
    if (bend < 0) return;
    const button = bendHand === 'right' ? InputComponent.A_Button : InputComponent.X_Button;
    if (this.input.xr.gamepads[bendHand]?.getButtonDown(button)) this.bank(bend, bendHand);
  }

  private bank(id: number, side: Side): void {
    const edit = bankRun(this.builder.sections, id);
    if (edit && this.change(edit)) this.pulse(side, 0.6, 30);
  }

  /** The chosen quick piece, or the next that can go on this end. */
  private pieceFor(end: End, step: 1 | -1 = 1): (typeof QUICK)[number] {
    for (let i = 0; i < QUICK.length; i++) {
      const part = QUICK[this.choice];
      if (offered(part, end, this.builder.sections)) return part;
      this.choice = (this.choice + step + QUICK.length) % QUICK.length;
    }
    return QUICK[0];
  }

  private showQuick(): void {
    const end = this.ends[this.end];
    this.quick.visible = end !== undefined;
    if (!end) {
      if (this.quickKey) {
        this.quickKey = '';
        building.hint = '';
        this.tellMenu();
      }
      return;
    }
    const part = this.pieceFor(end);
    const key = `${this.end}:${this.choice}`;
    if (key === this.quickKey) return;
    this.quickKey = key;
    const section = attach(part, end, -1);
    this.reshape(this.quick, [section], 0, 0);
    this.quick.position.y = TABLE.height;
    this.quickFits = fits([section], this.builder.sections);
    (this.quick.material as MeshBasicMaterial).color.setHex(this.quickFits ? FITS : CLASHES);
    building.hint = this.quickFits ? `${part.label}: trigger adds it, ${turnHand()} stick changes it` : `${part.label} doesn't fit there`;
    this.tellMenu();
  }

  private addQuick(side: Side): void {
    const end = this.ends[this.end];
    if (!end) {
      // Without a headset no part can be carried from the rack, so an empty table gets its gantry this way.
      if (this.builder.sections.length === 0) {
        this.change({ take: [], put: [newSection('start', this.newId(), TABLE.x, TABLE.z + TABLE.depth / 4)] });
      }
      return;
    }
    if (!this.quickFits) {
      this.pulse(side, 1, 120);
      return;
    }
    const put = attach(this.pieceFor(end), end, this.newId());
    if (!this.change({ take: [], put: [put] })) return;
    this.pulse(side, 0.8, 40);
    // Without a headset, carry on from the piece just laid.
    if (this.world.session) return;
    this.redraw();
    this.end = this.ends.findIndex((e) => e.section.id === put.id);
  }

  private stepChoice(by: 1 | -1): void {
    const end = this.ends[this.end];
    if (!end) return;
    this.choice = (this.choice + by + QUICK.length) % QUICK.length;
    this.pieceFor(end, by);
  }

  /** The turning stick turns or flips what is held, or changes the piece on offer. */
  private readStick(): void {
    const hold = this.holds.right ?? this.holds.left;
    if (hold) building.stick = true;
    const x = this.input.xr.gamepads[turnHand()]?.getAxesValues(InputComponent.Thumbstick)?.x ?? 0;
    const now = Math.abs(x) > STICK ? Math.sign(x) : 0;
    const pushed = now !== 0 && now !== this.stickWas && !jumping.aiming ? (now as 1 | -1) : 0;
    this.stickWas = now;
    if (hold) {
      const side = hold === this.holds.right ? 'right' : 'left';
      const lone = hold.sections.length === 1 ? hold.sections[0] : null;
      const button = side === 'right' ? InputComponent.A_Button : InputComponent.X_Button;
      if (pushed && lone && (isBend(lone.kind) || lone.kind === 'ramp')) {
        hold.sections = [flipped(lone)];
        this.shape(side, hold);
      } else if (pushed) {
        hold.extra -= 2 * pushed;
        hold.at.x = Infinity;
      }
      if (lone && canBank(lone.kind) && this.input.xr.gamepads[side]?.getButtonDown(button)) {
        hold.sections = [{ ...lone, bank: !lone.bank }];
        this.shape(side, hold);
      }
    } else if (pushed && this.end >= 0) this.stepChoice(pushed);
  }

  private onKey(event: KeyboardEvent): void {
    if (!building.on || event.repeat || anyPanelShown()) return;
    if ((event.target as Element | null)?.closest?.('input, textarea, select')) return;
    const keys: Record<string, () => void> = {
      Tab: () => {
        this.end = (this.end + 1) % Math.max(1, this.ends.length);
      },
      ArrowLeft: () => this.stepChoice(-1),
      ArrowRight: () => this.stepChoice(1),
      Enter: () => this.addQuick('right'),
      Backspace: () => this.ask('undo'),
      KeyC: () => this.ask('close'),
    };
    if (!keys[event.code]) return;
    if (this.end < 0 && this.ends.length > 0) this.end = 0;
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
    if (sections) this.reshape(mesh, sections, Number(e.px) || 0, Number(e.pz) || 0);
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
        ctx.fillText(SECTIONS[slot.kind].label, ((slot.x - TABLE.x) / TABLE.width + 0.5) * canvas.width, 17, 118);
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
      ends: () => this.ends.map((e) => ({ x: e.x, z: e.z, dir: e.dir, level: e.level })),
      held: (side: Side) => {
        const h = this.holds[side];
        return h ? { count: h.sections.length, snaps: h.snaps, at: h.mesh.position.toArray(), ghost: h.ghost.visible } : null;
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
      /** Take sections by id out of the layout, as a hand would. */
      remove: (ids: number[]) => this.change({ take: ids, put: [] }),
    };
  }
}
