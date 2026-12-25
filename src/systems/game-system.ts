import {
  CanvasTexture,
  createSystem,
  type Entity,
  Mesh,
  MeshBasicMaterial,
  PhysicsBody,
  PhysicsShape,
  PhysicsShapeType,
  PhysicsState,
  PlaneGeometry,
  SRGBColorSpace,
} from '@iwsdk/core';
import { BLOCK_SIZE, createBlock, createColliderBox, ROOM_COLLIDERS } from '../scene-assets/race-room.scene-asset.js';
import { settings } from '../settings.js';
import { ROOM } from '../sim/play-area.js';
import { netLink } from './net-system.js';
import { ThrowablesSystem } from './throwables-system.js';

let active: GameSystem | null = null;

/** Put the test blocks back on the table, for both players. */
export function resetBlocks(): void {
  active?.resetBlocks(true);
}

/**
 * The race room: its static colliders, the name on the wall, and, with
 * `?blocks=`, loose blocks on the table. Blocks aren't part of the game: the
 * two-player tests throw and catch them, to keep the shared loose objects
 * (ThrowablesSystem) working for the crashed cars of build step 2.
 *
 * The slot car is SlotCarSystem's.
 */
export class GameSystem extends createSystem({}) {
  readonly blocks: Entity[] = [];
  private throws: ThrowablesSystem | undefined;
  /** The blocks have been put on the table (on the first frame, once ThrowablesSystem has them). */
  private placed = false;

  init(): void {
    active = this;
    this.cleanupFuncs.push(() => {
      if (active === this) active = null;
    });
    for (const collider of ROOM_COLLIDERS) {
      const mesh = createColliderBox(collider.size);
      mesh.name = `Collider ${collider.name}`;
      mesh.position.set(...collider.center);
      mesh.rotation.y = collider.yaw ?? 0;
      const entity = this.world.createTransformEntity(mesh);
      entity.addComponent(PhysicsBody, { state: PhysicsState.Static });
      entity.addComponent(PhysicsShape, { shape: PhysicsShapeType.Box, dimensions: collider.size, friction: 0.5 });
    }
    for (let i = 0; i < settings.blocks; i++) {
      const block = createBlock(i);
      // ThrowablesSystem puts them on the table; until then they wait in a row above it.
      block.position.set((i - settings.blocks / 2) * (BLOCK_SIZE + 0.05), 1.5, ROOM.z);
      const entity = this.world.createTransformEntity(block);
      entity.addComponent(PhysicsBody, { state: PhysicsState.Dynamic, angularDamping: 0.2 });
      entity.addComponent(PhysicsShape, {
        shape: PhysicsShapeType.Box,
        dimensions: [BLOCK_SIZE, BLOCK_SIZE, BLOCK_SIZE],
        density: 500,
        friction: 0.6,
        restitution: 0.2,
      });
      this.blocks.push(entity);
    }
    this.createSign();

    netLink.events.set('blocks', () => this.resetBlocks(false));
    this.cleanupFuncs.push(() => netLink.events.delete('blocks'));
    (window as unknown as { __game: unknown }).__game = { resetBlocks };
  }

  update(): void {
    if (this.placed) return;
    this.throws ??= this.world.getSystem(ThrowablesSystem);
    if (!this.throws) return;
    this.placed = true;
    this.throws.resetBlocks();
  }

  resetBlocks(ask: boolean): void {
    if (ask && netLink.connected) netLink.sendEvent({ t: 'blocks' });
    this.throws?.resetBlocks();
  }

  /** The game's name on the far wall, drawn once. */
  private createSign(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#15181d';
    ctx.fillRect(0, 0, 1024, 256);
    ctx.strokeStyle = '#c89b3c';
    ctx.lineWidth = 12;
    ctx.strokeRect(14, 14, 996, 228);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 900 132px sans-serif';
    ctx.fillStyle = '#ffb43c';
    ctx.fillText('BRIGHT SPARKZ', 512, 136, 930);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const mesh = new Mesh(new PlaneGeometry(2.4, 0.6), new MeshBasicMaterial({ map: texture }));
    mesh.name = 'Wall Sign';
    mesh.position.set(ROOM.x, 1.95, ROOM.z - ROOM.length / 2 + 0.02);
    this.world.createTransformEntity(mesh);
  }
}
