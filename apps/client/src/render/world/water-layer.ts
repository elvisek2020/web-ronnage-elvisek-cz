/**
 * M6.2 water layer (docs/milestones/M6.2.md §10.5): the lake, rivers and the valley stream as one
 * surface at their real levels, the ford surfaces and the stepping stones. Shader water on
 * `waterDetail` presets (flowing along each river, fresnel sky, sun glitter, rain rings), plain
 * translucent water otherwise. Waterfalls are `waterfalls.ts`.
 */
import type { EnvironmentVisuals } from '@ronnage/content-schema';
import {
  DodecahedronGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
  type Material,
} from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { fordStones } from '../terrain';
import { FORD_BED_Y } from './ground-palette';
import type { TerrainHeights } from './terrain-heights';
import { buildFordArrays, buildWaterBlocks, waterGeometryOf } from './water-surfaces';

/** Edge of one water block in ground cells (256 m at 1 m cells). */
const WATER_BLOCK_CELLS = 256;
import {
  DEFAULT_WATER_DETAIL,
  createPlainWaterMaterial,
  createWorldWaterMaterial,
  type WorldWaterMaterial,
} from './water-world-material';

/** The subset of `RenderQuality` the water follows. */
export interface WaterLayerQuality {
  readonly waterDetail?: boolean;
  readonly waterAnimated: boolean;
  /** Round 2: the cheaper water shader without the full post chain (medium). */
  readonly postProcessing?: 'none' | 'fxaa' | 'full';
}

export interface WaterLayer {
  readonly group: Group;
  setQuality(quality: WaterLayerQuality): void;
  /** Once per frame: advances the ripples (animated presets only). */
  update(): void;
  dispose(): void;
}

const stoneMaterial = new MeshLambertMaterial({ color: 0x9a968c, flatShading: true });
/** Flattened stepping stone of radius 1 (scaled per instance), its base at y = 0. */
const stoneGeometry = new DodecahedronGeometry(1, 0).scale(1, 0.32, 1).translate(0, 0.2, 0);

export function createWaterLayer(
  heights: TerrainHeights,
  options: {
    readonly uniforms: AtmosphereUniforms;
    readonly environment: EnvironmentVisuals | null;
    readonly flowMps: number;
  },
): WaterLayer {
  const group = new Group();
  group.name = 'water:world';
  // Water in 256 m blocks: frustum culling keeps the lake out of the budget when it is behind.
  const waters = buildWaterBlocks(heights, WATER_BLOCK_CELLS).map(
    (arrays) => new Mesh(waterGeometryOf(arrays)),
  );
  const fordArrays = buildFordArrays(heights);
  const ford = fordArrays ? new Mesh(waterGeometryOf(fordArrays)) : null;
  for (const [mesh, name] of [
    ...waters.map((mesh) => [mesh, 'water:surface'] as const),
    [ford, 'water:ford'] as const,
  ]) {
    if (!mesh) continue;
    mesh.name = name;
    mesh.renderOrder = 1;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  const stones = fordStones(heights.ground);
  let stoneMesh: InstancedMesh | null = null;
  if (stones.length > 0) {
    stoneMesh = new InstancedMesh(stoneGeometry, stoneMaterial, stones.length);
    stoneMesh.name = 'water:ford_stones';
    const matrix = new Matrix4();
    const rotation = new Quaternion();
    const up = new Vector3(0, 1, 0);
    stones.forEach((stone, i) => {
      rotation.setFromAxisAngle(up, stone.yaw);
      const base = Math.min(
        heights.groundAt(stone.x, stone.z),
        heights.fieldAt(stone.x, stone.z) + FORD_BED_Y,
      );
      matrix.compose(
        new Vector3(stone.x, base, stone.z),
        rotation,
        new Vector3(stone.radius, stone.radius, stone.radius),
      );
      stoneMesh?.setMatrixAt(i, matrix);
    });
    stoneMesh.instanceMatrix.needsUpdate = true;
    stoneMesh.castShadow = true;
    stoneMesh.receiveShadow = true;
    stoneMesh.computeBoundingSphere();
    group.add(stoneMesh);
  }

  const detail = options.environment?.water_detail ?? DEFAULT_WATER_DETAIL;
  const plainWater = createPlainWaterMaterial(false);
  const plainFord = createPlainWaterMaterial(true);
  let shader: { water: WorldWaterMaterial; ford: WorldWaterMaterial; lite: boolean } | null = null;
  let quality: WaterLayerQuality = { waterAnimated: false };
  let frozenTime: number | null = null;

  const apply = () => {
    const useShader = quality.waterDetail === true;
    const lite = quality.postProcessing !== undefined && quality.postProcessing !== 'full';
    if (shader && shader.lite !== lite) {
      shader.water.dispose();
      shader.ford.dispose();
      shader = null;
    }
    if (useShader) {
      shader ??= {
        water: createWorldWaterMaterial(detail, {
          uniforms: options.uniforms,
          flowMps: options.flowMps,
          ford: false,
          lite,
        }),
        ford: createWorldWaterMaterial(detail, {
          uniforms: options.uniforms,
          flowMps: options.flowMps,
          ford: true,
          lite,
        }),
        lite,
      };
    }
    const waterMaterial: Material = useShader && shader ? shader.water.material : plainWater;
    const fordMaterial: Material = useShader && shader ? shader.ford.material : plainFord;
    for (const water of waters) water.material = waterMaterial;
    if (ford) ford.material = fordMaterial;
  };
  apply();

  return {
    group,
    setQuality(next) {
      quality = {
        waterAnimated: next.waterAnimated,
        ...(next.waterDetail !== undefined ? { waterDetail: next.waterDetail } : {}),
        ...(next.postProcessing !== undefined ? { postProcessing: next.postProcessing } : {}),
      };
      // Without animation the ripples freeze where they are.
      frozenTime = quality.waterAnimated ? null : (frozenTime ?? options.uniforms.uTime.value);
      apply();
    },
    update() {
      if (!shader) return;
      const seconds = frozenTime ?? options.uniforms.uTime.value;
      shader.water.setTime(seconds);
      shader.ford.setTime(seconds);
    },
    dispose() {
      for (const water of waters) water.geometry.dispose();
      ford?.geometry.dispose();
      stoneMesh?.dispose();
      plainWater.dispose();
      plainFord.dispose();
      shader?.water.dispose();
      shader?.ford.dispose();
      group.removeFromParent();
    },
  };
}
