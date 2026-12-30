import { describe, expect, it } from 'vitest';
import { partsRackGeometry } from '../src/scene-assets/parts-rack.scene-asset.js';
import { trackColliders, trackGeometry } from '../src/scene-assets/track.scene-asset.js';
import { NO_SLOT } from '../src/scene-assets/track-material.js';
import { chainsOf } from '../src/sim/layout.js';
import { TABLE } from '../src/sim/play-area.js';
import { RACE_STYLES } from '../src/sim/slot-car.js';
import { createTrackPoint, Track, TRACK_THICKNESS } from '../src/sim/track.js';
import { layReady, READY_TRACKS } from '../src/sim/tracks.js';

/** How far the slot painted nearest (x, y, z) is from it, m: the `slots` of the road triangle it is on, as the graphics card blends them. */
function paintedAway(geometry: ReturnType<typeof trackGeometry>, x: number, y: number, z: number): number {
  const pos = geometry.getAttribute('position');
  const slots = geometry.getAttribute('slots');
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < pos.count; i += 3) {
    if (slots.getX(i) === NO_SLOT) continue;
    const [ax, az, bx, bz, cx, cz] = [0, 1, 2].flatMap((k) => [pos.getX(i + k), pos.getZ(i + k)]);
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    const b = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area;
    const c = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;
    const share = [1 - b - c, b, c];
    if (Math.min(...share) < -1e-3) continue;
    const height = share.reduce((sum, s, k) => sum + s * pos.getY(i + k), 0);
    if (Math.abs(height - y) > 0.004) continue;
    for (let n = 0; n < 4; n++) {
      const away = share.reduce((sum, s, k) => sum + s * slots.getComponent(i + k, n), 0);
      best = Math.min(best, Math.abs(away));
    }
  }
  return best;
}

describe('the track model', () => {
  it.each(READY_TRACKS.map((t, i) => [t.name, i] as const))('has its slots painted where the cars drive: %s', (_, index) => {
    const sections = layReady(index);
    const geometry = trackGeometry(sections);
    const p = createTrackPoint();
    let straight = 0;
    let bent = 0;
    for (const chain of chainsOf(sections)) {
      const track = new Track(chain.runs, chain.closed);
      for (const path of track.paths) {
        for (let d = 0.005; d < path.length; d += 0.031) {
          path.at(d, p);
          const away = paintedAway(geometry, p.x, TABLE.height + TRACK_THICKNESS + p.y, p.z);
          if (track.runs[path.runAt(d)].angle === 0) straight = Math.max(straight, away);
          else bent = Math.max(bent, away);
        }
      }
    }
    expect(straight).toBeLessThan(0.0004);
    // Bends are built from flat steps that cut the corner a little, and a bank is narrower from above. The slot reaches 1.8 mm either side.
    expect(bent).toBeLessThan(0.0014);
  });

  it('has a steep bend stand on boxes that never reach above its road', () => {
    const sections = layReady(1);
    const track = new Track(chainsOf(sections)[0].runs, true);
    const boxes = trackColliders(sections);
    const walls = boxes.filter((b) => b.size[1] > b.size[0]);
    expect(walls.length).toBeGreaterThan(4);
    for (const { center, size } of walls) {
      const heights = track.centre.segments.map((s) => track.surfaceAt(s, center[0], center[2])).filter((y) => !Number.isNaN(y));
      expect(Math.max(...heights) + TABLE.height + TRACK_THICKNESS - (center[1] + size[1] / 2)).toBeGreaterThan(0);
      expect(center[1] - size[1] / 2).toBeCloseTo(TABLE.height + TRACK_THICKNESS, 3);
    }
  });

  it.each(RACE_STYLES)('keeps what its material reads on the parts rack, and paints nothing on the wood: %s', (style) => {
    const geometry = partsRackGeometry(style);
    const count = geometry.getAttribute('position').count;
    const slots = geometry.getAttribute('slots');
    const edge = geometry.getAttribute('edge');
    expect(slots.count).toBe(count);
    expect(edge.count).toBe(count);
    // The first part is a shelf.
    expect([slots.getX(0), slots.getW(0), edge.getW(0)]).toEqual([NO_SLOT, NO_SLOT, 0]);
  });
});
