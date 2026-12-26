import { estimateLap } from './driver.js';
import {
  canBank,
  checkLayout,
  chainsOf,
  closeLoop,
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
import { Track } from './track.js';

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
    this.sections = [...left, ...e.put];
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
  const other: Section = { ...s, turn: s.turn === 1 ? -1 : 1 };
  const after = middleOf(other);
  return { ...other, x: other.x + before.x - after.x, z: other.z + before.z - after.z };
}

/** A fresh section with its middle at (x, z), running along the table. */
export function newSection(kind: (typeof SECTION_KINDS)[number], id: number, x: number, z: number): Section {
  const s: Section = { id, kind, x: 0, z: 0, dir: 12, turn: 1, level: 0, rise: kind === 'ramp' ? 1 : 0, bank: false };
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
      const up = y === undefined ? 0 : y - (s.level + s.rise * t) * 0.03;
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
).map(([label, kind, turn, rise]) => ({ label, kind, turn, rise, bank: false }));

/** Whether quick add can offer `part` at `end`. */
export function offered(part: Part, end: End, sections: readonly Section[]): boolean {
  if (part.kind === 'start' && sections.some((s) => s.kind === 'start')) return false;
  const level = end.level + part.rise;
  return level >= 0 && level <= MAX_LEVEL;
}

/** The run of bankable bends section `id` is in, banked if any is flat, else flat again; null if it can't bank. */
export function bankRun(sections: readonly Section[], id: number): Edit | null {
  const first = sections.find((s) => s.id === id);
  if (!first || !canBank(first.kind)) return null;
  const run = groupOf(
    sections.filter((s) => canBank(s.kind) && s.turn !== undefined),
    id,
  );
  const bank = run.some((s) => !s.bank);
  return { take: run.map((s) => s.id), put: run.map((s) => ({ ...s, bank })) };
}

/** The sections that would close the loop, or null: the two open ends, or with more the nearest pair that can be joined. */
export function closing(sections: readonly Section[], nextId: number): Section[] | null {
  const ends = openEnds(sections);
  const pairs: { a: End; b: End; d: number }[] = [];
  for (let i = 0; i < ends.length; i++) {
    for (let j = i + 1; j < ends.length; j++) {
      if (ends[i].level !== ends[j].level) continue;
      pairs.push({ a: ends[i], b: ends[j], d: (ends[i].x - ends[j].x) ** 2 + (ends[i].z - ends[j].z) ** 2 });
    }
  }
  pairs.sort((p, q) => p.d - q.d);
  for (const { a, b } of pairs.slice(0, 3)) {
    const found = closeLoop(sections, a, b, nextId);
    if (found) return found;
  }
  return null;
}

/** What the wall board says about the track being built. */
export interface Report {
  problems: Problem[];
  /** Of the finished loop, m and s; zero until it is one. */
  lap: number;
  seconds: number;
  /** How much longer one lane is than the other, m. */
  difference: number;
}

export function reportOn(sections: readonly Section[]): Report {
  const problems = checkLayout(sections);
  const report: Report = { problems, lap: 0, seconds: 0, difference: 0 };
  if (problems.length > 0) return report;
  const [chain] = chainsOf(sections);
  const track = new Track(chain.runs, chain.closed);
  report.lap = track.lap;
  report.difference = Math.abs(track.lanes[0].length - track.lanes[1].length);
  // A swap has every car drive both lanes in turn.
  if (sections.filter((s) => s.kind === 'swap').length % 2 === 1) report.difference = 0;
  report.seconds = estimateLap(track, HYPERCAR, 'standard');
  return report;
}

/** Sections as short lists for the network, ids kept. */
export type Packed = [number, number, number, number, number, number, number, number, number];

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
    s.bank ? 1 : 0,
  ]);
}

/** Read them back; null if any of it isn't a section. */
export function unpacked(list: unknown): Section[] | null {
  if (!Array.isArray(list) || list.length > MAX_SECTIONS) return null;
  const out: Section[] = [];
  for (const p of list as unknown[]) {
    if (!Array.isArray(p) || p.length !== 9 || !p.every((n) => Number.isFinite(n))) return null;
    const [id, k, x, z, dir, turn, level, rise, bank] = p as Packed;
    const kind = SECTION_KINDS[k];
    if (!kind) return null;
    out.push({
      id,
      kind,
      x,
      z,
      dir: turnDir(Math.round(dir)),
      turn: turn === -1 ? -1 : 1,
      level: Math.max(-MAX_LEVEL, Math.min(MAX_LEVEL, Math.round(level))),
      rise: kind === 'ramp' ? (rise === -1 ? -1 : 1) : 0,
      bank: bank === 1 && canBank(kind),
    });
  }
  return out;
}
