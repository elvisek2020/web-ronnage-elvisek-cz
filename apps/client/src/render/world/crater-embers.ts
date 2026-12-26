/**
 * M4.17: sparks over the floor of the ash cauldron, and the ash that comes down around its volcano. One draw call of points
 * that live in the vertex shader. Sparks rise and die where they are; flakes fall in a box that goes with the camera, thinner
 * the farther from the mountain. From afar the smoke speaks (`volcano.ts`). Decoration, no light.
 */
import type { VolcanoVisuals } from '@ronnage/content-schema';
import {
  BufferGeometry,
  CustomBlending,
  Float32BufferAttribute,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Points,
  ShaderMaterial,
  Vector2,
  type Vector3,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { hash01 } from './ground-palette';

const SPARKS = 130;
/** Height a spark climbs to (m) and the camera distance from which none are drawn. */
const RISE_M = 13;
const VIEW_M = 150;
/** Box of the flakes around the camera (m). */
const BOX = 'vec3( 74.0, 34.0, 74.0 )';

const VERTEX = `
uniform float uTime;
uniform vec3 uWind;
uniform vec2 uMiddle;
uniform float uSparksOn;
uniform float uAshM;
attribute vec4 spark;
attribute float ash;
varying float vLife;
varying float vAsh;
void main() {
  vAsh = ash * ( 0.5 + 0.9 * spark.w );
  vec3 p = position;
  if ( ash > 0.5 ) {
    vec2 wind = uWind.xz * ( 0.35 + uWind.y );
    vec3 way = vec3( wind.x * 1.7, -0.7 - 0.5 * spark.y, wind.y * 1.7 ) * uTime;
    way.xz += vec2( sin( uTime * 0.7 + spark.x * 40.0 ), cos( uTime * 0.6 + spark.z * 40.0 ) ) * 0.8;
    // Mostly in front of the camera.
    vec3 ahead = cameraPosition - vec3( viewMatrix[ 0 ][ 2 ], viewMatrix[ 1 ][ 2 ], viewMatrix[ 2 ][ 2 ] ) * 16.0;
    vec3 lo = ahead - ${BOX} * vec3( 0.5, 0.6, 0.5 );
    p = lo + mod( spark.xyz * ${BOX} + way - lo, ${BOX} );
    vec3 side = abs( p - ahead ) / ${BOX};
    vLife = ( 1.0 - smoothstep( uAshM * 0.55, uAshM, distance( p.xz, uMiddle ) ) )
      * ( 1.0 - smoothstep( 0.36, 0.5, max( side.x, side.z ) ) ) * smoothstep( 2.5, 6.0, distance( p, cameraPosition ) );
  } else {
    float life = fract( spark.w + uTime * spark.z );
    p.y += life * ${RISE_M.toFixed(1)} * ( 0.5 + 0.5 * spark.x );
    p.x += sin( uTime * 0.9 + spark.y * 6.2831 ) * 0.9 * life + life * 1.6;
    p.z += cos( uTime * 0.7 + spark.x * 6.2831 ) * 0.9 * life;
    vLife = uSparksOn * smoothstep( 0.0, 0.12, life ) * ( 1.0 - smoothstep( 0.55, 1.0, life ) ) * ( 0.65 + 0.35 * sin( uTime * 9.0 + spark.y * 40.0 ) );
  }
  vec4 mv = viewMatrix * vec4( p, 1.0 );
  gl_Position = projectionMatrix * mv;
  float far = max( -mv.z, 1.0 );
  gl_PointSize = vLife < 0.01 ? 0.0 : ash > 0.5 ? clamp( ( 70.0 + 80.0 * spark.x ) / far, 2.0, 8.0 ) : clamp( ( 70.0 + 60.0 * spark.y ) / far, 1.5, 9.0 );
}`;
const FRAGMENT = `
uniform vec3 uHaze;
varying float vLife;
varying float vAsh;
void main() {
  float r = length( gl_PointCoord - 0.5 ) * 2.0;
  float a = ( 1.0 - smoothstep( 0.15, 1.0, r ) ) * vLife;
  if ( a < 0.01 ) discard;
  // Flakes from dark to pale in the light of the haze, sparks only add light.
  if ( vAsh > 0.1 ) gl_FragColor = vec4( uHaze * vAsh * a * 0.8, a * 0.8 );
  else gl_FragColor = vec4( vec3( 1.0, 0.42, 0.1 ) * a * a * 1.5, 0.0 );
}`;

export interface CraterEmbers {
  readonly points: Points;
  update(timeS: number, camera: Vector3): void;
  dispose(): void;
}

/** Sparks on a disc of `radius` metres around (x, z), and flakes of ash up to `ash.radius_m` around it. */
export function createCraterEmbers(
  x: number,
  z: number,
  radius: number,
  heightAt: (x: number, z: number) => number,
  { uniforms, ash }: { uniforms: AtmosphereUniforms; ash: VolcanoVisuals['ash'] | null },
): CraterEmbers {
  const count = SPARKS + (ash?.flakes ?? 0);
  const positions = new Float32Array(count * 3);
  const sparks = new Float32Array(count * 4);
  const kinds = new Float32Array(count).fill(1, SPARKS);
  for (let i = 0; i < SPARKS; i++) {
    const angle = hash01(i, 0, 211) * Math.PI * 2;
    const r = radius * Math.sqrt(hash01(i, 1, 211));
    const [px, pz] = [x + Math.cos(angle) * r, z + Math.sin(angle) * r];
    positions.set([px, heightAt(px, pz) + 0.1, pz], i * 3);
    sparks.set(
      [hash01(i, 2, 211), hash01(i, 3, 211), 0.09 + 0.1 * hash01(i, 4, 211), hash01(i, 5, 211)],
      i * 4,
    );
  }
  for (let i = SPARKS; i < count; i++) {
    sparks.set(
      [2, 3, 4, 5].map((k) => hash01(i, k, 211)),
      i * 4,
    );
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('spark', new Float32BufferAttribute(sparks, 4));
  geometry.setAttribute('ash', new Float32BufferAttribute(kinds, 1));
  const time = { value: 0 };
  const sparksOn = { value: 1 };
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uTime: time,
      uSparksOn: sparksOn,
      uAshM: { value: ash?.radius_m ?? 1 },
      uMiddle: { value: new Vector2(x, z) },
      uWind: uniforms.uWind,
      uHaze: uniforms.uFogColor,
    },
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
  });
  material.name = 'landmarks:sparks';
  const points = new Points(geometry, material);
  points.name = 'landmarks:sparks';
  points.renderOrder = 3;
  // The flakes are wherever the camera is.
  points.frustumCulled = false;
  const viewM = Math.max(VIEW_M, ash?.radius_m ?? 0);
  return {
    points,
    update(timeS, camera) {
      const distance = Math.hypot(camera.x - x, camera.z - z);
      points.visible = distance < viewM;
      sparksOn.value = distance < VIEW_M ? 1 : 0;
      time.value = timeS;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
