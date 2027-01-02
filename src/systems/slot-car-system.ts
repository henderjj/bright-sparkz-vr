import {
  createSystem,
  type Entity,
  Euler,
  Grabbed,
  InputComponent,
  type Mesh,
  type MeshBasicMaterial,
  PhysicsBody,
  PhysicsManipulation,
  PhysicsShape,
  PhysicsShapeType,
  PhysicsState,
  PhysicsSystem,
  Quaternion,
  Vector3,
} from '@iwsdk/core';
import { ObjectBuffer } from '../net/object-buffer.js';
import { Accept, Change, GUEST, HOST, Ownership } from '../net/ownership.js';
import {
  CAR_PACKET_BYTES,
  CarPlaceCode,
  type CarStatePacket,
  createCarState,
  createPoseSample,
  decodeCar,
  encodeCar,
  PacketType,
} from '../net/pose-codec.js';
import { PLAYER_COLORS } from '../scene-assets/avatar.scene-asset.js';
import {
  createCarShadow,
  createChangeArrow,
  createCrashRing,
  createGhostCar,
  type CarLook,
  createCar,
  carGeometry,
} from '../scene-assets/slot-car.scene-asset.js';
import { myCar, settings } from '../settings.js';
import { type CarBody, createContact, GENTLE, type Knock, ranInto, touch } from '../sim/contact.js';
import { Driver, SKILLS } from '../sim/driver.js';
import { frameDelta } from '../sim/frame-clock.js';
import { LIP, TABLE } from '../sim/play-area.js';
import { returnAfter, type SlotSpot, slotUnder } from '../sim/put-back.js';
import { MAX_CARS } from '../sim/race.js';
import { ReleaseVelocityTracker } from '../sim/release-velocity.js';
import {
  carIn,
  type CarModel,
  CARS,
  type CarSize,
  type Launch,
  type MagnetKind,
  SlotCar,
  SPIN_OFF,
  throttleFromTrigger,
} from '../sim/slot-car.js';
import { SlowLap } from '../sim/slow-lap.js';
import { ThrottleFeel } from '../sim/throttle-feel.js';
import { createTrackPoint, LINE_AT, type Path, TRACK_THICKNESS } from '../sim/track.js';
import { building } from './build-state.js';
import { grip, handUse } from './grip-system.js';
import { buzz } from './haptics.js';
import { holdsThrottle } from './held-throttle.js';
import { playerLook, netLink } from './net-system.js';
import { anyPanelShown } from './panel-ui.js';
import { pause } from './pause-state.js';
import { gridWait, raceInfo } from './race-info.js';
import { course } from './track-system.js';
import { worldPointer } from './world-pointer.js';

const SIDES = ['left', 'right'] as const;
type Side = (typeof SIDES)[number];
const MAGNET_CODES: readonly MagnetKind[] = ['none', 'standard', 'strong'];

/** In the slot and driven, in a hand, or loose on the table (or floor) as a physics body. */
export type CarPlace = 'slot' | 'held' | 'loose';

/** How near the car a hand must be to pick it up, m. */
const GRAB_REACH = 0.12;
/** Pointing within this angle of a car lying further off, and gripping, fetches it to the hand, radians, up to this far, m. */
const FETCH_ANGLE = 0.16;
const FETCH_REACH = 4;
/** Pointed at for this long, it gets a beam and a label: not one that flies past the hand as it crashes, s. */
const FETCH_SHOWN_AFTER = 0.3;
/** What the shared pointer calls each car. */
const CAR_KEYS = Array.from({ length: MAX_CARS }, (_, i) => `car:${i}`);
/** A fetched car comes to this near the grip, m, with this time constant, s. */
const FETCHED = 0.07;
const FETCH_TIME = 0.09;
/** A car this far below the table top has gone over the lip... */
const OVER_LIP = 0.3;
/** ...and comes back to the table's nearest edge after this long, s. */
const FLOOR_SECONDS = 2;
/** How far in from the table's edge it is put, m. */
const EDGE_INSET = LIP.thickness + 0.1;
/** The practice opponent's own car lies off the track no longer than this, s. */
const BOT_RETURNS_WITHIN = 2.5;
/** The track's surface at level 0, m. */
const TRACK_TOP = TABLE.height + TRACK_THICKNESS;
/** The nose of a car on the grid stops this far behind the start line, m. */
const GRID_GAP = 0.03;
/** The throttle hand feels the slide from here, radians (about 5 degrees). */
const FEEL_FROM = 0.09;
/** The most a hidden car's body waits below the floor, m. */
const PARKED_Y = -3;
/** Cars in the slot are sent this often a second; at rest, every KEEPALIVE ms. */
const SEND_HZ = 45;
const KEEPALIVE_MS = 200;
/** The other player's car is run forward from its last packet by at most this, s. */
const MOST_AHEAD = 0.4;
/** How long a corrected car takes to slide to its true place, s. */
const CORRECT_TIME = 0.09;
/** Two cars that have just knocked don't knock again for this long, s, unless pressed together. */
const KNOCK_EVERY = 0.12;
/** The computer car's race number. It is the same type of car as the player's. */
const COMPUTER_NUMBER = 27;
/** The practice opponent's share of the limit. */
const BOT_SHARE = 0.8;
/** It puts the player's car back after this long, s. */
const BOT_HELPS_AFTER = 9;

const isLoose = (c: { active: boolean; place: CarPlace }): boolean => c.active && c.place === 'loose';

let active: SlotCarSystem | null = null;

/** Put every car back on the grid at a standstill (the menu's Restart; a guest asks the host). */
export function restartCar(): void {
  active?.askGrid();
}
/** Put this player's car, if it is off the track, back at its ring (Practice). */
export function putCarBack(): void {
  active?.toRing();
}
/** Send this player's car off the track where it is (Practice). */
export function knockCarOff(): void {
  active?.knockOff();
}

/** What the sparks, sounds and race need to know about a car each frame. */
export interface CarView {
  readonly id: number;
  car: SlotCar;
  active: boolean;
  place: CarPlace;
  /** Goes up by one each time the car leaves the slot at speed. */
  crashes: number;
  /** Where its pickups touch the rails, and which way the slot runs there. */
  pickup: Vector3;
  heading: Vector3;
  /** How it was moving as it last came off. */
  launch: Launch;
  /** The trigger as this page knows it, 0 to 1. */
  throttle: number;
  /** Its paint, what else it looks like, and the mesh as drawn. */
  paint: number;
  look: CarLook;
  mesh: Mesh;
}

interface FleetCar extends CarView {
  entity: Entity;
  shadow: Mesh;
  ring: Mesh;
  /** Where it came off: a lane, and how far round the lap. */
  off: SlotSpot;
  offProgress: number;
  /** The slot it is held over. */
  spot: SlotSpot;
  heldBy: Side | null;
  holdPos: Vector3;
  holdQuat: Quaternion;
  tracker: ReleaseVelocityTracker;
  looseFor: number;
  floorFor: number;
  driver: Driver | null;
  /** The game driving it round to the start after the chequered flag. */
  slow: SlowLap;
  /** The opponent's: poses while it is held or loose, and the last packet's time. */
  buffer: ObjectBuffer;
  /** How far the drawn car is from where it should be, shrinking. */
  blend: Vector3;
  heardAt: number;
  crashesHeard: number;
  sentAt: number;
  /** Its slot (null out of one), and where in it and how fast it was, when contact was last judged. */
  judgedOn: Path | null;
  judgedAt: number;
  judgedSpeed: number;
}

/** Contacts since the page loaded, for the sparks: where the last one was, and how hard. */
export const bump = { count: 0, at: new Vector3(), strength: 0 };

/**
 * The slot cars (docs/driving.md, docs/racing.md): this player's, and
 * the opponent's or, when playing alone, a computer car. Two at most.
 *
 * Each driver's own page runs their car, so the throttle answers at once and
 * a crash is always one they felt. The
 * other page is sent each car's lane, distance, speed, slide and throttle 45
 * times a second and runs the same physics on from there, so the car is
 * drawn where it is now rather than where it was. The host alone works out
 * what happens when two cars touch.
 *
 * A car that comes off is an ordinary loose object belonging to whoever
 * picks it up (src/net/ownership.ts), and goes back to its driver when it is
 * dropped in a slot.
 *
 * While a car is in the slot, in a hand, or drawn from the opponent's
 * packets it carries IWSDK's Grabbed tag, so its physics body follows the
 * drawn car instead of driving it; coming off takes the tag away.
 */
export class SlotCarSystem extends createSystem({}) {
  readonly cars: FleetCar[] = [];
  /** Which car is this player's: 0 for the host (or alone), 1 for the guest. */
  me = 0;
  private ghost!: Mesh;
  private arrow!: Mesh;
  private physics: PhysicsSystem | undefined;
  private ownership!: Ownership;
  private session = '';
  private point = createTrackPoint();
  private handPos = new Vector3();
  /** How long each hand has pointed at a loose car, s. */
  private pointedFor: Record<Side, number> = { left: 0, right: 0 };
  private handQuat = new Quaternion();
  private inverse = new Quaternion();
  private forward = new Vector3();
  private roof = new Vector3();
  private was = new Vector3();
  private euler = new Euler(0, 0, 0, 'YXZ');
  private swing = new Quaternion();
  private velocity: [number, number, number] = [0, 0, 0];
  /** The trigger that pressed a menu button must be let go before it drives. */
  private armed = false;
  private key = false;
  /** Tests drive with this instead of the trigger. */
  private scripted: number | null = null;
  /** How far the real trigger is pulled, whether or not it drives. */
  private pull = 0;
  private throttleFeel = new ThrottleFeel();
  private sendIn = 0;
  private sendBuffer = new ArrayBuffer(CAR_PACKET_BYTES);
  private outgoing: CarStatePacket = createCarState();
  private incoming: CarStatePacket = createCarState();
  private sample = createPoseSample();
  private contact = createContact();
  private bodies: CarBody[] = [];
  private knockedAt = new Float64Array(MAX_CARS * MAX_CARS);
  /** Bumped by the race: the cars just went to the grid. */
  gridded = 0;
  /** The lanes are swapped on the grid (the second half of a race). */
  swapped = false;

  init(): void {
    active = this;
    if (!Grabbed.bitmask) {
      this.world.registerComponent(Grabbed);
    }
    this.physics = this.world.getSystem(PhysicsSystem);
    for (let id = 0; id < MAX_CARS; id++) this.cars.push(this.build(id));
    this.ghost = createGhostCar();
    this.arrow = createChangeArrow();
    this.world.createTransformEntity(this.ghost);
    this.world.createTransformEntity(this.arrow);
    // Each car first belongs to its driver: the guest's to the guest.
    this.ownership = new Ownership(
      MAX_CARS,
      (event) => {
        if (netLink.connected) netLink.sendEvent({ ...event, t: `car-${event.t}` });
      },
      [HOST, GUEST],
    );

    const events: Record<string, (e: Record<string, unknown>) => void> = {
      'car-claim': (e) => this.onClaim(Number(e.id), Number(e.epoch)),
      'car-own': (e) => this.onOwn(Number(e.id), Number(e.owner), Number(e.epoch)),
      'car-slot': (e) => this.onSlotted(Number(e.id), Number(e.lane), Number(e.distance)),
      'car-knock': (e) => this.onKnock(e),
      'car-grid': (e) => {
        if (!netLink.isHost) this.toGrid(e.swapped === true);
      },
      'car-ask-grid': () => {
        if (netLink.isHost) this.askGrid();
      },
    };
    netLink.handlers.set(PacketType.Car, (view) => this.onPacket(view));
    for (const [name, handler] of Object.entries(events)) netLink.events.set(name, handler);
    const onCourse = () => this.newCourse();
    course.changed.add(onCourse);
    this.newCourse();
    this.addKeys();
    this.cleanupFuncs.push(() => {
      netLink.handlers.delete(PacketType.Car);
      for (const name of Object.keys(events)) netLink.events.delete(name);
      course.changed.delete(onCourse);
      if (active === this) active = null;
    });
    this.addHooks();
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const dt = Math.min(delta, 0.25);
    const now = performance.now();
    this.checkSession();
    const mine = this.cars[this.me];
    mine.car.magnet = raceInfo.magnet ?? settings.magnet;
    if (!netLink.connected) this.cars[1].car.magnet = settings.magnet;
    this.chooseLooks();
    this.readThrottle(mine);
    netLink.throttle = mine.throttle;
    this.grabOrLetGo();
    this.offerFetch(delta);
    for (const c of this.cars) {
      if (!c.active) continue;
      this.followFlag(c);
      if (settings.bot && netLink.connected && c.id !== this.me) this.helpOut(c, dt);
      if (!this.ownership.owns(c.id)) this.drawRemote(c, now, dt);
      // Paused, a car in its slot stands still, and nothing is counted against one lying off the track.
      else if (c.place === 'slot') {
        if (!pause.on) this.drive(c, now, dt);
      } else if (c.place === 'held') this.carry(c, dt);
      else this.watchLoose(c, pause.on ? 0 : dt);
    }
    if (netLink.isHost && !pause.on) this.touching(now, dt);
    for (const c of this.cars) {
      if (!c.active) continue;
      if (c.place !== 'loose' || !this.ownership.owns(c.id)) this.physics?.setBodyTransform(c.entity, c.mesh);
      this.drawHelpers(c, time);
    }
    this.drawGhost();
    this.drawArrow(mine, time);
    if (!pause.on) this.feel(mine, dt);
    if (netLink.connected) this.sendCars(now, dt);
  }

  // --- Setting up -----------------------------------------------------------

  private build(id: number): FleetCar {
    const look: CarLook = { model: 'hypercar', paint: PLAYER_COLORS[id], number: id + 1, magnet: 'standard' };
    const mesh = createCar(look);
    mesh.name = `Slot Car ${id + 1}`;
    mesh.position.set(id, PARKED_Y, 0);
    mesh.visible = false;
    const entity = this.world.createTransformEntity(mesh);
    const car = new SlotCar(course.track.lanes[id]);
    entity.addComponent(Grabbed);
    const shadow = createCarShadow();
    const ring = createCrashRing();
    shadow.visible = false;
    this.world.createTransformEntity(shadow);
    this.world.createTransformEntity(ring);
    this.bodies.push({ x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, slopeX: 0, slopeZ: 0, spec: car.spec });
    const built: FleetCar = {
      id,
      car,
      active: false,
      place: 'slot',
      crashes: 0,
      pickup: new Vector3(),
      heading: new Vector3(0, 0, -1),
      launch: { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, spin: 0, roll: 0 },
      throttle: 0,
      paint: PLAYER_COLORS[id],
      look,
      mesh,
      entity,
      shadow,
      ring,
      off: { lane: 0, distance: 0 },
      offProgress: 0,
      spot: { lane: -1, distance: 0 },
      heldBy: null,
      holdPos: new Vector3(),
      holdQuat: new Quaternion(),
      tracker: new ReleaseVelocityTracker(),
      looseFor: 0,
      floorFor: 0,
      judgedOn: null,
      judgedAt: 0,
      judgedSpeed: 0,
      driver: null,
      slow: new SlowLap(),
      buffer: new ObjectBuffer(),
      blend: new Vector3(),
      heardAt: Number.NaN,
      crashesHeard: -1,
      sentAt: 0,
    };
    this.shape(built);
    return built;
  }

  /** Give car `c` the model, body and weight its look asks for. */
  private shape(c: FleetCar): void {
    const { entity, look, mesh, shadow } = c;
    const spec = CARS[look.model];
    const { width, height, length } = spec.size;
    mesh.geometry.dispose();
    // The body's origin is its middle; the model's is on the track's surface.
    mesh.geometry = carGeometry(look).translate(0, -height / 2, 0);
    shadow.scale.set(width * 1.7, 1, length * 1.36);
    if (c.car.spec === spec && entity.hasComponent(PhysicsBody)) return;
    c.car.spec = spec;
    // The collider is fixed once made, so a car of another size gets a new body.
    if (entity.hasComponent(PhysicsBody)) {
      entity.removeComponent(PhysicsBody);
      entity.removeComponent(PhysicsShape);
    }
    entity.addComponent(PhysicsBody, { state: PhysicsState.Dynamic, linearDamping: 0.1, angularDamping: 0.6 });
    entity.addComponent(PhysicsShape, {
      shape: PhysicsShapeType.Box,
      dimensions: [width, height, length],
      density: spec.mass / (width * height * length),
      friction: 0.35,
      restitution: 0.25,
    });
    if (c.active && c.place === 'slot') this.drawInSlot(c);
  }

  private addKeys(): void {
    const typing = (event: KeyboardEvent) => (event.target as Element | null)?.closest?.('input, textarea, select') != null;
    const onKey = (event: KeyboardEvent) => {
      const down = event.type === 'keydown';
      if (down && typing(event)) return;
      if (building.on) return;
      if (event.code === 'ArrowUp') {
        this.key = down;
        event.preventDefault();
      } else if (down && !event.repeat) {
        if (event.code === 'Backspace') this.toRing();
        else if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') this.toggleChange();
      }
    };
    const letGo = () => {
      this.key = false;
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', letGo);
    this.cleanupFuncs.push(() => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', letGo);
    });
  }

  private addHooks(): void {
    const self = this;
    const mine = () => this.cars[this.me];
    const stateOf = (c: FleetCar) => ({
      id: c.id,
      place: c.place,
      lane: c.car.path.id,
      distance: c.car.distance,
      progress: c.car.progress,
      speed: c.car.speed,
      slide: c.car.slide,
      load: c.car.load,
      change: c.car.change,
      magnet: c.car.magnet,
      crashes: c.crashes,
      slowLap: c.slow.state,
      lap: c.car.path.length,
      paint: c.paint,
      model: c.look.model,
      number: c.look.number,
      at: c.mesh.position.toArray(),
      owned: this.ownership.owns(c.id),
    });
    (window as unknown as { __car: unknown }).__car = {
      get me() {
        return self.me;
      },
      get place() {
        return mine().place;
      },
      get throttle() {
        return mine().throttle;
      },
      get crashes() {
        return mine().crashes;
      },
      /** The slot the held car would drop into, or null. */
      get spot() {
        const { spot } = mine();
        return spot.lane < 0 ? null : { ...spot };
      },
      get off() {
        return { ...mine().off, progress: mine().offProgress };
      },
      state: () => stateOf(mine()),
      /** Every car on the table, as this page sees it. */
      all: () => this.cars.filter((c) => c.active).map(stateOf),
      get bumps() {
        return bump.count;
      },
      position: () => mine().mesh.position.toArray(),
      /** Where a car stands in the slot at `distance` on `lane`: its middle and heading. */
      slotAt: (lane: number, distance: number) => {
        const { pin, height } = mine().car.spec.size;
        const p = course.track.lanes[lane].at(distance, createTrackPoint());
        return {
          pin: [p.x, TRACK_TOP + p.y, p.z],
          middle: [p.x + Math.sin(p.yaw) * pin, TRACK_TOP + p.y + height / 2, p.z + Math.cos(p.yaw) * pin],
          yaw: p.yaw,
        };
      },
      shown: () => ({ ring: mine().ring.visible, ghost: this.ghost.visible, arrow: this.arrow.visible }),
      /** Drive at a set throttle (null: back to the trigger). */
      drive: (throttle: number | null) => {
        this.scripted = throttle;
      },
      /** Put this player's car in the slot at `distance`, going at `speed`. */
      put: (lane: number, distance: number, speed = 0) => {
        this.intoSlot(mine(), lane, distance);
        mine().car.speed = speed;
      },
      change: () => this.toggleChange(),
      restart: restartCar,
      putBack: putCarBack,
      knockOff: knockCarOff,
      help: (id: number) => this.help(id),
      /** Ticks and knocks felt through the trigger so far. */
      crunches: () => this.throttleFeel.crunches,
    };
  }

  // --- Who is here ----------------------------------------------------------

  /** Joining or leaving a lobby, or turning the computer car on or off. */
  private checkSession(): void {
    const joined = netLink.connected;
    const key = !joined ? 'solo' : netLink.isHost ? 'host' : 'guest';
    if (key !== this.session) {
      this.session = key;
      this.letGoOfAll();
      this.ownership.reset(key === 'guest' ? GUEST : HOST);
      // Alone, the second car is a computer car, and this page runs it.
      if (!joined) this.ownership.give(1, HOST);
      this.me = key === 'guest' ? 1 : 0;
      for (const c of this.cars) {
        c.driver = null;
        c.heardAt = Number.NaN;
        c.crashesHeard = -1;
        c.buffer.clear();
      }
      this.toGrid(false);
    }
    if (building.on) {
      for (let id = 0; id < MAX_CARS; id++) this.setActive(id, false);
      return;
    }
    this.setActive(0, true);
    this.setActive(1, joined || (settings.rivals > 0 && settings.mode !== 'trial'));
  }

  /** Whether car `id` is the computer car: the other car when there is no opponent. */
  private isComputer(id: number): boolean {
    return id === 1 && !netLink.connected;
  }

  private setActive(id: number, on: boolean): void {
    const c = this.cars[id];
    if (c.active === on) return;
    c.active = on;
    c.mesh.visible = on;
    c.shadow.visible = false;
    c.ring.visible = false;
    if (on) {
      if (this.ownership.owns(id)) this.gridCar(c);
    } else {
      if (c.heldBy) this.freeHand(c);
      c.place = 'slot';
      this.follow(c, true);
      c.mesh.position.set(id, PARKED_Y, 0);
      this.physics?.setBodyTransform(c.entity, c.mesh);
    }
  }

  /** Dress every car: a player's in their colour, model and number, the computer car in the player's model and the next colour. */
  private chooseLooks(): void {
    const mine = playerLook.color;
    const theirs = playerLook.opponent;
    for (const c of this.cars) {
      const own = c.id === this.me;
      let index = own ? mine : theirs;
      let model: CarModel = own ? myCar() : carIn(settings.style, playerLook.opponentCar, settings.night);
      let number = own ? settings.number : playerLook.opponentNumber;
      if (this.isComputer(c.id)) {
        index = mine + 1;
        model = myCar();
        number = COMPUTER_NUMBER + (settings.number === COMPUTER_NUMBER ? 1 : 0);
      } else if (index < 0) continue;
      // Both the same colour: the guest's car takes the next one, on both pages.
      else if (c.id === 1 && mine === theirs) index++;
      const paint = PLAYER_COLORS[index % PLAYER_COLORS.length];
      const { magnet } = c.car;
      const { look } = c;
      if (look.paint === paint && look.model === model && look.number === number && look.magnet === magnet) continue;
      look.paint = c.paint = paint;
      look.model = model;
      look.number = number;
      look.magnet = magnet;
      this.shape(c);
      (c.ring.material as MeshBasicMaterial).color.setHex(paint);
      if (own) this.ghost.geometry.copy(carGeometry(look));
    }
  }

  /** A different track: every car starts again on its grid. */
  private newCourse(): void {
    this.letGoOfAll();
    for (const c of this.cars) {
      c.driver = null;
      c.buffer.clear();
      c.heardAt = Number.NaN;
      c.car.place(course.track.lanes[0], 0);
    }
    this.toGrid(false);
  }

  // --- The grid -------------------------------------------------------------

  /** Restart: the host puts every car on the grid and tells the guest. */
  askGrid(): void {
    if (netLink.connected && !netLink.isHost) {
      netLink.sendEvent({ t: 'car-ask-grid' });
      return;
    }
    this.grid(false);
  }

  /** The host: every car to the grid, back in its own driver's keeping. */
  grid(swapped: boolean): void {
    if (netLink.connected) {
      for (const c of this.cars) this.ownership.give(c.id, c.id === 1 ? GUEST : HOST);
      netLink.sendEvent({ t: 'car-grid', swapped } as { t: string });
    }
    this.toGrid(swapped);
  }

  private toGrid(swapped: boolean): void {
    this.letGoOfAll();
    this.swapped = swapped;
    for (const c of this.cars) {
      c.blend.set(0, 0, 0);
      this.gridCar(c);
    }
    this.gridded++;
  }

  /** Side by side behind the line, always in different lanes. They may share one later, by changing lanes. */
  private gridCar(c: FleetCar): void {
    const lane = this.gridLane(c);
    this.intoSlot(c, lane, course.track.lanes[lane].distanceAt(this.gridAt(c)));
  }

  private gridLane(c: FleetCar): number {
    return c.id ^ (this.swapped ? 1 : 0);
  }

  /** Where the pin of a car on the grid is, m round the lap. */
  private gridAt(c: FleetCar): number {
    const { length, pin } = c.car.spec.size;
    return LINE_AT - GRID_GAP - (length / 2 - pin);
  }

  // --- After the chequered flag ---------------------------------------------

  /** Take the car from its driver as the flag comes out for it, and forget the slow lap when the flag is put away. */
  private followFlag(c: FleetCar): void {
    const flagged = raceInfo.flagged[c.id];
    if (!flagged) {
      if (c.slow.state !== 'off') c.slow.reset();
    } else if (c.slow.state === 'off') {
      c.slow.begin();
      // A tap to say the trigger is no longer theirs.
      if (c.id === this.me) this.pulse(settings.throttleHand, 0.6, 80);
    }
  }

  /** Slowly round to the car's own place on the grid, crossing to its lane if the track allows. */
  private driveHome(c: FleetCar, now: number, dt: number): void {
    const { car, slow } = c;
    let gap = Infinity;
    let parked = false;
    for (const other of this.cars) {
      // A car still racing is let through (see touching).
      if (other === c || !other.active || !raceInfo.flagged[other.id] || other.place !== 'slot' || other.car.path !== car.path) continue;
      gap = this.gapTo(c, other);
      parked = other.car.speed === 0 && slow.state === 'going';
    }
    car.change = settings.laneButton && slow.state === 'going' && car.path.id < 2 && car.path.id !== this.gridLane(c);
    const stays = this.powered(c, now, false) ? slow.drive(car, dt, this.gridAt(c), gap, parked) : car.update(dt, 0);
    c.throttle = slow.throttle;
    if (stays) this.drawInSlot(c);
    else this.comeOff(c);
  }

  /** The clear road from car `c` to `other` ahead in the same lane, m. */
  private gapTo(c: FleetCar, other: FleetCar): number {
    return c.car.path.wrap(other.car.distance - c.car.distance) - (c.car.spec.size.length + other.car.spec.size.length) / 2;
  }

  // --- Driving --------------------------------------------------------------

  private readThrottle(mine: FleetCar): void {
    const pads = this.input.xr.gamepads;
    const pull = throttleFromTrigger(pads[settings.throttleHand]?.getButtonValue(InputComponent.Trigger) ?? 0);
    this.pull = pull;
    if (anyPanelShown()) this.armed = false;
    else if (pull === 0) this.armed = true;
    if (settings.bot && this.scripted === null) {
      mine.throttle = this.drivenBy(mine, BOT_SHARE, 0);
      return;
    }
    mine.throttle = this.scripted ?? Math.max(this.armed ? pull : 0, this.key ? 1 : 0);
    const button = settings.throttleHand === 'right' ? InputComponent.A_Button : InputComponent.X_Button;
    if (!anyPanelShown() && pads[settings.throttleHand]?.getButtonDown(button)) this.toggleChange();
  }

  /** Ask to cross over at the next lane changer, or think better of it. */
  private toggleChange(): void {
    const mine = this.cars[this.me];
    if (
      building.on ||
      gridWait(performance.now()) ||
      mine.slow.driving ||
      !settings.laneButton ||
      mine.place !== 'slot' ||
      !course.track.crossings.some((c) => c.from === mine.car.path.id)
    )
      return;
    mine.car.change = !mine.car.change;
    this.pulse(settings.throttleHand, 0.3, 25);
  }

  /** What a computer driver does with car `c`. */
  private drivenBy(c: FleetCar, share: number, mistakes: number): number {
    const d = c.driver;
    if (!d || d.track !== course.track || d.share !== share || d.magnet !== c.car.magnet || d.spec !== c.car.spec) {
      c.driver = new Driver(course.track, c.car.spec, c.car.magnet, share, mistakes);
    }
    const throttle = c.driver!.throttle(c.car, 1 / 60);
    // Behind a slower car in the same lane: hold back, and change lane where the track allows.
    for (const other of this.cars) {
      if (other === c || !other.active || other.place !== 'slot' || other.car.path !== c.car.path) continue;
      // One on its slow lap is driven through (see touching).
      if (raceInfo.flagged[other.id]) continue;
      const gap = this.gapTo(c, other);
      if (gap > 0.35 || other.car.speed > c.car.speed + 0.1) continue;
      if (settings.laneButton && course.track.crossings.length > 0 && gap > 0.05) c.car.change = true;
      return gap < 0.05 + 0.12 * (c.car.speed - other.car.speed) ? 0 : Math.min(throttle, 0.5);
    }
    return throttle;
  }

  /** The race's say: no power before the first light, on the grid for a computer car, after a jump start, or while the opponent is away. */
  private powered(c: FleetCar, now: number, computer: boolean): boolean {
    if (raceInfo.held || gridWait(now) || now < raceInfo.cutUntil[c.id]) return false;
    // A computer driver takes a moment to react.
    return !(computer && raceInfo.phase !== 'open' && now < raceInfo.goAt + 230);
  }

  private drive(c: FleetCar, now: number, dt: number): void {
    if (c.slow.driving) {
      this.driveHome(c, now, dt);
      return;
    }
    const computer = this.isComputer(c.id);
    if (computer) {
      const skill = SKILLS[settings.skill];
      c.throttle = this.drivenBy(c, skill.share, skill.mistakes);
    }
    if (!this.powered(c, now, computer || settings.bot)) c.throttle = 0;
    if (c.car.update(dt, c.throttle)) this.drawInSlot(c);
    else this.comeOff(c);
  }

  /** Stand the drawn car on its slot, tail out as it slides, nose up on a ramp, leaning on a bank. */
  private drawInSlot(c: FleetCar): void {
    this.stand(c.mesh, c.car.path, c.car.distance, c.car.lies, c.car.spec.size);
    const { x, y, z, yaw } = this.point;
    c.pickup.set(x, TRACK_TOP + y + 0.001, z);
    c.heading.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  }

  /** Put a car's `mesh` (its origin the middle of the car) on `path` with the pin at `distance`; that spot is left in `point`. */
  stand(mesh: Mesh, path: Path, distance: number, angle: number, size: CarSize): void {
    let climb = 0;
    let bank = 0;
    let along = 0;
    const hilly = course.track.hilly;
    if (hilly) {
      // The tail stands on the road behind the pin, so the car doesn't dig in at the foot of a ramp,
      // and the car leans as the road does under its middle, where a bank twists.
      const tail = path.at(Math.max(0, distance - size.axle), this.point).y;
      const nose = path.at(distance, this.point).y;
      climb = Math.atan2(nose - tail, size.axle);
      path.at(Math.max(0, distance - size.axle / 2), this.point);
      bank = this.point.bank;
      along = this.point.yaw;
    }
    const { x, y, z, yaw } = path.at(distance, this.point);
    const face = yaw + angle;
    if (!hilly) along = face;
    // Turned on the road's own slope: a tail that slides out on a bank goes up it.
    mesh.quaternion.setFromEuler(this.euler.set(climb, along, bank));
    if (hilly) mesh.quaternion.multiply(this.swing.setFromEuler(this.euler.set(0, face - along, 0)));
    mesh.position.set(0, size.height / 2, size.pin).applyQuaternion(mesh.quaternion);
    mesh.position.x += x;
    mesh.position.y += TRACK_TOP + y;
    mesh.position.z += z;
  }

  /** The car leaves the slot with the speed and spin it had, and tips outwards. */
  private comeOff(c: FleetCar): void {
    const l = c.car.launch(c.launch);
    this.markOff(c);
    c.crashes++;
    // As it stood on the road, a little clear of it.
    this.stand(c.mesh, c.car.path, c.car.distance, c.car.lies, c.car.spec.size);
    c.mesh.position.y += 0.004;
    const speed = Math.sqrt(l.vx * l.vx + l.vz * l.vz);
    this.setLoose(c, l.vx, l.vy, l.vz, (l.roll * l.vx) / (speed || 1), l.spin, (l.roll * l.vz) / (speed || 1));
    if (c.id === this.me) {
      console.info(`[Car] off at ${speed.toFixed(1)} m/s, sliding ${((c.car.slide * 180) / Math.PI).toFixed(0)}°`);
      this.pulse(settings.throttleHand, 1, 120);
    }
  }

  /** Remember where it came off: in the lane it was in, or the one it was crossing to. */
  private markOff(c: FleetCar): void {
    const { path, progress } = c.car;
    c.offProgress = progress;
    c.off.lane = path.id < 2 ? path.id : (path.next?.path.id ?? 0);
    c.off.distance = path.id < 2 ? c.car.distance : course.track.lanes[c.off.lane].distanceAt(progress);
  }

  knockOff(): void {
    const c = this.cars[this.me];
    if (c.place !== 'slot') return;
    c.car.speed = Math.max(c.car.speed, 2.2);
    this.comeOff(c);
  }

  // --- By hand --------------------------------------------------------------

  /** The hand's grip pose in the room, into handPos and handQuat. */
  private readHand(side: Side): boolean {
    if (!this.input.xr.getPrimaryInputSource(side)) return false;
    const space = this.player.gripSpaces[side];
    space.getWorldPosition(this.handPos);
    space.getWorldQuaternion(this.handQuat);
    return true;
  }

  private grabOrLetGo(): void {
    for (const c of this.cars) {
      if (c.heldBy && !grip[c.heldBy].pressed) this.letGo(c, c.heldBy);
    }
    for (const hand of SIDES) {
      if (!grip[hand].down || (handUse[hand] && handUse[hand] !== 'pull') || !this.readHand(hand)) continue;
      const c = this.within(hand) ?? this.pointedAt(hand);
      if (c && this.ownership.grab(c.id)) this.pickUp(c, hand);
    }
  }

  /** Whether this player may pick car `c` up: their own at any time, anyone's once it is off the track. */
  private mayTake(c: FleetCar): boolean {
    return c.active && (c.id === this.me || c.place !== 'slot') && !(c.place === 'held' && !this.ownership.owns(c.id));
  }

  private within(hand: Side): FleetCar | null {
    let best: FleetCar | null = null;
    let nearest = GRAB_REACH;
    for (const c of this.cars) {
      if (c.heldBy === hand || !this.mayTake(c)) continue;
      const d = this.handPos.distanceTo(c.mesh.position);
      if (d < nearest) {
        nearest = d;
        best = c;
      }
    }
    return best;
  }

  /** A car lying out of reach that the hand points at. */
  private pointedAt(hand: Side): FleetCar | null {
    const ray = this.player.raySpaces[hand];
    ray.getWorldPosition(this.was);
    ray.getWorldQuaternion(this.inverse);
    this.forward.set(0, 0, -1).applyQuaternion(this.inverse);
    let best: FleetCar | null = null;
    let narrowest = FETCH_ANGLE;
    for (const c of this.cars) {
      if (c.place !== 'loose' || !this.mayTake(c)) continue;
      this.roof.copy(c.mesh.position).sub(this.was);
      if (this.roof.length() > FETCH_REACH) continue;
      const angle = this.roof.angleTo(this.forward);
      if (angle < narrowest) {
        narrowest = angle;
        best = c;
      }
    }
    return best;
  }

  /** Show which hand points at a car lying loose, and that a squeeze brings it over (docs/pointing.md). */
  private offerFetch(dt: number): void {
    const loose = this.cars.some(isLoose);
    for (const side of SIDES) {
      const pointer = worldPointer[side];
      const free = loose && this.world.session && !anyPanelShown() && !handUse[side] && pointer.look === 'off';
      const c = free && this.readHand(side) && !this.within(side) ? this.pointedAt(side) : null;
      this.pointedFor[side] = c ? this.pointedFor[side] + dt : 0;
      if (!c || this.pointedFor[side] < FETCH_SHOWN_AFTER) continue;
      pointer.look = 'hit';
      pointer.point.copy(c.mesh.position);
      pointer.labelAt.copy(c.mesh.position);
      pointer.key = CAR_KEYS[c.id];
      pointer.title = c.id === this.me ? 'Your car' : this.isComputer(c.id) ? "The computer's car" : "Your opponent's car";
      pointer.tip = 'Squeeze the grip: bring it here';
    }
  }

  private pickUp(c: FleetCar, side: Side): void {
    // Lifted out: it goes back here or a little behind, as after a crash.
    if (c.place === 'slot') this.markOff(c);
    this.freeHand(c);
    c.place = 'held';
    c.heldBy = side;
    c.buffer.clear();
    c.blend.set(0, 0, 0);
    handUse[side] = 'car';
    this.follow(c, true);
    this.inverse.copy(this.handQuat).invert();
    c.holdPos.copy(c.mesh.position).sub(this.handPos).applyQuaternion(this.inverse);
    c.holdQuat.copy(this.inverse).multiply(c.mesh.quaternion);
    c.tracker.reset();
    c.sentAt = 0;
    this.pulse(side, 0.4, 30);
  }

  /** The car follows the hand, and a ghost shows the slot it would drop into. */
  private carry(c: FleetCar, dt: number): void {
    const side = c.heldBy;
    if (!side || !this.readHand(side)) return;
    // A car fetched from across the table flies to the hand.
    const away = c.holdPos.length();
    if (away > GRAB_REACH) c.holdPos.setLength(Math.max(FETCHED, away * Math.exp(-dt / FETCH_TIME)));
    const p = c.mesh.position;
    p.copy(c.holdPos).applyQuaternion(this.handQuat).add(this.handPos);
    c.mesh.quaternion.copy(this.handQuat).multiply(c.holdQuat);
    c.tracker.push(performance.now(), p.x, p.y, p.z);
    this.forward.set(0, 0, -1).applyQuaternion(c.mesh.quaternion);
    this.roof.set(0, 1, 0).applyQuaternion(c.mesh.quaternion);
    const had = c.spot.lane >= 0;
    const has = slotUnder(course.track, p.x, p.y, p.z, this.forward.x, this.forward.z, this.roof.y, c.car.spec.size, c.offProgress, c.spot);
    if (has && !had) this.pulse(side, 0.3, 20);
  }

  private freeHand(c: FleetCar): void {
    if (c.heldBy && handUse[c.heldBy] === 'car') handUse[c.heldBy] = null;
    c.heldBy = null;
    c.spot.lane = -1;
  }

  private letGoOfAll(): void {
    for (const c of this.cars) this.freeHand(c);
  }

  /** Over a slot it clicks in; anywhere else it falls as the hand threw it. */
  private letGo(c: FleetCar, side: Side): void {
    const { lane, distance } = c.spot;
    this.freeHand(c);
    if (lane >= 0) {
      this.drop(c, lane, distance);
      this.pulse(side, 0.8, 40);
      return;
    }
    c.tracker.velocity(this.velocity);
    this.setLoose(c, this.velocity[0], this.velocity[1], this.velocity[2], 0, 0, 0);
  }

  /** Put a car this player holds in a slot, which gives it back to its driver. */
  private drop(c: FleetCar, lane: number, distance: number): void {
    this.intoSlot(c, lane, distance);
    const driver = c.id === 1 ? GUEST : HOST;
    if (!netLink.connected || driver === this.ownership.me) return;
    if (netLink.isHost) this.ownership.give(c.id, driver);
    netLink.sendEvent({ t: 'car-slot', id: c.id, lane, distance } as { t: string });
  }

  /** The opponent dropped one of this page's cars in a slot. */
  private onSlotted(id: number, lane: number, distance: number): void {
    const c = this.cars[id];
    if (!c || (lane !== 0 && lane !== 1) || !Number.isFinite(distance)) return;
    if (netLink.isHost) {
      if (id === 1) return;
      this.ownership.give(id, HOST);
    }
    this.intoSlot(c, lane, distance);
  }

  /** This player's car goes back where it came off, wherever it lies. */
  toRing(): void {
    const c = this.cars[this.me];
    if (c.place !== 'slot' && this.ownership.grab(c.id)) this.returnCar(c);
  }

  /** Put another driver's car, lying loose, back at its ring for them. */
  help(id: number): void {
    const c = this.cars[id];
    if (c?.active && c.place === 'loose' && this.ownership.grab(id)) this.returnCar(c);
  }

  /** The practice opponent puts the player's car back once it has lain there for a while. */
  private helpOut(c: FleetCar, dt: number): void {
    c.looseFor = c.place === 'loose' ? c.looseFor + dt : 0;
    if (c.looseFor > BOT_HELPS_AFTER) this.help(c.id);
  }

  private returnCar(c: FleetCar): void {
    this.freeHand(c);
    this.drop(c, c.off.lane, c.off.distance);
  }

  private intoSlot(c: FleetCar, lane: number, distance: number): void {
    this.freeHand(c);
    c.car.place(course.track.lanes[lane], distance);
    c.slow.moved();
    c.place = 'slot';
    c.buffer.clear();
    c.sentAt = 0;
    this.follow(c, true);
    if (!c.active) return;
    this.drawInSlot(c);
    this.physics?.setBodyTransform(c.entity, c.mesh);
  }

  // --- Loose ----------------------------------------------------------------

  /** Hand the car to the physics engine, moving at (x, y, z) m/s and turning at (ax, ay, az) radians/s. */
  private setLoose(c: FleetCar, x: number, y: number, z: number, ax: number, ay: number, az: number): void {
    c.place = 'loose';
    c.spot.lane = -1;
    c.looseFor = 0;
    c.floorFor = 0;
    c.sentAt = 0;
    c.throttle = 0;
    this.follow(c, false);
    this.physics?.setBodyTransform(c.entity, c.mesh);
    // A zero vector is ignored by PhysicsManipulation, so a still one is sent as next to nothing.
    c.entity.addComponent(PhysicsManipulation, {
      linearVelocity: [x, y === 0 ? -1e-4 : y, z],
      angularVelocity: [ax, ay === 0 ? 1e-4 : ay, az],
    });
  }

  /** Whether the physics body follows the drawn car or drives it. */
  private follow(c: FleetCar, on: boolean): void {
    if (on === c.entity.hasComponent(Grabbed)) return;
    if (on) c.entity.addComponent(Grabbed);
    else c.entity.removeComponent(Grabbed);
  }

  /** A car over the lip comes back to the table; the computer car, or anyone's with the setting on, goes back by itself. */
  private watchLoose(c: FleetCar, dt: number): void {
    c.looseFor += dt;
    const byItself = this.isComputer(c.id) || (c.id === this.me && (settings.autoReturn || settings.bot));
    const after = returnAfter(settings.mode);
    if (byItself && c.looseFor > (settings.bot ? Math.min(after, BOT_RETURNS_WITHIN) : after)) {
      this.returnCar(c);
      return;
    }
    const p = c.mesh.position;
    c.floorFor = p.y < TABLE.height - OVER_LIP ? c.floorFor + dt : 0;
    if (c.floorFor < FLOOR_SECONDS) return;
    // The nearest point of the table's edge.
    const halfX = TABLE.width / 2 - EDGE_INSET;
    const halfZ = TABLE.depth / 2 - EDGE_INSET;
    p.x = TABLE.x + Math.max(-halfX, Math.min(halfX, p.x - TABLE.x));
    p.z = TABLE.z + Math.max(-halfZ, Math.min(halfZ, p.z - TABLE.z));
    p.y = TABLE.height + TRACK_THICKNESS + c.car.spec.size.height / 2 + 0.002;
    // Along the nearer edge.
    const alongX = halfZ - Math.abs(p.z - TABLE.z) < halfX - Math.abs(p.x - TABLE.x);
    c.mesh.quaternion.setFromEuler(this.euler.set(0, alongX ? -Math.PI / 2 : 0, 0));
    const waited = c.looseFor;
    this.setLoose(c, 0, 0, 0, 0, 0, 0);
    c.looseFor = waited;
  }

  // --- Contact (the host decides) -------------------------------------------

  private touching(now: number, dt: number): void {
    const { cars, bodies, contact } = this;
    for (let i = 0; i < cars.length; i++) this.readBody(cars[i], bodies[i]);
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        const a = cars[i];
        const b = cars[j];
        if (!a.active || !b.active || a.place === 'held' || b.place === 'held') continue;
        // A car on its slow lap mustn't spoil the race of one still in it: they pass through each other.
        if (raceInfo.flagged[i] !== raceInfo.flagged[j]) continue;
        // Two loose cars are the physics engine's business.
        if (a.place !== 'slot' && b.place !== 'slot') continue;
        if (this.metSince(a, b, dt)) {
          contact.x = bodies[j].x;
          contact.y = bodies[j].y;
          contact.z = bodies[j].z;
        } else if (!touch(bodies[i], bodies[j], contact)) continue;
        const pair = i * MAX_CARS + j;
        const again = now - this.knockedAt[pair] < KNOCK_EVERY * 1000;
        if (again) {
          contact.a.along = Math.min(0, contact.a.along);
          contact.b.along = Math.min(0, contact.b.along);
          contact.a.kick = contact.b.kick = 0;
          contact.a.off = contact.b.off = false;
          // A remote car hears of each knock once; only a shove that goes on is worth another message.
          if (contact.a.back === 0 && contact.b.back === 0) continue;
        }
        this.knock(a, contact.a, again);
        this.knock(b, contact.b, again);
        if (again) continue;
        this.knockedAt[pair] = now;
        if (contact.strength > GENTLE) this.bumped(contact.x, contact.y, contact.z, contact.strength, true);
      }
    }
    for (const c of cars) {
      c.judgedOn = c.active && c.place === 'slot' ? c.car.path : null;
      c.judgedAt = c.car.distance;
      c.judgedSpeed = c.car.speed;
    }
  }

  /** Whether one car ran into the back of the other since contact was last judged: on a long frame it can be well into it by now, or past. */
  private metSince(a: FleetCar, b: FleetCar, dt: number): boolean {
    const { path } = a.car;
    if (a.place !== 'slot' || b.place !== 'slot' || path !== b.car.path || a.judgedOn !== path || b.judgedOn !== path) return false;
    // From middle to middle, the short way round.
    const pins = a.car.spec.size.pin - b.car.spec.size.pin;
    const half = path.track.closed ? path.length / 2 : 0;
    const was = (half ? path.wrap(b.judgedAt - a.judgedAt + half) - half : b.judgedAt - a.judgedAt) + pins;
    const gap = (half ? path.wrap(b.car.distance - a.car.distance + half) - half : b.car.distance - a.car.distance) + pins;
    const fastest = Math.max(a.judgedSpeed, b.judgedSpeed, a.car.speed, b.car.speed);
    return ranInto(a.car.spec, b.car.spec, was, gap, fastest, dt, this.contact);
  }

  private readBody(c: FleetCar, out: CarBody): void {
    const p = c.mesh.position;
    out.x = p.x;
    out.y = p.y;
    out.z = p.z;
    this.forward.set(0, 0, -1).applyQuaternion(c.mesh.quaternion);
    out.yaw = Math.atan2(-this.forward.x, -this.forward.z);
    out.spec = c.car.spec;
    if (c.place === 'slot') {
      out.vx = c.heading.x * c.car.speed;
      out.vz = c.heading.z * c.car.speed;
      const { yaw, bank } = c.car.path.at(c.car.distance, this.point);
      const lean = bank === 0 ? 0 : Math.tan(bank);
      out.slopeX = lean * Math.cos(yaw);
      out.slopeZ = -lean * Math.sin(yaw);
    } else {
      const v = c.entity.getVectorView(PhysicsBody, '_linearVelocity');
      out.vx = v[0];
      out.vz = v[2];
      out.slopeX = out.slopeZ = 0;
    }
  }

  private knock(c: FleetCar, k: Knock, again: boolean): void {
    if (c.place !== 'slot') return;
    if (this.ownership.owns(c.id)) {
      this.takeKnock(c, k.along, k.kick, k.back, k.off);
    } else if (netLink.connected && !again) {
      netLink.sendEvent({ t: 'car-knock', id: c.id, along: k.along, kick: k.kick, back: k.back, off: k.off } as { t: string });
    }
  }

  private takeKnock(c: FleetCar, along: number, kick: number, back: number, off: boolean): void {
    c.car.knock(along, kick, back);
    if (off) this.comeOff(c);
  }

  private onKnock(e: Record<string, unknown>): void {
    if (e.at !== undefined) {
      const at = e.at as number[];
      this.bumped(at[0], at[1], at[2], Number(e.strength), false);
      return;
    }
    const c = this.cars[Number(e.id)];
    if (!c || netLink.isHost || !this.ownership.owns(c.id) || c.place !== 'slot') return;
    this.takeKnock(c, Number(e.along) || 0, Number(e.kick) || 0, Number(e.back) || 0, e.off === true);
  }

  private bumped(x: number, y: number, z: number, strength: number, tell: boolean): void {
    bump.count++;
    bump.at.set(x, y, z);
    bump.strength = strength;
    if (tell && netLink.connected) netLink.sendEvent({ t: 'car-knock', at: [x, y, z], strength } as { t: string });
  }

  // --- The network ----------------------------------------------------------

  private onClaim(id: number, epoch: number): void {
    const c = this.cars[id];
    if (!c) return;
    if (this.ownership.onClaim(id, epoch, c.heldBy !== null) === Change.Lost) this.lose(c);
  }

  private onOwn(id: number, owner: number, epoch: number): void {
    const c = this.cars[id];
    if (c && this.ownership.onOwn(id, owner, epoch) === Change.Lost) this.lose(c);
  }

  /** The other page runs it now. */
  private lose(c: FleetCar): void {
    this.freeHand(c);
    this.follow(c, true);
    c.buffer.clear();
  }

  private sendCars(now: number, dt: number): void {
    this.sendIn -= dt;
    const due = this.sendIn <= 0;
    if (due) this.sendIn = Math.max(-1 / SEND_HZ, this.sendIn + 1 / SEND_HZ);
    for (const c of this.cars) {
      if (!c.active || !this.ownership.owns(c.id)) continue;
      const moving = c.place !== 'slot' || c.car.speed > 0 || c.throttle > 0;
      if (!(due && moving) && now - c.sentAt < KEEPALIVE_MS) continue;
      c.sentAt = now;
      const s = this.outgoing;
      s.id = c.id;
      s.epoch = this.ownership.objects[c.id].epoch;
      s.place = c.place === 'slot' ? CarPlaceCode.Slot : c.place === 'held' ? CarPlaceCode.Held : CarPlaceCode.Loose;
      s.change = c.car.change;
      s.magnet = MAGNET_CODES.indexOf(c.car.magnet);
      s.timeMs = now;
      s.crashes = c.crashes;
      s.course = course.stamp;
      if (c.place === 'slot') {
        s.path = c.car.path.id;
        s.distance = c.car.distance;
        s.speed = c.car.speed;
        s.angle = c.car.angle;
        s.turning = c.car.turning;
        s.throttle = c.throttle;
      } else {
        s.path = c.off.lane;
        s.distance = c.off.distance;
        const { position: p, quaternion: q } = c.mesh;
        s.pose.px = p.x;
        s.pose.py = p.y;
        s.pose.pz = p.z;
        s.pose.qx = q.x;
        s.pose.qy = q.y;
        s.pose.qz = q.z;
        s.pose.qw = q.w;
      }
      netLink.send(this.sendBuffer, encodeCar(this.sendBuffer, s));
    }
  }

  private onPacket(view: DataView): void {
    const s = this.incoming;
    if (!decodeCar(view, s) || building.on || !netLink.clockSynced || s.course !== course.stamp) return;
    const c = this.cars[s.id];
    if (!c || this.ownership.acceptState(s.id, s.epoch, s.place === CarPlaceCode.Held) === Accept.Drop) return;
    const now = performance.now();
    const sentAt = netLink.toLocal(s.timeMs);
    // Packets may overtake one another; a much older clock means it was reset.
    if (sentAt < c.heardAt && sentAt > c.heardAt - 1000) return;
    c.heardAt = sentAt;
    if (!c.active) this.setActive(c.id, true);
    c.car.magnet = MAGNET_CODES[s.magnet] ?? 'standard';
    const track = course.track;
    const was = c.place;
    this.was.copy(c.mesh.position);
    if (s.place === CarPlaceCode.Slot) {
      const path = track.paths[s.path];
      if (!path || !(s.distance >= 0 && s.distance <= path.length + 0.01)) return;
      const { car } = c;
      car.path = path;
      car.distance = Math.min(s.distance, path.length);
      car.speed = s.speed;
      car.angle = s.angle;
      car.turning = s.turning;
      car.change = s.change;
      c.throttle = s.throttle;
      c.place = 'slot';
      c.buffer.clear();
      this.runOn(c, Math.max(0, Math.min(MOST_AHEAD, (now - sentAt) / 1000)));
      this.drawInSlot(c);
      // Drawn on from where it was, sliding to where it is.
      c.blend.copy(this.was).sub(c.mesh.position);
      if (c.blend.lengthSq() > 0.25) c.blend.set(0, 0, 0);
    } else {
      c.off.lane = s.path & 1;
      c.off.distance = s.distance;
      c.offProgress = track.lanes[c.off.lane].progress(s.distance);
      c.place = s.place === CarPlaceCode.Held ? 'held' : 'loose';
      c.buffer.push(sentAt, s.pose, s.place === CarPlaceCode.Held ? 1 : 0);
      c.throttle = 0;
      if (was === 'slot') c.blend.copy(this.was).sub(this.tmpPose(c, now));
    }
    if (c.crashesHeard >= 0 && s.crashes !== c.crashesHeard) {
      c.car.launch(c.launch);
      c.crashes++;
    }
    c.crashesHeard = s.crashes;
  }

  /** Where the opponent's buffered pose is now, for the first blend. */
  private tmpPose(c: FleetCar, now: number): Vector3 {
    c.buffer.sample(this.remoteTime(now), this.sample);
    return this.roof.set(this.sample.px, this.sample.py, this.sample.pz);
  }

  private remoteTime(now: number): number {
    return netLink.haveRemote ? netLink.remoteAtMs : now - 100;
  }

  /** Run the opponent's car on by `dt` with the throttle last heard. If the sums say it crashes, wait to be told. */
  private runOn(c: FleetCar, dt: number): void {
    const { car } = c;
    if (dt <= 0 || (raceInfo.held && car.speed === 0)) return;
    if (!car.update(dt, c.throttle)) {
      car.speed *= 0.5;
      car.turning = 0;
      car.angle *= 0.8;
    }
  }

  private drawRemote(c: FleetCar, now: number, dt: number): void {
    if (c.place === 'slot') {
      if (now - c.heardAt < 600) this.runOn(c, dt);
      this.drawInSlot(c);
    } else if (c.buffer.sample(this.remoteTime(now), this.sample) >= 0) {
      const s = this.sample;
      c.mesh.position.set(s.px, s.py, s.pz);
      c.mesh.quaternion.set(s.qx, s.qy, s.qz, s.qw);
    }
    c.blend.multiplyScalar(Math.exp(-dt / CORRECT_TIME));
    c.mesh.position.add(c.blend);
    c.pickup.add(c.blend);
  }

  // --- What the player feels and sees ---------------------------------------

  /** The throttle hand feels the trigger's crunch, and the tail slide, more strongly nearer the limit. */
  private feel(c: FleetCar, dt: number): void {
    const side = settings.throttleHand;
    const slide = Math.abs(c.car.slide);
    const sliding = c.active && c.place === 'slot' && slide >= FEEL_FROM && c.car.speed >= 0.4;
    const rumble = sliding ? 0.15 + 0.75 * Math.min(1, (slide - FEEL_FROM) / (SPIN_OFF - FEEL_FROM)) : 0;
    const pull = holdsThrottle(side) && !anyPanelShown() ? this.pull : -1;
    const { throttleFeel } = this;
    if (throttleFeel.update(pull, settings.crunch, rumble, dt)) {
      buzz(this.input.xr.gamepads[side]?.gamepad, side, throttleFeel.strength, throttleFeel.ms);
    }
  }

  private drawHelpers(c: FleetCar, time: number): void {
    const { mesh, shadow, ring } = c;
    const p = mesh.position;
    // The shadow lies under the car on whatever is below it, and fades as the car is lifted.
    const ground = c.place === 'slot' ? c.pickup.y - 0.001 : this.groundUnder(p.x, p.y, p.z);
    const half = c.car.spec.size.height / 2;
    const height = p.y - half - ground;
    const onTable = Math.abs(p.x - TABLE.x) < TABLE.width / 2 && Math.abs(p.z - TABLE.z) < TABLE.depth / 2;
    shadow.visible = onTable && height > -0.03 && height < 0.25;
    if (shadow.visible) {
      this.forward.set(0, 0, -1).applyQuaternion(mesh.quaternion);
      const yaw = Math.atan2(-this.forward.x, -this.forward.z);
      if (c.place === 'slot') {
        shadow.quaternion.copy(mesh.quaternion);
        // Down through the car's own floor to the road, a hair above it.
        this.roof.set(0, 0.0012 - half, 0).applyQuaternion(mesh.quaternion);
        shadow.position.copy(p).add(this.roof);
      } else {
        shadow.quaternion.setFromEuler(this.euler.set(0, yaw, 0));
        shadow.position.set(p.x, ground + 0.0012, p.z);
      }
      (shadow.material as MeshBasicMaterial).opacity = Math.max(0, 1 - Math.max(0, height) * 4);
    }
    ring.visible = c.place !== 'slot';
    if (ring.visible) {
      const at = course.track.lanes[c.off.lane].at(c.off.distance, this.point);
      ring.position.set(at.x, TRACK_TOP + at.y + 0.002, at.z);
      ring.quaternion.setFromEuler(this.euler.set(at.pitch, at.yaw, at.bank));
      const breathe = 1 + 0.06 * Math.sin(time * 4);
      ring.scale.set(breathe, 1, breathe);
    }
  }

  /** The height of the road or the table top under (x, z), below `y`. */
  private groundUnder(x: number, y: number, z: number): number {
    const track = course.track;
    let ground: number = TABLE.height;
    for (let i = 0; i < track.centre.segments.length; i++) {
      const s = track.centre.segments[i];
      // (Not a number, so never higher, where it isn't on this stretch of road.)
      const top = TRACK_TOP + track.surfaceAt(s, x, z);
      if (top > ground && top < y + 0.005) ground = top;
    }
    return ground;
  }

  /** The ghost of whichever held car is over a slot. */
  private drawGhost(): void {
    this.ghost.visible = false;
    for (const c of this.cars) {
      if (!c.heldBy || c.spot.lane < 0) continue;
      const p = course.track.lanes[c.spot.lane].at(c.spot.distance, this.point);
      const { pin } = c.car.spec.size;
      this.ghost.visible = true;
      this.ghost.position.set(p.x + Math.sin(p.yaw) * pin, TRACK_TOP + p.y, p.z + Math.cos(p.yaw) * pin);
      this.ghost.quaternion.setFromEuler(this.euler.set(p.pitch, p.yaw, p.bank));
    }
  }

  /** An arrow over the car, pointing to the lane it will change to. */
  private drawArrow(c: FleetCar, time: number): void {
    const { car } = c;
    this.arrow.visible = c.active && c.place === 'slot' && car.change && car.path.id < 2;
    if (!this.arrow.visible) return;
    this.arrow.position.copy(c.mesh.position);
    this.arrow.position.y += 0.05 + 0.004 * Math.sin(time * 8);
    // Which side the other lane is on here (a lane swap changes it).
    const to = course.track.lanes[1 - car.path.id].at(course.track.lanes[1 - car.path.id].distanceAt(car.progress), this.point);
    const left = -Math.cos(to.yaw) * (to.x - c.pickup.x) + Math.sin(to.yaw) * (to.z - c.pickup.z) > 0;
    this.arrow.quaternion.setFromEuler(this.euler.set(0, to.yaw + (left ? Math.PI / 2 : -Math.PI / 2), 0));
  }

  /** A one-off buzz, which the throttle's own feel doesn't cut short. */
  private pulse(side: Side, intensity: number, ms: number): void {
    if (side === settings.throttleHand) this.throttleFeel.yieldTo(ms);
    buzz(this.input.xr.gamepads[side]?.gamepad, side, intensity, ms);
  }
}
