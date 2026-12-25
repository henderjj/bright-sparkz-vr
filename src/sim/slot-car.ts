import { createTrackPoint, type Lane, type TrackPoint } from './track.js';

/**
 * A slot car while it is in the slot, engine-free (docs/driving.md).
 *
 * It is not a free rigid body: the guide pin at the front moves along the
 * lane, and the body swings about the pin as the rear tyres grip or slide.
 * Four numbers say everything: distance along the lane, speed, the body's
 * angle to the lane and how fast the body is turning.
 *
 * Lateral signs follow the track: positive curvature and positive angles turn
 * left, and `slide` is positive when the tail swings out to the right.
 */

const GRAVITY = 9.81;

/** The body, m: overall size, and what lies behind the guide pin. */
export const CAR = {
  length: 0.156,
  width: 0.062,
  height: 0.034,
  /** The guide pin ahead of the body's middle. */
  pin: 0.062,
  /** The rear axle behind the pin. */
  axle: 0.1,
  /** The centre of gravity behind the pin. */
  gravity: 0.07,
} as const;

export interface CarSpec {
  name: string;
  /** kg */
  mass: number;
  /** Tyre grip. */
  grip: number;
  /** The motor's pull from rest, N. */
  pull: number;
  /** m/s, where the motor's pull fades to nothing. */
  topSpeed: number;
}

export const HYPERCAR: CarSpec = { name: 'Hypercar', mass: 0.09, grip: 0.9, pull: 0.95, topSpeed: 5 };

/** The magnet clipped under the car. Downforce in kg of extra weight, as slot racers measure it. */
export const MAGNETS = {
  none: { label: 'None', force: 0, hold: 1, gone: 2 },
  standard: { label: 'Standard', force: 0.04, hold: 0.12, gone: 0.32 },
  strong: { label: 'Strong', force: 0.05, hold: 0.1, gone: 0.24 },
} as const;
export type MagnetKind = keyof typeof MAGNETS;

/** The physics runs at least this often, steps a second. */
const STEP_HZ = 240;
/** Tail slide at which the car comes off, radians. */
export const SPIN_OFF = Math.PI / 4;
/** The sideways push on the guide pin that lifts it out of the slot, m/s² (force per kg of car). */
export const PIN_LIMIT = 20;
/** Slip angle at which the rear tyres give all the grip they have, radians. */
const FULL_GRIP_SLIP = 0.09;
/** How hard the body resists turning: its radius of gyration, m. */
const GYRATION = 0.07;
/** Soft tyres bite harder the further they slide: this much more grip by the time the car comes off. It is what makes a slide catchable. */
const SLIDE_BITE = 0.35;
/** Rolling drag, m/s², and drag that grows with speed, 1/m. */
const ROLLING = 0.3;
const AIR = 0.015;
/** Extra rolling drag from the magnet's pull. */
const MAGNET_DRAG = 0.06;
/** Slip is judged as if at least this fast, so a crawling car is steady, m/s. */
const SLIP_SPEED = 0.8;

/** The fastest a car holds a flat bend of `radius` m before its tail starts to slide, m/s. */
export function cornerSpeed(radius: number, spec: CarSpec, magnet: MagnetKind): number {
  return Math.sqrt(radius * GRAVITY * spec.grip * (1 + MAGNETS[magnet].force / spec.mass));
}

/** How a car left the slot: where its middle was, which way it faced, and how it was moving. */
export interface Launch {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  /** Turning, radians/s (positive left). */
  spin: number;
}

export class SlotCar {
  /** Where the guide pin is along the lane, m (0 to its length). */
  distance = 0;
  /** m/s */
  speed = 0;
  /** The body's angle to the lane at the pin, radians. */
  angle = 0;
  /** How fast the body turns over the ground, radians/s. */
  turning = 0;
  /** How far the rear tyres are sliding sideways, radians: the tail's slide. */
  slide = 0;
  /** How much of its grip the car needs to follow the lane, 1 at the limit. */
  load = 0;
  /** The motor's current, 0 to 1: how hard it pulls away. */
  current = 0;
  magnet: MagnetKind = 'standard';
  private point: TrackPoint = createTrackPoint();

  constructor(
    public lane: Lane,
    public spec: CarSpec = HYPERCAR,
  ) {}

  /** Put the car in `lane` with its pin at `distance`, at a standstill. */
  place(lane: Lane, distance: number): void {
    this.lane = lane;
    this.distance = lane.wrap(distance);
    this.speed = 0;
    // At rest the rear follows the pin round a bend.
    this.angle = -Math.asin(CAR.axle * lane.at(this.distance, this.point).curvature);
    this.turning = 0;
    this.slide = 0;
    this.load = 0;
    this.current = 0;
  }

  /** Drive for `dt` seconds at `throttle` (0 to 1). Returns false once the car has left the slot. */
  update(dt: number, throttle: number): boolean {
    const steps = Math.max(1, Math.ceil(dt * STEP_HZ - 1e-6));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      if (!this.step(h, throttle)) return false;
    }
    return true;
  }

  private step(dt: number, throttle: number): boolean {
    const spec = this.spec;
    const magnet = MAGNETS[this.magnet];
    const curvature = this.lane.at(this.distance, this.point).curvature;
    const v = this.speed;
    const sin = Math.sin(this.angle);
    const cos = Math.cos(this.angle);

    // How far sideways the rear tyres are going, against forwards.
    const slide = Math.atan2(v * sin + CAR.axle * this.turning, Math.max(v * cos, SLIP_SPEED));
    const slip = Math.abs(slide);

    // The magnet holds until the tail swings away from the rails, then lets go.
    const fade = Math.min(1, Math.max(0, (slip - magnet.hold) / (magnet.gone - magnet.hold)));
    const magnetPull = (GRAVITY * magnet.force * (1 - fade)) / spec.mass;
    const grip = spec.grip * (GRAVITY + magnetPull);

    // The motor pulls hardest from rest and brakes harder the faster it is turned, sharing the grip with cornering.
    this.current = throttle - v / spec.topSpeed;
    const wanted = (spec.pull / spec.mass) * this.current;
    const drive = Math.max(-0.95 * grip, Math.min(0.95 * grip, wanted));
    const sideGrip = Math.sqrt(grip * grip - drive * drive);
    const bite = 1 + SLIDE_BITE * Math.max(0, (slip - FULL_GRIP_SLIP) / (SPIN_OFF - FULL_GRIP_SLIP));
    const hold = sideGrip * bite * Math.max(-1, Math.min(1, slide / FULL_GRIP_SLIP));

    // Along the lane: the motor, less drag and the scrub of a sliding tail.
    const drag = ROLLING + AIR * v * v + MAGNET_DRAG * magnetPull;
    const scrub = Math.abs(hold * sin);
    let acceleration = drive * cos - scrub;
    if (v > 0 || acceleration > drag) acceleration -= drag;
    else acceleration = 0;
    const next = Math.max(0, v + acceleration * dt);
    const real = (next - v) / dt;

    // About the pin: cornering throws the tail out, the rear tyres hold it.
    const cornering = v * v * curvature;
    const swing = cornering * cos - real * sin;
    this.turning += ((swing - hold) * CAR.gravity * dt) / (CAR.gravity * CAR.gravity + GYRATION * GYRATION);
    this.angle += (this.turning - v * curvature) * dt;
    this.speed = next;
    this.distance = this.lane.wrap(this.distance + next * dt);
    this.slide = slide;
    this.load = Math.abs(cornering) / grip;

    // What the rear tyres don't hold, the pin must.
    const pin = Math.abs(cornering - (hold * CAR.gravity) / CAR.axle);
    return slip < SPIN_OFF && pin < PIN_LIMIT;
  }

  /** The middle of the body on the ground and the way it faces, into `out` (its curvature is the lane's). */
  body(out: TrackPoint): TrackPoint {
    this.lane.at(this.distance, out);
    out.yaw += this.angle;
    out.x += Math.sin(out.yaw) * CAR.pin;
    out.z += Math.cos(out.yaw) * CAR.pin;
    return out;
  }

  /** How the car is moving as it leaves the slot. */
  launch(out: Launch): Launch {
    const p = this.lane.at(this.distance, this.point);
    out.yaw = p.yaw + this.angle;
    // The middle swings about the pin: behind it is (sin yaw, cos yaw).
    const bx = Math.sin(out.yaw) * CAR.pin;
    const bz = Math.cos(out.yaw) * CAR.pin;
    out.x = p.x + bx;
    out.z = p.z + bz;
    out.vx = -Math.sin(p.yaw) * this.speed + this.turning * bz;
    out.vz = -Math.cos(p.yaw) * this.speed - this.turning * bx;
    out.spin = this.turning;
    return out;
  }
}

/** The least trigger pull that counts, so a resting finger doesn't drive the car. */
const TRIGGER_DEAD_ZONE = 0.04;

/** The throttle for a trigger pulled `value` (0 to 1). */
export function throttleFromTrigger(value: number): number {
  return Math.max(0, Math.min(1, (value - TRIGGER_DEAD_ZONE) / (0.97 - TRIGGER_DEAD_ZONE)));
}
