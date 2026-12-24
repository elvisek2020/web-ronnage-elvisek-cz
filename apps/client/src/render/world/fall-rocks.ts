/**
 * M6.3 rock beside a waterfall of the coast (docs/modules/client-render-world.md, "Pobřeží"): the
 * `rock_*` props around the fall as broken rock of the cliff itself, not as loose boulders: split blocks
 * sunk into the slope along its normal, in the colour of the cliff, with moss on their tops and dark wet
 * stone near the water; the largest are buttresses with smaller blocks around them. Also for `low`. Geometry is pure and deterministic (tested).
 */
import type { MapProp } from '@ronnage/content-schema';
import { BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshLambertMaterial } from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { propSize, type HeightAt } from '../props';
import { hash01, valueNoise } from './ground-palette';
import {
  ATMOSPHERE_UNIFORMS_GLSL,
  WORLD_NOISE_GLSL,
  bindAtmosphereUniforms,
} from './shader-chunks';
import { SOUTH_TREES_Z } from './south-look';

/** Rocks this near to a fall belong to its cliff (m). */
export const FALL_ROCK_REACH_M = 21;

/** The falls of the coast that get the notch, the strands and this rock. */
export const coastFalls = (props: readonly MapProp[]): MapProp[] =>
  props.filter((prop) => prop.model === 'waterfall' && prop.z >= SOUTH_TREES_Z);

/** Rock props drawn here instead of by the vegetation layer. Pure. */
export function fallRocksOf(props: readonly MapProp[]): MapProp[] {
  const falls = coastFalls(props);
  if (falls.length === 0) return [];
  return props.filter(
    (prop) =>
      (prop.model === 'rock_large' || prop.model === 'rock_small') &&
      falls.some((fall) => Math.hypot(prop.x - fall.x, prop.z - fall.z) < FALL_ROCK_REACH_M),
  );
}

export interface FallRockArrays {
  readonly positions: Float32Array;
  readonly colors: Float32Array;
  /** 0 dry … 1 wet, per vertex. */
  readonly wet: Float32Array;
}

/** Colours of the cliff around the fall (the shaded rock of the terrain, not its sunny sandstone). */
const STONE = new Color(0x968c7d);
const DARK = new Color(0x6f6a62);
/** The rock is wet this near to the falling water (m, whole and none). */
const WET_M: readonly [number, number] = [3.4, 8.5];

/** Share of a block that lies in the slope, along its normal. */
export const FALL_ROCK_SUNK = 0.36;
/** Blocks of this radius and more are buttresses: smaller blocks lean on them (m). */
const BUTTRESS_M = 2.6;
/** Large rock has more sides than a stone. */
const blockPlanes = (radius: number): number => Math.round(Math.min(14 + radius * 3, 30));

type Vec = readonly [number, number, number];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = ([x, y, z]: Vec): Vec => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

/**
 * Faces of a broken block of radius 1 around the origin: the solid that random planes leave over, so it
 * has a few large flat sides with sharp edges, as split stone does. Pure.
 */
export function blockFaces(
  seed: number,
  count: number,
): { readonly normal: Vec; readonly points: Vec[] }[] {
  const roll = (k: number, salt: number) => hash01(seed + k * 57, k, 870 + salt);
  const planes: { normal: Vec; distance: number }[] = [];
  for (let k = 0; k < count; k++) {
    // Evenly over the sphere, then shaken.
    const y = 1 - (2 * (k + 0.5)) / count;
    const a = k * 2.39996 + roll(k, 0) * 0.9 + seed;
    const ring = Math.sqrt(1 - y * y);
    planes.push({
      normal: unit([
        Math.cos(a) * ring + 0.3 * (roll(k, 1) - 0.5),
        y + 0.35 * (roll(k, 2) - 0.5),
        Math.sin(a) * ring + 0.3 * (roll(k, 3) - 0.5),
      ]),
      distance: 0.74 + 0.26 * roll(k, 4),
    });
  }
  const faces: { normal: Vec; points: Vec[] }[] = [];
  for (const [k, { normal, distance }] of planes.entries()) {
    const side = unit(
      Math.abs(normal[1]) < 0.9 ? [normal[2], 0, -normal[0]] : [0, -normal[2], normal[1]],
    );
    const up: Vec = [
      normal[1] * side[2] - normal[2] * side[1],
      normal[2] * side[0] - normal[0] * side[2],
      normal[0] * side[1] - normal[1] * side[0],
    ];
    const at = (u: number, v: number): Vec => [
      normal[0] * distance + side[0] * u + up[0] * v,
      normal[1] * distance + side[1] * u + up[1] * v,
      normal[2] * distance + side[2] * u + up[2] * v,
    ];
    let points: Vec[] = [at(-3, -3), at(3, -3), at(3, 3), at(-3, 3)];
    for (const [other, cut] of planes.entries()) {
      if (other === k || points.length === 0) continue;
      const next: Vec[] = [];
      for (let i = 0; i < points.length; i++) {
        const a = points[i]!;
        const b = points[(i + 1) % points.length]!;
        const da = dot(a, cut.normal) - cut.distance;
        const db = dot(b, cut.normal) - cut.distance;
        if (da <= 0) next.push(a);
        if (da < 0 !== db < 0 && da !== db) {
          const t = da / (da - db);
          next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
        }
      }
      points = next;
    }
    if (points.length > 2) faces.push({ normal, points });
  }
  return faces;
}

interface Block {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly seed: number;
}

/** The block of a rock prop and, on a buttress, the ones that lean on it. Pure. */
export function fallBlocks(prop: MapProp, heightAt: HeightAt): Block[] {
  const radius = propSize(prop).width / 2;
  const seed = Math.round(prop.x * 4) + Math.round(prop.z * 4) * 13;
  const out: Block[] = [];
  const add = (x: number, z: number, r: number, k: number) => {
    const e = Math.max(r * 0.7, 0.6);
    const gx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
    const gz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
    const l = Math.hypot(gx, 1, gz);
    // Out of the slope along its normal: all but `FALL_ROCK_SUNK` of its height shows.
    const lift = r * (1 - 2 * FALL_ROCK_SUNK);
    // On the edge of the cliff it sits deeper, or its foot hangs over the drop.
    const around =
      (heightAt(x + r, z) + heightAt(x - r, z) + heightAt(x, z + r) + heightAt(x, z - r)) / 4;
    const edge = Math.min(Math.max((heightAt(x, z) - around) * 0.45, 0), r * 0.75);
    out.push({
      x: x - (gx / l) * lift,
      y: heightAt(x, z) + lift / l - edge,
      z: z - (gz / l) * lift,
      radius: r,
      seed: seed + k * 101,
    });
  };
  add(prop.x, prop.z, radius, 0);
  if (radius >= BUTTRESS_M) {
    for (let k = 1; k <= 5; k++) {
      const a = (k / 5) * Math.PI * 2 + hash01(seed, k, 881);
      const d = radius * (0.7 + 0.35 * hash01(seed, k, 882));
      const r = radius * (0.34 + 0.3 * hash01(seed, k, 883));
      add(prop.x + Math.cos(a) * d, prop.z + Math.sin(a) * d * 0.7, r, k);
    }
  }
  return out;
}

/** Rock of the falls. Pure. */
export function buildFallRocks(
  rocks: readonly MapProp[],
  falls: readonly MapProp[],
  heightAt: HeightAt,
): FallRockArrays {
  const positions: number[] = [];
  const colors: number[] = [];
  const wet: number[] = [];
  const tint = new Color();
  for (const { x, y, z, radius, seed } of rocks.flatMap((prop) => fallBlocks(prop, heightAt))) {
    const shade = 0.86 + 0.26 * hash01(seed, 5, 861);
    const tall = 0.85 + 0.35 * hash01(seed, 6, 861);
    blockFaces(seed, blockPlanes(radius)).forEach(({ points }, f) => {
      const face = shade * (0.9 + 0.2 * hash01(seed, f, 862));
      const corner = (point: Vec) => {
        const [px, py, pz] = [
          x + point[0] * radius,
          y + point[1] * radius * tall,
          z + point[2] * radius,
        ];
        tint.copy(STONE).lerp(DARK, valueNoise((px + pz) / 4.7, py / 3.1, 863));
        tint.multiplyScalar(face);
        let near = Infinity;
        for (const fall of falls) {
          near = Math.min(near, Math.hypot(px - fall.x, (pz - fall.z) * 0.7));
        }
        const dry = Math.min(Math.max((near - WET_M[0]) / (WET_M[1] - WET_M[0]), 0), 1);
        positions.push(px, py, pz);
        colors.push(tint.r, tint.g, tint.b);
        wet.push(1 - dry * dry * (3 - 2 * dry));
      };
      for (let i = 1; i + 1 < points.length; i++) {
        corner(points[0]!);
        corner(points[i]!);
        corner(points[i + 1]!);
      }
    });
  }
  return {
    positions: Float32Array.from(positions),
    colors: Float32Array.from(colors),
    wet: Float32Array.from(wet),
  };
}

const COLOR_GLSL = [
  '#include <color_fragment>',
  'vec3 frBump = vec3(0.0);',
  'vec3 frN = normalize(cross(dFdx(vFallRock), dFdy(vFallRock)));',
  'frN *= sign(dot(frN, cameraPosition - vFallRock));',
  '{',
  '  float frPx = length(fwidth(vFallRock));',
  '  float frNear = 1.0 - smoothstep(0.2, 1.0, frPx);',
  // The joints and strata of the cliff behind it, at the size of a block.
  '  float frForm = wRockFormQ(vFallRock * 1.7, frN, 2.4, frPx * 1.7, 1.0, frBump);',
  '  float frGrain = wNoise(vFallRock.xy * 2.1 + vFallRock.z) * 0.55 + wNoise(vFallRock.zy * 5.3) * 0.45;',
  '  diffuseColor.rgb *= frForm * mix(1.0, 0.76 + 0.48 * frGrain, frNear);',
  '  float frWet = smoothstep(0.25, 0.75, vFallWet + 0.5 * (frGrain - 0.5));',
  // Moss creeps over the edges of the tops and hangs down in tongues.
  '  float frMossN = wNoise(vFallRock.xz / 1.5 + 4.0) * 0.6 + wNoise(vFallRock.xy * 2.6) * 0.4;',
  '  float frMoss = smoothstep(0.5, 0.72, frN.y * 0.75 + 0.55 * frMossN);',
  '  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.088, 0.135, 0.032) * (0.6 + 0.8 * frGrain), frMoss * 0.85);',
  '  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.5, 0.55, 0.57), frWet);',
  // The cliff of `low` is a plain pale grey.
  '#if !( defined( USE_FOG ) && defined( FOG_EXP2 ) )',
  '  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.405, 0.37) * (0.7 + 0.45 * frForm), 0.8 * (1.0 - frMoss));',
  '#endif',
  '}',
].join('\n');
const NORMAL_GLSL = [
  '#include <normal_fragment_maps>',
  'normal = normalize(normal + (viewMatrix * vec4(frBump * 0.5, 0.0)).xyz);',
].join('\n');

/** One mesh for the rock of every fall; null without any. */
export function createFallRocks(
  props: readonly MapProp[],
  heightAt: HeightAt,
  uniforms: AtmosphereUniforms,
  /** M6.4: the blocks round the springs (`springRocks`). */
  springs: readonly MapProp[] = [],
): Mesh<BufferGeometry, MeshLambertMaterial> | null {
  const rocks = [...fallRocksOf(props), ...springs];
  if (rocks.length === 0) return null;
  const arrays = buildFallRocks(rocks, coastFalls(props), heightAt);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(arrays.positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(arrays.colors, 3));
  geometry.setAttribute('fallWet', new Float32BufferAttribute(arrays.wet, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  material.name = 'waterfalls:cliff';
  material.customProgramCacheKey = () => 'waterfalls:cliff';
  material.onBeforeCompile = (shader) => {
    bindAtmosphereUniforms(shader, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float fallWet;\nvarying float vFallWet;\nvarying vec3 vFallRock;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvFallWet = fallWet;\nvFallRock = position;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying float vFallWet;\nvarying vec3 vFallRock;\n${ATMOSPHERE_UNIFORMS_GLSL}\n${WORLD_NOISE_GLSL}`,
      )
      .replace('#include <color_fragment>', COLOR_GLSL)
      .replace('#include <normal_fragment_maps>', NORMAL_GLSL);
  };
  const mesh = new Mesh(geometry, material);
  mesh.name = 'waterfalls:cliff';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
