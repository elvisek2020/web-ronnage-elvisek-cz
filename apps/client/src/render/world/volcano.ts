/**
 * What rises over the volcano around Popelný kotel: a column of smoke that leans with the wind, lit from below at night, and
 * the light over its mouth. One draw call of camera-facing clouds on every quality, no light, no texture. The mountain breathes
 * in its sleep: a swell of thicker smoke starts with every breath and travels up, the veins of the face (`crater-net.ts`) follow
 * the same beat. The column is far taller than the view of `low` is deep, so it is never cut at the far plane.
 */
import type { VolcanoVisuals } from '@ronnage/content-schema';
import { CRATER, VOLCANO_LOOK } from '@ronnage/shared';
import {
  Color,
  CustomBlending,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
  Sphere,
  Vector2,
  Vector3,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { drawOnceCovered } from '../warm-draw';
import { TERRAIN_VOLCANO } from './crater-net';
import { hash01 } from './ground-palette';
import { glslFloat as f } from './shader-chunks';

/** The smoke comes over the edge of the fire this far over the floor (m). */
const MOUTH_M = 34;
/** Height of the light over the mouth (m over the place the smoke rises from). */
const GLOW_UP_M = 6;
/** The light over the mouth is for those who look from afar: camera distances where it begins (m). */
const GLOW_FROM_M: readonly [number, number] = [90, 230];
/** The wind turns and the column follows at this rate (1/s). */
const LEAN_RATE = 0.25;
/** Without any wind it still leans a little, with this share of `lean_m`. */
const CALM_LEAN = 0.45;
/** From the side of the gap the clouds are drawn before everything that is no farther behind them than this (m). */
const CLING_M = 16;

const VERTEX = /* glsl */ `
attribute vec4 aPuff;
uniform float uTime;
uniform vec2 uLean;
uniform vec2 uSize;
uniform float uHeight;
uniform float uRise;
uniform float uBreath;
uniform float uGlowSize;
uniform vec2 uGlowFrom;
uniform vec3 uGlowAt;
uniform vec2 uGapSide;
varying vec2 vAt;
varying float vLife;
varying float vAlpha;
varying float vSeed;
varying float vGlow;
varying float vFar;
varying float vSwell;
void main() {
  vAt = position.xy * 2.0;
  vSeed = aPuff.y;
  vGlow = step( aPuff.x, -0.5 );
  float turns = aPuff.x + uTime / uRise;
  float life = fract( turns );
  vec3 at = vec3( 0.0, ( 0.06 + 0.94 * pow( life, 0.86 ) ) * uHeight, 0.0 );
  at.xz += uLean * pow( life, 1.45 );
  at.xz += ( aPuff.zw - 0.5 ) * mix( 8.0, 40.0, life );
  at.x += sin( uTime * 0.05 + aPuff.y * 6.2831 ) * 7.0 * life;
  float size = mix( uSize.x, uSize.y, pow( life, 0.75 ) ) * ( 0.8 + 0.4 * aPuff.y );
  // Thicker where it left with a breath out.
  float born = uTime - life * uRise;
  vSwell = 0.5 + 0.5 * sin( born * uBreath );
  vLife = life;
  vAlpha = smoothstep( 0.0, 0.1, life ) * ( 1.0 - smoothstep( 0.45, 1.0, life ) ) * ( 0.62 + 0.38 * vSwell );
  if ( vGlow > 0.5 ) {
    at = uGlowAt;
    size = uGlowSize;
    vSwell = 0.5 + 0.5 * sin( uTime * uBreath );
    vAlpha = 1.0;
  }
  vec4 view = modelViewMatrix * vec4( at, 1.0 );
  float dist = length( view.xyz );
  vFar = dist;
  // Never a cloud over the whole picture: beside the camera it is only air.
  vAlpha *= vGlow > 0.5 ? smoothstep( uGlowFrom.x, uGlowFrom.y, dist ) : smoothstep( size * 0.55, size * 1.5, dist );
  float turn = ( aPuff.y - 0.5 ) * 2.4 + ( aPuff.z - 0.5 ) * uTime * 0.05;
  vec2 corner = vec2( cos( turn ) * position.x - sin( turn ) * position.y, sin( turn ) * position.x + cos( turn ) * position.y );
  if ( vGlow > 0.5 ) corner = position.xy;
  view.xy += corner * size;
  vAt = corner * 2.0;
  gl_Position = projectionMatrix * view;
  // The smoke clings to the inside of the wall: seen from that side it lies before the teeth of the crest, not cut in pieces by them.
  vec3 toCamera = cameraPosition - modelMatrix[ 3 ].xyz;
  float inside = max( dot( normalize( toCamera.xz ), uGapSide ), 0.0 );
  vec4 near = projectionMatrix * vec4( view.xy, view.z + min( ${f(CLING_M)} * inside, 0.4 * dist ), 1.0 );
  gl_Position.z = near.z / near.w * gl_Position.w;
  // Over the horizon of a short view (low) it stays: it stands on the far plane.
  gl_Position.z = min( gl_Position.z, gl_Position.w * 0.99998 );
}`;

const FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
uniform vec3 uLit;
uniform float uLitDay;
uniform float uLitNight;
uniform vec3 uGlowColor;
uniform vec2 uGlow;
uniform float uOpacity;
uniform float uNight;
uniform vec3 uHaze;
uniform vec3 uSun;
varying vec2 vAt;
varying float vLife;
varying float vAlpha;
varying float vSeed;
varying float vGlow;
varying float vFar;
varying float vSwell;
float hash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float noise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hash( i ), hash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( hash( i + vec2( 0.0, 1.0 ) ), hash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
void main() {
  float r = length( vAt );
  if ( r > 1.0 || vAlpha < 0.004 ) discard;
  float a;
  vec3 rgb;
  if ( vGlow > 0.5 ) {
    a = pow( 1.0 - r, 2.2 ) * vAlpha * mix( uGlow.x, uGlow.y, uNight ) * ( 0.65 + 0.35 * vSwell );
    rgb = uGlowColor;
  } else {
    vec2 q = vAt * 2.1 + vSeed * 37.0 - vec2( 0.0, uTime * 0.06 );
    float n = noise( q ) * 0.65 + noise( q * 2.3 + 3.1 ) * 0.35;
    float body = 1.0 - smoothstep( 0.25, 0.98, r + ( n - 0.5 ) * 0.75 );
    a = body * vAlpha * uOpacity;
    // The haze of the hour, a shade darker and warmer; its upper side takes the sun.
    float top = 0.5 + 0.5 * vAt.y;
    rgb = ( uHaze * ( 0.62 + 0.3 * n ) + uSun * 0.05 * top * n ) * uColor * 1.9;
    // From below the fire of the crater, most right over it.
    float under = smoothstep( 0.55, -0.75, vAt.y + ( n - 0.5 ) * 0.9 ) * pow( 1.0 - vLife, 2.4 );
    rgb += uLit * under * mix( uLitDay, uLitNight, uNight ) * ( 0.55 + 0.45 * vSwell );
    float air = 1.0 - exp( - vFar / 900.0 );
    rgb = mix( rgb, uHaze, air * 0.45 );
  }
  gl_FragColor = vec4( rgb, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4( gl_FragColor.rgb * a, a * ( 1.0 - vGlow ) );
}`;

export interface VolcanoQuality {
  /** False on „Nízká“. */
  readonly models?: boolean;
  /** False with „Šetřit baterii“ too. */
  readonly cloudShadows?: boolean;
}

export interface Volcano {
  readonly mesh: Mesh;
  setQuality(quality: VolcanoQuality): void;
  /** Once per frame: the wind turns it. */
  update(): void;
  dispose(): void;
}

/** Colours the terrain (`TERRAIN_VOLCANO`) and lets the smoke rise over the crater at (x, z) with its floor at `floorY`. */
export function createVolcano(
  x: number,
  floorY: number,
  z: number,
  look: VolcanoVisuals,
  uniforms: AtmosphereUniforms,
): Volcano {
  const { smoke, glow, rock, vein } = look;
  const breath = (Math.PI * 2) / look.breath_s;
  TERRAIN_VOLCANO.uVolcanoBasalt.value.set(rock.basalt);
  TERRAIN_VOLCANO.uVolcanoScoria.value.set(rock.scoria);
  TERRAIN_VOLCANO.uVolcanoStream.value.set(rock.stream);
  TERRAIN_VOLCANO.uVolcanoVein.value.set(vein.color).multiplyScalar(vein.glow);
  TERRAIN_VOLCANO.uVolcanoBreath.value.set(breath, 1, floorY);

  // The light over the mouth is the first instance, so it lies behind every cloud.
  const puffs = new Float32Array((smoke.puffs + 1) * 4);
  puffs.set([-1, 0.5, 0.5, 0.5]);
  /** Bit-reversed, so any first few of them still are an even column. */
  const spread = (i: number) => {
    let [share, step] = [0, 0.5];
    for (let k = i; k > 0; k >>= 1, step /= 2) if (k & 1) share += step;
    return share;
  };
  for (let i = 0; i < smoke.puffs; i++) {
    puffs.set([spread(i), hash01(i, 1, 951), hash01(i, 2, 951), hash01(i, 3, 951)], (i + 1) * 4);
  }
  const plane = new PlaneGeometry(1, 1);
  const geometry = new InstancedBufferGeometry();
  geometry.index = plane.index;
  geometry.setAttribute('position', plane.getAttribute('position'));
  geometry.setAttribute('aPuff', new InstancedBufferAttribute(puffs, 4));
  geometry.instanceCount = smoke.puffs + 1;
  // Wherever the wind takes it.
  const reach = Math.hypot(smoke.height_m / 2, smoke.lean_m * 1.45) + smoke.size_m[1];
  geometry.boundingSphere = new Sphere(new Vector3(0, smoke.height_m / 2, 0), reach);

  const lean = new Vector2();
  const own = {
    uTime: uniforms.uTime,
    uNight: uniforms.uNightLights,
    uHaze: uniforms.uFogColor,
    uSun: uniforms.uSunColor,
    uLean: { value: lean },
    uSize: { value: new Vector2(...smoke.size_m) },
    uHeight: { value: smoke.height_m },
    uRise: { value: smoke.rise_s },
    uBreath: { value: breath },
    uGlowSize: { value: glow.size_m * 2 },
    uGlowAt: { value: new Vector3() },
    uGapSide: { value: new Vector2(CRATER.gap.x, CRATER.gap.z) },
    uGlowFrom: { value: new Vector2(...GLOW_FROM_M) },
    uGlowColor: { value: new Color(glow.color) },
    uGlow: { value: new Vector2(glow.day, glow.night) },
    uColor: { value: new Color(smoke.color) },
    uLit: { value: new Color(smoke.lit) },
    uLitDay: { value: smoke.lit_day },
    uLitNight: { value: smoke.lit_night },
    uOpacity: { value: smoke.opacity },
  };
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: own,
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
  });
  material.name = 'landmarks:smoke';
  const mesh = drawOnceCovered(new Mesh(geometry, material));
  mesh.name = 'landmarks:smoke';
  // It rises from the lava heart in the back wall, never between the camera and a fight on the floor.
  const { deg, from, to } = VOLCANO_LOOK.heart;
  const turn = Math.atan2(-CRATER.gap.z, -CRATER.gap.x) + (deg * Math.PI) / 180;
  const back = (from + to) / 2;
  mesh.position.set(x + Math.cos(turn) * back, floorY + MOUTH_M, z + Math.sin(turn) * back);
  // The light hangs over the middle of the mouth, away from every wall it would be cut off at.
  own.uGlowAt.value.set(-Math.cos(turn) * back, GLOW_UP_M, -Math.sin(turn) * back);
  // Behind sparks and beams, before nothing that is solid.
  mesh.renderOrder = 2;

  let lastS: number | null = null;
  const goal = new Vector2();
  return {
    mesh,
    setQuality({ models, cloudShadows }) {
      const cheap = models === false || cloudShadows === false;
      geometry.instanceCount = 1 + (cheap ? Math.min(smoke.puffs_cheap, smoke.puffs) : smoke.puffs);
    },
    update() {
      const now = uniforms.uTime.value;
      const wind = uniforms.uWind.value;
      goal.set(wind.x, wind.z);
      if (goal.lengthSq() > 1e-4) goal.normalize();
      else goal.set(1, 0);
      goal.multiplyScalar(smoke.lean_m * (CALM_LEAN + (1 - CALM_LEAN) * Math.min(wind.y, 1.2)));
      const share = lastS === null ? 1 : 1 - Math.exp(-Math.max(0, now - lastS) * LEAN_RATE);
      lean.lerp(goal, Math.min(share, 1));
      lastS = now;
    },
    dispose() {
      TERRAIN_VOLCANO.uVolcanoBreath.value.set(0, 0, 0);
      TERRAIN_VOLCANO.uVolcanoVein.value.setScalar(0);
      geometry.dispose();
      plane.dispose();
      material.dispose();
      mesh.removeFromParent();
    },
  };
}
