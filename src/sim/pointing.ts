/**
 * Pointing at things in the room (docs/pointing.md): which one a hand means,
 * and what a push of its stick means. Engine-free.
 */

/** Pointing within this angle of a small target picks it, radians (about 5 degrees). */
export const AIM = 0.09;
/** The one already picked is let go only this much further off, so a shaking hand or a squeezed trigger doesn't lose it. */
export const KEEP = 1.5;
/** A hand keeps what it is about to pick up until it is this much further away than it had to come. */
export const KEEP_NEAR = 1.15;
/** The stick pushed this far over is a push. */
export const STICK = 0.6;

/** How far off the ray along the unit vector (ax, ay, az) a target lying (x, y, z) from its start is, radians. */
export function offRay(x: number, y: number, z: number, ax: number, ay: number, az: number): number {
  const length = Math.sqrt(x * x + y * y + z * z);
  if (length < 1e-6) return 0;
  return Math.acos(Math.max(-1, Math.min(1, (x * ax + y * ay + z * az) / length)));
}

/** How well a target `off` radians off the ray is picked: lower is better, and AIM or more is not at all. */
export function aimScore(off: number, picked: boolean): number {
  return picked ? off / KEEP : off;
}

/** The way a stick is pushed sideways, or 0; more forward or back than across is not sideways. */
export function sideways(x: number, y: number): -1 | 0 | 1 {
  if (Math.abs(x) < STICK || Math.abs(x) < Math.abs(y)) return 0;
  return x > 0 ? 1 : -1;
}
