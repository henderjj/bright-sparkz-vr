import { BufferGeometry, Mesh, MeshBasicMaterial, Vector3, type WebGLRenderer } from '@iwsdk/core';

/**
 * The cars on the set-up screen: the game's own models, squashed towards the
 * panel like a coin's relief, so a turning car never reaches out at the
 * player or sinks through the screen.
 */

/** How deep a car on a panel is, as a share of its real depth. */
export const RELIEF = 0.3;

/** Where the panels face and are lit from, in the world: every car on a panel shares them. */
export const panelLight = { facing: { value: new Vector3(0, 0, 1) }, from: { value: new Vector3(0, 1, 0) } };

/**
 * Paint lit from the panel's upper left whichever way the panel stands, and
 * as if the car weren't squashed: squashing turns every face towards the
 * player, and the room's lights would leave it flat grey. Transparent only so
 * three.js draws it after the panel, which is too.
 */
export function createPanelPaint(): MeshBasicMaterial {
  const material = new MeshBasicMaterial({ vertexColors: true, transparent: true, toneMapped: false });
  material.name = 'Panel Paint';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.panelFacing = panelLight.facing;
    shader.uniforms.panelLight = panelLight.from;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 panelFacing;\nuniform vec3 panelLight;')
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        vec3 lit = mat3(modelMatrix) * normal;
        lit += panelFacing * dot(panelFacing, lit) * ${(1 / RELIEF - 1).toFixed(4)};
        lit = normalize(lit);
        vColor.rgb *= 0.42 + 0.75 * max(dot(lit, panelLight), 0.0) + 0.16 * max(dot(lit, panelFacing), 0.0);`,
      );
  };
  return material;
}

/**
 * Drawn just before the cars, it forgets how near everything drawn so far
 * is: on the flat page a panel is drawn over the world, and its cars have to be too.
 */
export function createDepthReset(paint: MeshBasicMaterial): Mesh {
  // Nothing to draw: the cars' own paint, so no shader is made for it.
  const mesh = new Mesh(new BufferGeometry(), paint);
  mesh.name = 'Panel Depth Reset';
  mesh.frustumCulled = false;
  mesh.onBeforeRender = (renderer: WebGLRenderer) => {
    renderer.state.buffers.depth.setMask(true);
    renderer.clearDepth();
  };
  return mesh;
}
