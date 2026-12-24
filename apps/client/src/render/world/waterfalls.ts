/**
 * M6.2 waterfalls (docs/milestones/M6.2.md §10.5, §10.4): every `waterfall` prop (also the backdrop
 * falls outside the zone, e.g. Lipový vodopád) as a curved sheet of streaming water with a bright
 * lip and foam at its foot, rising spray (one points cloud for all falls), soft mist glows, and on
 * `high` a rainbow in the mist of Bílá stužka (`white_ribbon`) when the sun stands behind the
 * camera. Round 1: the sheets take the same distance/height-ordered fog as everything else (no
 * fog cap), streaks are sized in metres and timed by the real fall, a foam pool churns at every
 * foot.
 * Sized props: `width` = fall width, `height` = drop; the water falls towards the prop's facing
 * (`rot`, heading convention), the sheet spans its local x.
 */
import type { MapProp, WorldGuideArea, ZoneScene } from '@ronnage/content-schema';
import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DodecahedronGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshLambertMaterial,
  Points,
  RingGeometry,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  UniformsLib,
  UniformsUtils,
  Vector3,
  type DataTexture,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { propSize, type HeightAt } from '../props';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01 } from './ground-palette';
import { glowTexture } from './landmarks';
import {
  COAST_FALL_VERTEX,
  FALL_MISTS,
  buildCoastFall,
  coastFallFragment,
  coastFallGeometry,
  coastPoolFragment,
  coastPoolGeometry,
  planCoastFall,
  springRocks,
} from './coast-fall';
import { coastFalls, createFallRocks } from './fall-rocks';

const SHEET_COLUMNS = 10;
const SHEET_ROWS = 18;
/** Spray particles per metre of fall width (capped per fall). */
const SPRAY_PER_M = 14;
const SPRAY_MAX = 260;
/** M6.3: a fall farther than this from the camera is not drawn (three draw calls each) (m). */
export const FALL_VIEW_M = 850;
/** The rock beside a fall of the coast is drawn this near (m). */
const CLIFF_VIEW_M = 380;

/** The sheet starts this far behind the lip, inside the rock it pours from (m). */
const SHEET_LIP_INSET_M = 0.7;
/** Round 2: share of the sheet rolling over the lip, widening of the sheet at the foot. */
const LIP_SHARE = 0.15;
const SHEET_WIDEN = 1.4;
/** Sideways curvature of the sheet's bent normal (radians from the middle to an edge). */
const SHEET_BEND_RAD = 0.55;

/**
 * Sheet geometry of one fall in world space: uv.x across, uv.y from the lip (0) to the foot (1).
 * Round 1: `fallSize` (width, drop in metres) lets the shader scale its streaks to the real size
 * of every fall, `fallNormal` is a bent normal (the sheet curves sideways and tips forward at the
 * foot) for a soft Lambert / Fresnel term.
 */
export function waterfallSheet(prop: MapProp, footY: number): BufferGeometry {
  const { width, height } = propSize(prop);
  const dirX = Math.sin(prop.rot);
  const dirZ = Math.cos(prop.rot);
  // Across = local x turned by rot (perpendicular to the flow).
  const acrossX = Math.cos(prop.rot);
  const acrossZ = -Math.sin(prop.rot);
  const positions: number[] = [];
  const uvs: number[] = [];
  const sizes: number[] = [];
  const normals: number[] = [];
  // Round 2: the top LIP_SHARE of the sheet rolls over the lip on a quarter circle (the water
  // arrives flowing outwards, then drops), and the sheet widens 1.4× towards the foot.
  const lipR = Math.min(Math.max(height * 0.09, 1.2), 4);
  const lipDrop = lipR;
  for (let j = 0; j <= SHEET_ROWS; j++) {
    const v = j / SHEET_ROWS;
    let out: number;
    let y: number;
    if (v <= LIP_SHARE) {
      const theta = (v / LIP_SHARE) * (Math.PI / 2);
      out = -SHEET_LIP_INSET_M - lipR * 0.6 + lipR * Math.sin(theta);
      y = footY + height - lipDrop * (1 - Math.cos(theta));
    } else {
      // Falls in a parabola from the lip and fans out at the foot.
      const w = (v - LIP_SHARE) / (1 - LIP_SHARE);
      out = -SHEET_LIP_INSET_M + lipR * 0.4 + w * 0.8 + w * w * 2.2;
      y = footY + (height - lipDrop) * (1 - w) - (w > 0.95 ? (w - 0.95) * 4 : 0);
    }
    const fan = 1 + v * v * (SHEET_WIDEN - 1);
    for (let i = 0; i <= SHEET_COLUMNS; i++) {
      const u = i / SHEET_COLUMNS;
      const a = (u - 0.5) * width * fan;
      const bulge = Math.sin(u * Math.PI) * 0.35;
      positions.push(
        prop.x + acrossX * a + dirX * (out + bulge),
        y,
        prop.z + acrossZ * a + dirZ * (out + bulge),
      );
      uvs.push(u, v);
      sizes.push(width * fan, height);
      const bend = (u - 0.5) * 2 * SHEET_BEND_RAD;
      const tip = 0.15 + 0.35 * v;
      const nx = dirX * Math.cos(bend) + acrossX * Math.sin(bend);
      const nz = dirZ * Math.cos(bend) + acrossZ * Math.sin(bend);
      const len = Math.hypot(nx, tip, nz);
      normals.push(nx / len, tip / len, nz / len);
    }
  }
  const index: number[] = [];
  for (let j = 0; j < SHEET_ROWS; j++) {
    for (let i = 0; i < SHEET_COLUMNS; i++) {
      const a = j * (SHEET_COLUMNS + 1) + i;
      const b = a + 1;
      const c = a + SHEET_COLUMNS + 1;
      const d = c + 1;
      index.push(a, c, d, a, d, b);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('fallSize', new Float32BufferAttribute(sizes, 2));
  geometry.setAttribute('fallNormal', new Float32BufferAttribute(normals, 3));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Round 2: boulders framing a fall (two at the lip beside the sheet, two or three at the plunge
 * pool), lumpy dodecahedra in weathered rock greys, world placed. Deterministic. Pure.
 */
export function waterfallRocks(prop: MapProp, footY: number): BufferGeometry[] {
  const { width, height } = propSize(prop);
  const dirX = Math.sin(prop.rot);
  const dirZ = Math.cos(prop.rot);
  const acrossX = Math.cos(prop.rot);
  const acrossZ = -Math.sin(prop.rot);
  const seed = Math.round(prop.x * 7 + prop.z * 13);
  const spots: Array<[number, number, number, number]> = [
    // [across (m), out (m), y above foot (m), radius (m)]
    [-width * 0.62, -0.6, height + 0.2, width * 0.32],
    [width * 0.6, -0.4, height - 0.3, width * 0.28],
    [-width * 0.75, 2.4, 0.4, width * 0.36],
    [width * 0.78, 2.9, 0.2, width * 0.3],
    [width * 0.25, 4.6 + width * 0.3, -0.2, width * 0.18],
  ];
  const out: BufferGeometry[] = [];
  const color = new Color();
  spots.forEach(([a, o, y, r], k) => {
    const radius = Math.max(r, 1.2);
    const rock = new DodecahedronGeometry(1, 1);
    const position = rock.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const vx = position.getX(i);
      const vy = position.getY(i);
      const vz = position.getZ(i);
      const lump =
        0.78 + 0.44 * hash01(Math.round(vx * 9) + k * 31, Math.round(vy * 9 + vz * 5), seed);
      position.setXYZ(i, vx * lump * radius, vy * lump * radius * 0.72, vz * lump * radius);
    }
    rock.rotateY(hash01(k, seed, 3) * Math.PI * 2);
    rock.translate(prop.x + acrossX * a + dirX * o, footY + y, prop.z + acrossZ * a + dirZ * o);
    rock.deleteAttribute('uv');
    rock.computeVertexNormals();
    const colors = new Float32Array(position.count * 3);
    color.setHex(0x6d6a63).multiplyScalar(0.8 + 0.3 * hash01(k, seed, 5));
    for (let i = 0; i < position.count; i++) {
      // Wet, darker undersides and moss on top.
      const ny = rock.getAttribute('normal').getY(i);
      const shade = ny > 0.55 ? 1.05 : ny < -0.2 ? 0.6 : 0.85;
      colors[i * 3] = color.r * shade * (ny > 0.7 ? 0.8 : 1);
      colors[i * 3 + 1] = color.g * shade;
      colors[i * 3 + 2] = color.b * shade * (ny > 0.7 ? 0.75 : 1);
    }
    rock.setAttribute('color', new Float32BufferAttribute(colors, 3));
    out.push(rock);
  });
  return out;
}

/** Foam pool at the foot of a fall: a flat disc (centre + rim ring) with a radial uv. */
export function waterfallPool(x: number, y: number, z: number, radius: number): BufferGeometry {
  const segments = 24;
  const positions: number[] = [x, y, z];
  const uvs: number[] = [0, 0];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    // Slightly uneven rim (deterministic).
    const r = radius * (0.85 + 0.15 * Math.sin(a * 3 + x * 0.1) * Math.cos(a * 2 + z * 0.1));
    positions.push(x + Math.cos(a) * r, y, z + Math.sin(a) * r);
    uvs.push(1, a / (Math.PI * 2));
  }
  const index: number[] = [];
  for (let i = 0; i < segments; i++) index.push(0, 1 + ((i + 1) % segments), 1 + i);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

const SHEET_VERTEX = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec2 fallSize;
attribute vec3 fallNormal;
varying vec2 vFallUv;
varying vec2 vFallSize;
varying vec3 vFallNormal;
varying vec3 vFallWorld;
void main() {
  vFallUv = uv;
  vFallSize = fallSize;
  vFallNormal = fallNormal;
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vFallWorld = world.xyz;
  vec4 mvPosition = viewMatrix * world;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const FALL_NOISE = /* glsl */ `
float fHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float fNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(fHash(i), fHash(i + vec2(1.0, 0.0)), u.x), mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
`;

/**
 * Round 1 sheet: streaks in metres (≈ 0.8 m across, several metres along, about 1:8) that move
 * with the real fall time τ (y = v0·τ + g·τ²/2): features accelerate and stretch as they fall and
 * the pattern never shears over time (the old uv·speed scroll compressed into static). A darker
 * translucent body under bright streaks, a Lambert / Fresnel term from the bent normal, noisy
 * edges, a white lip and a foam band at the foot.
 */
const SHEET_FRAGMENT = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uFallTime;
uniform vec3 uFallLight;
uniform vec3 uFallSun;
varying vec2 vFallUv;
varying vec2 vFallSize;
varying vec3 vFallNormal;
varying vec3 vFallWorld;
${FALL_NOISE}
void main() {
  vec2 m = vFallUv * vFallSize;
  // Fall time from the lip (s): v0 = 2 m/s, g = 9.8 m/s².
  float tau = (sqrt(4.0 + 19.6 * m.y) - 2.0) / 9.8;
  float phase = tau - uFallTime * 0.55;
  float across = m.x / 0.8;
  float streak = fNoise(vec2(across, phase * 3.2)) * 0.6
    + fNoise(vec2(m.x / 0.33 + 3.0, phase * 7.5 + 4.0)) * 0.3
    + fNoise(vec2(m.x / 2.4 - 7.0, phase * 1.1)) * 0.25;
  float white = smoothstep(0.5, 0.95, streak);
  float edgeJitter = 0.06 + 0.07 * fNoise(vec2(m.y / 1.7 - uFallTime * 2.0, 5.0));
  float edge = smoothstep(0.0, edgeJitter, vFallUv.x) * smoothstep(1.0, 1.0 - edgeJitter, vFallUv.x);
  float lip = smoothstep(0.06, 0.0, vFallUv.y);
  float foot = smoothstep(0.8, 1.0, vFallUv.y);
  // Spray haze thickens towards the foot.
  float churn = fNoise(vec2(m.x / 0.6, m.y / 0.9 - uFallTime * 3.5));
  vec3 body = vec3(0.25, 0.42, 0.5);
  vec3 foam = vec3(0.93, 0.97, 1.0);
  float whiteAmount = clamp(white * 0.9 + lip + foot * (0.55 + 0.45 * churn), 0.0, 1.0);
  vec3 water = mix(body, foam, whiteAmount);
  // Light from the bent normal: soft Lambert plus a sky-bright Fresnel rim.
  vec3 n = normalize(vFallNormal);
  vec3 viewDir = normalize(cameraPosition - vFallWorld);
  float lambert = 0.55 + 0.45 * max(dot(n, uFallSun), 0.0);
  float fresnel = pow(1.0 - abs(dot(n, viewDir)), 3.0);
  water = water * lambert + vec3(0.55, 0.68, 0.78) * fresnel * 0.35;
  float alpha = (0.5 + whiteAmount * 0.45) * edge;
  alpha *= 0.82 + 0.18 * churn;
  gl_FragColor = vec4(water * uFallLight, clamp(alpha, 0.0, 0.95));
  #include <fog_fragment>
}
`;

/** Foam pool: churning white water fading to the rim. */
const POOL_VERTEX = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
varying vec2 vPoolUv;
varying vec3 vPoolWorld;
void main() {
  vPoolUv = uv;
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vPoolWorld = world.xyz;
  vec4 mvPosition = viewMatrix * world;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const POOL_FRAGMENT = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uFallTime;
uniform vec3 uFallLight;
varying vec2 vPoolUv;
varying vec3 vPoolWorld;
${FALL_NOISE}
void main() {
  float r = vPoolUv.x;
  vec2 p = vPoolWorld.xz;
  float churn = fNoise(p / 0.7 + vec2(uFallTime * 0.9, -uFallTime * 0.6)) * 0.6
    + fNoise(p / 0.25 - vec2(uFallTime * 1.7, uFallTime * 1.1)) * 0.4;
  float foam = smoothstep(0.35, 0.75, churn + (1.0 - r) * 0.35);
  vec3 color = mix(vec3(0.28, 0.45, 0.52), vec3(0.92, 0.96, 1.0), foam);
  float alpha = smoothstep(1.0, 0.55, r) * (0.55 + 0.4 * foam);
  gl_FragColor = vec4(color * uFallLight, alpha);
  #include <fog_fragment>
}
`;

const SPRAY_VERTEX = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 spray;
uniform float uFallTime;
uniform float uFallScale;
varying float vSprayAlpha;
varying float vSprayDepth;
void main() {
  float t = fract(uFallTime * (0.25 + spray.w * 0.2) + spray.w * 7.0);
  vec3 drift = vec3(cos(spray.w * 40.0), 0.0, sin(spray.w * 40.0)) * spray.z * t;
  vec3 p = position + drift + vec3(0.0, t * (2.5 + spray.z), 0.0);
  vSprayAlpha = (1.0 - t) * smoothstep(0.0, 0.12, t);
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = uFallScale * (1.2 + t * 3.0) * spray.z / max(-mvPosition.z, 1.0);
  vSprayDepth = -mvPosition.z;
  #include <fog_vertex>
}
`;

const SPRAY_FRAGMENT = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uSprayMap;
uniform vec3 uFallLight;
varying float vSprayAlpha;
varying float vSprayDepth;
void main() {
  float a = texture2D(uSprayMap, gl_PointCoord).a * vSprayAlpha * 0.45;
  gl_FragColor = vec4(uFallLight * vec3(0.95, 0.98, 1.0), a);
  // Round 1: additive spray fades with the fog instead of adding the fog colour (far white blobs).
  #ifdef USE_FOG
    #if defined( FOG_EXP2 ) && defined( RONNAGE_CLOUD_GLSL )
      float sprayFogSun = 0.0;
      float sprayFog = ronnageHeightFog( vFogWorldPosition, sprayFogSun );
    #elif !defined( FOG_EXP2 )
      float sprayFog = smoothstep( fogNear, fogFar, vFogDepth );
    #else
      float sprayFog = 0.0;
    #endif
    gl_FragColor.a *= 1.0 - sprayFog;
  #endif
  gl_FragColor.a *= 1.0 - smoothstep( 140.0, 260.0, vSprayDepth );
}
`;

const RAINBOW_FRAGMENT = /* glsl */ `
uniform float uRainbow;
varying vec2 vBowUv;
vec3 hue(float h) {
  return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
}
void main() {
  // RingGeometry uv: radial position ends up in length(uv - 0.5) * 2 across the band.
  // Round 2: a wider, softer band (inner radius 0.74) that fades towards its feet.
  float r = clamp((length(vBowUv - 0.5) * 2.0 - 0.74) / 0.26, 0.0, 1.0);
  vec3 color = hue(r * 0.8);
  float band = smoothstep(0.0, 0.35, r) * smoothstep(1.0, 0.6, r);
  float arc = atan(vBowUv.y - 0.5, vBowUv.x - 0.5);
  float ends = pow(max(sin(arc), 0.0), 1.6);
  gl_FragColor = vec4(color * band * ends * uRainbow * 0.3, 1.0);
}
`;

export interface WaterfallQuality {
  /** Rainbow on `high` (post-processing `full`). */
  readonly postProcessing: 'none' | 'fxaa' | 'full';
  readonly waterAnimated: boolean;
}

export interface Waterfalls {
  readonly group: Group;
  setQuality(quality: WaterfallQuality): void;
  update(camera: Vector3): void;
  dispose(): void;
}

export function createWaterfalls(
  scene: ZoneScene,
  heightAt: HeightAt,
  uniforms: AtmosphereUniforms,
  areas: readonly WorldGuideArea[],
  waterLevelAt: (x: number, z: number) => number = () => Number.NaN,
): Waterfalls {
  const group = new Group();
  group.name = 'waterfalls';
  // M6.3: a fall of the coast has its own source, strands and pool (`coast-fall.ts`).
  const coast = coastFalls(scene.props);
  const falls = scene.props.filter((prop) => prop.model === 'waterfall' && !coast.includes(prop));
  const texture: DataTexture = glowTexture();
  const time = { value: 0 };
  const light = { value: new Color(1, 1, 1) };
  const fogUniforms = UniformsUtils.clone(UniformsLib.fog);
  const sunDir = { value: new Vector3(0, 1, 0) };
  const sheetMaterial = new ShaderMaterial({
    vertexShader: SHEET_VERTEX,
    fragmentShader: SHEET_FRAGMENT,
    uniforms: { ...fogUniforms, uFallTime: time, uFallLight: light, uFallSun: sunDir },
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    fog: true,
  });
  sheetMaterial.name = 'waterfalls:sheet';
  const sprayMaterial = new ShaderMaterial({
    vertexShader: SPRAY_VERTEX,
    fragmentShader: SPRAY_FRAGMENT,
    uniforms: {
      ...UniformsUtils.clone(UniformsLib.fog),
      uFallTime: time,
      uFallLight: light,
      uFallScale: { value: 600 },
      uSprayMap: { value: texture },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    fog: true,
  });
  sprayMaterial.name = 'waterfalls:spray';
  const poolMaterial = new ShaderMaterial({
    vertexShader: POOL_VERTEX,
    fragmentShader: POOL_FRAGMENT,
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), uFallTime: time, uFallLight: light },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: true,
  });
  poolMaterial.name = 'waterfalls:pool';
  const pools: Mesh[] = [];
  const sheets: Mesh[] = [];
  const rockParts: BufferGeometry[] = [];
  const sprayPositions: number[] = [];
  const sprayData: number[] = [];
  const mists: Sprite[] = [];
  let bow: { mesh: Mesh; uniform: { value: number }; x: number; y: number; z: number } | null =
    null;
  const ribbon = areas.find((area) => area.id === 'white_ribbon');
  for (const [k, prop] of falls.entries()) {
    const { width, height } = propSize(prop);
    const footY = heightAt(prop.x, prop.z);
    const sheet = new Mesh(waterfallSheet(prop, footY), sheetMaterial);
    sheet.name = 'waterfalls:sheet';
    sheet.renderOrder = 2;
    group.add(sheet);
    sheets.push(sheet);
    const dirX = Math.sin(prop.rot);
    const dirZ = Math.cos(prop.rot);
    const footX = prop.x + dirX * 2.6;
    const footZ = prop.z + dirZ * 2.6;
    // Round 1: a churning foam pool at every foot (also the cascade ledge between stacked falls).
    // Round 2: rocks frame the lip and the plunge pool.
    rockParts.push(...waterfallRocks(prop, footY));
    const pool = new Mesh(
      waterfallPool(footX, footY + 0.12, footZ, Math.max(width * 0.95, 3.5)),
      poolMaterial,
    );
    pool.name = 'waterfalls:pool';
    pool.renderOrder = 2;
    group.add(pool);
    pools.push(pool);
    const count = Math.min(SPRAY_MAX, Math.round(width * SPRAY_PER_M));
    for (let i = 0; i < count; i++) {
      const seed = ((i * 2654435761 + k * 97) >>> 0) / 4_294_967_296;
      const across = (seed - 0.5) * width;
      sprayPositions.push(
        footX + Math.cos(prop.rot) * across,
        footY + 0.3,
        footZ - Math.sin(prop.rot) * across,
      );
      sprayData.push(0, 0, 1.2 + ((i * 7919) % 100) / 60, seed);
    }
    const mist = new Sprite(
      new SpriteMaterial({
        map: texture,
        color: 0xdfeef5,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
        fog: true,
      }),
    );
    mist.position.set(footX, footY + Math.min(height * 0.12, 6), footZ);
    mist.scale.setScalar(Math.max(width * 2.4, 14));
    mist.renderOrder = 2;
    group.add(mist);
    mists.push(mist);
    if (
      ribbon &&
      prop.x >= ribbon.rect.x - 20 &&
      prop.x <= ribbon.rect.x + ribbon.rect.width + 20 &&
      prop.z >= ribbon.rect.z - 20 &&
      prop.z <= ribbon.rect.z + ribbon.rect.depth + 20 &&
      !bow
    ) {
      const uniform = { value: 0 };
      const material = new ShaderMaterial({
        vertexShader:
          'varying vec2 vBowUv; void main() { vBowUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: RAINBOW_FRAGMENT,
        uniforms: { uRainbow: uniform },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
      });
      const radius = Math.max(width, 10) * 1.3;
      const mesh = new Mesh(new RingGeometry(radius * 0.74, radius, 64, 1, 0, Math.PI), material);
      mesh.name = 'waterfalls:rainbow';
      mesh.renderOrder = 4;
      mesh.visible = false;
      group.add(mesh);
      bow = { mesh, uniform, x: footX + dirX * 6, y: footY, z: footZ + dirZ * 6 };
    }
  }
  const coastParts: { mesh: Mesh<BufferGeometry, ShaderMaterial>; prop: MapProp }[] = [];
  const coastPlans = coast.map((prop) => {
    const ahead = [prop.x + Math.sin(prop.rot) * 4, prop.z + Math.cos(prop.rot) * 4] as const;
    const level = waterLevelAt(...ahead);
    const poolY = Number.isFinite(level) ? level : heightAt(prop.x, prop.z);
    return { poolY, plan: planCoastFall(prop, heightAt, poolY) };
  });
  // The rock beside it, hidden where nobody could tell it from the cliff.
  const springs = coastPlans.flatMap(({ plan }) => springRocks(plan));
  const cliff = createFallRocks(scene.props, heightAt, uniforms, springs);
  if (cliff) group.add(cliff);
  const coastMists: { sprite: Sprite; opacity: number; prop: MapProp }[] = [];
  if (coast.length > 0) {
    const shared = { uFallTime: time, uFallLight: light, uFallSun: sunDir };
    const material = (name: string, vertexShader: string, fragmentShader: string) => {
      const out = new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: { ...UniformsUtils.clone(UniformsLib.fog), ...shared },
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        fog: true,
      });
      out.name = `waterfalls:${name}`;
      return out;
    };
    const waterOf = material('coast', COAST_FALL_VERTEX, coastFallFragment(FALL_NOISE));
    const poolOf = material('coast_pool', POOL_VERTEX, coastPoolFragment(FALL_NOISE));
    coast.forEach((prop, k) => {
      const { width } = propSize(prop);
      const { plan, poolY } = coastPlans[k]!;
      const [x, , z] = plan.foot;
      const water = new Mesh(coastFallGeometry(buildCoastFall(plan)), waterOf);
      const pool = new Mesh(coastPoolGeometry(plan, waterLevelAt), poolOf);
      water.renderOrder = 3;
      pool.renderOrder = 2;
      for (const mesh of [water, pool]) {
        mesh.name = mesh.material.name;
        group.add(mesh);
        coastParts.push({ mesh, prop });
      }
      const count = Math.round(width * SPRAY_PER_M * 0.6);
      for (let i = 0; i < count; i++) {
        const seed = ((i * 2654435761 + k * 131) >>> 0) / 4_294_967_296;
        const across = (seed - 0.5) * width * 0.9;
        sprayPositions.push(x + plan.dirZ * across, poolY + 0.2, z - plan.dirX * across);
        sprayData.push(0, 0, 0.5 + ((i * 7919) % 100) / 130, seed);
      }
      for (const [across, out, up, size, opacity] of FALL_MISTS) {
        const sprite = new Sprite(
          new SpriteMaterial({
            map: texture,
            color: 0xdfeef5,
            transparent: true,
            opacity,
            depthWrite: false,
            fog: true,
          }),
        );
        sprite.position.set(
          x + plan.dirX * out + plan.dirZ * across,
          poolY + up,
          z + plan.dirZ * out - plan.dirX * across,
        );
        sprite.scale.set(size, size * 0.7, 1);
        sprite.renderOrder = 4;
        group.add(sprite);
        coastMists.push({ sprite, opacity, prop });
      }
    });
  }
  let rocks: Mesh | null = null;
  if (rockParts.length > 0) {
    const merged = mergeGeometries(rockParts, false);
    for (const part of rockParts) part.dispose();
    if (merged) {
      merged.computeBoundingSphere();
      rocks = new Mesh(
        merged,
        new MeshLambertMaterial({
          vertexColors: true,
          flatShading: true,
          name: 'waterfalls:rocks',
        }),
      );
      rocks.name = 'waterfalls:rocks';
      rocks.receiveShadow = true;
      rocks.castShadow = true;
      group.add(rocks);
    }
  }
  let spray: Points | null = null;
  if (sprayPositions.length > 0) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(sprayPositions, 3));
    geometry.setAttribute('spray', new Float32BufferAttribute(sprayData, 4));
    geometry.computeBoundingSphere();
    spray = new Points(geometry, sprayMaterial);
    spray.name = 'waterfalls:spray';
    spray.frustumCulled = false;
    spray.renderOrder = 3;
    group.add(spray);
  }
  let rainbowOn = false;
  let animated = true;
  const sunHorizontal = new Vector3();
  const view = new Vector3();

  return {
    group,
    setQuality(quality) {
      rainbowOn = quality.postProcessing === 'full';
      animated = quality.waterAnimated || quality.postProcessing !== 'none';
    },
    update(camera) {
      if (falls.length + coast.length === 0) return;
      const nearCoast = (prop: MapProp) =>
        Math.hypot(prop.x - camera.x, prop.z - camera.z) < FALL_VIEW_M;
      for (const { mesh, prop } of coastParts) mesh.visible = nearCoast(prop);
      if (cliff && coast[0]) {
        cliff.visible = Math.hypot(coast[0].x - camera.x, coast[0].z - camera.z) < CLIFF_VIEW_M;
      }
      for (let k = 0; k < falls.length; k++) {
        const prop = falls[k] as MapProp;
        const near = Math.hypot(prop.x - camera.x, prop.z - camera.z) < FALL_VIEW_M;
        (sheets[k] as Mesh).visible = near;
        (pools[k] as Mesh).visible = near;
        (mists[k] as Sprite).visible = near;
      }
      if (animated) time.value = uniforms.uTime.value;
      // Light: the key light's brightness, never darker than a moonlit night.
      const sun = uniforms.uSunColor.value;
      const k = Math.min(Math.max((sun.r * 0.3 + sun.g * 0.59 + sun.b * 0.11) / 2.2, 0.28), 1.15);
      light.value.setRGB(k, k, k * 1.03);
      sunDir.value.copy(uniforms.uSunDirection.value);
      coastMists.forEach(({ sprite, opacity, prop }, i) => {
        sprite.visible = nearCoast(prop);
        sprite.material.opacity = opacity * k * (0.8 + 0.2 * Math.sin(time.value * 0.7 + i * 2.1));
      });
      if (bow) {
        const dir = uniforms.uSunDirection.value;
        sunHorizontal.set(dir.x, 0, dir.z);
        view.set(bow.x - camera.x, 0, bow.z - camera.z);
        // The sun behind the camera: the view points away from the sun.
        const facing =
          sunHorizontal.lengthSq() > 1e-6 && view.lengthSq() > 1e-6
            ? -sunHorizontal.normalize().dot(view.normalize())
            : 0;
        const strength = rainbowOn
          ? Math.max(0, (facing - 0.55) / 0.45) * Math.min(Math.max(dir.y * 3, 0), 1)
          : 0;
        bow.uniform.value = strength;
        bow.mesh.visible = strength > 0.01;
        if (bow.mesh.visible) {
          bow.mesh.position.set(bow.x, bow.y - 2, bow.z);
          bow.mesh.lookAt(camera.x, bow.y - 2, camera.z);
        }
      }
    },
    dispose() {
      for (const sheet of sheets) sheet.geometry.dispose();
      sheetMaterial.dispose();
      spray?.geometry.dispose();
      sprayMaterial.dispose();
      for (const pool of pools) pool.geometry.dispose();
      poolMaterial.dispose();
      if (rocks) {
        rocks.geometry.dispose();
        (rocks.material as MeshLambertMaterial).dispose();
      }
      for (const mist of mists) mist.material.dispose();
      for (const { mesh } of coastParts) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      for (const { sprite } of coastMists) sprite.material.dispose();
      cliff?.geometry.dispose();
      cliff?.material.dispose();
      if (bow) {
        bow.mesh.geometry.dispose();
        (bow.mesh.material as ShaderMaterial).dispose();
      }
      texture.dispose();
      group.removeFromParent();
    },
  };
}
