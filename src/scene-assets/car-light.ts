import {
  AdditiveBlending,
  Color,
  DynamicDrawUsage,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  type MeshLambertMaterial,
  type MeshStandardMaterial,
  ShaderMaterial,
  Vector3,
  Vector4,
} from '@iwsdk/core';
import { MAX_CARS } from '../sim/race.js';

/**
 * The light of the cars' lamps (docs/night.md), worked out for each pixel in
 * the materials of whatever they shine on. A light of three.js's own for each
 * lamp would cost every lit material on screen several times as much, and a
 * patch drawn on the track would not climb a bridge, bend up a bank or show on
 * the car in front. Here a pixel knows where it is from each car, and two
 * smooth curves say how much of the beams reaches it. By day it is skipped.
 *
 * All the materials share these values, which NightSystem sets each frame.
 */
export const carLight = {
  /** From the room to each car's own frame: its origin on the road under the middle of the body, nose towards -Z. */
  space: { value: Array.from({ length: MAX_CARS }, () => new Matrix4()) },
  /** For each car: how bright its headlamps and tail lamps are, and how far below its wheels their light still reaches, m (less than 0). */
  power: { value: Array.from({ length: MAX_CARS }, () => new Vector4()) },
  /** Half the distance between each car's headlamps, their height, and how far along they are, m; then the same of its tail lamps. */
  head: { value: Array.from({ length: MAX_CARS }, () => new Vector3()) },
  tail: { value: Array.from({ length: MAX_CARS }, () => new Vector3()) },
  /** The colour of its headlamps. */
  tint: { value: Array.from({ length: MAX_CARS }, () => new Color(1, 1, 1)) },
  /** How bright lamp faces glow (only on materials that have them). */
  glow: { value: 0 },
};

/** The beams end here, m ahead of the lamps: some 50 m at full size. */
export const BEAM_REACH = 1.6;

const VERTEX_PARS = /* glsl */ `
uniform mat4 lampSpace[ ${MAX_CARS} ];
varying vec3 vLampAt[ ${MAX_CARS} ];
varying vec3 vLampNormal[ ${MAX_CARS} ];
#ifdef LAMP_FACES
	attribute float glow;
	varying float vGlow;
#endif
`;

const VERTEX = /* glsl */ `
{
	vec4 lampAt = vec4( transformed, 1.0 );
	vec3 lampNormal = objectNormal;
	#ifdef USE_INSTANCING
		lampAt = instanceMatrix * lampAt;
		lampNormal = mat3( instanceMatrix ) * lampNormal;
	#endif
	lampAt = modelMatrix * lampAt;
	lampNormal = mat3( modelMatrix ) * lampNormal;
	for ( int i = 0; i < ${MAX_CARS}; i ++ ) {
		vLampAt[ i ] = ( lampSpace[ i ] * lampAt ).xyz;
		vLampNormal[ i ] = mat3( lampSpace[ i ] ) * lampNormal;
	}
}
#ifdef LAMP_FACES
	vGlow = glow;
#endif
`;

const FRAGMENT_PARS = /* glsl */ `
uniform vec4 lampPower[ ${MAX_CARS} ];
uniform vec3 lampHead[ ${MAX_CARS} ];
uniform vec3 lampTail[ ${MAX_CARS} ];
uniform vec3 lampTint[ ${MAX_CARS} ];
varying vec3 vLampAt[ ${MAX_CARS} ];
varying vec3 vLampNormal[ ${MAX_CARS} ];
#ifdef LAMP_FACES
	uniform float lampGlow;
	varying float vGlow;
#endif

// How much a face turned to 'normal' catches of light from the way 'to' points. The road lies almost edge on to the
// lamps, and real lamps make up for it by their strength: here anything not turned away gets a fair share.
float lampCatch( vec3 normal, vec3 to ) {
	float facing = dot( normal, to ) / max( length( normal ) * length( to ), 1e-6 );
	return 0.5 * smoothstep( -0.04, 0.02, facing ) + 0.5 * max( facing, 0.0 );
}

vec3 carLamps( vec4 power, vec3 head, vec3 tail, vec3 tint, vec3 at, vec3 normal ) {
	vec3 light = vec3( 0.0 );
	float ahead = head.z - at.z;
	if ( ahead > 0.0 && ahead < ${BEAM_REACH.toFixed(2)} ) {
		// Two beams side by side, each spreading as it goes, so that there are two pools close to the car and one further on.
		vec2 across = ( vec2( at.x ) + vec2( head.x, - head.x ) ) / ( 0.007 + 0.27 * ahead );
		vec2 beams = exp( - across * across );
		float up = ( at.y - head.y ) / ( 0.011 + 0.13 * ahead );
		float left = 1.0 - ahead / ${BEAM_REACH.toFixed(2)};
		float strength = ( beams.x + beams.y ) * exp( - up * up ) * left * left / ( 1.0 + 4.0 * ahead * ahead );
		light += tint * ( 11.0 * power.x * strength * lampCatch( normal, vec3( - at.x, head.y - at.y, ahead ) ) );
	}
	// A red glow on what is close behind.
	vec3 from = at - vec3( clamp( at.x, - tail.x, tail.x ), tail.yz );
	if ( from.z > -0.01 ) {
		float near = 1.0 / ( 1.0 + dot( from, from ) * 900.0 );
		light += vec3( 1.0, 0.04, 0.02 ) * ( 3.0 * power.y * near * near * smoothstep( -0.01, 0.012, from.z ) * lampCatch( normal, - from ) );
	}
	// Up on a bridge, the deck keeps it off the table below.
	return light * smoothstep( power.z - 0.03, power.z, at.y );
}
`;

const FRAGMENT = /* glsl */ `
for ( int i = 0; i < ${MAX_CARS}; i ++ ) {
	if ( lampPower[ i ].x > 0.0 ) {
		reflectedLight.directDiffuse += RECIPROCAL_PI * diffuseColor.rgb * carLamps( lampPower[ i ], lampHead[ i ], lampTail[ i ], lampTint[ i ], vLampAt[ i ], vLampNormal[ i ] );
	}
}
#ifdef LAMP_FACES
	// The paint shows a little too: a car's own light comes back to it off the road.
	totalEmissiveRadiance += max( vGlow, 0.05 ) * lampGlow * diffuseColor.rgb;
#endif
`;

/** Let the cars' lamps shine on what is drawn with `material`. `faces`: some of it is lamps, marked by the geometry's `glow`. */
export function litByCars<M extends MeshLambertMaterial | MeshStandardMaterial>(material: M, faces = false): M {
  const before = material.onBeforeCompile;
  // The parts of three.js's shaders are the same for each use of a material, so its own key only has to say which of ours it has.
  const key = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey') ? material.customProgramCacheKey() : '';
  if (faces) material.defines = { ...material.defines, LAMP_FACES: '' };
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.lampSpace = carLight.space;
    shader.uniforms.lampPower = carLight.power;
    shader.uniforms.lampHead = carLight.head;
    shader.uniforms.lampTail = carLight.tail;
    shader.uniforms.lampTint = carLight.tint;
    shader.uniforms.lampGlow = carLight.glow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\n${VERTEX}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${FRAGMENT}`);
  };
  material.customProgramCacheKey = () => `${key} car-light`;
  return material;
}

/**
 * The haze of light round each lit lamp: small balls, brightest where the
 * eye looks through the most of them, so they are the same thing to both eyes
 * and the car hides the half that is inside it. Seen from in front of the
 * lamp (its -Z) they are at their brightest. One draw call for all the cars.
 */
export function createLampGlows(count: number): InstancedMesh {
  const material = new ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec3 vNormalSeen;
      varying vec3 vToEye;
      varying vec3 vLight;
      void main() {
        mat4 place = modelViewMatrix * instanceMatrix;
        vec4 at = place * vec4( position, 1.0 );
        vNormalSeen = mat3( place ) * position;
        vToEye = - at.xyz;
        vec3 ahead = normalize( mat3( place ) * vec3( 0.0, 0.0, - 1.0 ) );
        float towards = max( dot( ahead, normalize( - place[ 3 ].xyz ) ), 0.0 );
        vLight = instanceColor * ( 0.4 + 0.6 * towards );
        gl_Position = projectionMatrix * at;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vNormalSeen;
      varying vec3 vToEye;
      varying vec3 vLight;
      void main() {
        float through = max( dot( normalize( vNormalSeen ), normalize( vToEye ) ), 0.0 );
        through *= through;
        // Added to the picture as it is shown, not as light: turned into that, its faint rim would show as an edge.
        gl_FragColor = vec4( vLight * through * through, 1.0 );
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  const mesh = new InstancedMesh(new IcosahedronGeometry(1, 2), material, count);
  mesh.name = 'Lamp Glows';
  mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.instanceColor.setUsage(DynamicDrawUsage);
  // They are wherever the cars are.
  mesh.frustumCulled = false;
  mesh.visible = false;
  return mesh;
}
