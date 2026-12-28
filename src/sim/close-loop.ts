import {
  attach,
  checkLayout,
  type End,
  endsOf,
  exitOf,
  Ground,
  JOINT_GAP,
  MAX_LEVEL,
  MAX_SECTIONS,
  meets,
  onTable,
  openEnds,
  openRoads,
  overlaps,
  type Part,
  type Road,
  type Section,
  type SectionKind,
  turnDir,
} from './layout.js';

/**
 * Getting the ends of a track to meet, engine-free (docs/course-editor.md):
 * joints that give a little, as plastic track's do, so ends that nearly meet
 * are eased together; and the search for sections that fill a gap.
 */

/** How much each joint gives, m, and the most a whole road does. */
export const JOINT_GIVE = 0.004;
export const MOST_GIVE = 0.04;

/** How far apart the ends of a road of this many joints may be and still be eased together, m. */
function giveOf(joints: number): number {
  return Math.max(JOINT_GAP, Math.min(MOST_GIVE, joints * JOINT_GIVE));
}

/** The sections of `road` moved by a little more each, so that its ends meet; null if they are too far apart. */
function eased(road: Road): Map<number, Section> | null {
  const { a, b, through } = road;
  if (a.level !== b.level || turnDir(a.dir - b.dir) !== 8) return null;
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  const gap = Math.sqrt(dx * dx + dz * dz);
  if (gap > MOST_GIVE) return null;
  // Between its two visits to a crossroads the road is a loop already: that part moves as one.
  const last = new Map(through.map((e, i) => [e.section.id, i]));
  const steps: number[] = [];
  let step = 0;
  let locked = 0;
  through.forEach((e, i) => {
    if (i > locked) step++;
    steps.push(step);
    locked = Math.max(locked, i, last.get(e.section.id)!);
  });
  const joints = step + 1;
  if (gap > giveOf(joints)) return null;
  const out = new Map<number, Section>();
  through.forEach(({ section: s }, i) => {
    // Half of it either way, so nothing moves far.
    const share = steps[i] / joints - step / joints / 2;
    out.set(s.id, { ...s, x: s.x + dx * share, z: s.z + dz * share });
  });
  return out;
}

/** The layout with any road whose ends nearly meet eased until they do. */
export function settled(sections: Section[]): Section[] {
  let now = sections;
  for (const road of openRoads(sections)) {
    const moved = eased(road);
    if (!moved) continue;
    const next = now.map((s) => moved.get(s.id) ?? s);
    if (openEnds(next).length !== openEnds(now).length - 2) continue;
    if (overlaps(next).length > overlaps(now).length || next.some((s) => moved.has(s.id) && !onTable(s))) continue;
    now = next;
  }
  return now;
}

/** A way to join two open ends. */
export interface Closing {
  /** The change to the layout: ids to take away and what to put down. */
  take: number[];
  put: Section[];
  /** Of those taken, the sections by an end that have to come off first. */
  off: number[];
  /** Of those put down, how many are laid in the gap. */
  laid: number;
  /** The start gantry changes places with a straight, for a grid with room enough. */
  gantry: boolean;
  /** It makes the whole track one loop, rather than joining two pieces of it. */
  loop: boolean;
}

/** What the search lays, up to `run` of one after another, and how much it would rather not. */
interface Move extends Part {
  run: number;
  cost: number;
}

const flat = (kind: SectionKind, turn: 1 | -1, run: number, cost: number): Move => ({ kind, turn, run, cost, rise: 0, bank: false });
const bends = (kind: SectionKind, run: number, cost: number): Move[] => [flat(kind, 1, run, cost), flat(kind, -1, run, cost)];
const MOVES: readonly Move[] = [
  flat('straight', 1, 6, 1),
  flat('half', 1, 1, 1.2),
  flat('quarter', 1, 1, 1.4),
  ...bends('r2', 4, 1.3),
  ...bends('r3', 4, 1.35),
  ...bends('r1', 4, 1.5),
  ...bends('r2half', 1, 1.6),
  ...bends('r3half', 1, 1.6),
];
const RAMPS: readonly Move[] = ([1, -1] as const).map((rise) => ({ kind: 'ramp', turn: 1, run: MAX_LEVEL, cost: 1.5, rise, bank: false }));

/** Somewhere the search has got to, and the section that got it there. */
interface Step {
  end: End;
  before: Step | null;
  /** The number of the move in use, so it isn't made twice running. */
  move: number;
  count: number;
  cost: number;
}

/** Everywhere that can be reached from an end in one more move each time. */
class Reach {
  readonly rings: Step[][];
  private readonly seen = new Set<string>();

  constructor(
    end: End,
    private readonly ground: Ground,
    private readonly moves: readonly Move[],
    private readonly most: number,
  ) {
    this.rings = [[{ end, before: null, move: -1, count: 0, cost: 0 }]];
  }

  /** The ring `depth` moves out, worked out when first asked for. */
  *ring(depth: number): Generator<void, Step[]> {
    while (this.rings.length <= depth) {
      const next: Step[] = [];
      let work = 0;
      for (const from of this.rings[this.rings.length - 1]) {
        for (let m = 0; m < this.moves.length; m++) {
          if (m === from.move) continue;
          let step = from;
          for (let i = 0; i < this.moves[m].run && step.count < this.most; i++) {
            if (++work % 32 === 0) yield;
            const next1 = this.add(step, m);
            if (!next1) break;
            step = next1;
            const { x, z, dir, level } = step.end;
            const key = `${Math.round(x * 400)},${Math.round(z * 400)},${dir},${level}`;
            if (this.seen.has(key)) continue;
            this.seen.add(key);
            next.push(step);
          }
        }
      }
      this.rings.push(next);
    }
    return this.rings[depth];
  }

  private add(step: Step, move: number): Step | null {
    const { kind, turn, rise, bank, cost } = this.moves[move];
    const { end } = step;
    const level = end.level + rise;
    if (level < 0 || level > MAX_LEVEL) return null;
    const section = attach({ kind, turn, rise, bank }, end, -1);
    if (!this.ground.free(section)) return null;
    const out = exitOf(kind, turn, end.x, end.z, end.dir);
    return {
      end: { section, port: 1, x: out.x, z: out.z, dir: out.dir, level },
      before: step,
      move,
      count: step.count + 1,
      cost: step.cost + cost,
    };
  }
}

/** The sections laid to get to `step`, the last first. */
function sectionsTo(step: Step): Section[] {
  const out: Section[] = [];
  for (let at = step; at.before; at = at.before) out.push(at.end.section);
  return out;
}

const cell = (n: number) => Math.floor(n / MOST_GIVE);

/** Pairs tried of those that meet in the middle, best first, before looking further out. */
const TRIES = 40;

/** Sections laid between the open ends `a` and `b` of `sections`, both ways out at once until they meet: in order from `a`, with ids -1, -2 and so on. */
function* fill(sections: readonly Section[], a: End, b: End, give: number, depth: number): Generator<void, Section[] | null> {
  const most = MAX_SECTIONS - sections.length;
  const ground = new Ground(sections);
  const moves = a.level === b.level ? MOVES : [...MOVES, ...RAMPS];
  const from = new Reach(a, ground, moves, most);
  const to = new Reach(b, ground, moves, most);
  const open = openEnds(sections).length;
  const gantry = sections.some((s) => s.kind === 'start');
  // One that joins the ends but leaves too little straight for the grid, kept while a better is looked for.
  let spare: Section[] | null = null;
  for (let total = 1; total <= depth; total++) {
    const near = yield* to.ring(total >> 1);
    const far = yield* from.ring(total - (total >> 1));
    const grid = new Map<string, Step[]>();
    for (const step of near) {
      const { x, z, dir, level } = step.end;
      const key = `${cell(x)},${cell(z)},${dir},${level}`;
      const there = grid.get(key);
      if (there) there.push(step);
      else grid.set(key, [step]);
    }
    const pairs: { out: Step; back: Step; cost: number }[] = [];
    let work = 0;
    for (const out of far) {
      if (++work % 64 === 0) yield;
      const { x, z, dir, level } = out.end;
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (const back of grid.get(`${cell(x) + i},${cell(z) + j},${turnDir(dir + 8)},${level}`) ?? []) {
            const gap = Math.sqrt((x - back.end.x) ** 2 + (z - back.end.z) ** 2);
            if (gap > give || out.count + back.count > most) continue;
            pairs.push({ out, back, cost: out.cost + back.cost + (gap / MOST_GIVE) * 1.5 });
          }
        }
      }
    }
    pairs.sort((p, q) => p.cost - q.cost);
    for (const { out, back } of pairs.slice(0, TRIES)) {
      yield;
      const put = [...sectionsTo(out).reverse(), ...sectionsTo(back)].map((s, i) => ({ ...s, id: -1 - i }));
      const all = settled([...sections, ...put]);
      if (openEnds(all).length !== open - 2) continue;
      if (!all.every((s) => s.id > 0 || onTable(s)) || overlaps(all).some(([p, q]) => p < 0 || q < 0)) continue;
      if (!gantry || checkLayout(all).every((p) => !p.grid)) return put;
      spare ??= put;
    }
  }
  return spare;
}

/** The end left open once the section at the open end `end` is taken away. */
function endBehind(end: End, left: readonly Section[]): End | null {
  const behind = endsOf(end.section)[end.port ^ 1];
  return left.flatMap(endsOf).find((e) => meets(e, behind)) ?? null;
}

/** How many sections to take off each end when nothing fits between them as they are. */
const TAKE_OFF: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [1, 1],
  [2, 0],
  [0, 2],
  [2, 1],
  [1, 2],
  [2, 2],
  [3, 0],
  [0, 3],
  [3, 3],
  [4, 4],
];

/**
 * A search for the sections that join up the track's open ends, in small
 * steps so it can be spread over frames: the two ends of a lone road, or with
 * several the nearest ends of two of them. It gives the fewest and plainest
 * sections it finds; when none fit, it tries with a few taken off by the
 * ends. Null when there is nothing to join or no way to.
 */
export function* closing(sections: readonly Section[]): Generator<void, Closing | null> {
  const roads = openRoads(sections);
  // Odd parts lying about don't count as long as there is a track.
  const crossed = (r: Road) => r.through.some((e) => e.section.kind === 'cross');
  const main = roads.filter((r) => r.through.length > 2 || crossed(r) || r.through.some((e) => e.section.kind === 'start'));
  const [road] = main;
  if (!road) return null;
  if (main.length > 1) {
    const pairs = main.flatMap((r, i) => main.slice(i + 1).flatMap((q) => [r.a, r.b].flatMap((a) => [q.a, q.b].map((b) => ({ a, b })))));
    const apart = ({ a, b }: { a: End; b: End }) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
    pairs.sort((p, q) => apart(p) - apart(q));
    for (const { a, b } of pairs.slice(0, 3)) {
      const put = yield* fill(sections, a, b, JOINT_GAP, 4);
      if (put) return { take: [], put, off: [], laid: put.length, gantry: false, loop: false };
    }
    return null;
  }
  const joints = road.through.length;
  const loop = main.length === roads.length;
  const put = yield* fill(sections, road.a, road.b, giveOf(joints), 5);
  if (put) return raceable(sections, [], put, loop);
  for (const [atA, atB] of TAKE_OFF) {
    if (atA + atB > joints - 2) continue;
    let left = [...sections];
    let a: End | null = road.a;
    let b: End | null = road.b;
    const take: number[] = [];
    const off = (end: End): End | null => {
      const { id, kind } = end.section;
      if (kind === 'start' || kind === 'cross') return null;
      left = left.filter((s) => s.id !== id);
      take.push(id);
      return endBehind(end, left);
    };
    for (let i = 0; i < atA && a; i++) a = off(a);
    for (let i = 0; i < atB && b; i++) b = off(b);
    if (!a || !b) continue;
    const instead = yield* fill(left, a, b, giveOf(joints - take.length), 4);
    if (instead) return raceable(left, take, instead, loop);
  }
  return null;
}

/**
 * The closing that lays `put` once `off` is gone, made ready to race where it
 * can be: a track with no start gantry gets it in place of one of the new
 * straights, and a gantry with too little straight about it changes places
 * with a straight that has enough.
 */
function raceable(left: readonly Section[], off: number[], put: Section[], loop: boolean): Closing {
  const plain: Closing = { take: off, put, off, laid: put.length, gantry: false, loop };
  const start = left.find((s) => s.kind === 'start');
  const ready = (sections: Section[]) => checkLayout(settled(sections)).length === 0;
  if (start && ready([...left, ...put])) return plain;
  const swap = (sections: readonly Section[], s: Section) =>
    sections.map((p): Section => (p === s ? { ...p, kind: 'start' } : p === start ? { ...p, kind: 'straight' } : p));
  for (const s of [...put, ...left]) {
    if (s.kind !== 'straight') continue;
    // The gantry points whichever way the straight was laid, and only one of them may have room behind it.
    for (const as of start || put.includes(s) ? [s, turnedRound(s)] : []) {
      const laid = swap(
        put.map((p) => (p === s ? as : p)),
        as,
      );
      const rest = swap(
        left.map((p) => (p === s ? as : p)),
        as,
      );
      if (!ready([...rest, ...laid])) continue;
      const changed = rest.filter((p, i) => p !== left[i]);
      const back = changed.map((p, i) => ({ ...p, id: -1 - put.length - i }));
      return { ...plain, take: [...off, ...changed.map((p) => p.id)], put: [...laid, ...back], gantry: start !== undefined };
    }
  }
  const first = put.find((s) => s.kind === 'straight');
  return start || !first ? plain : { ...plain, put: swap(put, first) };
}

/** The same straight, run through from its other end. */
function turnedRound(s: Section): Section {
  const out = exitOf(s.kind, s.turn, s.x, s.z, s.dir);
  return { ...s, x: out.x, z: out.z, dir: turnDir(s.dir + 8) };
}

/** Run a search to its end at once. */
export function closingNow(sections: readonly Section[]): Closing | null {
  const search = closing(sections);
  for (;;) {
    const { done, value } = search.next();
    if (done) return value;
  }
}
