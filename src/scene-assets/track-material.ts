import { BufferAttribute, type BufferGeometry, Color, MeshLambertMaterial } from '@iwsdk/core';
import { litByCars } from './car-light.js';

/**
 * The track's material (docs/track-sections.md#smooth-rails): the vertex
 * colours of any low-poly model, with the slots, their rails, the edge lines
 * and the kerbs painted on the road in the shader.
 *
 * They are 2.5 to 3.6 mm wide, about a pixel or less across the table. Drawn
 * as faces, each pixel's four samples hit or miss them by chance as the head
 * moves, and they shimmer. Here each pixel works out how much of it a stripe
 * covers and mixes that much of its colour in, so a stripe too thin to see
 * fades instead of breaking up. No blending, textures or extra draw calls.
 *
 * Geometry gives two attributes at each corner (`mergeParts` keeps them):
 * - `slots`: how far left it is of up to four slots, m (`NO_SLOT` for none);
 * - `edge`: the kerb's colour, and how far it is from the middle of the road, m (0: no lines or kerbs).
 */

/** Half the slot's width, and how far its rails reach from its middle, m. */
export const SLOT_HALF = 0.0018;
export const RAIL_OUT = 0.0052;
/** The edge lines, from and to this far from the middle of the road, m. */
export const EDGE_LINE = [0.0685, 0.071] as const;
/** Further from a slot than any pixel reaches, m. */
export const NO_SLOT = 1;
/** Stripes are smoothed over this many pixels: a little over one, as the headset's lenses resample the picture. */
const SMOOTH = 1.25;

const RAIL = new Color(0xc4cad2);
const SLOT = new Color(0x0c0d0f);
const LINE = new Color(0xe9e6dc);

/** The square root of a colour, for the shader: close to how the screen stores it, as the headset mixes a pixel's samples. */
const root = (c: Color) => `vec3( ${[c.r, c.g, c.b].map((v) => Math.sqrt(v).toFixed(5)).join(', ')} )`;

const VERTEX_PARS = /* glsl */ `
attribute vec4 slots;
attribute vec4 edge;
varying vec4 vSlots;
varying vec4 vEdge;
`;

const FRAGMENT_PARS = /* glsl */ `
varying vec4 vSlots;
varying vec4 vEdge;

// The share of a pixel 'width' across, at 'across' from a stripe's middle, that a stripe reaching 'half_' either side covers.
vec4 stripe( vec4 across, vec4 width, float half_ ) {
	return clamp( ( min( across + 0.5 * width, half_ ) - max( across - 0.5 * width, - half_ ) ) / width, 0.0, 1.0 );
}

float most( vec4 v ) {
	return max( max( v.x, v.y ), max( v.z, v.w ) );
}
`;

const FRAGMENT_PAINT = /* glsl */ `
{
	vec4 dx = dFdx( vSlots );
	vec4 dy = dFdy( vSlots );
	vec4 width = max( ${SMOOTH.toFixed(2)} * sqrt( dx * dx + dy * dy ), vec4( 1e-6 ) );
	float edgeWidth = max( ${SMOOTH.toFixed(2)} * length( vec2( dFdx( vEdge.w ), dFdy( vEdge.w ) ) ), 1e-6 );
	vec2 beyond = clamp( ( vEdge.w - vec2( ${EDGE_LINE[0]}, ${EDGE_LINE[1]} ) ) / edgeWidth + 0.5, 0.0, 1.0 );
	// Mixed as square roots: mixing light itself makes far-off rails glow and hides the slot between them.
	vec3 road = sqrt( diffuseColor.rgb );
	road += ( ${root(LINE)} - road ) * beyond.x;
	road += ( sqrt( vEdge.rgb ) - road ) * beyond.y;
	// The rails' share is what is left of the pixel between the slot and the road.
	float slot = most( stripe( vSlots, width, ${SLOT_HALF} ) );
	float rails = max( most( stripe( vSlots, width, ${RAIL_OUT} ) ) - slot, 0.0 );
	road = road * ( 1.0 - slot - rails ) + ${root(RAIL)} * rails + ${root(SLOT)} * slot;
	diffuseColor.rgb = road * road;
}
`;

/** Give a model without any road what the material reads, so that nothing is painted on it. */
export function plainForTrack(geometry: BufferGeometry): BufferGeometry {
  const { count } = geometry.getAttribute('position');
  geometry.setAttribute('slots', new BufferAttribute(new Float32Array(count * 4).fill(NO_SLOT), 4));
  geometry.setAttribute('edge', new BufferAttribute(new Float32Array(count * 4), 4));
  return geometry;
}

export function createTrackMaterial(): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  material.name = 'Track';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSlots = slots;\nvEdge = edge;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT_PAINT}`);
  };
  material.customProgramCacheKey = () => 'track';
  return litByCars(material);
}
