import { canFence, otherWay } from './barriers.js';
import { TABLE, LIP } from './play-area.js';
import { type Bank, type Run, RADIUS, STEEP_RISE, STRAIGHT, TRACK_WIDTH } from './track.js';

/**
 * A track as the course editor sees it, engine-free (docs/track-sections.md):
 * a list of sections lying on the table, each with a place, a heading and a
 * level. Which sections are joined follows from where their ends lie, so
 * moving one needs no bookkeeping, and a pulled-apart track is simply a
 * layout with open ends.
 *
 * Headings are counted in sixteenths of a turn (22.5°), as every section
 * turns by a multiple of that, so joined ends always line up exactly.
 */

export type SectionKind =
  | 'straight'
  | 'half'
  | 'quarter'
  | 'r1'
  | 'r2'
  | 'r2half'
  | 'r3'
  | 'r3half'
  | 'r4'
  | 'change'
  | 'changeCurve'
  | 'swap'
  | 'cross'
  | 'squeeze'
  | 'ramp'
  | 'start';

export interface SectionShape {
  label: string;
  /** m, for sections that run straight on. */
  length: number;
  /** Centre-line radius, m, and sixteenths of a turn, for bends (0: straight on). */
  radius: number;
  sweep: number;
}

const straight = (label: string, length: number): SectionShape => ({ label, length, radius: 0, sweep: 0 });
const bend = (label: string, radius: number, sweep: number): SectionShape => ({ label, length: 0, radius, sweep });

/** Every section, in the order of the share code (add new ones at the end). The rack has its own order. */
export const SECTIONS: Record<SectionKind, SectionShape> = {
  straight: straight('Straight', STRAIGHT),
  half: straight('Half straight', STRAIGHT / 2),
  quarter: straight('Quarter straight', STRAIGHT / 4),
  r1: bend('Curve R1', RADIUS.R1, 2),
  r2: bend('Curve R2', RADIUS.R2, 2),
  r2half: bend('Half curve R2', RADIUS.R2, 1),
  r3: bend('Curve R3', RADIUS.R3, 2),
  r3half: bend('Half curve R3', RADIUS.R3, 1),
  r4: bend('Curve R4', RADIUS.R4, 1),
  change: straight('Lane changer', 0.525),
  changeCurve: bend('Curved changer', RADIUS.R3, 2),
  swap: straight('Lane swap', STRAIGHT),
  cross: straight('Crossroads', 0.409),
  squeeze: straight('Squeeze', STRAIGHT),
  ramp: straight('Ramp', STRAIGHT),
  start: straight('Start gantry', STRAIGHT),
};
export const SECTION_KINDS = Object.keys(SECTIONS) as SectionKind[];

/** One level up, m, and the most levels up. */
export const LEVEL = 0.03;
export const MAX_LEVEL = 3;
/** The most sections in a track. */
export const MAX_SECTIONS = 80;
/** Two ends this close join: the gap is spread along the loop, as real plastic track flexes, m. */
export const JOINT_GAP = 0.01;
/** Levels between a bridge and what passes beneath it. */
const CLEAR_HEIGHT = 0.088;
/** Straight track the grid needs, m, and how much of it must lie behind the start section. */
const GRID_STRAIGHT = 0.7;
const GRID_BEHIND = 0.17;

/** One section on the table. */
export interface Section {
  id: number;
  kind: SectionKind;
  /** Its entry end, room space, m. */
  x: number;
  z: number;
  /** The way it runs from there, sixteenths of a turn (0 faces -Z, positive left). */
  dir: number;
  /** 1 turns left, -1 right. */
  turn: 1 | -1;
  /** Level of its entry end, and how it changes over the section (ramps only). */
  level: number;
  rise: -1 | 0 | 1;
  /** Flat, or banked 10° or 30° (R2 and R3 curves). */
  bank: Bank;
  /** Which edges have a barrier, seen along `dir` (src/sim/barriers.ts); none if left out. */
  barriers?: number;
}

/** One end of a section: where it is, the way out of it, and its level. */
export interface End {
  section: Section;
  /** 0 the entry, 1 the exit; 2 and 3 a crossroads' second road. */
  port: number;
  x: number;
  z: number;
  dir: number;
  level: number;
}

export interface Problem {
  text: string;
  /** The sections it is about. */
  sections: number[];
  /** The loop is whole, but too little of it is straight at the gantry. */
  grid?: boolean;
}

export const sixteenth = Math.PI / 8;
export const turnDir = (dir: number): number => ((dir % 16) + 16) % 16;

export function canBank(kind: SectionKind): boolean {
  return kind === 'r2' || kind === 'r2half' || kind === 'r3' || kind === 'r3half';
}

export function isBend(kind: SectionKind): boolean {
  return SECTIONS[kind].sweep > 0;
}

/** Centre-line length of a section, m. */
export function sectionLength(kind: SectionKind): number {
  const s = SECTIONS[kind];
  return s.sweep ? s.radius * s.sweep * sixteenth : s.length;
}

/** Where a section entered at (x, z) heading `dir` comes out. */
export function exitOf(kind: SectionKind, turn: number, x: number, z: number, dir: number): { x: number; z: number; dir: number } {
  const s = SECTIONS[kind];
  const yaw = dir * sixteenth;
  if (!s.sweep) return { x: x - Math.sin(yaw) * s.length, z: z - Math.cos(yaw) * s.length, dir };
  const end = yaw + turn * s.sweep * sixteenth;
  return {
    x: x + turn * s.radius * (Math.cos(end) - Math.cos(yaw)),
    z: z - turn * s.radius * (Math.sin(end) - Math.sin(yaw)),
    dir: turnDir(dir + turn * s.sweep),
  };
}

/** A section's open and joined ends alike. */
export function endsOf(section: Section): End[] {
  const { x, z, dir, level } = section;
  const out = exitOf(section.kind, section.turn, x, z, dir);
  const ends: End[] = [
    { section, port: 0, x, z, dir: turnDir(dir + 8), level },
    { section, port: 1, x: out.x, z: out.z, dir: out.dir, level: level + section.rise },
  ];
  if (section.kind === 'cross') {
    const cx = (x + out.x) / 2;
    const cz = (z + out.z) / 2;
    const half = SECTIONS.cross.length / 2;
    for (const [port, turn] of [
      [2, 4],
      [3, -4],
    ] as const) {
      const d = turnDir(dir + turn);
      ends.push({ section, port, x: cx - Math.sin(d * sixteenth) * half, z: cz - Math.cos(d * sixteenth) * half, dir: d, level });
    }
  }
  return ends;
}

export function meets(a: End, b: End): boolean {
  return (
    a.section !== b.section && a.level === b.level && turnDir(a.dir - b.dir) === 8 && (a.x - b.x) ** 2 + (a.z - b.z) ** 2 <= JOINT_GAP ** 2
  );
}

/** A run of joined sections, in driving order. */
export interface Chain {
  runs: Run[];
  closed: boolean;
}

const PARTNER = [1, 0, 3, 2];

/** Which end meets which, by section id and port. */
function joints(sections: readonly Section[]): Map<string, End> {
  const ends = sections.flatMap(endsOf);
  const out = new Map<string, End>();
  for (const a of ends) {
    const key = `${a.section.id}:${a.port}`;
    if (out.has(key)) continue;
    const b = ends.find((e) => meets(a, e) && !out.has(`${e.section.id}:${e.port}`));
    if (!b) continue;
    out.set(key, b);
    out.set(`${b.section.id}:${b.port}`, a);
  }
  return out;
}

/** A road with two open ends, as a finger would trace it from one to the other. */
export interface Road {
  a: End;
  b: End;
  /** The end each section on the way is entered by, `a` first. */
  through: End[];
}

/** Every road that isn't a loop. */
export function openRoads(sections: readonly Section[]): Road[] {
  const joined = joints(sections);
  const seen = new Set<string>();
  const roads: Road[] = [];
  for (const a of sections.flatMap(endsOf)) {
    const key = `${a.section.id}:${a.port}`;
    if (joined.has(key) || seen.has(key)) continue;
    const through: End[] = [];
    let b = a;
    for (let at: End | undefined = a; at; at = joined.get(`${b.section.id}:${b.port}`)) {
      through.push(at);
      b = endsOf(at.section)[PARTNER[at.port]];
    }
    seen.add(`${b.section.id}:${b.port}`);
    roads.push({ a, b, through });
  }
  return roads;
}

/** The ends with nothing joined to them. */
export function openEnds(sections: readonly Section[]): End[] {
  const joined = joints(sections);
  return sections.flatMap(endsOf).filter((e) => !joined.has(`${e.section.id}:${e.port}`));
}

/**
 * The layout as chains of joined sections. The first holds the start gantry,
 * if there is one, driven the way it points and beginning with it when the
 * chain is a loop.
 */
export function chainsOf(sections: readonly Section[]): Chain[] {
  const joined = joints(sections);
  const seen = new Set<string>();
  const chains: Chain[] = [];
  const road = (id: number, port: number) => `${id}:${port >> 1}`;
  const walk = (section: Section, entry: number): Chain => {
    // Back to the beginning first (or once round, for a loop).
    let first: End = endsOf(section)[entry];
    const from = road(section.id, entry);
    for (let i = 0; i < 2 * MAX_SECTIONS + 2; i++) {
      const before = joined.get(`${first.section.id}:${first.port}`);
      if (!before || road(before.section.id, before.port) === from) break;
      first = endsOf(before.section)[PARTNER[before.port]];
    }
    const closes = joined.get(`${first.section.id}:${first.port}`) !== undefined;
    if (closes) first = endsOf(section)[entry];
    const runs: Run[] = [];
    let at: End | undefined = first;
    let closed = false;
    while (at) {
      const key = road(at.section.id, at.port);
      if (seen.has(key)) {
        closed = runs.length > 0 && key === road(first.section.id, first.port) && at.port === first.port;
        break;
      }
      seen.add(key);
      runs.push(runOf(at));
      at = joined.get(`${at.section.id}:${PARTNER[at.port]}`);
    }
    return { runs, closed };
  };
  const start = sections.find((s) => s.kind === 'start');
  if (start) chains.push(walk(start, 0));
  for (const s of sections) {
    if (!seen.has(road(s.id, 0))) chains.push(walk(s, 0));
    if (s.kind === 'cross' && !seen.has(road(s.id, 2))) chains.push(walk(s, 2));
  }
  return chains;
}

/** The section entered by `end`, as the track builder wants it. */
function runOf(end: End): Run {
  const s = end.section;
  const back = end.port === 1;
  return {
    section: s.id,
    kind: s.kind,
    x: end.x,
    z: end.z,
    yaw: turnDir(end.dir + 8) * sixteenth,
    turn: back ? -s.turn : s.turn,
    radius: SECTIONS[s.kind].radius,
    angle: SECTIONS[s.kind].sweep * sixteenth,
    length: SECTIONS[s.kind].length,
    from: end.level * LEVEL,
    to: (back ? s.level : end.port === 0 ? s.level + s.rise : s.level) * LEVEL,
    bank: s.bank,
    // A crossroads is one piece with two roads: its second road draws no asphalt of its own.
    second: end.port > 1,
    barriers: back ? otherWay(s.barriers ?? 0) : (s.barriers ?? 0),
  };
}

/** Sections whose entries are this far apart (m, squared) can't touch. */
const FAR = 1.6;

interface Slab {
  corners: [number, number][];
  low: number;
  high: number;
}

/** The ground a section covers, as convex pieces a little smaller than the track so neighbours can touch. */
function slabsOf(s: Section): Slab[] {
  const shape = SECTIONS[s.kind];
  const half = TRACK_WIDTH / 2 - 0.004;
  const steps = shape.sweep ? shape.sweep : Math.max(1, Math.round(shape.length / 0.12));
  const at = (t: number): [number, number, number] => {
    const yaw = s.dir * sixteenth;
    if (!shape.sweep) return [s.x - Math.sin(yaw) * shape.length * t, s.z - Math.cos(yaw) * shape.length * t, yaw];
    const end = yaw + s.turn * shape.sweep * sixteenth * t;
    return [
      s.x + s.turn * shape.radius * (Math.cos(end) - Math.cos(yaw)),
      s.z - s.turn * shape.radius * (Math.sin(end) - Math.sin(yaw)),
      end,
    ];
  };
  const side = (p: [number, number, number], d: number): [number, number] => [p[0] - Math.cos(p[2]) * d, p[1] + Math.sin(p[2]) * d];
  const out: Slab[] = [];
  const trim = 0.004 / sectionLength(s.kind);
  // Nothing passes over a steep bend: its outer edge stands nearly as high as the highest bridge.
  const rise = s.bank === 2 ? STEEP_RISE : 0;
  for (let i = 0; i < steps; i++) {
    const t0 = Math.max(trim, i / steps);
    const t1 = Math.min(1 - trim, (i + 1) / steps);
    const a = at(t0);
    const b = at(t1);
    const h0 = (s.level + s.rise * t0) * LEVEL;
    const h1 = (s.level + s.rise * t1) * LEVEL;
    out.push({
      corners: [side(a, half), side(a, -half), side(b, -half), side(b, half)],
      low: Math.min(h0, h1),
      high: Math.max(h0, h1) + rise,
    });
  }
  if (s.kind === 'cross') {
    const [cx, cz] = at(0.5);
    const yaw = s.dir * sixteenth + Math.PI / 2;
    const l = SECTIONS.cross.length / 2 - 0.004;
    const p: [number, number, number] = [cx - Math.sin(yaw) * l, cz - Math.cos(yaw) * l, yaw];
    const q: [number, number, number] = [cx + Math.sin(yaw) * l, cz + Math.cos(yaw) * l, yaw];
    out.push({ corners: [side(p, half), side(p, -half), side(q, -half), side(q, half)], low: s.level * LEVEL, high: s.level * LEVEL });
  }
  return out;
}

/** Whether two convex outlines overlap (separating axes). */
function overlap(a: Slab, b: Slab): boolean {
  if (a.low - b.high >= CLEAR_HEIGHT || b.low - a.high >= CLEAR_HEIGHT) return false;
  for (const poly of [a.corners, b.corners]) {
    for (let i = 0; i < poly.length; i++) {
      const [x0, z0] = poly[i];
      const [x1, z1] = poly[(i + 1) % poly.length];
      const nx = z1 - z0;
      const nz = x0 - x1;
      let minA = Infinity;
      let maxA = -Infinity;
      let minB = Infinity;
      let maxB = -Infinity;
      for (const [x, z] of a.corners) {
        const d = x * nx + z * nz;
        minA = Math.min(minA, d);
        maxA = Math.max(maxA, d);
      }
      for (const [x, z] of b.corners) {
        const d = x * nx + z * nz;
        minB = Math.min(minB, d);
        maxB = Math.max(maxB, d);
      }
      if (maxA <= minB || maxB <= minA) return false;
    }
  }
  return true;
}

/** Whether another section than `except`, lower than `level`, covers the spot (x, z). */
export function sectionAt(sections: readonly Section[], x: number, z: number, except: number, level: number): boolean {
  const spot = 0.008;
  const corners: [number, number][] = [
    [x - spot, z - spot],
    [x + spot, z - spot],
    [x + spot, z + spot],
    [x - spot, z + spot],
  ];
  return sections.some(
    (s) =>
      s.id !== except &&
      Math.min(s.level, s.level + s.rise) < level &&
      slabsOf(s).some((slab) => overlap({ ...slab, low: 0, high: 0 }, { corners, low: 0, high: 0 })),
  );
}

/** Whether a section lies wholly on the table, inside its lip. */
export function onTable(s: Section): boolean {
  const halfX = TABLE.width / 2 - LIP.thickness;
  const halfZ = TABLE.depth / 2 - LIP.thickness;
  return slabsOf(s).every((slab) => slab.corners.every(([x, z]) => Math.abs(x - TABLE.x) <= halfX && Math.abs(z - TABLE.z) <= halfZ));
}

/** The ground some sections cover, for asking of one new section after another whether it is free. */
export class Ground {
  private readonly slabs: { x: number; z: number; slabs: Slab[] }[];

  constructor(sections: readonly Section[]) {
    this.slabs = sections.map((s) => ({ x: s.x, z: s.z, slabs: slabsOf(s) }));
  }

  /** Whether `s` would lie wholly on the table and on nothing else. */
  free(s: Section): boolean {
    if (!onTable(s)) return false;
    const mine = slabsOf(s);
    for (const other of this.slabs) {
      const dx = s.x - other.x;
      const dz = s.z - other.z;
      if (dx * dx + dz * dz > FAR) continue;
      if (mine.some((a) => other.slabs.some((b) => overlap(a, b)))) return false;
    }
    return true;
  }
}

/** Pairs of sections that lie on one another. */
export function overlaps(sections: readonly Section[]): [number, number][] {
  const slabs = sections.map(slabsOf);
  const out: [number, number][] = [];
  for (let i = 0; i < sections.length; i++) {
    for (let j = i + 1; j < sections.length; j++) {
      const dx = sections[i].x - sections[j].x;
      const dz = sections[i].z - sections[j].z;
      if (dx * dx + dz * dz > FAR) continue;
      if (slabs[i].some((a) => slabs[j].some((b) => overlap(a, b)))) out.push([sections[i].id, sections[j].id]);
    }
  }
  return out;
}

/** What stops this layout being raced, worst first; empty when it is ready. */
export function checkLayout(sections: readonly Section[]): Problem[] {
  const problems: Problem[] = [];
  const starts = sections.filter((s) => s.kind === 'start');
  if (starts.length === 0) problems.push({ text: 'It needs a start gantry', sections: [] });
  if (starts.length > 1) problems.push({ text: 'Only one start gantry', sections: starts.slice(1).map((s) => s.id) });
  if (sections.length > MAX_SECTIONS) problems.push({ text: `At most ${MAX_SECTIONS} sections`, sections: [] });
  const off = sections.filter((s) => !onTable(s));
  if (off.length > 0) problems.push({ text: 'Part of it hangs off the table', sections: off.map((s) => s.id) });
  const over = overlaps(sections);
  if (over.length > 0) problems.push({ text: 'Two sections overlap, or a bridge is too low', sections: [...new Set(over.flat())] });
  const wrongLevel = sections.filter((s) => s.level < 0 || s.level > MAX_LEVEL || s.level + s.rise < 0 || s.level + s.rise > MAX_LEVEL);
  if (wrongLevel.length > 0) problems.push({ text: 'A ramp goes too high or too low', sections: wrongLevel.map((s) => s.id) });
  const chains = chainsOf(sections);
  const open = openEnds(sections);
  if (open.length > 0) problems.push({ text: 'Join up the open ends', sections: [...new Set(open.map((e) => e.section.id))] });
  else if (chains.length > 1)
    problems.push({ text: 'It must be one loop', sections: chains.slice(1).flatMap((c) => c.runs.map((r) => r.section)) });
  if (starts.length === 1 && chains[0]?.closed) {
    const plain = (kind: string) => kind === 'straight' || kind === 'half' || kind === 'quarter';
    const runs = chains[0].runs;
    let behind = 0;
    for (let i = runs.length - 1; i > 0 && plain(runs[i].kind); i--) behind += runs[i].length;
    let ahead = 0;
    for (let i = 1; i < runs.length && plain(runs[i].kind); i++) ahead += runs[i].length;
    if (behind < GRID_BEHIND || behind + ahead + STRAIGHT < GRID_STRAIGHT - 1e-6) {
      problems.push({ text: 'The grid needs 700 mm of straight, some of it behind the gantry', sections: [starts[0].id], grid: true });
    }
  }
  return problems;
}

/** A section to add at an open end: `turn` for bends, `rise` for ramps. */
export interface Part {
  kind: SectionKind;
  turn: 1 | -1;
  rise: -1 | 0 | 1;
  bank: Bank;
}

/** `part` placed with its entry on `end` (or its exit, with `backwards`). */
export function attach(part: Part, end: End, id: number, backwards = false): Section {
  if (!backwards) return { id, ...part, x: end.x, z: end.z, dir: end.dir, level: end.level };
  // Lay it from the end going out, then turn it round so its exit is on the end.
  const out = exitOf(part.kind, -part.turn, end.x, end.z, end.dir);
  return { id, ...part, x: out.x, z: out.z, dir: turnDir(out.dir + 8), level: end.level - part.rise };
}

/** A whole layout in words, `kind` or `kind:LRUDbB` (left, right, up, down, banked 10° or 30°), laid end to end and centred on the table. */
export function layChain(words: readonly string[], dir: number): Section[] {
  const sections: Section[] = [];
  let x = 0;
  let z = 0;
  let level = 0;
  let d = dir;
  // A crossroads met a second time is already there.
  for (const word of words) {
    const [kind, flags = ''] = word.split(':') as [SectionKind | 'across', string?];
    if (kind === 'across') {
      x -= Math.sin(d * sixteenth) * SECTIONS.cross.length;
      z -= Math.cos(d * sixteenth) * SECTIONS.cross.length;
      continue;
    }
    const turn = flags.includes('R') ? -1 : 1;
    const rise = flags.includes('U') ? 1 : flags.includes('D') ? -1 : 0;
    const section: Section = {
      id: sections.length + 1,
      kind,
      x,
      z,
      dir: d,
      turn,
      level,
      rise,
      bank: flags.includes('B') ? 2 : flags.includes('b') ? 1 : 0,
    };
    sections.push(section);
    const out = exitOf(kind, turn, x, z, d);
    x = out.x;
    z = out.z;
    d = out.dir;
    level += rise;
  }
  const corners = sections.flatMap((s) => slabsOf(s).flatMap((slab) => slab.corners));
  const middle = (axis: 0 | 1) => (Math.min(...corners.map((c) => c[axis])) + Math.max(...corners.map((c) => c[axis]))) / 2;
  const dx = TABLE.x - middle(0);
  const dz = TABLE.z - middle(1);
  for (const s of sections) {
    s.x += dx;
    s.z += dz;
  }
  return sections;
}

/** Bytes per section in the share code: kind and flags, place, heading and level. */
const BYTES = 7;
/** Where the barriers sit in the flags. Pages from before there were any pass over them. */
const BARRIER_BITS = 5;

/** The layout as a short code for links, the network and the browser's storage. */
export function encodeLayout(sections: readonly Section[]): string {
  const bytes = new Uint8Array(1 + sections.length * BYTES);
  const view = new DataView(bytes.buffer);
  bytes[0] = 1;
  // Steep has a bit of its own beside the one for banked, so a page from before it lays the bend at 10°.
  sections.forEach((s, i) => {
    const o = 1 + i * BYTES;
    view.setUint8(o, SECTION_KINDS.indexOf(s.kind));
    view.setUint8(
      o + 1,
      (s.turn > 0 ? 1 : 0) | (s.bank ? 2 : 0) | ((s.rise + 1) << 2) | (s.bank === 2 ? 16 : 0) | ((s.barriers ?? 0) << BARRIER_BITS),
    );
    view.setInt16(o + 2, Math.round((s.x - TABLE.x) * 1e4));
    view.setInt16(o + 4, Math.round((s.z - TABLE.z) * 1e4));
    view.setUint8(o + 6, turnDir(s.dir) | (s.level << 4));
  });
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

/** The sections in a share code, numbered from 1, or null when it isn't one. */
export function decodeLayout(code: string): Section[] | null {
  if (!/^[\w-]{2,2000}$/.test(code)) return null;
  let text: string;
  try {
    text = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return null;
  }
  const count = (text.length - 1) / BYTES;
  if (text.charCodeAt(0) !== 1 || !Number.isInteger(count) || count > MAX_SECTIONS) return null;
  const view = new DataView(Uint8Array.from(text, (c) => c.charCodeAt(0)).buffer);
  const sections: Section[] = [];
  for (let i = 0; i < count; i++) {
    const o = 1 + i * BYTES;
    const kind = SECTION_KINDS[view.getUint8(o)];
    const flags = view.getUint8(o + 1);
    const rise = ((flags >> 2) & 3) - 1;
    const last = view.getUint8(o + 6);
    const level = last >> 4;
    const barriers = (flags >> BARRIER_BITS) & 3;
    if (!kind || rise > 1 || level > MAX_LEVEL) return null;
    sections.push({
      id: i + 1,
      kind,
      x: TABLE.x + view.getInt16(o + 2) / 1e4,
      z: TABLE.z + view.getInt16(o + 4) / 1e4,
      dir: last & 15,
      turn: flags & 1 ? 1 : -1,
      level,
      rise: (kind === 'ramp' ? rise : 0) as -1 | 0 | 1,
      bank: !(flags & 2) || !canBank(kind) ? 0 : flags & 16 ? 2 : 1,
      ...(barriers && canFence(kind) ? { barriers } : null),
    });
  }
  return sections;
}
