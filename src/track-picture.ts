import { type Section } from './sim/layout.js';
import { type Line, pictureOf } from './sim/track-picture.js';
import { TRACK_WIDTH } from './sim/track.js';

/** Draws a track's plan on a canvas, for the menu (docs/saved-tracks.md). Every track fills its picture, whatever its size on the table. */

const BACKGROUND = '#dfe5dc';
const EDGE = '#ffffff';
const BANK_EDGE = '#e8a33d';
/** Road at table height, and higher up: lighter the higher it is. */
const ROADS = ['#33363b', '#3f4a5c', '#4b5f7f', '#5a76a3', '#6b8fc6', '#7fa8e6'];
const SLOT = '#c4cad2';
const CHANGE_SLOT = '#5fe0c4';
const START = '#d8342b';
/** Clear space round the track, and the edging each side of the road, as shares of the picture's height. */
const MARGIN = 0.07;
const EDGING = 0.016;
/** Lane changers' slots stand out. */
const CHANGERS = new Set(['change', 'changeCurve', 'swap', 'squeeze']);

export function drawTrackPicture(ctx: CanvasRenderingContext2D, sections: readonly Section[], width: number, height: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, width, height);
  const picture = pictureOf(sections);
  if (picture.roads.length === 0) return;
  const margin = height * MARGIN;
  const scale = Math.min(
    (width - 2 * margin) / (picture.maxX - picture.minX),
    (height - 2 * margin) / (picture.maxZ - picture.minZ),
    // A short track isn't blown up past this: the road stays a line, not a slab.
    height / 1,
  );
  const ox = width / 2 - ((picture.minX + picture.maxX) / 2) * scale;
  const oz = height / 2 - ((picture.minZ + picture.maxZ) / 2) * scale;
  /** `lap` carries the line on past both ends, px. */
  const stroke = (line: Line, color: string, lineWidth: number, lap = 0) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    const last = line.length - 1;
    line.forEach(([x, z], i) => {
      let px = ox + x * scale;
      let pz = oz + z * scale;
      if (lap > 0 && (i === 0 || i === last)) {
        const [nx, nz] = line[i === 0 ? 1 : last - 1];
        const length = Math.sqrt((x - nx) ** 2 + (z - nz) ** 2) || 1;
        px += ((x - nx) / length) * lap;
        pz += ((z - nz) / length) * lap;
      }
      if (i === 0) ctx.moveTo(px, pz);
      else ctx.lineTo(px, pz);
    });
    ctx.stroke();
  };
  ctx.lineJoin = 'round';
  const road = TRACK_WIDTH * scale;
  const edging = height * EDGING;
  const thin = Math.max(1, height / 180);
  // One height at a time, edging first, so a bridge's edging cuts across the road beneath and never across its own.
  for (const level of new Set(picture.roads.map((r) => r.height))) {
    const here = picture.roads.filter((r) => r.height === level);
    for (const r of here) stroke(r.middle, r.bank ? BANK_EDGE : EDGE, road);
    // Its ends lap over the joints, or a hairline shows at each.
    for (const r of here) stroke(r.middle, ROADS[Math.min(level, ROADS.length - 1)], road - 2 * edging, 1);
    for (const r of here) {
      const changer = CHANGERS.has(r.kind);
      for (const slot of r.slots) stroke(slot, changer ? CHANGE_SLOT : SLOT, changer ? thin * 1.5 : thin);
    }
  }
  const { start } = picture;
  if (!start) return;
  // The start line, and an arrowhead the way the cars go.
  ctx.setTransform(1, 0, 0, 1, ox + start.x * scale, oz + start.z * scale);
  ctx.rotate(-start.yaw);
  // Big enough to see on a small picture.
  const mark = Math.max(road, height * 0.13);
  ctx.fillStyle = START;
  ctx.fillRect(-mark * 0.62, -thin * 1.5, mark * 1.24, thin * 3);
  ctx.beginPath();
  ctx.moveTo(0, -mark * 0.85);
  ctx.lineTo(-mark * 0.36, -mark * 0.22);
  ctx.lineTo(mark * 0.36, -mark * 0.22);
  ctx.fill();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
