/**
 * M6.2 water layer (docs/milestones/M6.2.md §10.5): the lake, rivers and the valley stream as one
 * surface at their real levels, with the stones of the fords (`ford-slabs.ts`). Shader water on
 * `waterDetail` presets (flowing along each river, fresnel sky, sun glitter, rain rings), plain
 * translucent water otherwise. Waterfalls are `waterfalls.ts`. M6.3: blocks that touch the open sea
 * use the sea variant of the shader (swell, surf, whitecaps); beyond the zone `sea.ts` continues it.
 */
import type { EnvironmentVisuals, MapProp } from '@ronnage/content-schema';
import { Group, Mesh, type Box3, type Material } from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { createFordSlabs } from './ford-slabs';
import { brineAt, saltWorksOf } from './region-ground';
import { seaFieldOf } from './sea-field';
import type { ScreenBox } from './ridge-screen';
import type { TerrainHeights } from './terrain-heights';
import { buildWaterBlocks, waterGeometryOf } from './water-surfaces';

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
  /**
   * Once per frame: advances the ripples (animated presets only). M6.3: `hidden` tells whether a box
   * lies behind the border ridge; blocks there are not drawn.
   */
  update(hidden?: (box: ScreenBox) => boolean): void;
  dispose(): void;
}

function boxOf(mesh: Mesh): ScreenBox {
  const { geometry } = mesh;
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox as Box3;
  return { x0: min.x, x1: max.x, z0: min.z, z1: max.z, top: max.y };
}

export function createWaterLayer(
  heights: TerrainHeights,
  options: {
    readonly uniforms: AtmosphereUniforms;
    readonly environment: EnvironmentVisuals | null;
    readonly flowMps: number;
    /** Map props: standing stones beside a ford get a ribbon, salt pans have brine of their own. */
    readonly props?: readonly MapProp[];
  },
): WaterLayer {
  const group = new Group();
  group.name = 'water:world';
  // Water in 256 m blocks: frustum culling keeps the lake out of the budget when it is behind.
  const seaField = seaFieldOf(heights.ground);
  const seaBlocks = new Set<Mesh>();
  const props = options.props ?? [];
  const apart = saltWorksOf(props) ? brineAt(props) : null;
  const waters = buildWaterBlocks(heights, WATER_BLOCK_CELLS, seaField, apart).map((arrays) => {
    const mesh = new Mesh(waterGeometryOf(arrays));
    if (arrays.seas) seaBlocks.add(mesh);
    return mesh;
  });
  const boxes = waters.map(boxOf);
  for (const mesh of waters) {
    mesh.name = 'water:surface';
    mesh.renderOrder = 1;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  const slabs = createFordSlabs(heights, options.props);
  if (slabs) group.add(slabs.group);

  const detail = options.environment?.water_detail ?? DEFAULT_WATER_DETAIL;
  // M6.3: a zone with a sea takes the plain look that darkens at night on the coast.
  const coast = seaField ? { uniforms: options.uniforms } : null;
  const plainWater = createPlainWaterMaterial(coast);
  const plainSea = coast ? createPlainWaterMaterial({ ...coast, sea: true }) : plainWater;
  let shader: {
    water: WorldWaterMaterial;
    sea: WorldWaterMaterial | null;
    lite: boolean;
  } | null = null;
  let quality: WaterLayerQuality = { waterAnimated: false };
  let frozenTime: number | null = null;

  const apply = () => {
    const useShader = quality.waterDetail === true;
    const lite = quality.postProcessing !== undefined && quality.postProcessing !== 'full';
    if (shader && shader.lite !== lite) {
      shader.water.dispose();
      shader.sea?.dispose();
      shader = null;
    }
    if (useShader) {
      shader ??= {
        water: createWorldWaterMaterial(detail, {
          uniforms: options.uniforms,
          flowMps: options.flowMps,
          lite,
        }),
        sea:
          seaBlocks.size > 0
            ? createWorldWaterMaterial(detail, {
                uniforms: options.uniforms,
                flowMps: options.flowMps,
                lite,
                sea: true,
              })
            : null,
        lite,
      };
    }
    const waterMaterial: Material = useShader && shader ? shader.water.material : plainWater;
    const seaMaterial: Material = useShader ? (shader?.sea?.material ?? waterMaterial) : plainSea;
    for (const water of waters) {
      water.material = seaBlocks.has(water) ? seaMaterial : waterMaterial;
    }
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
    update(hidden) {
      if (hidden) waters.forEach((mesh, i) => (mesh.visible = !hidden(boxes[i] as ScreenBox)));
      if (!shader) return;
      const seconds = frozenTime ?? options.uniforms.uTime.value;
      shader.water.setTime(seconds);
      shader.sea?.setTime(seconds);
    },
    dispose() {
      for (const water of waters) water.geometry.dispose();
      slabs?.dispose();
      plainWater.dispose();
      plainSea.dispose();
      shader?.water.dispose();
      shader?.sea?.dispose();
      group.removeFromParent();
    },
  };
}
