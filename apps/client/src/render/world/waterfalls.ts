/**
 * Waterfalls (docs/modules/client-render-world.md „Vodopády z hor“): the falls of the mountains with their rock, stream and brook
 * (`cliff-fall.ts`), the fall of the coast (`coast-fall.ts`), rising spray (one points cloud for all falls), soft mist glows, and on `high` a
 * rainbow in the mist of Bílá stužka (`white_ribbon`) when the sun stands behind the camera.
 * Sized props: `width` = fall width, `height` = drop; the water falls towards the prop's facing (`rot`, heading convention).
 */
import type { MapProp, WorldGuideArea, ZoneScene } from '@ronnage/content-schema';
import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  Points,
  RingGeometry,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  UniformsLib,
  UniformsUtils,
  Uint32BufferAttribute,
  Vector2,
  Vector3,
  type DataTexture,
  type MeshLambertMaterial,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { propSize, type HeightAt } from '../props';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WET_BY_VERTEX, brokenRockMaterial } from './broken-rock';
import {
  buildCliffWater,
  buildFallCliff,
  FOAM_ACROSS,
  FOAM_ALONG,
  fallWater,
  foamLevel,
  landOrWater,
  planCliffFalls,
  type CliffFall,
  type IsOpen,
} from './cliff-fall';
import { glowTexture } from './landmarks';
import { glslFloat } from './shader-chunks';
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

/** Spray particles per metre of fall width (capped per fall). */
const SPRAY_PER_M = 14;
const SPRAY_MAX = 260;
/** M6.3: a fall farther than this from the camera is not drawn (three draw calls each) (m). */
export const FALL_VIEW_M = 850;
/** The rock beside a fall of the coast is drawn this near (m). */
const CLIFF_VIEW_M = 380;

const POOL_RINGS = 7;
const POOL_SEGMENTS = 36;

/**
 * Foam at the foot of a fall, under all its strands, on the land it runs over (`levelAt`); uv.x = share of the radius, uv.y = metres above the foot. Pure.
 */
export function waterfallPool(
  { foot, dirX, dirZ, width }: Pick<CliffFall['plan'], 'foot' | 'dirX' | 'dirZ' | 'width'>,
  levelAt: HeightAt,
): BufferGeometry {
  const [x, z] = [foot[0] + dirX * width * 0.1, foot[2] + dirZ * width * 0.1];
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  for (let ring = 0; ring <= POOL_RINGS; ring++) {
    const share = ring / POOL_RINGS;
    for (let i = 0; i < POOL_SEGMENTS; i++) {
      const a = (i / POOL_SEGMENTS) * Math.PI * 2;
      // Slightly uneven rim (deterministic).
      const r = share * (0.85 + 0.15 * Math.sin(a * 3 + x * 0.1) * Math.cos(a * 2 + z * 0.1));
      const across = Math.cos(a) * r * width * FOAM_ACROSS;
      const along = Math.sin(a) * r * width * FOAM_ALONG;
      const [px, pz] = [x + dirZ * across + dirX * along, z - dirX * across + dirZ * along];
      const y = levelAt(px, pz);
      positions.push(px, y, pz);
      uvs.push(share, y - foot[1]);
      if (ring === POOL_RINGS) continue;
      const k = ring * POOL_SEGMENTS + i;
      const next = ring * POOL_SEGMENTS + ((i + 1) % POOL_SEGMENTS);
      index.push(k, next, next + POOL_SEGMENTS, k, next + POOL_SEGMENTS, k + POOL_SEGMENTS);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

/** The rock of the falls of one mountain. */
function cliffMesh(
  falls: readonly CliffFall[],
  land: FallLand,
  material: MeshLambertMaterial,
): Mesh<BufferGeometry, MeshLambertMaterial> {
  const {
    positions,
    shades,
    wet,
    land: under,
    index,
  } = buildFallCliff(falls, land.landAt, land.isOpen);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('cragShade', new Float32BufferAttribute(shades, 1));
  geometry.setAttribute('cragWetness', new Float32BufferAttribute(wet, 1));
  geometry.setAttribute('cragLand', new Float32BufferAttribute(under, 4));
  geometry.setIndex(new Uint32BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const mesh = new Mesh(geometry, material);
  mesh.name = 'waterfalls:rock';
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** Falls nearer to each other than this share their meshes (m). */
const TOGETHER_M = 100;

function neighbours(falls: readonly CliffFall[]): CliffFall[][] {
  const out: CliffFall[][] = [];
  for (const fall of falls) {
    const near = out.find((group) =>
      group.some(({ prop }) => Math.hypot(prop.x - fall.prop.x, prop.z - fall.prop.z) < TOGETHER_M),
    );
    if (near) near.push(fall);
    else out.push([fall]);
  }
  return out;
}

const FALL_NOISE = /* glsl */ `
float fHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float fNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(fHash(i), fHash(i + vec2(1.0, 0.0)), u.x), mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), u.x), u.y);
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
  // It thins out where it runs up its shore.
  float alpha = smoothstep(1.0, 0.55, r) * (0.55 + 0.4 * foam) * (1.0 - 0.85 * smoothstep(0.12, 0.5, vPoolUv.y + 0.25 * (churn - 0.5)));
  // 'low' maps no tones: there it would burn out.
#if !( defined( USE_FOG ) && defined( FOG_EXP2 ) )
  color *= 0.84;
#endif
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
  // Right before the camera it would hide the character.
  gl_FragColor.a *= smoothstep( 2.0, 8.0, vSprayDepth ) * mix( 0.45, 1.0, smoothstep( 14.0, 45.0, vSprayDepth ) );
#if !( defined( USE_FOG ) && defined( FOG_EXP2 ) )
  gl_FragColor.a *= 0.4;
#endif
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
  /** Whether a point lies in the water at the foot of a fall of the mountains or in its brook: nothing grows there. */
  readonly isWet: (x: number, z: number) => boolean;
  setQuality(quality: WaterfallQuality): void;
  update(camera: Vector3): void;
  dispose(): void;
}

/** The land the falls of the mountains lie on. */
export interface FallLand {
  /** The drawn land without floors, beyond the zone the mountains around it. */
  readonly landAt: HeightAt;
  /** Whether somebody may stand at a point. */
  readonly isOpen?: IsOpen | undefined;
}

export function createWaterfalls(
  scene: ZoneScene,
  heightAt: HeightAt,
  uniforms: AtmosphereUniforms,
  areas: readonly WorldGuideArea[],
  waterLevelAt: (x: number, z: number) => number = () => Number.NaN,
  land: FallLand = { landAt: heightAt },
): Waterfalls {
  const group = new Group();
  group.name = 'waterfalls';
  // M6.3: a fall of the coast has its own source, strands and pool (`coast-fall.ts`).
  const coast = coastFalls(scene.props);
  const falls = planCliffFalls(scene.props, land.landAt, heightAt, waterLevelAt);
  const surfaceAt = landOrWater(land.landAt, waterLevelAt);
  const texture: DataTexture = glowTexture();
  const time = { value: 0 };
  const light = { value: new Color(1, 1, 1) };
  const sunDir = { value: new Vector3(0, 1, 0) };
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
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: true,
  });
  poolMaterial.name = 'waterfalls:pool';
  const waterMaterial = (name: string, vertexShader: string, fragmentShader: string) => {
    const out = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        ...UniformsUtils.clone(UniformsLib.fog),
        uFallTime: time,
        uFallLight: light,
        uFallSun: sunDir,
      },
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      fog: true,
    });
    out.name = `waterfalls:${name}`;
    return out;
  };
  const sprayPositions: number[] = [];
  const sprayData: number[] = [];
  const mists: { sprite: Sprite; opacity: number; prop: MapProp }[] = [];
  let bow: { mesh: Mesh; uniform: { value: number }; x: number; y: number; z: number } | null =
    null;
  const ribbon = areas.find((area) => area.id === 'white_ribbon');
  // The falls of the mountains: for every mountain one mesh of rock, one of water and one of foam.
  const mountains: { meshes: Mesh[]; prop: MapProp }[] = [];
  if (falls.length > 0) {
    // On 'low' the land of the zone is pale, the mountains around it are not.
    const inZone = `step(0.0, min(vCragAt.x, vCragAt.z)) * step(vCragAt.x, ${glslFloat(scene.width_m)}) * step(vCragAt.z, ${glslFloat(scene.depth_m)})`;
    const rockMaterial = brokenRockMaterial(
      uniforms,
      'waterfalls:rock',
      WET_BY_VERTEX,
      inZone,
      true,
    );
    for (const together of neighbours(falls)) {
      const water = waterMaterial('water', COAST_FALL_VERTEX, coastFallFragment(FALL_NOISE));
      water.defines = { FALL_OF_MOUNTAINS: '' };
      const { dirX, dirZ } = together[0]!.plan;
      water.uniforms.uFallWay = { value: new Vector2(dirX, dirZ) };
      const one = (parts: BufferGeometry[], material: ShaderMaterial, order: number): Mesh => {
        const geometry = mergeGeometries(parts, false);
        for (const part of parts) part.dispose();
        geometry.computeBoundingSphere();
        const mesh = new Mesh(geometry, material);
        mesh.name = material.name;
        mesh.renderOrder = order;
        return mesh;
      };
      const meshes = [
        cliffMesh(together, land, rockMaterial),
        one(
          together.map((fall) =>
            coastFallGeometry(buildCliffWater(fall, land.landAt, waterLevelAt)),
          ),
          water,
          3,
        ),
        one(
          together.map(({ plan, prop }) => {
            // The stream of the lower fall begins at the foot of the upper one.
            const below = together.find((other) => other.above === prop);
            return waterfallPool(plan, foamLevel(surfaceAt, plan.foot, below));
          }),
          poolMaterial,
          4,
        ),
      ];
      for (const mesh of meshes) group.add(mesh);
      mountains.push({ meshes, prop: together[0]!.prop });
    }
  }
  for (const [k, { prop, plan }] of falls.entries()) {
    const { width, height } = propSize(prop);
    const { dirX, dirZ } = plan;
    const footX = plan.foot[0] + dirX * 0.6;
    const footY = plan.foot[1];
    const footZ = plan.foot[2] + dirZ * 0.6;
    const count = Math.min(SPRAY_MAX, Math.round(width * SPRAY_PER_M));
    for (let i = 0; i < count; i++) {
      const seed = ((i * 2654435761 + k * 97) >>> 0) / 4_294_967_296;
      const across = (seed - 0.5) * width * 0.85;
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
    mist.renderOrder = 4;
    group.add(mist);
    mists.push({ sprite: mist, opacity: 0.32, prop });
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
    const waterOf = waterMaterial('coast', COAST_FALL_VERTEX, coastFallFragment(FALL_NOISE));
    const poolOf = waterMaterial('coast_pool', POOL_VERTEX, coastPoolFragment(FALL_NOISE));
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
  let spray: Points | null = null;
  if (sprayPositions.length > 0) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(sprayPositions, 3));
    geometry.setAttribute('spray', new Float32BufferAttribute(sprayData, 4));
    geometry.computeBoundingSphere();
    spray = new Points(geometry, sprayMaterial);
    spray.name = 'waterfalls:spray';
    spray.frustumCulled = false;
    // Over the water it rises from.
    spray.renderOrder = 5;
    group.add(spray);
  }
  let rainbowOn = false;
  let animated = true;
  const sunHorizontal = new Vector3();
  const view = new Vector3();

  return {
    group,
    isWet: fallWater(falls),
    setQuality(quality) {
      rainbowOn = quality.postProcessing === 'full';
      animated = quality.waterAnimated || quality.postProcessing !== 'none';
    },
    update(camera) {
      if (falls.length + coast.length === 0) return;
      const isNear = (prop: MapProp) =>
        Math.hypot(prop.x - camera.x, prop.z - camera.z) < FALL_VIEW_M;
      for (const { mesh, prop } of coastParts) mesh.visible = isNear(prop);
      if (cliff && coast[0]) {
        cliff.visible = Math.hypot(coast[0].x - camera.x, coast[0].z - camera.z) < CLIFF_VIEW_M;
      }
      for (const { meshes, prop } of mountains) {
        const near = isNear(prop);
        for (const mesh of meshes) mesh.visible = near;
      }
      if (animated) time.value = uniforms.uTime.value;
      // Light: the key light's brightness, never darker than a moonlit night.
      const sun = uniforms.uSunColor.value;
      const k = Math.min(Math.max((sun.r * 0.3 + sun.g * 0.59 + sun.b * 0.11) / 2.2, 0.28), 1.15);
      light.value.setRGB(k, k, k * 1.03);
      sunDir.value.copy(uniforms.uSunDirection.value);
      for (const { sprite, opacity, prop } of mists) {
        // Not when the camera stands behind the water, between it and the rock.
        const out =
          (camera.x - sprite.position.x) * Math.sin(prop.rot) +
          (camera.z - sprite.position.z) * Math.cos(prop.rot);
        sprite.visible = isNear(prop) && out > 0;
        sprite.material.opacity = opacity * k * Math.min(out / 4, 1);
      }
      coastMists.forEach(({ sprite, opacity, prop }, i) => {
        sprite.visible = isNear(prop);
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
      for (const { meshes } of mountains)
        for (const mesh of meshes) {
          mesh.geometry.dispose();
          (mesh.material as MeshLambertMaterial | ShaderMaterial).dispose();
        }
      spray?.geometry.dispose();
      sprayMaterial.dispose();
      poolMaterial.dispose();
      for (const { sprite } of mists) sprite.material.dispose();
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
