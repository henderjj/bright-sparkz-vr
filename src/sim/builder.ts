import { canFence, type Edge, LEFT, otherWay, RIGHT } from './barriers.js';
import { settled } from './close-loop.js';
import { estimateLaps } from './driver.js';
import {
  canBank,
  checkLayout,
  chainsOf,
  type End,
  endsOf,
  isBend,
  MAX_LEVEL,
  MAX_SECTIONS,
  meets,
  onTable,
  openEnds,
  overlaps,
  type Part,
  type Problem,
  SECTION_KINDS,
  type Section,
  SECTIONS,
  sixteenth,
  turnDir,
} from './layout.js';
import { HYPERCAR } from './slot-car.js';
import { bankLift, type Bank, Track } from './track.js';

/**
 * Building a track (docs/course-editor.md), free of the engine: changes to a
 * layout as "take these away, put these down", with undo; and the sums for
 * snapping a held section to an open end.
 */

/** One change to the layout. */
export interface Edit {
  /** Ids to take away. All must be there, or the whole change is refused. */
  take: number[];
  put: Section[];
  /** The second half of picking up and putting down: undone together with the first. */
  follows?: boolean;
}

/** Changes kept for undo. */
const HISTORY = 100;

/** The layout being built and its history. The host's is the one that counts. */
export class Builder {
  sections: Section[] = [];
  private past: Section[][] = [];
  private future: Section[][] = [];

  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  start(sections: readonly Section[]): void {
    this.sections = sections.map((s) => ({ ...s }));
    this.past.length = this.future.length = 0;
  }

  /** Make a change; false (and nothing happens) if it takes something that isn't there or puts down too much. */
  edit(e: Edit): boolean {
    const gone = new Set(e.take);
    const left = this.sections.filter((s) => !gone.has(s.id));
    if (this.sections.length - left.length !== gone.size) return false;
    const ids = new Set(left.map((s) => s.id));
    if (e.put.some((s) => ids.has(s.id)) || left.length + e.put.length > MAX_SECTIONS) return false;
    if (e.take.length === 0 && e.put.length === 0) return true;
    if (!e.follows) {
      this.past.push(this.sections);
      if (this.past.length > HISTORY) this.past.shift();
      this.future.length = 0;
    }
    // Ends that now nearly meet are eased together, on the host and the guest alike.
    this.sections = settled([...left, ...e.put]);
    return true;
  }

  undo(): boolean {
    const back = this.past.pop();
    if (!back) return false;
    this.future.push(this.sections);
    this.sections = back;
    return true;
  }

  redo(): boolean {
    const next = this.future.pop();
    if (!next) return false;
    this.past.push(this.sections);
    this.sections = next;
    return true;
  }
}

/** The middle of a section, on the table plane. */
export function middleOf(s: Section): { x: number; z: number } {
  const shape = SECTIONS[s.kind];
  const yaw = s.dir * sixteenth;
  if (!shape.sweep) return { x: s.x - (Math.sin(yaw) * shape.length) / 2, z: s.z - (Math.cos(yaw) * shape.length) / 2 };
  const mid = yaw + (s.turn * shape.sweep * sixteenth) / 2;
  return {
    x: s.x + s.turn * shape.radius * (Math.cos(mid) - Math.cos(yaw)),
    z: s.z - s.turn * shape.radius * (Math.sin(mid) - Math.sin(yaw)),
  };
}

/** Sections turned by `turn` sixteenths about (px, pz), which moves to (x, z), and raised by `up` levels. */
export function moved(sections: readonly Section[], px: number, pz: number, turn: number, x: number, z: number, up = 0): Section[] {
  const c = Math.cos(turn * sixteenth);
  const s = Math.sin(turn * sixteenth);
  return sections.map((a) => {
    const dx = a.x - px;
    const dz = a.z - pz;
    return { ...a, x: x + dx * c + dz * s, z: z - dx * s + dz * c, dir: turnDir(a.dir + turn), level: a.level + up };
  });
}

/** A bend turned the other way, a ramp tipped the other way, about its middle; anything else as it was. */
export function flipped(s: Section): Section {
  if (s.kind === 'ramp') return { ...s, rise: s.rise === 1 ? -1 : 1, level: s.level + s.rise };
  if (!isBend(s.kind)) return s;
  const before = middleOf(s);
  // A barrier on the outside stays on the outside.
  const barriers = s.barriers && { barriers: otherWay(s.barriers) };
  const other: Section = { ...s, turn: s.turn === 1 ? -1 : 1, ...(barriers || null) };
  const after = middleOf(other);
  return { ...other, x: other.x + before.x - after.x, z: other.z + before.z - after.z };
}

/** A fresh section with its middle at (x, z), running along the table. */
export function newSection(kind: (typeof SECTION_KINDS)[number], id: number, x: number, z: number): Section {
  const s: Section = { id, kind, x: 0, z: 0, dir: 12, turn: 1, level: 0, rise: kind === 'ramp' ? 1 : 0, bank: 0 };
  const m = middleOf(s);
  return { ...s, x: x - m.x, z: z - m.z };
}

/** Everything joined to section `id`, itself included. */
export function groupOf(sections: readonly Section[], id: number): Section[] {
  const first = sections.find((s) => s.id === id);
  if (!first) return [];
  const found = [first];
  const left = new Set(sections.filter((s) => s !== first));
  for (let i = 0; i < found.length; i++) {
    const ends = endsOf(found[i]);
    for (const s of left) {
      if (!endsOf(s).some((e) => ends.some((f) => meets(e, f)))) continue;
      found.push(s);
      left.delete(s);
    }
  }
  return found;
}

/** The section nearest to (x, z) within `reach` of its centre line, or null; `y` is the height above the table top, m. */
export function nearestSection(sections: readonly Section[], x: number, z: number, reach: number, y?: number): Section | null {
  let best: Section | null = null;
  let nearest = reach;
  for (const s of sections) {
    const shape = SECTIONS[s.kind];
    const yaw = s.dir * sixteenth;
    const steps = 6;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const end = yaw + s.turn * shape.sweep * sixteenth * t;
      const px = shape.sweep ? s.x + s.turn * shape.radius * (Math.cos(end) - Math.cos(yaw)) : s.x - Math.sin(yaw) * shape.length * t;
      const pz = shape.sweep ? s.z - s.turn * shape.radius * (Math.sin(end) - Math.sin(yaw)) : s.z - Math.cos(yaw) * shape.length * t;
      const up = y === undefined ? 0 : y - (s.level + s.rise * t) * 0.03 - bankLift(s.bank);
      const d = Math.sqrt((px - x) ** 2 + (pz - z) ** 2 + up * up);
      if (d < nearest) {
        nearest = d;
        best = s;
      }
    }
  }
  return best;
}

/** A held end within this of an open one clicks onto it, m, if they face each other within this many sixteenths. */
export const SNAP_REACH = 0.13;
const SNAP_TURN = 2;

/**
 * Where held sections would click on: the shift that brings one of their open
 * ends onto the nearest open end of the track, or null when none is near.
 */
export function snapped(held: readonly Section[], track: readonly Section[]): Section[] | null {
  let best: { from: End; to: End } | null = null;
  let score = SNAP_REACH;
  const targets = openEnds(track);
  for (const from of openEnds(held)) {
    for (const to of targets) {
      const off = turnDir(to.dir + 8 - from.dir);
      const turn = Math.min(off, 16 - off);
      if (turn > SNAP_TURN) continue;
      const d = Math.sqrt((from.x - to.x) ** 2 + (from.z - to.z) ** 2) + turn * 0.01;
      if (d >= score) continue;
      const up = to.level - from.level;
      if (held.some((s) => outOfReach(s, up))) continue;
      score = d;
      best = { from, to };
    }
  }
  if (!best) return null;
  const { from, to } = best;
  return moved(held, from.x, from.z, turnDir(to.dir + 8 - from.dir), to.x, to.z, to.level - from.level);
}

function outOfReach(s: Section, up: number): boolean {
  const a = s.level + up;
  const b = a + s.rise;
  return a < 0 || b < 0 || a > MAX_LEVEL || b > MAX_LEVEL;
}

/** Held sections let go away from any open end: down on the table where they are, the lowest at level 0. */
export function setDown(held: readonly Section[]): Section[] {
  const low = Math.min(...held.map((s) => Math.min(s.level, s.level + s.rise)));
  return held.map((s) => ({ ...s, level: s.level - low }));
}

/** Whether sections can go where they are: on the table and not on any of `others`. */
export function fits(put: readonly Section[], others: readonly Section[]): boolean {
  if (!put.every(onTable)) return false;
  const mine = new Set(put.map((s) => s.id));
  return !overlaps([...others, ...put]).some(([a, b]) => mine.has(a) !== mine.has(b));
}

/** The pieces quick add offers at an open end, likeliest first. */
export const QUICK: readonly (Part & { label: string })[] = (
  [
    ['Straight', 'straight', 1, 0],
    ['R2 left', 'r2', 1, 0],
    ['R2 right', 'r2', -1, 0],
    ['R3 left', 'r3', 1, 0],
    ['R3 right', 'r3', -1, 0],
    ['R1 left', 'r1', 1, 0],
    ['R1 right', 'r1', -1, 0],
    ['Half straight', 'half', 1, 0],
    ['Quarter straight', 'quarter', 1, 0],
    ['Lane changer', 'change', 1, 0],
    ['Lane swap', 'swap', 1, 0],
    ['Squeeze', 'squeeze', 1, 0],
    ['Ramp up', 'ramp', 1, 1],
    ['Ramp down', 'ramp', 1, -1],
    ['Start gantry', 'start', 1, 0],
  ] as const
).map(([label, kind, turn, rise]) => ({ label, kind, turn, rise, bank: 0 }));

/** Whether quick add can offer `part` at `end`. */
export function offered(part: Part, end: End, sections: readonly Section[]): boolean {
  if (part.kind === 'start' && sections.some((s) => s.kind === 'start')) return false;
  const level = end.level + part.rise;
  return level >= 0 && level <= MAX_LEVEL;
}

/** What the trigger makes of a bend's bank: flat, 10°, 30° and flat again. */
export const nextBank = (bank: Bank): Bank => ((bank + 1) % 3) as Bank;

/** The run of bankable bends section `id` is in, banked one step further; one banked in parts is first made all as steep as its steepest. Null if it can't bank. */
export function bankRun(sections: readonly Section[], id: number): Edit | null {
  const first = sections.find((s) => s.id === id);
  if (!first || !canBank(first.kind)) return null;
  const run = groupOf(
    sections.filter((s) => canBank(s.kind) && s.turn !== undefined),
    id,
  );
  const most = Math.max(...run.map((s) => s.bank)) as Bank;
  const bank = run.some((s) => s.bank !== most) ? most : nextBank(most);
  return { take: run.map((s) => s.id), put: run.map((s) => ({ ...s, bank })) };
}

/** Which edge of section `s` the spot (x, z) is nearer. */
export function edgeAt(s: Section, x: number, z: number): Edge {
  const shape = SECTIONS[s.kind];
  const yaw = s.dir * sixteenth;
  const dx = x - s.x;
  const dz = z - s.z;
  const left = -Math.cos(yaw) * dx + Math.sin(yaw) * dz;
  if (!shape.sweep) return left > 0 ? LEFT : RIGHT;
  // A bend turns about a point `radius` to one side.
  const forward = -Math.sin(yaw) * dx - Math.cos(yaw) * dz;
  const across = s.turn * left - shape.radius;
  const inside = forward * forward + across * across < shape.radius * shape.radius;
  return inside === s.turn > 0 ? LEFT : RIGHT;
}

/** Every section on the same road as section `id`, and which of its edges is on the side of that one's `edge`. */
export function alongEdge(sections: readonly Section[], id: number, edge: Edge): { id: number; edge: Edge }[] {
  for (const { runs } of chainsOf(sections)) {
    // Whether each is driven from its far end, so that its left is on the right.
    const sides = runs.map((run) => {
      const s = sections.find((a) => a.id === run.section)!;
      const back = Math.abs(run.yaw - turnDir(s.dir) * sixteenth) > 1e-6;
      return { id: s.id, kind: s.kind, back };
    });
    const first = sides.find((s) => s.id === id && s.kind !== 'cross');
    if (!first) continue;
    return sides.filter((s) => canFence(s.kind)).map((s) => ({ id: s.id, edge: s.back === first.back ? edge : (otherWay(edge) as Edge) }));
  }
  return [];
}

/**
 * Clip barriers to these edges, or take them all off if every one has its barrier already.
 * `on` says which; null if there is nothing to do.
 */
export function fence(
  sections: readonly Section[],
  edges: readonly { id: number; edge: number }[],
): { edit: Edit; on: boolean; edges: { id: number; edge: number }[] } | null {
  const bitsOf = new Map<number, number>();
  for (const e of edges) bitsOf.set(e.id, (bitsOf.get(e.id) ?? 0) | e.edge);
  const has = (s: Section) => s.barriers ?? 0;
  const mine = sections.filter((s) => bitsOf.has(s.id) && canFence(s.kind));
  const on = mine.some((s) => bitsOf.get(s.id)! & ~has(s));
  // Only the ones that change: the opponent may be busy with another.
  const changed = mine.filter((s) => !on || bitsOf.get(s.id)! & ~has(s));
  if (changed.length === 0) return null;
  const put = changed.map((s) => {
    const { barriers: _, ...rest } = s;
    const barriers = on ? has(s) | bitsOf.get(s.id)! : has(s) & ~bitsOf.get(s.id)!;
    return barriers ? { ...rest, barriers } : rest;
  });
  return {
    edit: { take: changed.map((s) => s.id), put },
    on,
    edges: changed.map((s) => ({ id: s.id, edge: on ? bitsOf.get(s.id)! & ~has(s) : bitsOf.get(s.id)! })),
  };
}

/** One lane of a finished loop: how long a lap of it is, m, and a good driver's time for one, s (NaN if it can't be driven round). */
export interface LaneReport {
  length: number;
  seconds: number;
}

/** What the wall board says about the track being built. */
export interface Report {
  problems: Problem[];
  /** Of the finished loop, m and s; zero until it is one. */
  lap: number;
  seconds: number;
  /** Each lane from the start line, the one on the right of the way the cars go first; null until it is a loop. */
  lanes: readonly [LaneReport, LaneReport] | null;
  /** Which lane is on the outside, or null where neither is all the way round: the track turns as much one way as the other, or has a swap. */
  outside: 0 | 1 | null;
  /** A swap has every car drive both lanes in turn. */
  shared: boolean;
}

export const NO_REPORT: Report = { problems: [], lap: 0, seconds: 0, lanes: null, outside: null, shared: false };

export function reportOn(sections: readonly Section[]): Report {
  const problems = checkLayout(sections);
  if (problems.length > 0) return { ...NO_REPORT, problems };
  const [chain] = chainsOf(sections);
  const track = new Track(chain.runs, chain.closed);
  const [right, left] = track.lanes;
  const times = estimateLaps(track, HYPERCAR, 'standard');
  const swaps = chain.runs.some((r) => r.kind === 'swap');
  const turned = chain.runs.reduce((sum, r) => sum + r.turn * r.angle, 0);
  return {
    problems,
    lap: track.lap,
    seconds: (times[0] + times[1]) / 2,
    lanes: [
      { length: right.length, seconds: times[0] },
      { length: left.length, seconds: times[1] },
    ],
    outside: swaps || Math.abs(turned) < Math.PI ? null : turned > 0 ? 0 : 1,
    shared: right.next?.path === left,
  };
}

/** One lane quicker by less than this share of a lap is as good as even; by more than the other, a big advantage. */
const EVEN = 0.01;
const BIG = 0.025;
/** The advantage is given over a race of this many laps. */
const RACE_LAPS = 10;

/** The two lanes compared, in words: how long each is, and whether either has an advantage. */
export function compareLanes({ lanes, outside, shared }: Report): { lengths: string; verdict: string; big: boolean } | null {
  if (!lanes) return null;
  const names = outside === null ? ['right', 'left'] : outside === 0 ? ['outside', 'inside'] : ['inside', 'outside'];
  const first = outside ?? 1;
  const [a, b] = [lanes[first], lanes[1 - first]];
  const cm = Math.round(Math.abs(a.length - b.length) * 100);
  const name = names[first];
  const lengths =
    cm === 0
      ? `Both lanes are ${a.length.toFixed(2)} m`
      : `${name[0].toUpperCase()}${name.slice(1)} lane ${a.length.toFixed(2)} m, ${names[1 - first]} ${b.length.toFixed(2)} m`;
  if (shared)
    return {
      lengths: `One lap ${a.length.toFixed(2)} m, the next ${b.length.toFixed(2)} m`,
      verdict: 'Fair: the cars swap lanes every lap',
      big: false,
    };
  const gap = Math.abs(a.seconds - b.seconds);
  // Only one of them can't be driven round, or neither can.
  if (Number.isNaN(gap)) return { lengths, verdict: 'No lap time for both lanes to compare', big: false };
  const quicker = names[lanes[0].seconds < lanes[1].seconds ? 0 : 1];
  const share = gap / Math.min(a.seconds, b.seconds);
  const over = (gap * RACE_LAPS).toFixed(1);
  const gains = `${over} s in ${RACE_LAPS} laps`;
  if (share < EVEN)
    return { lengths, verdict: over === '0.0' ? 'Even: neither lane is quicker' : `Close to even: ${quicker} gains ${gains}`, big: false };
  const big = share >= BIG;
  return { lengths, verdict: `${big ? 'Big advantage' : 'Small advantage'}: ${quicker} gains ${gains}`, big };
}

/** Sections as short lists for the network, ids kept. */
export type Packed = [number, number, number, number, number, number, number, number, number, number?];

export function packed(sections: readonly Section[]): Packed[] {
  return sections.map((s) => [
    s.id,
    SECTION_KINDS.indexOf(s.kind),
    Math.round(s.x * 1e5) / 1e5,
    Math.round(s.z * 1e5) / 1e5,
    s.dir,
    s.turn,
    s.level,
    s.rise,
    s.bank,
    // Left off where there are none, as pages from before barriers expect.
    ...((s.barriers ? [s.barriers] : []) as [number?]),
  ]);
}

/** Read them back; null if any of it isn't a section. */
export function unpacked(list: unknown): Section[] | null {
  if (!Array.isArray(list) || list.length > MAX_SECTIONS) return null;
  const out: Section[] = [];
  for (const p of list as unknown[]) {
    if (!Array.isArray(p) || (p.length !== 9 && p.length !== 10) || !p.every((n) => Number.isFinite(n))) return null;
    const [id, k, x, z, dir, turn, level, rise, bank, fences = 0] = p as Packed;
    const kind = SECTION_KINDS[k];
    if (!kind) return null;
    const barriers = fences & 3;
    out.push({
      id,
      kind,
      x,
      z,
      dir: turnDir(Math.round(dir)),
      turn: turn === -1 ? -1 : 1,
      level: Math.max(-MAX_LEVEL, Math.min(MAX_LEVEL, Math.round(level))),
      rise: kind === 'ramp' ? (rise === -1 ? -1 : 1) : 0,
      bank: canBank(kind) && (bank === 1 || bank === 2) ? bank : 0,
      ...(barriers && canFence(kind) ? { barriers } : null),
    });
  }
  return out;
}
