import { createSystem, type Entity, Euler, Mesh, PhysicsBody, PhysicsShape, PhysicsShapeType, PhysicsState } from '@iwsdk/core';
import { onSettingChange } from '../live-settings.js';
import { createColliderBox } from '../scene-assets/race-room.scene-asset.js';
import { barrierCollider, createTrackMesh, trackColliders, trackGeometry } from '../scene-assets/track.scene-asset.js';
import { saveSettings, settings } from '../settings.js';
import { decodeLayout, encodeLayout, type Section } from '../sim/layout.js';
import type { Track } from '../sim/track.js';
import { cleanName } from '../saved-tracks.js';
import { layReady, READY_TRACKS, readyTrack, trackOf } from '../sim/tracks.js';
import { netLink } from './net-system.js';

/** The track on the table, for every system that needs it. The host's; the guest is sent it. */
export const course = {
  sections: layReady(0) as readonly Section[],
  /** The loop the cars drive. */
  track: readyTrack(0) as Track,
  code: '',
  name: READY_TRACKS[0].name,
  /** The name its owner gave it, or '' if it is ready-made or has none. */
  title: '',
  /** The named track this one was made from by building on it, or ''. */
  from: '',
  /** The ready-made track it is, or -1. */
  ready: 0,
  /** Goes up with each change of track. */
  version: 0,
  /** The same on both pages for the same track, 0 to 255: packets about another are dropped. */
  stamp: 0,
  /** The track changed under the cars: they go back to the grid. */
  changed: new Set<() => void>(),
  /** Only its name changed. */
  renamed: new Set<() => void>(),
};

const BARRIER_FRICTION = 0.15;

/** A small number from a share code. */
function stampOf(code: string): number {
  let h = 7;
  for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) & 0xffff;
  return (h ^ (h >> 8)) & 0xff;
}

const titleIn = (e: { title?: unknown }) => (typeof e.title === 'string' ? e.title : '');

let active: TrackSystem | null = null;

/** Put a ready-made track (from 0) on the table; a guest asks the host to. */
export function chooseTrack(index: number): void {
  active?.ask(String(index + 1));
}

/** Put the track with this share code on the table; a guest asks the host to. `fresh`: it wasn't made from the one there now. */
export function chooseCode(code: string, title = '', fresh = false): void {
  active?.ask(code, title, fresh);
}

/** The track on the table was saved under this name: tell the opponent too, if it is this page's to say. */
export function nameCourse(title: string): void {
  active?.rename(title);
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
    if (!this.use(settings.track, settings.title)) this.use('1');

    netLink.events.set('course', (e) => {
      if (!netLink.isHost && typeof e.track === 'string') this.use(e.track, titleIn(e), e.fresh === true);
    });
    netLink.events.set('course-ask', (e) => {
      if (netLink.isHost && typeof e.track === 'string') this.choose(e.track, titleIn(e), e.fresh === true);
    });
    netLink.events.set('course-name', (e) => {
      if (netLink.isHost || course.ready >= 0) return;
      this.call(titleIn(e));
      for (const tell of course.renamed) tell();
    });
    this.cleanupFuncs.push(
      onSettingChange((key) => {
        if (key === 'style') this.show(this.shown);
      }),
    );
    this.cleanupFuncs.push(() => {
      netLink.events.delete('course');
      netLink.events.delete('course-ask');
      netLink.events.delete('course-name');
      if (active === this) active = null;
    });
    (window as unknown as { __track: unknown }).__track = {
      get name() {
        return course.name;
      },
      get title() {
        return course.title;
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
      choose: (track: string, title?: string) => this.ask(track, title),
    };
  }

  update(): void {
    if (netLink.connected === this.session) return;
    this.session = netLink.connected;
    if (this.session && netLink.isHost) this.send();
  }

  ask(track: string, title = '', fresh = false): void {
    if (netLink.connected && !netLink.isHost) netLink.sendEvent({ t: 'course-ask', track, title, fresh } as { t: string });
    else this.choose(track, title, fresh);
  }

  /** As the host (or alone): use this track, keep it for next time, and tell the guest. */
  private choose(track: string, title: string, fresh: boolean): void {
    if (!this.use(track, title, fresh)) return;
    settings.track = track;
    saveSettings({ track: track === '1' ? null : track, title: course.title || null });
    this.send(fresh);
  }

  /** The track stays as it is, under another name: the cars drive on. A guest's name for it is their own. */
  rename(title: string): void {
    if (course.ready >= 0) return;
    this.call(title);
    for (const tell of course.renamed) tell();
    if (netLink.connected && !netLink.isHost) return;
    saveSettings({ title: course.title || null });
    if (netLink.connected) netLink.sendEvent({ t: 'course-name', title: course.title } as { t: string });
  }

  private call(title: string): void {
    course.title = cleanName(title);
    course.name = course.title || 'Your track';
  }

  private send(fresh = false): void {
    if (!netLink.connected) return;
    const track = course.ready >= 0 ? String(course.ready + 1) : course.code;
    netLink.sendEvent({ t: 'course', track, title: course.title, fresh } as { t: string });
  }

  /** Lay the track named by `wanted` (1 to 6, or a share code). Returns false if it isn't a track that can be raced. */
  private use(wanted: string, title = '', fresh = false): boolean {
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
    course.from = title || fresh ? '' : course.title || course.from;
    this.call(index >= 0 ? '' : title);
    if (index >= 0) {
      course.name = READY_TRACKS[index].name;
      course.from = '';
    }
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
    // The barriers are one solid mesh, however many there are. Slippery, so a car slides along them rather than climbing.
    const barriers = barrierCollider(course.sections);
    if (!barriers) return;
    const solid = new Mesh(barriers);
    solid.name = 'Collider barriers';
    solid.visible = false;
    const entity = this.world.createTransformEntity(solid);
    entity.addComponent(PhysicsBody, { state: PhysicsState.Static });
    entity.addComponent(PhysicsShape, { shape: PhysicsShapeType.TriMesh, friction: BARRIER_FRICTION, restitution: 0.1 });
    this.colliders.push(entity);
  }
}
