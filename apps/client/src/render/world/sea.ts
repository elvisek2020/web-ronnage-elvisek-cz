/**
 * M6.3 open sea (docs/milestones/M6.3.md §3.4): where the last ground row of the zone is water, the
 * mountain ring opens (`zoneOpenings` → `createMountainRing`) and this layer continues the water to
 * the horizon:
 * - a half disc from the zone edge to `SEA_REACH_M` in the level of the edge water, drawn with the
 *   same sea shader as the water inside the zone (`sea-shader.ts`), so the edge shows no seam; the
 *   shader melts its far end into the sky's horizon colour;
 * - far islands in the fog wall the sailors talk about, rock needles off the capes and the rocks of the
 *   map that stand in the sea (`sea-rocks.ts`);
 * - `low`: the plain sea of the zone (`createPlainWaterMaterial`), opaque out here, tucked under the
 *   last metres of the water inside; no islands (its fog ends before them).
 * - P1: where the sides of the zone are open sea too (`seaSidesOf`), two sheets beside it and islands nearer to the old shore.
 * Geometry is pure and deterministic (tested). Nothing is built for a zone without a sea.
 */
import type { MapProp } from '@ronnage/content-schema';
import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  Uint16BufferAttribute,
  type Material,
  type Vector3,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { defaultEnvironment } from '../lighting';
import type { RenderQuality } from '../render-quality';
import { renderCatalog } from '../assets/catalog';
import {
  SEA_SHORE_CAP_M,
  seaFieldOf,
  seaLevelOf,
  seaSidesOf,
  seaVertex,
  type SeaField,
  type SeaOpening,
  type SeaSides,
} from './sea-field';
import { cragOf, createSeaRocks, seaIslands, seaNeedles } from './sea-rocks';
import { createSurfSplash } from './surf-splash';
import type { TerrainHeights } from './terrain-heights';
import { WATER_ATTRIBUTES, WATER_DRIFT } from './water-surfaces';
import {
  DEFAULT_WATER_DETAIL,
  createPlainWaterMaterial,
  createWorldWaterMaterial,
  type WorldWaterMaterial,
} from './water-world-material';

export { MIN_OPENING_M, zoneOpenings, type SeaOpening } from './sea-field';

/** The sea reaches this far beyond the zone edge (m). */
export const SEA_REACH_M = 2000;

/** Rays and radii (m from the middle of the openings) of the half disc; dense near the zone. */
const SEA_RAYS = 48;
const SEA_RADII: readonly number[] = [
  ...Array.from({ length: 16 }, (_, i) => (i + 1) * 20),
  360,
  410,
  475,
  560,
  680,
  840,
  1060,
  1350,
  1650,
  SEA_REACH_M,
];
/** A camera farther than this from the zone edge never sees the sea (ridge and fog hide it) (m). */
const SEA_VIEW_M = 950;
/** P1: distances of the columns of a side sheet from the zone edge (m), its rows, and how far north of the open side it begins. */
const SIDE_COLUMNS: readonly number[] = [
  0,
  8,
  20,
  40,
  70,
  110,
  170,
  260,
  400,
  620,
  950,
  1400,
  SEA_REACH_M,
];
const SIDE_ROWS = 36;
const SIDE_LEAD_M = 22;
/** P1: so much nearer than the edge of a zone with open sides stand the islands and the needles, or nobody would see them from the old shore (m). */
const SIDES_ISLANDS_M = 256;
const SIDES_NEEDLES_M = 120;
/** Flow speed without a render catalog, like the world scene's water layer (m/s). */
const FLOW_MPS = 0.12;
/**
 * `low`: the outer sea reaches this far under the last metres of the water inside (m), this much deeper.
 * Both are opaque there, so nothing shines through a gap or doubles along the edge.
 */
const PLAIN_OVERLAP_M = 1.5;
const PLAIN_DROP_M = 0.02;

export interface SeaArrays {
  readonly positions: Float32Array;
  readonly depths: Float32Array;
  readonly flows: Float32Array;
  readonly seas: Float32Array;
  readonly index: Uint16Array;
}

/**
 * Half disc of the sea south of the zone edge at height `level`: its straight side lies exactly on
 * the edge (z = `depth`), where the vertices carry the attributes of the water inside. P1: `sides` adds a
 * sheet west and east of the zone, each beginning on its edge. Pure.
 */
export function buildSeaArrays(
  depth: number,
  openings: readonly SeaOpening[],
  level: number,
  field: SeaField | null,
  sides: (SeaSides & { readonly width: number }) | null = null,
): SeaArrays {
  const from = Math.min(...openings.map((opening) => opening.from));
  const to = Math.max(...openings.map((opening) => opening.to));
  const middle = (from + to) / 2;
  const disc = 1 + (SEA_RAYS + 1) * SEA_RADII.length;
  const count = disc + (sides ? 2 * SIDE_ROWS * SIDE_COLUMNS.length : 0);
  const positions = new Float32Array(count * 3);
  const depths = new Float32Array(count).fill(1);
  const flows = new Float32Array(count * 3);
  const seas = new Float32Array(count * 3);
  const edge: [number, number, number] = [0, 0, 0];
  const put = (v: number, x: number, z: number) => {
    positions[v * 3] = x;
    positions[v * 3 + 1] = level;
    positions[v * 3 + 2] = z;
    flows[v * 3 + 1] = WATER_DRIFT;
    let shore = SEA_SHORE_CAP_M;
    if (field) {
      seaVertex(field, Math.round(x / field.cellSize), field.row0 + field.rows - 1, edge);
      shore = Math.min(edge[1] + (z - depth), SEA_SHORE_CAP_M);
    }
    seas[v * 3] = 1;
    seas[v * 3 + 1] = shore;
    // Rock capes, no beach: the surf belongs to the shores inside the zone.
    seas[v * 3 + 2] = 0;
  };
  put(0, middle, depth);
  SEA_RADII.forEach((radius, r) => {
    for (let k = 0; k <= SEA_RAYS; k++) {
      const angle = (k / SEA_RAYS) * Math.PI;
      const straight = k === 0 || k === SEA_RAYS;
      put(
        1 + r * (SEA_RAYS + 1) + k,
        middle + Math.cos(angle) * radius,
        depth + (straight ? 0 : Math.sin(angle) * radius),
      );
    }
  });
  const index: number[] = [];
  for (let k = 0; k < SEA_RAYS; k++) index.push(0, 2 + k, 1 + k);
  for (let r = 0; r + 1 < SEA_RADII.length; r++) {
    for (let k = 0; k < SEA_RAYS; k++) {
      const a = 1 + r * (SEA_RAYS + 1) + k;
      const b = a + SEA_RAYS + 1;
      index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  if (sides) {
    const north = Math.max(0, sides.fromZ - SIDE_LEAD_M);
    const across = SIDE_COLUMNS.length;
    [-1, 1].forEach((side, s) => {
      const first = disc + s * SIDE_ROWS * across;
      const edgeX = side < 0 ? 0 : sides.width;
      for (let j = 0; j < SIDE_ROWS; j++) {
        const z = north + ((depth - north) * j) / (SIDE_ROWS - 1);
        SIDE_COLUMNS.forEach((out, i) => {
          const v = first + j * across + i;
          put(v, edgeX + side * out, z);
          if (field) {
            seaVertex(
              field,
              Math.round(edgeX / field.cellSize),
              Math.round(z / field.cellSize),
              edge,
            );
            seas[v * 3 + 1] = Math.min(edge[1] + out, SEA_SHORE_CAP_M);
          }
          if (j + 1 === SIDE_ROWS || i + 1 === across) return;
          const [a, b, c, d] = [v, v + 1, v + across, v + across + 1];
          if (side < 0) index.push(a, b, c, b, d, c);
          else index.push(a, c, b, b, c, d);
        });
      }
    });
  }
  return { positions, depths, flows, seas, index: Uint16Array.from(index) };
}

export interface SeaLayer {
  readonly group: Group;
  /** Level of the sea surface (m), read from the water of the edge cells. */
  readonly level: number;
  setQuality(quality: RenderQuality): void;
  /** Every frame. Must not allocate. */
  update(camera: Vector3): void;
  dispose(): void;
}

/** The sea beyond the zone; null for a zone without openings (nothing is built then). */
export function createSea(
  heights: TerrainHeights,
  openings: readonly SeaOpening[],
  uniforms: AtmosphereUniforms,
  /** Rocks of the map that stand in the sea (`isSeaRock`). */
  rockProps: readonly MapProp[] = [],
): SeaLayer | null {
  if (openings.length === 0) return null;
  const { cols, rows, cellSize } = heights.ground;
  const depth = rows * cellSize;
  const sides = seaSidesOf(heights.ground);
  /** The old shore, from where the sea is looked at, lies this much farther from the edge. */
  const deeper = sides ? depth - sides.fromZ : 0;
  const level = seaLevelOf(heights.waterLevelAt, heights.ground, openings);
  const group = new Group();
  group.name = 'sea';
  const arrays = buildSeaArrays(
    depth,
    openings,
    level,
    seaFieldOf(heights.ground),
    sides && { ...sides, width: cols * cellSize },
  );
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(arrays.positions, 3));
  const normals = new Float32Array(arrays.positions.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute(WATER_ATTRIBUTES.depth, new Float32BufferAttribute(arrays.depths, 1));
  geometry.setAttribute(WATER_ATTRIBUTES.flow, new Float32BufferAttribute(arrays.flows, 3));
  geometry.setAttribute(WATER_ATTRIBUTES.sea, new Float32BufferAttribute(arrays.seas, 3));
  geometry.setIndex(new Uint16BufferAttribute(arrays.index, 1));
  geometry.computeBoundingSphere();
  const plain = createPlainWaterMaterial({ uniforms, sea: true, outer: true });
  const surface = new Mesh<BufferGeometry, Material>(geometry, plain);
  surface.name = 'sea:surface';
  surface.renderOrder = 1;
  group.add(surface);
  const mapCrags = rockProps.map(cragOf);
  const crags = [...mapCrags, ...seaNeedles(depth - (sides ? SIDES_NEEDLES_M : 0), openings)];
  const islands = seaIslands(depth - (sides ? SIDES_ISLANDS_M : 0), openings);
  const rocks = createSeaRocks(crags, islands, level, uniforms);
  group.add(rocks.group);
  const splash = createSurfSplash(mapCrags, level, uniforms);
  group.add(splash.points);

  const detail = defaultEnvironment()?.water_detail ?? DEFAULT_WATER_DETAIL;
  let shader: { material: WorldWaterMaterial; lite: boolean } | null = null;
  let animated = false;
  let frozenTime: number | null = null;

  return {
    group,
    level,
    setQuality(quality) {
      const lite = quality.postProcessing !== 'full';
      if (shader && shader.lite !== lite) {
        shader.material.dispose();
        shader = null;
      }
      if (quality.waterDetail) {
        shader ??= {
          material: createWorldWaterMaterial(detail, {
            uniforms,
            // Exactly the water layer's flow (world-scene.ts): no seam at the zone edge.
            flowMps: renderCatalog()?.visuals.world.water.flow_mps ?? FLOW_MPS,
            lite,
            sea: true,
          }),
          lite,
        };
      }
      const shaded = quality.waterDetail && shader !== null;
      surface.material = shaded && shader ? shader.material.material : plain;
      surface.position.set(0, shaded ? 0 : -PLAIN_DROP_M, shaded ? 0 : -PLAIN_OVERLAP_M);
      surface.renderOrder = shaded ? 1 : 0;
      rocks.setQuality(quality);
      splash.setAnimated(quality.waterAnimated);
      animated = quality.waterAnimated;
      frozenTime = animated ? null : (frozenTime ?? uniforms.uTime.value);
    },
    update(camera) {
      group.visible = depth - camera.z < SEA_VIEW_M + deeper;
      splash.update();
      shader?.material.setTime(frozenTime ?? uniforms.uTime.value);
    },
    dispose() {
      geometry.dispose();
      rocks.dispose();
      splash.dispose();
      plain.dispose();
      shader?.material.dispose();
      group.removeFromParent();
    },
  };
}
