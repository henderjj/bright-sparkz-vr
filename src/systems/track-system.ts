import { createSystem, type Entity, Euler, type Mesh, PhysicsBody, PhysicsShape, PhysicsShapeType, PhysicsState } from '@iwsdk/core';
import { onSettingChange } from '../live-settings.js';
import { createColliderBox } from '../scene-assets/race-room.scene-asset.js';
import { createTrackMesh, trackColliders, trackGeometry } from '../scene-assets/track.scene-asset.js';
import { saveSettings, settings } from '../settings.js';
import { decodeLayout, encodeLayout, type Section } from '../sim/layout.js';
import type { Track } from '../sim/track.js';
import { layReady, READY_TRACKS, readyTrack, trackOf } from '../sim/tracks.js';
import { netLink } from './net-system.js';

/** The track on the table, for every system that needs it. The host's; the guest is sent it. */
export const course = {
  sections: layReady(0) as readonly Section[],
  /** The loop the cars drive. */
  track: readyTrack(0) as Track,
  code: '',
  name: READY_TRACKS[0].name,
  /** The ready-made track it is, or -1. */
  ready: 0,
  /** Goes up with each change of track. */
  version: 0,
  /** The same on both pages for the same track, 0 to 255: packets about another are dropped. */
  stamp: 0,
  /** The track changed under the cars: they go back to the grid. */
  changed: new Set<() => void>(),
};

/** A small number from a share code. */
function stampOf(code: string): number {
  let h = 7;
  for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) & 0xffff;
  return (h ^ (h >> 8)) & 0xff;
}

let active: TrackSystem | null = null;

/** Put a ready-made track (from 0) on the table; a guest asks the host to. */
export function chooseTrack(index: number): void {
  active?.ask(String(index + 1));
}

/** Put the track with this share code on the table; a guest asks the host to. */
export function chooseCode(code: string): void {
  active?.ask(code);
}

/**
 * The track on the table (docs/track-sections.md): one mesh and its
 * colliders, built from a layout. The host decides which track it is; the
 * guest is sent it on joining and at each change, and either may choose.
 */
export class TrackSystem extends createSystem({}) {
  private mesh!: Mesh;
  private colliders: Entity[] = [];
  private session = false;
  private shown: readonly Section[] = [];

  init(): void {
    active = this;
    this.mesh = createTrackMesh(course.sections, settings.style);
    this.world.createTransformEntity(this.mesh);
    course.code = encodeLayout(course.sections);
    this.lay();
    if (!this.use(settings.track)) this.use('1');

    netLink.events.set('course', (e) => {
      if (!netLink.isHost && typeof e.track === 'string') this.use(e.track);
    });
    netLink.events.set('course-ask', (e) => {
      if (netLink.isHost && typeof e.track === 'string') this.choose(e.track);
    });
    this.cleanupFuncs.push(
      onSettingChange((key) => {
        if (key === 'style') this.show(this.shown);
      }),
    );
    this.cleanupFuncs.push(() => {
      netLink.events.delete('course');
      netLink.events.delete('course-ask');
      if (active === this) active = null;
    });
    (window as unknown as { __track: unknown }).__track = {
      get name() {
        return course.name;
      },
      get version() {
        return course.version;
      },
      get code() {
        return course.code;
      },
      get lap() {
        return course.track.lap;
      },
      get sections() {
        return course.sections.length;
      },
      colliders: () => this.colliders.length,
      choose: (track: string) => this.ask(track),
    };
  }

  update(): void {
    if (netLink.connected === this.session) return;
    this.session = netLink.connected;
    if (this.session && netLink.isHost) this.send();
  }

  ask(track: string): void {
    if (netLink.connected && !netLink.isHost) netLink.sendEvent({ t: 'course-ask', track } as { t: string });
    else this.choose(track);
  }

  /** As the host (or alone): use this track, keep it for next time, and tell the guest. */
  private choose(track: string): void {
    if (!this.use(track)) return;
    settings.track = track;
    saveSettings({ track: track === '1' ? null : track });
    this.send();
  }

  private send(): void {
    if (netLink.connected)
      netLink.sendEvent({ t: 'course', track: course.ready >= 0 ? String(course.ready + 1) : course.code } as { t: string });
  }

  /** Lay the track named by `wanted` (1 to 6, or a share code). Returns false if it isn't a track that can be raced. */
  private use(wanted: string): boolean {
    const index = /^[1-9]$/.test(wanted) ? Number(wanted) - 1 : -1;
    if (index >= READY_TRACKS.length) return false;
    const sections = index >= 0 ? layReady(index) : decodeLayout(wanted);
    const track = sections && trackOf(sections);
    if (!track) {
      console.warn('[Track] not a track that can be raced');
      return false;
    }
    course.sections = sections;
    course.track = track;
    course.code = encodeLayout(sections);
    course.ready = index;
    course.name = index >= 0 ? READY_TRACKS[index].name : 'Your track';
    course.version++;
    course.stamp = stampOf(course.code);
    this.lay();
    console.info(`[Track] ${course.name}, ${sections.length} sections, ${track.lap.toFixed(2)} m`);
    for (const tell of course.changed) tell();
    return true;
  }

  /** Draw these sections on the table: a track being built, or the finished one again. */
  show(sections: readonly Section[]): void {
    this.shown = sections;
    this.mesh.geometry.dispose();
    this.mesh.geometry = trackGeometry(sections, settings.style);
  }

  private lay(): void {
    this.show(course.sections);
    for (const entity of this.colliders) entity.dispose();
    this.colliders.length = 0;
    const euler = new Euler(0, 0, 0, 'YXZ');
    for (const c of trackColliders(course.sections)) {
      const box = createColliderBox(c.size);
      box.name = 'Collider track';
      box.position.set(...c.center);
      box.quaternion.setFromEuler(euler.set(c.pitch, c.yaw, c.bank));
      const entity = this.world.createTransformEntity(box);
      entity.addComponent(PhysicsBody, { state: PhysicsState.Static });
      entity.addComponent(PhysicsShape, { shape: PhysicsShapeType.Box, dimensions: c.size, friction: 0.5 });
      this.colliders.push(entity);
    }
  }
}
