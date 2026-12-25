import {
  createSystem,
  type Entity,
  Grabbed,
  InputComponent,
  Mesh,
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
import { CREW_COLORS } from '../scene-assets/avatar.scene-asset.js';
import { OVAL } from '../scene-assets/race-room.scene-asset.js';
import {
  createCarShadow,
  createCrashRing,
  createGhostCar,
  createHypercar,
  hypercarGeometry,
} from '../scene-assets/slot-car.scene-asset.js';
import { settings } from '../settings.js';
import { frameDelta } from '../sim/frame-clock.js';
import { LIP, TABLE } from '../sim/play-area.js';
import { type SlotSpot, slotUnder } from '../sim/put-back.js';
import { ReleaseVelocityTracker } from '../sim/release-velocity.js';
import { CAR, type Launch, SlotCar, SPIN_OFF, throttleFromTrigger } from '../sim/slot-car.js';
import { createTrackPoint, GANTRY_AT, TRACK_THICKNESS } from '../sim/track.js';
import { grip, handUse } from './grip-system.js';
import { buzz } from './haptics.js';
import { crewLook } from './net-system.js';
import { anyPanelShown } from './panel-ui.js';

const SIDES = ['left', 'right'] as const;
type Side = (typeof SIDES)[number];

/** In the slot and driven, in a hand, or loose on the table (or floor) as a physics body. */
export type CarPlace = 'slot' | 'held' | 'loose';

/** How near the car a hand must be to pick it up, m. */
const GRAB_REACH = 0.12;
/** A car this far below the table top has gone over the lip... */
const OVER_LIP = 0.3;
/** ...and comes back to the table's nearest edge after this long, s. */
const FLOOR_SECONDS = 2;
/** How far in from the table's edge it is put, m. */
const EDGE_INSET = LIP.thickness + 0.1;
/** The setting that returns cars by itself waits this long, s. */
const AUTO_RETURN_SECONDS = 5;
/** The track's surface, m. */
const TRACK_TOP = TABLE.height + TRACK_THICKNESS;
/** The nose of a car on the grid stops this far behind the start line, m. */
const GRID_GAP = 0.03;
/** The throttle hand feels the slide from here, radians (about 5 degrees), in pulses this often, s. */
const FEEL_FROM = 0.09;
const FEEL_EVERY = 0.05;

let active: SlotCarSystem | null = null;

/** Put the car back on the grid at a standstill (the menu's Restart). */
export function restartCar(): void {
  active?.toGrid();
}
/** Put a car that is off the track back at its ring (Practice). */
export function putCarBack(): void {
  active?.toRing();
}
/** Send the car off the track where it is (Practice). */
export function knockCarOff(): void {
  active?.knockOff();
}

/** What the sparks (SparkSystem) need to know about the car each frame. */
export interface CarView {
  readonly car: SlotCar;
  place: CarPlace;
  /** Goes up by one each time a car leaves the slot at speed. */
  crashes: number;
  /** Where its pickups touch the rails, and how it was moving as it last came off. */
  pickup: Vector3;
  /** Which way the slot runs there. */
  heading: Vector3;
  launch: Launch;
}

/**
 * Driving a slot car (docs/driving.md): the trigger is the throttle, the
 * physics in src/sim/slot-car.ts keeps the car in its slot, and when it comes
 * off it becomes an ordinary physics body that slides and tumbles, to be
 * picked up and held over the slot near its ring until a ghost car shows
 * where it will drop in.
 *
 * While the car is in the slot or in a hand it carries IWSDK's Grabbed tag, so
 * its physics body follows the drawn car instead of driving it (as
 * ThrowablesSystem does for held blocks); coming off takes the tag away.
 *
 * Each player's page runs its own car. The crewmate doesn't see it yet:
 * networked cars are build step 2 (docs/progress.md).
 */
export class SlotCarSystem extends createSystem({}) {
  private car = new SlotCar(OVAL.lanes[0]);
  readonly view: CarView = {
    car: this.car,
    place: 'slot',
    crashes: 0,
    pickup: new Vector3(),
    heading: new Vector3(),
    launch: { x: 0, z: 0, yaw: 0, vx: 0, vz: 0, spin: 0 },
  };
  private entity!: Entity;
  private mesh!: Mesh;
  private ghost!: Mesh;
  private ring!: Mesh;
  private shadow!: Mesh;
  private physics: PhysicsSystem | undefined;
  private paint = -1;
  private lane = 0;
  /** Where the car came off: a lane and a distance along it. */
  private off: SlotSpot = { lane: 0, distance: 0 };
  private spot: SlotSpot = { lane: -1, distance: 0 };
  private point = createTrackPoint();
  private heldBy: Side | null = null;
  private holdPos = new Vector3();
  private holdQuat = new Quaternion();
  private handPos = new Vector3();
  private handQuat = new Quaternion();
  private inverse = new Quaternion();
  private forward = new Vector3();
  private roof = new Vector3();
  private tracker = new ReleaseVelocityTracker();
  private velocity: [number, number, number] = [0, 0, 0];
  private throttle = 0;
  /** The trigger that pressed a menu button must be let go before it drives. */
  private armed = false;
  private key = false;
  /** Tests drive with this instead of the trigger. */
  private scripted: number | null = null;
  private feelIn = 0;
  private looseFor = 0;
  private floorFor = 0;

  init(): void {
    active = this;
    if (!Grabbed.bitmask) {
      this.world.registerComponent(Grabbed);
    }
    this.physics = this.world.getSystem(PhysicsSystem);
    this.paint = crewLook.color;
    this.mesh = createHypercar(this.paintColor());
    this.entity = this.world.createTransformEntity(this.mesh);
    this.entity.addComponent(PhysicsBody, { state: PhysicsState.Dynamic, linearDamping: 0.1, angularDamping: 0.6 });
    this.entity.addComponent(PhysicsShape, {
      shape: PhysicsShapeType.Box,
      dimensions: [CAR.width, CAR.height, CAR.length],
      // 90 g.
      density: this.car.spec.mass / (CAR.width * CAR.height * CAR.length),
      friction: 0.35,
      restitution: 0.25,
    });
    // The body's origin is its middle; the model's is on the track's surface.
    this.mesh.geometry.translate(0, -CAR.height / 2, 0);
    this.ghost = createGhostCar();
    this.ring = createCrashRing();
    this.shadow = createCarShadow();
    for (const extra of [this.ghost, this.ring, this.shadow]) this.world.createTransformEntity(extra);
    (this.ring.material as MeshBasicMaterial).color.setHex(this.paintColor());
    this.toGrid();

    const typing = (event: KeyboardEvent) => (event.target as Element | null)?.closest?.('input, textarea, select') != null;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'ArrowUp' || (event.type === 'keydown' && typing(event))) return;
      this.key = event.type === 'keydown';
      event.preventDefault();
    };
    const onPutBack = (event: KeyboardEvent) => {
      if (event.code === 'Backspace' && !event.repeat && !typing(event)) this.toRing();
    };
    const letGo = () => {
      this.key = false;
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('keydown', onPutBack);
    window.addEventListener('blur', letGo);
    this.cleanupFuncs.push(() => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('keydown', onPutBack);
      window.removeEventListener('blur', letGo);
      if (active === this) active = null;
    });

    const self = this;
    (window as unknown as { __car: unknown }).__car = {
      get place() {
        return self.view.place;
      },
      get throttle() {
        return self.throttle;
      },
      get crashes() {
        return self.view.crashes;
      },
      /** The slot the held car would drop into, or null. */
      get spot() {
        return self.spot.lane < 0 ? null : { ...self.spot };
      },
      off: this.off,
      state: () => ({
        lane: this.lane,
        distance: this.car.distance,
        speed: this.car.speed,
        slide: this.car.slide,
        load: this.car.load,
        magnet: this.car.magnet,
        lap: this.car.lane.length,
      }),
      position: () => this.mesh.position.toArray(),
      /** Where a car stands in the slot at `distance` on `lane`: its middle and heading. */
      slotAt: (lane: number, distance: number) => {
        const p = OVAL.lanes[lane].at(distance, createTrackPoint());
        return {
          pin: [p.x, TRACK_TOP, p.z],
          middle: [p.x + Math.sin(p.yaw) * CAR.pin, TRACK_TOP + CAR.height / 2, p.z + Math.cos(p.yaw) * CAR.pin],
          yaw: p.yaw,
        };
      },
      shown: () => ({ ring: this.ring.visible, ghost: this.ghost.visible }),
      /** Drive at a set throttle (null: back to the trigger). */
      drive: (throttle: number | null) => {
        this.scripted = throttle;
      },
      restart: restartCar,
      putBack: putCarBack,
      knockOff: knockCarOff,
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const dt = Math.min(delta, 0.25);
    if (crewLook.color !== this.paint) this.repaint();
    this.car.magnet = settings.magnet;
    this.readThrottle();
    this.grabOrLetGo();

    const view = this.view;
    if (view.place === 'slot') {
      if (this.car.update(dt, this.throttle)) this.drawInSlot();
      else this.comeOff();
    } else if (view.place === 'held') {
      this.carry();
    } else {
      this.watchLoose(dt);
    }
    if (view.place !== 'loose') this.physics?.setBodyTransform(this.entity, this.mesh);
    this.feel(dt);
    this.drawHelpers(time);
  }

  /** Back to the grid, just behind the start line, at a standstill. */
  toGrid(): void {
    this.intoSlot(0, GANTRY_AT - (CAR.length / 2 - CAR.pin) - GRID_GAP);
  }

  /** A car that is off goes back where it came off. */
  toRing(): void {
    if (this.view.place !== 'slot') this.intoSlot(this.off.lane, this.off.distance);
  }

  knockOff(): void {
    if (this.view.place !== 'slot') return;
    this.car.speed = Math.max(this.car.speed, 2.2);
    this.comeOff();
  }

  private paintColor(): number {
    return CREW_COLORS[this.paint % CREW_COLORS.length] ?? CREW_COLORS[0];
  }

  private repaint(): void {
    this.paint = crewLook.color;
    this.mesh.geometry.dispose();
    this.mesh.geometry = hypercarGeometry(this.paintColor()).translate(0, -CAR.height / 2, 0);
    (this.ring.material as MeshBasicMaterial).color.setHex(this.paintColor());
  }

  private readThrottle(): void {
    if (this.scripted !== null) {
      this.throttle = this.scripted;
      return;
    }
    const pull = throttleFromTrigger(this.input.xr.gamepads[settings.throttleHand]?.getButtonValue(InputComponent.Trigger) ?? 0);
    if (anyPanelShown()) this.armed = false;
    else if (pull === 0) this.armed = true;
    this.throttle = Math.max(this.armed ? pull : 0, this.key ? 1 : 0);
  }

  /** The hand's grip pose in the room, into handPos and handQuat. */
  private readHand(side: Side): boolean {
    if (!this.input.xr.getPrimaryInputSource(side)) return false;
    const space = this.player.gripSpaces[side];
    space.getWorldPosition(this.handPos);
    space.getWorldQuaternion(this.handQuat);
    return true;
  }

  private grabOrLetGo(): void {
    const side = this.heldBy;
    if (side) {
      if (!grip[side].pressed) this.letGo(side);
      // The other hand can still take the car out of this one below.
    }
    for (const hand of SIDES) {
      if (hand === this.heldBy || !grip[hand].down || handUse[hand] || !this.readHand(hand)) continue;
      if (this.handPos.distanceTo(this.mesh.position) > GRAB_REACH) continue;
      this.pickUp(hand);
      break;
    }
  }

  private pickUp(side: Side): void {
    if (this.view.place === 'slot') {
      // Lifted out: it goes back here or a little behind, as after a crash.
      this.off.lane = this.lane;
      this.off.distance = this.car.distance;
    }
    if (this.heldBy && handUse[this.heldBy] === 'car') handUse[this.heldBy] = null;
    this.view.place = 'held';
    this.heldBy = side;
    handUse[side] = 'car';
    this.follow(true);
    this.inverse.copy(this.handQuat).invert();
    this.holdPos.copy(this.mesh.position).sub(this.handPos).applyQuaternion(this.inverse);
    this.holdQuat.copy(this.inverse).multiply(this.mesh.quaternion);
    this.tracker.reset();
    this.pulse(side, 0.4, 30);
  }

  /** The car follows the hand, and a ghost shows the slot it would drop into. */
  private carry(): void {
    const side = this.heldBy;
    if (!side || !this.readHand(side)) return;
    const p = this.mesh.position;
    p.copy(this.holdPos).applyQuaternion(this.handQuat).add(this.handPos);
    this.mesh.quaternion.copy(this.handQuat).multiply(this.holdQuat);
    this.tracker.push(performance.now(), p.x, p.y, p.z);
    this.forward.set(0, 0, -1).applyQuaternion(this.mesh.quaternion);
    this.roof.set(0, 1, 0).applyQuaternion(this.mesh.quaternion);
    const had = this.spot.lane >= 0;
    const has = slotUnder(OVAL, p.x, p.y, p.z, this.forward.x, this.forward.z, this.roof.y, this.off.lane, this.off.distance, this.spot);
    if (has && !had) this.pulse(side, 0.3, 20);
  }

  /** Over a slot it clicks in; anywhere else it falls as the hand threw it. */
  private letGo(side: Side): void {
    if (handUse[side] === 'car') handUse[side] = null;
    this.heldBy = null;
    if (this.spot.lane >= 0) {
      this.intoSlot(this.spot.lane, this.spot.distance);
      this.pulse(side, 0.8, 40);
      return;
    }
    this.tracker.velocity(this.velocity);
    this.setLoose(this.velocity[0], this.velocity[1], this.velocity[2], 0, 0, 0);
  }

  private intoSlot(lane: number, distance: number): void {
    if (this.heldBy) {
      if (handUse[this.heldBy] === 'car') handUse[this.heldBy] = null;
      this.heldBy = null;
    }
    this.lane = lane;
    this.car.place(OVAL.lanes[lane], distance);
    this.spot.lane = -1;
    this.view.place = 'slot';
    this.follow(true);
    this.drawInSlot();
    this.physics?.setBodyTransform(this.entity, this.mesh);
  }

  private drawInSlot(): void {
    const p = this.car.body(this.point);
    this.mesh.position.set(p.x, TRACK_TOP + CAR.height / 2, p.z);
    this.mesh.rotation.set(0, p.yaw, 0);
    this.view.pickup.set(p.x - Math.sin(p.yaw) * CAR.pin, TRACK_TOP + 0.001, p.z - Math.cos(p.yaw) * CAR.pin);
    const along = p.yaw - this.car.angle;
    this.view.heading.set(-Math.sin(along), 0, -Math.cos(along));
  }

  /** The car leaves the slot with the speed and spin it had, and tips outwards. */
  private comeOff(): void {
    const l = this.car.launch(this.view.launch);
    this.off.lane = this.lane;
    this.off.distance = this.car.distance;
    this.view.crashes++;
    this.mesh.position.set(l.x, TRACK_TOP + CAR.height / 2 + 0.004, l.z);
    this.mesh.rotation.set(0, l.yaw, 0);
    const speed = Math.sqrt(l.vx * l.vx + l.vz * l.vz);
    // Rolling over the outside wheels: about the way it is going, away from the bend.
    const roll = Math.min(9, speed * 2.5) * (this.car.slide >= 0 ? 1 : -1);
    this.setLoose(l.vx, 0.12 * speed, l.vz, (roll * l.vx) / (speed || 1), l.spin, (roll * l.vz) / (speed || 1));
    console.info(`[Car] off at ${speed.toFixed(1)} m/s, sliding ${((this.car.slide * 180) / Math.PI).toFixed(0)}°`);
    this.pulse(settings.throttleHand, 1, 120);
  }

  /** Hand the car to the physics engine, moving at (x, y, z) m/s and turning at (ax, ay, az) radians/s. */
  private setLoose(x: number, y: number, z: number, ax: number, ay: number, az: number): void {
    this.view.place = 'loose';
    this.spot.lane = -1;
    this.looseFor = 0;
    this.floorFor = 0;
    this.follow(false);
    this.physics?.setBodyTransform(this.entity, this.mesh);
    // A zero vector is ignored by PhysicsManipulation, so a still one is sent as next to nothing.
    this.entity.addComponent(PhysicsManipulation, {
      linearVelocity: [x, y === 0 ? -1e-4 : y, z],
      angularVelocity: [ax, ay === 0 ? 1e-4 : ay, az],
    });
  }

  /** Whether the physics body follows the drawn car (in the slot or a hand) or drives it. */
  private follow(on: boolean): void {
    if (on === this.entity.hasComponent(Grabbed)) return;
    if (on) this.entity.addComponent(Grabbed);
    else this.entity.removeComponent(Grabbed);
  }

  /** A car over the lip comes back to the table; with the setting on, a car left lying goes back by itself. */
  private watchLoose(dt: number): void {
    this.looseFor += dt;
    if (settings.autoReturn && this.looseFor > AUTO_RETURN_SECONDS) {
      this.toRing();
      return;
    }
    const p = this.mesh.position;
    this.floorFor = p.y < TABLE.height - OVER_LIP ? this.floorFor + dt : 0;
    if (this.floorFor < FLOOR_SECONDS) return;
    // The nearest point of the table's edge.
    const halfX = TABLE.width / 2 - EDGE_INSET;
    const halfZ = TABLE.depth / 2 - EDGE_INSET;
    p.x = TABLE.x + Math.max(-halfX, Math.min(halfX, p.x - TABLE.x));
    p.z = TABLE.z + Math.max(-halfZ, Math.min(halfZ, p.z - TABLE.z));
    p.y = TABLE.height + CAR.height / 2 + 0.002;
    // Along the nearer edge.
    const alongX = halfZ - Math.abs(p.z - TABLE.z) < halfX - Math.abs(p.x - TABLE.x);
    this.mesh.rotation.set(0, alongX ? -Math.PI / 2 : 0, 0);
    const waited = this.looseFor;
    this.setLoose(0, 0, 0, 0, 0, 0);
    this.looseFor = waited;
  }

  /** The throttle hand feels the tail slide, more strongly nearer the limit. */
  private feel(dt: number): void {
    this.feelIn -= dt;
    const slide = Math.abs(this.car.slide);
    if (this.view.place !== 'slot' || slide < FEEL_FROM || this.car.speed < 0.4 || this.feelIn > 0) return;
    this.feelIn = FEEL_EVERY;
    const strength = 0.15 + 0.75 * Math.min(1, (slide - FEEL_FROM) / (SPIN_OFF - FEEL_FROM));
    this.pulse(settings.throttleHand, strength, FEEL_EVERY * 1000 + 10);
  }

  private drawHelpers(time: number): void {
    const place = this.view.place;
    const m = this.mesh;
    // The shadow lies under the car on whatever is below it, and fades as the car is lifted.
    const height = m.position.y - CAR.height / 2 - TABLE.height;
    this.shadow.visible = height > -0.02 && height < 0.25;
    if (this.shadow.visible) {
      this.forward.set(0, 0, -1).applyQuaternion(m.quaternion);
      this.shadow.position.set(m.position.x, (place === 'slot' ? TRACK_TOP : TABLE.height) + 0.0008, m.position.z);
      if (place !== 'slot') {
        // Over the track it lies on the track.
        const centre = OVAL.centre;
        const p = centre.at(centre.nearest(m.position.x, m.position.z), this.point);
        const dx = p.x - m.position.x;
        const dz = p.z - m.position.z;
        if (dx * dx + dz * dz < 0.0064) this.shadow.position.y = TRACK_TOP + 0.0008;
      }
      this.shadow.rotation.set(0, Math.atan2(-this.forward.x, -this.forward.z), 0);
      (this.shadow.material as MeshBasicMaterial).opacity = Math.max(0, 1 - Math.max(0, height - TRACK_THICKNESS) * 4);
    }
    const away = place !== 'slot';
    this.ring.visible = away;
    if (away) {
      const p = OVAL.lanes[this.off.lane].at(this.off.distance, this.point);
      this.ring.position.set(p.x, TRACK_TOP + 0.002, p.z);
      const breathe = 1 + 0.06 * Math.sin(time * 4);
      this.ring.scale.set(breathe, 1, breathe);
    }
    const spot = this.spot;
    this.ghost.visible = place === 'held' && spot.lane >= 0;
    if (this.ghost.visible) {
      const p = OVAL.lanes[spot.lane].at(spot.distance, this.point);
      this.ghost.position.set(p.x + Math.sin(p.yaw) * CAR.pin, TRACK_TOP, p.z + Math.cos(p.yaw) * CAR.pin);
      this.ghost.rotation.set(0, p.yaw, 0);
    }
  }

  private pulse(side: Side, intensity: number, ms: number): void {
    buzz(this.input.xr.gamepads[side]?.gamepad, side, intensity, ms);
  }
}
