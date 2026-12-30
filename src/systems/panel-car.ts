import { type BufferGeometry, Group, type Matrix4, type Mesh, Mesh as ThreeMesh, type MeshBasicMaterial, type Object3D } from '@iwsdk/core';
import { createDepthReset, createPanelPaint, panelLight, RELIEF } from '../scene-assets/panel-car.scene-asset.js';
import { carGeometry } from '../scene-assets/slot-car.scene-asset.js';
import { CARS, type CarModel } from '../sim/slot-car.js';
import { PANEL_RENDER_ORDER, type PanelUi } from './panel-ui.js';

/** After the panel and before the pointer's beam. */
const RESET_ORDER = PANEL_RENDER_ORDER + 0.2;
const CAR_ORDER = PANEL_RENDER_ORDER + 0.4;
/** A pixel of the panel, in the panel's own units (UIKit's pixel size). */
const PIXEL = 0.01;
/** How far the cars' noses are tipped down, so their roofs show, rad. */
const TIP = 0.38;
/** The angle a car that isn't turning stands at, rad. */
const STILL = -0.95;
/** How fast one turns, rad a second. */
const SPIN = 0.55;
/** The share of its frame a car fills. */
const FILL = 0.84;
const LONGEST = Math.max(...Object.values(CARS).map((c) => c.size.length));

/** An element of a panel (UIKit): its size in pixels, and where its middle is in the panel's own units. */
interface Framed {
  size: { peek(): readonly [number, number] | undefined };
  globalMatrix: { peek(): Matrix4 | undefined };
}

/** One car standing in a frame on the panel. */
export class PanelCar {
  readonly holder = new Group();
  private readonly turn = new Group();
  readonly mesh: Mesh;
  private frame: Framed | null = null;
  private frameId = '';
  model: CarModel | null = null;

  constructor(
    private readonly ui: PanelUi,
    material: MeshBasicMaterial,
    private readonly turning: boolean,
  ) {
    this.mesh = new ThreeMesh(undefined, material);
    this.mesh.name = 'Panel Car';
    this.mesh.renderOrder = CAR_ORDER;
    this.mesh.rotation.y = STILL;
    this.turn.rotation.x = TIP;
    this.turn.add(this.mesh);
    this.holder.add(this.turn);
    this.holder.visible = false;
  }

  /** Stand it in the frame of element `id`, or take it away. */
  show(id: string, model: CarModel | null): void {
    this.model = id ? model : null;
    if (id === this.frameId) return;
    this.frameId = id;
    this.frame = (this.ui.asset.getElementById(id) as unknown as Framed | undefined) ?? null;
  }

  /** Keep it in its frame, wherever the panel's layout has put that. */
  update(geometry: BufferGeometry | null, delta: number): void {
    const size = this.frame?.size.peek();
    const place = this.frame?.globalMatrix.peek();
    this.holder.visible = false;
    if (!this.model || !geometry || !size || !place || size[0] <= 0) return;
    this.holder.visible = true;
    this.mesh.geometry = geometry;
    if (this.turning) this.mesh.rotation.y += SPIN * delta;
    // Halfway between their true sizes side by side and all filling their frames.
    const { length, height } = CARS[this.model].size;
    const scale = (size[0] * PIXEL * FILL) / ((length + LONGEST) / 2);
    this.holder.scale.set(scale, scale, scale * RELIEF);
    // Its middle in the middle of the frame, and all of it in front of the panel.
    this.holder.position.setFromMatrixPosition(place);
    this.holder.position.y -= (height / 2) * scale;
    this.holder.position.z += (length / 2) * scale * RELIEF;
  }
}

/**
 * The cars on a panel. The ones of a model share its geometry, which is made
 * again when the paint or number changes: one model a frame, so a change
 * never holds up a frame by more than one car's worth of modelling.
 */
export class PanelCars {
  private readonly paint = createPanelPaint();
  private readonly reset = createDepthReset(this.paint);
  private readonly root = new Group();
  private readonly cars: PanelCar[] = [];
  private readonly shapes = new Map<CarModel, { geometry: BufferGeometry; look: string }>();
  private look = '';
  private color = 0;
  private number = 0;

  /** What the panel's root stands in: the scene in VR, and a place in front of the camera on the flat page. The cars go with it. */
  private readonly panel: Object3D;

  constructor(
    private readonly ui: PanelUi,
    rootId: string,
    cleanups: (() => void)[],
  ) {
    this.panel = (ui.asset.getElementById(rootId) as unknown as Object3D).parent!;
    this.root.name = 'Panel Cars';
    this.reset.renderOrder = RESET_ORDER;
    this.root.add(this.reset);
    // The pointer goes through them to the buttons they stand on.
    Object.assign(this.root, { pointerEvents: 'none', intersectChildren: false });
    this.panel.add(this.root);
    cleanups.push(() => {
      this.root.removeFromParent();
      for (const { geometry } of this.shapes.values()) geometry.dispose();
      this.reset.geometry.dispose();
      this.paint.dispose();
    });
  }

  add(turning = false): PanelCar {
    const car = new PanelCar(this.ui, this.paint, turning);
    this.cars.push(car);
    this.root.add(car.holder);
    return car;
  }

  /** The player's colour and number, on every car. */
  wear(color: number, number: number): void {
    this.color = color;
    this.number = number;
    this.look = `${color}/${number}`;
  }

  /** Cars standing on the panel now (tests). */
  get standing(): number {
    return this.cars.filter((c) => c.holder.visible).length;
  }

  update(delta: number, shown: boolean): void {
    this.root.visible = shown;
    // In VR the panel is among the things in the room, and so are they.
    this.reset.visible = !this.ui.standing;
    if (!shown) return;
    const { panel } = this;
    panel.updateWorldMatrix(true, false);
    panelLight.facing.value.setFromMatrixColumn(panel.matrixWorld, 2).normalize();
    panelLight.from.value.set(-0.45, 0.8, 0.55).normalize().transformDirection(panel.matrixWorld);
    this.model();
    for (const car of this.cars) car.update((car.model && this.shapes.get(car.model)?.geometry) || null, delta);
  }

  /** Make one car's shape, if one on show has the wrong paint or none. */
  private model(): void {
    for (const { model } of this.cars) {
      if (!model) continue;
      const shape = this.shapes.get(model);
      if (shape?.look === this.look) continue;
      const geometry = carGeometry({ model, paint: this.color, number: this.number, magnet: 'none' });
      shape?.geometry.dispose();
      this.shapes.set(model, { geometry, look: this.look });
      return;
    }
  }
}
