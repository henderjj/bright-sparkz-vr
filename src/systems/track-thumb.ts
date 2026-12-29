import { CanvasTexture, SRGBColorSpace } from '@iwsdk/core';
import { decodeLayout } from '../sim/layout.js';
import { drawTrackPicture, type PicturePalette } from '../track-picture.js';
import type { PanelUi } from './panel-ui.js';

/** A track's picture on a panel: its canvas is made when first shown and drawn on again for each track. */
export class TrackThumb {
  private texture: CanvasTexture<HTMLCanvasElement> | null = null;
  private code = '';

  constructor(
    private readonly ui: PanelUi,
    private readonly id: string,
    private readonly width: number,
    private readonly height: number,
    private readonly palette?: PicturePalette,
  ) {}

  show(code: string): void {
    if (code === this.code) return;
    this.code = code;
    let { texture } = this;
    if (!texture) {
      const canvas = document.createElement('canvas');
      canvas.width = this.width;
      canvas.height = this.height;
      texture = this.texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 4;
      // The panel sets how the picture lies in its frame.
      texture.matrixAutoUpdate = false;
      this.ui.asset.getElementById(this.id)?.setProperties({ src: texture, keepAspectRatio: false } as never);
    }
    const ctx = texture.image.getContext('2d');
    if (ctx) drawTrackPicture(ctx, decodeLayout(code) ?? [], this.width, this.height, this.palette);
    texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture?.dispose();
  }
}
