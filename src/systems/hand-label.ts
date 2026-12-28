import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Vector3 } from '@iwsdk/core';
import { PANEL_RENDER_ORDER } from './panel-ui.js';

/** The label's face, pixels. */
const FACE = [640, 208] as const;
/** Its width as a share of its distance from the eye, so it reads as easily across the table, and the least and most, m. */
const WIDE = 0.27;
const WIDTH_MIN = 0.16;
const WIDTH_MAX = 0.6;
/** The gap between what it names and its lower edge, m. */
const GAP = 0.05;

/**
 * The small sign over what a hand points at, saying what it is and what the
 * buttons do (docs/pointing.md). One for each hand, on a canvas of its own,
 * drawn again only when the words change.
 */
export class HandLabel {
  readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private ctx: CanvasRenderingContext2D;
  private texture: CanvasTexture;
  private title = '';
  private tip = '';

  constructor(side: 'left' | 'right') {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = FACE;
    this.ctx = canvas.getContext('2d')!;
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.mesh = new Mesh(
      new PlaneGeometry(1, FACE[1] / FACE[0]),
      new MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }),
    );
    this.mesh.name = `Pointer Label (${side})`;
    // Over the world and under the menus.
    this.mesh.renderOrder = PANEL_RENDER_ORDER - 1;
    this.mesh.visible = false;
  }

  /** What it says while it shows, for tests. */
  get text(): string {
    return this.mesh.visible ? [this.title, this.tip].filter((t) => t !== '').join('\n') : '';
  }

  /** Stand it over `at`, facing `eye`. */
  show(title: string, tip: string, at: Vector3, eye: Vector3): void {
    const { mesh } = this;
    if (title !== this.title || tip !== this.tip) {
      this.title = title;
      this.tip = tip;
      this.draw();
    }
    const width = Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, eye.distanceTo(at) * WIDE));
    mesh.scale.setScalar(width);
    mesh.position.copy(at);
    mesh.position.y += GAP + (width * FACE[1]) / FACE[0] / 2;
    mesh.lookAt(eye);
    mesh.visible = true;
  }

  hide(): void {
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }

  private draw(): void {
    const { ctx } = this;
    const [w, h] = FACE;
    const lines = this.tip === '' ? [] : this.tip.split('\n');
    // Only as tall as its words, from the bottom up.
    const tall = 84 + lines.length * 56 + (lines.length > 0 ? 8 : 0);
    const top = h - tall;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(43, 29, 18, 0.94)';
    ctx.fillRect(0, top, w, tall);
    ctx.strokeStyle = '#c9a03a';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, top + 3, w - 6, tall - 6);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffc23c';
    ctx.font = '800 56px sans-serif';
    ctx.fillText(this.title, w / 2, top + 46, w - 40);
    ctx.fillStyle = '#f2efe6';
    ctx.font = '600 40px sans-serif';
    lines.forEach((line, i) => ctx.fillText(line, w / 2, top + 108 + i * 54, w - 40));
    this.texture.needsUpdate = true;
  }
}
