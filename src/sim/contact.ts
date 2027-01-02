import type { CarSpec } from './slot-car.js';

/**
 * Two slot cars touching, engine-free (docs/racing.md). Cars in the slot
 * aren't physics bodies, so the host works out what a knock does to each:
 * a change of speed along its slot, a kick to its tail, and whether it is
 * knocked clean out.
 */

/** A car as the contact check sees it: the middle of its body, the way it faces and how it moves. */
export interface CarBody {
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  /** How the road it is on leans: its rise in height for each m along x and z. */
  slopeX: number;
  slopeZ: number;
  spec: CarSpec;
}

/** What a knock does to one car. */
export interface Knock {
  /** Change of speed along its slot, m/s. */
  along: number;
  /** Change of how fast its body turns, radians/s. */
  kick: number;
  /** Moved back along its slot to stop two cars overlapping, m. */
  back: number;
  /** Knocked out of the slot. */
  off: boolean;
}

export interface Contact {
  a: Knock;
  b: Knock;
  /** Where they touch, and how hard, m/s. */
  x: number;
  y: number;
  z: number;
  strength: number;
}

/** How bouncy a knock is. */
const BOUNCE = 0.25;
/** A sideways knock that lifts the pin out of the slot, m/s. */
export const KNOCK_OFF = 1;
/** Cars touching more gently than this just lean on each other, m/s. */
export const GENTLE = 0.08;
/** How much of a sideways knock swings the tail: the tyres take the rest. */
const TAIL = 0.5;

/** How hard a shove from behind in a bend swings the front car's tail, radians/s for each m/s. */
const SHOVE = 5;

function createKnock(): Knock {
  return { along: 0, kick: 0, back: 0, off: false };
}
export function createContact(): Contact {
  return { a: createKnock(), b: createKnock(), x: 0, y: 0, z: 0, strength: 0 };
}

/** How far a car's outline reaches along the direction (nx, nz). */
function reach(car: CarBody, nx: number, nz: number): number {
  const { yaw } = car;
  const { length, width } = car.spec.size;
  const forward = Math.abs(-Math.sin(yaw) * nx - Math.cos(yaw) * nz);
  const side = Math.abs(-Math.cos(yaw) * nx + Math.sin(yaw) * nz);
  return (forward * length + side * width) / 2;
}

const spot = { x: 0, z: 0, n: 0 };
/** Add the corners of `a` that lie within `b` to `spot`. */
function corners(a: CarBody, b: CarBody): void {
  const { size } = a.spec;
  const halfLength = b.spec.size.length / 2;
  const halfWidth = b.spec.size.width / 2;
  const sa = Math.sin(a.yaw);
  const ca = Math.cos(a.yaw);
  const sb = Math.sin(b.yaw);
  const cb = Math.cos(b.yaw);
  for (let k = 0; k < 4; k++) {
    const f = (k & 1 ? size.length : -size.length) / 2;
    const l = (k & 2 ? size.width : -size.width) / 2;
    const x = a.x - sa * f - ca * l;
    const z = a.z - ca * f + sa * l;
    const dx = x - b.x;
    const dz = z - b.z;
    if (Math.abs(-sb * dx - cb * dz) > halfLength || Math.abs(-cb * dx + sb * dz) > halfWidth) continue;
    spot.x += x;
    spot.z += z;
    spot.n++;
  }
}

/** Whether cars `a` and `b` touch; if so, what it does to each, into `out`. */
export function touch(a: CarBody, b: CarBody, out: Contact): boolean {
  let dx = b.x - a.x;
  let dz = b.z - a.z;
  // On a banked bend, how far apart they are is measured on the road, not from above.
  const steepest = a.slopeX ** 2 + a.slopeZ ** 2 >= b.slopeX ** 2 + b.slopeZ ** 2 ? a : b;
  const { slopeX, slopeZ } = steepest;
  const slope2 = slopeX * slopeX + slopeZ * slopeZ;
  const rise = dx * slopeX + dz * slopeZ;
  if (slope2 > 0) {
    const longer = (rise * (Math.sqrt(1 + slope2) - 1)) / slope2;
    dx += slopeX * longer;
    dz += slopeZ * longer;
  }
  if (Math.abs(b.y - a.y - rise) > Math.max(a.spec.size.height, b.spec.size.height) || dx * dx + dz * dz > 0.03) return false;
  // The direction they overlap least in, from a to b.
  let depth = Number.POSITIVE_INFINITY;
  let nx = 0;
  let nz = 0;
  for (let k = 0; k < 4; k++) {
    const yaw = (k < 2 ? a.yaw : b.yaw) + (k & 1 ? Math.PI / 2 : 0);
    let ax = -Math.sin(yaw);
    let az = -Math.cos(yaw);
    const apart = dx * ax + dz * az;
    if (apart < 0) {
      ax = -ax;
      az = -az;
    }
    const d = reach(a, ax, az) + reach(b, ax, az) - Math.abs(apart);
    if (d <= 0) return false;
    if (d < depth) {
      depth = d;
      nx = ax;
      nz = az;
    }
  }
  const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
  const impulse = closing > 0 ? ((1 + (closing > GENTLE ? BOUNCE : 0)) * closing) / (1 / a.spec.mass + 1 / b.spec.mass) : 0;
  out.strength = Math.max(0, closing);
  // Where they touch: the corners of each that lie inside the other, or between the two.
  spot.x = spot.z = spot.n = 0;
  corners(a, b);
  corners(b, a);
  const from = reach(a, nx, nz) - depth / 2;
  out.x = spot.n > 0 ? spot.x / spot.n : a.x + nx * from;
  out.y = (a.y + b.y) / 2;
  out.z = spot.n > 0 ? spot.z / spot.n : a.z + nz * from;
  const alongA = -Math.sin(a.yaw) * nx - Math.cos(a.yaw) * nz;
  const alongB = -Math.sin(b.yaw) * nx - Math.cos(b.yaw) * nz;
  knock(a, -impulse, nx, nz, out, out.a);
  knock(b, impulse, nx, nz, out, out.b);
  // Nose to tail, the one behind stops short.
  if (Math.abs(alongA) > 0.8 && Math.abs(alongB) > 0.8) {
    const behind = alongA > 0 ? out.a : out.b;
    const front = alongA > 0 ? out.b : out.a;
    behind.back = depth;
    // In a bend the shove isn't straight along the front car, and swings its tail.
    const skew = Math.sin(alongA > 0 ? a.yaw - b.yaw : b.yaw - a.yaw);
    front.kick -= SHOVE * out.strength * skew;
  }
  return true;
}

/** Nose to tail, cars deeper into each other than this, m, met between frames: `touch` may then see them as side by side, or not at all. */
const DEEP = 0.03;

/**
 * Whether a car ran into the back of another on the same slot within one long
 * frame, `dt` s; if so, what it does to each, into `out` (where is left alone).
 * `was` and `gap` are how far the middle of `b` was and is ahead of the
 * middle of `a` along the slot, m, and `fastest` the most either could do, m/s.
 */
export function ranInto(a: CarSpec, b: CarSpec, was: number, gap: number, fastest: number, dt: number, out: Contact): boolean {
  const lengths = (a.size.length + b.size.length) / 2;
  const ahead = Math.sign(was);
  const overlap = lengths - ahead * gap;
  const travel = ahead * (was - gap);
  // Any further than they can drive is a car put back or a new track.
  if (Math.abs(was) < lengths || overlap < DEEP || dt <= 0 || travel > fastest * dt + DEEP) return false;
  const closing = travel / dt;
  const impulse = ((1 + (closing > GENTLE ? BOUNCE : 0)) * closing) / (1 / a.mass + 1 / b.mass);
  out.a.along = (-ahead * impulse) / a.mass;
  out.b.along = (ahead * impulse) / b.mass;
  out.a.back = ahead > 0 ? overlap : 0;
  out.b.back = ahead > 0 ? 0 : overlap;
  out.a.kick = out.b.kick = 0;
  out.a.off = out.b.off = false;
  out.strength = closing;
  return true;
}

function knock(car: CarBody, impulse: number, nx: number, nz: number, at: Contact, out: Knock): void {
  const { mass, size, gyration } = car.spec;
  const push = impulse / mass;
  const fx = -Math.sin(car.yaw);
  const fz = -Math.cos(car.yaw);
  const forward = (nx * fx + nz * fz) * push;
  const left = (nx * -Math.cos(car.yaw) + nz * Math.sin(car.yaw)) * push;
  // Swung about its pin by a push at the point of contact.
  const rx = at.x - (car.x + fx * size.pin);
  const rz = at.z - (car.z + fz * size.pin);
  out.along = forward;
  out.kick = (TAIL * push * (rz * nx - rx * nz)) / (size.gravity * size.gravity + gyration * gyration);
  out.back = 0;
  out.off = Math.abs(left) > KNOCK_OFF;
}
