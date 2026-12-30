import { heldAngle, LEFT, RIGHT } from './barriers.js';
import { racesAtNight } from './car-lamps.js';
import { createTrackPoint, type Path, type Track, type TrackPoint } from './track.js';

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

/** A car's body, m: overall size, and what lies behind the guide pin. */
export interface CarSize {
  length: number;
  width: number;
  height: number;
  /** The guide pin ahead of the body's middle. */
  pin: number;
  /** The rear axle behind the pin. */
  axle: number;
  /** The centre of gravity behind the pin. */
  gravity: number;
}

export interface CarSpec {
  name: string;
  size: CarSize;
  /** kg */
  mass: number;
  /** Tyre grip. */
  grip: number;
  /** The motor's pull from rest, N. */
  pull: number;
  /** m/s, where the motor's pull fades to nothing. */
  topSpeed: number;
  /** Tyres bite harder the further they slide: this much more grip by the time the car comes off. It is what makes a slide catchable. */
  bite: number;
  /** How hard the body resists turning: its radius of gyration, m. */
  gyration: number;
}

/** Modern sports prototypes are about 5.0 by 2.0 m: this at 1:32. */
const PROTOTYPE_SIZE: CarSize = { length: 0.156, width: 0.062, height: 0.034, pin: 0.062, axle: 0.1, gravity: 0.07 };

export const HYPERCAR: CarSpec = {
  name: 'Hypercar',
  size: PROTOTYPE_SIZE,
  mass: 0.09,
  grip: 0.9,
  pull: 0.95,
  topSpeed: 5,
  bite: 0.35,
  gyration: 0.07,
};

/** The cars to choose from, each a true 1:32 (docs/cars-and-magnets.md has the real sizes). */
export const CARS = {
  hypercar: HYPERCAR,
  /** Fast on the straights, slow to change direction. */
  eighties: {
    name: 'Eighties prototype',
    size: PROTOTYPE_SIZE,
    mass: 0.085,
    grip: 0.87,
    pull: 0.98,
    topSpeed: 5.7,
    bite: 0.32,
    gyration: 0.08,
  },
  /** Heavy and steady, with its weight high: past its limit it goes over it all at once. */
  gt: {
    name: 'GT car',
    size: { length: 0.144, width: 0.064, height: 0.04, pin: 0.057, axle: 0.096, gravity: 0.068 },
    mass: 0.095,
    grip: 0.88,
    pull: 1.02,
    topSpeed: 5.1,
    bite: 0.22,
    gyration: 0.07,
  },
  /** Loose and slidy, with four-wheel drive's shove out of a bend. */
  rally: {
    name: 'Rally car',
    size: { length: 0.132, width: 0.0586, height: 0.045, pin: 0.053, axle: 0.093, gravity: 0.062 },
    mass: 0.08,
    grip: 0.74,
    pull: 1.04,
    topSpeed: 4.7,
    bite: 0.95,
    gyration: 0.056,
  },
  /** Light and quick, above all with a magnet, whose pull counts for more on a light car. */
  formula: {
    name: 'Open-wheeler',
    size: { length: 0.166, width: 0.0594, height: 0.031, pin: 0.054, axle: 0.115, gravity: 0.08 },
    mass: 0.07,
    grip: 0.86,
    pull: 0.9,
    topSpeed: 5.3,
    bite: 0.25,
    gyration: 0.07,
  },
  /** Slides early and is easy to catch. */
  sixties: {
    name: 'Sixties coupe',
    size: { length: 0.127, width: 0.0556, height: 0.0322, pin: 0.05, axle: 0.086, gravity: 0.059 },
    mass: 0.075,
    grip: 0.76,
    pull: 0.84,
    topSpeed: 4.8,
    bite: 0.75,
    gyration: 0.053,
  },
  /** Small, light and nervous: quick out of a bend, and quick to let go in one. */
  grandprix: {
    name: 'Sixties grand prix car',
    size: { length: 0.111, width: 0.0484, height: 0.0265, pin: 0.045, axle: 0.081, gravity: 0.056 },
    mass: 0.062,
    grip: 0.79,
    pull: 0.76,
    topSpeed: 4.7,
    bite: 0.6,
    gyration: 0.048,
  },
} as const satisfies Record<string, CarSpec>;
export type CarModel = keyof typeof CARS;
export const CAR_MODELS = Object.keys(CARS) as CarModel[];

/** The two styles of racing. Everyone at the table races the same one, so the cars are a match for size. */
export const STYLES = {
  /** Small sixties cars on plain dark track, as slot racing was in its first years. */
  traditional: ['grandprix', 'sixties'],
  /** Today's bigger cars on track with kerbs. */
  modern: ['hypercar', 'eighties', 'gt', 'rally', 'formula'],
} as const satisfies Record<string, readonly CarModel[]>;
export type RaceStyle = keyof typeof STYLES;
export const RACE_STYLES = Object.keys(STYLES) as RaceStyle[];

/** Each car's nearest match in the other style. */
const OPPOSITE: Record<CarModel, CarModel> = {
  hypercar: 'grandprix',
  eighties: 'sixties',
  gt: 'sixties',
  rally: 'sixties',
  formula: 'grandprix',
  grandprix: 'formula',
  sixties: 'gt',
};

/** What a car without headlamps gives way to at night, in its own style. */
const AT_NIGHT: Partial<Record<CarModel, CarModel>> = { formula: 'hypercar', grandprix: 'sixties' };

/** Whether `model` can be raced in `style`, and by `night` if that is when it is. */
export const isOffered = (model: CarModel, style: RaceStyle, night: boolean): boolean =>
  (STYLES[style] as readonly CarModel[]).includes(model) && (!night || racesAtNight(model));

/** The car a player who chose `model` drives in `style`: that one, its opposite number if it belongs to the other, or one with headlamps at `night`. */
export function carIn(style: RaceStyle, model: CarModel, night = false): CarModel {
  const car = isOffered(model, style, false) ? model : OPPOSITE[model];
  return night ? (AT_NIGHT[car] ?? car) : car;
}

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
/** Rolling drag, m/s², and drag that grows with speed, 1/m. */
const ROLLING = 0.3;
const AIR = 0.015;
/** Extra rolling drag from the magnet's pull. */
const MAGNET_DRAG = 0.06;
/** A tail leaning on a barrier scrubs along it: this much drag, m/s², for each radian the barrier holds it back. */
const SCRAPE = 4;
/** Slip is judged as if at least this fast, so a crawling car is steady, m/s. */
const SLIP_SPEED = 0.8;

/** A car at rest stays put on any hill the track has, m/s² of pull it resists. */
const PARKED = 2;

/** The fastest a car holds a bend of `radius` m, banked `bank` radians, before its tail starts to slide, m/s. */
export function cornerSpeed(radius: number, spec: CarSpec, magnet: MagnetKind, bank = 0): number {
  const sin = Math.sin(bank);
  const cos = Math.cos(bank);
  const mu = spec.grip;
  return Math.sqrt((radius * GRAVITY * (sin + mu * (cos + MAGNETS[magnet].force / spec.mass))) / (cos - mu * sin));
}

/** How a car left the slot: where its middle was, which way it faced, and how it was moving. */
export interface Launch {
  x: number;
  /** Height of the track there above level 0, m. */
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vy: number;
  vz: number;
  /** Turning, radians/s (positive left). */
  spin: number;
  /** Rolling over its outside wheels, radians/s about the way it is going. */
  roll: number;
}

export class SlotCar {
  /** The path its guide pin is on: a lane, or the crossing between two. */
  path: Path;
  /** Where the pin is along it, m (0 to its length). */
  distance = 0;
  /** Cross over at the next lane changer. */
  change = false;
  /** Goes up by one each time it crosses a gap in the rails (lane changers, swaps and crossroads), for the sparks. */
  gaps = 0;
  /** m/s */
  speed = 0;
  /** The body's angle to the lane at the pin, radians, as if no barrier were in its way (see `lies`). */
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
    path: Path,
    public spec: CarSpec = HYPERCAR,
  ) {
    this.path = path;
  }

  get track(): Track {
    return this.path.track;
  }

  /** How far round the lap it is, m along the centre line. */
  get progress(): number {
    return this.path.progress(this.distance);
  }

  /**
   * The angle the body really lies at: no further out than a barrier lets it
   * (docs/barriers.md). The sums carry on with `angle`, so a barrier holds
   * the tail up without making any bend easier: past the limit the pin still
   * lifts out.
   */
  get lies(): number {
    return heldAngle(this.path, this.distance, this.angle, this.spec.size);
  }

  /** Put the car on `path` with its pin at `distance`, at a standstill. */
  place(path: Path, distance: number): void {
    this.path = path;
    this.distance = path.wrap(distance);
    this.change = false;
    this.speed = 0;
    // At rest the rear follows the pin round a bend.
    this.angle = -Math.asin(this.spec.size.axle * path.at(this.distance, this.point).curvature);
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
    const { spec } = this;
    const { size } = spec;
    const magnet = MAGNETS[this.magnet];
    const p = this.path.at(this.distance, this.point);
    const curvature = p.curvature;
    const v = this.speed;
    // On a banked bend part of the cornering presses the car down, and gravity pulls it inwards (positive banks lean left).
    const lean = p.bank === 0 ? 0 : Math.sin(p.bank);
    const level = p.bank === 0 ? 1 : Math.cos(p.bank);
    const press = GRAVITY * level + v * v * curvature * lean;
    const climb = p.pitch === 0 ? 0 : GRAVITY * Math.sin(p.pitch);
    const sin = Math.sin(this.angle);
    const cos = Math.cos(this.angle);

    // How far sideways the rear tyres are going, against forwards.
    const slide = Math.atan2(v * sin + size.axle * this.turning, Math.max(v * cos, SLIP_SPEED));
    const slip = Math.abs(slide);

    // The magnet holds until the tail swings away from the rails, then lets go.
    const fade = Math.min(1, Math.max(0, (slip - magnet.hold) / (magnet.gone - magnet.hold)));
    const magnetPull = (GRAVITY * magnet.force * (1 - fade)) / spec.mass;
    const grip = spec.grip * (press + magnetPull);

    // The motor pulls hardest from rest and brakes harder the faster it is turned, sharing the grip with cornering.
    this.current = throttle - v / spec.topSpeed;
    const wanted = (spec.pull / spec.mass) * this.current;
    const drive = Math.max(-0.95 * grip, Math.min(0.95 * grip, wanted));
    const sideGrip = Math.sqrt(grip * grip - drive * drive);
    const bite = 1 + spec.bite * Math.max(0, (slip - FULL_GRIP_SLIP) / (SPIN_OFF - FULL_GRIP_SLIP));
    const hold = sideGrip * bite * Math.max(-1, Math.min(1, slide / FULL_GRIP_SLIP));

    // Along the lane: the motor, less drag and the scrub of a sliding tail.
    const drag = ROLLING + AIR * v * v + MAGNET_DRAG * magnetPull;
    const scrub = Math.abs(hold * sin);
    let acceleration = drive * cos - scrub - climb;
    if (v > 0) {
      acceleration -= drag;
      // Pressed on a barrier by the slide, not merely steered along it as it follows the pin.
      const pressed = this.track.fenced ? this.angle - this.lies : 0;
      if (pressed * slide > 0) acceleration -= SCRAPE * Math.abs(pressed);
    } else if (drive * cos > drag + Math.max(0, climb) || acceleration > PARKED) acceleration -= drag;
    else acceleration = 0;
    const next = Math.max(0, v + acceleration * dt);
    const real = (next - v) / dt;

    // About the pin: cornering throws the tail out, the rear tyres hold it.
    // (A parked car doesn't lean on its pin: the inward pull comes in with speed.)
    const cornering = v * v * curvature * level - GRAVITY * lean * Math.min(1, v * 2);
    const swing = cornering * cos - real * sin;
    this.turning += ((swing - hold) * size.gravity * dt) / (size.gravity * size.gravity + spec.gyration * spec.gyration);
    this.angle += (this.turning - v * curvature) * dt;
    this.speed = next;
    this.advance(next * dt);
    this.slide = slide;
    this.load = Math.abs(cornering) / grip;

    // What the rear tyres don't hold, the pin must.
    const pin = Math.abs(cornering - (hold * size.gravity) / size.axle);
    return slip < SPIN_OFF && pin < PIN_LIMIT;
  }

  /** A knock from another car (src/sim/contact.ts). */
  knock(along: number, kick: number, back: number): void {
    this.speed = Math.max(0, this.speed + along);
    this.turning += kick;
    // (Short of the start of its path, which a car this close behind another rarely is.)
    this.distance = Math.max(0, this.distance - back);
  }

  /** Move `d` m on, crossing over if asked to where the track allows, and onto the next path at the end of one. */
  private advance(d: number): void {
    const { path, track } = this;
    const from = this.distance;
    let to = from + d;
    if (this.change && path.id < 2) {
      for (let i = 0; i < track.crossings.length; i++) {
        const c = track.crossings[i];
        if (c.from !== path.id || from > c.at || to <= c.at) continue;
        this.path = c.path;
        this.distance = to - c.at;
        this.change = false;
        this.gaps++;
        return;
      }
    }
    const kind = path.kindAt(from);
    if (to >= path.length) {
      const next = path.next;
      if (next) {
        to = next.at + to - path.length;
        if (path.id > 1) this.gaps++;
        this.path = next.path;
      } else {
        to = path.length;
        this.speed = 0;
      }
    } else if (kind === 'swap' || kind === 'cross') {
      // The gaps where rails cross: the middle of a swap, and both slots of a crossroads.
      const u0 = path.through(from);
      const u1 = path.through(to);
      const first = kind === 'swap' ? 0.5 : 0.4;
      if ((u0 < first && u1 >= first) || (kind === 'cross' && u0 < 0.6 && u1 >= 0.6)) this.gaps++;
    }
    this.distance = to;
  }

  /** The middle of the body on the ground and the way it faces, into `out` (its curvature is the lane's). */
  body(out: TrackPoint): TrackPoint {
    const { pin } = this.spec.size;
    this.path.at(this.distance, out);
    out.yaw += this.lies;
    out.x += Math.sin(out.yaw) * pin;
    out.y -= Math.sin(out.pitch) * pin;
    out.z += Math.cos(out.yaw) * pin;
    return out;
  }

  /** How the car is moving as it leaves the slot. */
  launch(out: Launch): Launch {
    const { pin } = this.spec.size;
    const p = this.path.at(this.distance, this.point);
    out.yaw = p.yaw + this.lies;
    // The middle swings about the pin: behind it is (sin yaw, cos yaw).
    const bx = Math.sin(out.yaw) * pin;
    const bz = Math.cos(out.yaw) * pin;
    out.x = p.x + bx;
    out.y = p.y;
    out.z = p.z + bz;
    out.vx = -Math.sin(p.yaw) * this.speed + this.turning * bz;
    out.vz = -Math.cos(p.yaw) * this.speed - this.turning * bx;
    out.vy = Math.sin(p.pitch) * this.speed;
    out.spin = this.turning;
    out.roll = 0;
    // It hops and tips outwards, unless there is a barrier on that side to slide along.
    const side = this.slide >= 0 ? RIGHT : LEFT;
    if (!((this.track.runs[this.path.runAt(this.distance)].barriers ?? 0) & side)) {
      const speed = Math.sqrt(out.vx * out.vx + out.vz * out.vz);
      out.vy += 0.12 * speed;
      out.roll = Math.min(9, speed * 2.5) * (side === RIGHT ? 1 : -1);
    }
    return out;
  }
}

/** The least trigger pull that counts, so a resting finger doesn't drive the car. */
const TRIGGER_DEAD_ZONE = 0.04;

/** The throttle for a trigger pulled `value` (0 to 1). */
export function throttleFromTrigger(value: number): number {
  return Math.max(0, Math.min(1, (value - TRIGGER_DEAD_ZONE) / (0.97 - TRIGGER_DEAD_ZONE)));
}
