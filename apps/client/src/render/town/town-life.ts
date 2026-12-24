/**
 * M6.3 light and life of the town (docs/milestones/M6.3.md §6.3, docs/modules/client-town-life.md):
 * small props, lamps and night lights, the lighthouse beam, smoke and gulls. The one entry the
 * world scene calls (`createTownLife: CreateTownPart`, fixed hook of step C0).
 *
 * The small props of the whole town are ONE `BatchedMesh` (one draw call, one more in the shadow
 * pass): every 48 m sector is an item with a `near` and a `far` geometry, `updateView` picks one of
 * them by the camera distance and three culls the items against the view. `low` has its own cheap
 * geometry. Everything is procedural and built at once, so nothing pops in (`pendingWork()` = 0).
 */
import { BatchedMesh, Group, MeshLambertMaterial, Vector3, type BufferGeometry } from 'three';
import type { AtmosphereUniforms } from '../atmosphere';
import { registerNightLight } from '../atmosphere';
import { propSize } from '../props';
import type { RenderQuality } from '../render-quality';
import { lightPoolMesh } from '../world/light-pools';
import { createBoatMirrors, planBoatMirrors } from './boat-mirrors';
import { createFountainWater } from './fountain-water';
import { createGulls, gullCount } from './gulls';
import { createLighthouseBeam } from './lighthouse-beam';
import { PropSink, TOWN_GLOW_ATTRIBUTE, TOWN_OWNER_ATTRIBUTE } from './prop-sink';
import { createBrine } from './salt-works';
import { addGardenLantern, addSmallProp, dykeLevel, type SmallDetail } from './small-props';
import { createSmoke } from './smoke';
import { registerTownAnimation } from './town-animation';
import { createTownFade, TOWN_FADE_SLOTS } from './town-material';
import { isBasaltStone } from './town-models';
import { wallOwner } from './town-plan';
import { beaconLamp, smokeSources } from './town-emitters';
import {
  createReflections,
  planReflections,
  templeLanterns,
  townLightPools,
  townLightSources,
  worldOf,
} from './town-lights';
import {
  townDetailOf,
  type CreateTownPart,
  type TownContext,
  type TownDetail,
  type TownFade,
  type TownSector,
} from './types';

/** Sectors nearer than this to the camera (m, to the sector centre) show every detail. */
export const NEAR_M: Readonly<Record<TownDetail, number>> = { low: 0, medium: 44, high: 88 };
/** … and beyond this nothing is drawn (`low` has a 220 m fog, the others see the town from the pass). */
export const FAR_M: Readonly<Record<TownDetail, number>> = { low: 200, medium: 420, high: 640 };
/** Ravens over Vraní kruh. */
const RAVENS = 8;
/** A sector changes back only this much farther out (m), so it never flickers. */
const HYSTERESIS_M = 6;

/** Which geometry of a sector is drawn. Pure (tested). */
export function sectorLook(
  distance: number,
  detail: TownDetail,
  current: SmallDetail | 'none',
): SmallDetail | 'none' {
  if (distance > FAR_M[detail] + (current === 'none' ? 0 : HYSTERESIS_M)) return 'none';
  return distance <= NEAR_M[detail] + (current === 'near' ? HYSTERESIS_M : 0) ? 'near' : 'far';
}

/** The one material of the small props: vertex colours, town motion, night glow and fire. */
export function smallPropMaterial(
  uniforms: Pick<AtmosphereUniforms, 'uTime' | 'uWind' | 'uNightLights'>,
  fade: TownFade = createTownFade(),
): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true, side: 2 });
  material.name = 'town:small';
  material.customProgramCacheKey = () => 'town-small';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.townLights = uniforms.uNightLights;
    shader.uniforms.townGlowTime = uniforms.uTime;
    shader.uniforms.townFade = fade;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute float ${TOWN_GLOW_ATTRIBUTE};\nattribute float ${TOWN_OWNER_ATTRIBUTE};\nuniform vec3 townFade[ ${TOWN_FADE_SLOTS} ];\nvarying float vTownGlow;\nvarying float vTownOpen;\nflat varying float vTownGone;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vTownGlow = ${TOWN_GLOW_ATTRIBUTE};
vTownOpen = 1.0 - smoothstep( 330.0, 350.0, position.x ) + smoothstep( 742.0, 756.0, position.x );
vTownGone = 0.0;
if ( ${TOWN_OWNER_ATTRIBUTE} > 0.5 ) for ( int i = 0; i < ${TOWN_FADE_SLOTS}; i ++ ) {
  if ( abs( townFade[ i ].x - ${TOWN_OWNER_ATTRIBUTE} ) < 0.5 ) vTownGone = townFade[ i ].y;
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vTownGlow;\nvarying float vTownOpen;\nflat varying float vTownGone;\nuniform float townLights;\nuniform float townGlowTime;',
      )
      .replace(
        '#include <clipping_planes_fragment>',
        // The noise of the dissolving houses; what hangs on them goes completely, no ghost of a sign.
        `#include <clipping_planes_fragment>
if ( vTownGone > 0.0 && fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) < vTownGone * 1.01 ) discard;`,
      )
      // M6.4: on the open flats and cliffs beside the town the bright ground lights the shaded sides, or a
      // hull and a column are black cut-outs by day. Inside the port the walls do not let that light in.
      .replace(
        '#include <lights_fragment_end>',
        '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse += reflectedLight.indirectDiffuse * vTownOpen * 1.9 * (1.0 - townLights);',
      )
      .replace(
        '#include <emissivemap_fragment>',
        [
          '#include <emissivemap_fragment>',
          'if (vTownGlow > 0.0) totalEmissiveRadiance += vColor.rgb * vec3(1.0, 0.72, 0.42) * vTownGlow * townLights;',
          'else if (vTownGlow < 0.0) totalEmissiveRadiance -= vColor.rgb * vTownGlow * (1.0 + 0.25 * sin(townGlowTime * 11.0) * sin(townGlowTime * 17.3));',
        ].join('\n'),
      );
  };
  return registerTownAnimation(material, uniforms);
}

/** Geometry of the small props of one sector (null = nothing to draw). Pure. */
export function sectorGeometry(
  sector: TownSector,
  detail: SmallDetail | 'low',
  context: Pick<TownContext, 'heightAt' | 'waterLevelAt' | 'people'>,
  ownerAt?: (x: number, z: number) => number,
): BufferGeometry | null {
  const sink = new PropSink();
  const ground = {
    heightAt: (x: number, z: number) => context.heightAt(x, z),
    waterLevelAt: (x: number, z: number) => context.waterLevelAt(x, z),
    people: context.people,
    ...(ownerAt ? { ownerAt } : {}),
  };
  for (const prop of sector.small) addSmallProp(sink, prop, detail, ground);
  for (const prop of sector.kit) {
    if (prop.model !== 'temple') continue;
    for (const spot of templeLanterns(prop)) {
      const p = worldOf(prop, spot.x, spot.z);
      addGardenLantern(sink, p.x, context.heightAt(p.x, p.z), p.z, prop.rot, detail !== 'near');
    }
  }
  return sink.build();
}

interface SectorItem {
  readonly x: number;
  readonly z: number;
  /** Instance ids in the batch (−1 = empty geometry). */
  readonly near: number;
  readonly far: number;
  look: SmallDetail | 'none';
}

interface SmallProps {
  readonly mesh: BatchedMesh;
  readonly items: SectorItem[];
}

function buildSmallProps(
  context: TownContext,
  low: boolean,
  material: MeshLambertMaterial,
): SmallProps | null {
  const ownerAt = wallOwner(context.sectors);
  // `low` draws no townsfolk: their stalls are covered there, never open without a seller.
  const place = low && context.residents ? { ...context, people: context.residents } : context;
  const built = context.sectors
    .map((sector) => ({
      sector,
      near: low ? null : sectorGeometry(sector, 'near', place, ownerAt),
      far: sectorGeometry(sector, low ? 'low' : 'far', place, ownerAt),
    }))
    .filter((entry) => entry.near !== null || entry.far !== null);
  if (built.length === 0) return null;
  const all = built.flatMap((entry) => [entry.near, entry.far]).filter((g) => g !== null);
  const vertices = all.reduce((sum, g) => sum + g.getAttribute('position').count, 0);
  const indices = all.reduce((sum, g) => sum + (g.getIndex()?.count ?? 0), 0);
  const mesh = new BatchedMesh(all.length, vertices, indices, material);
  mesh.name = 'town:small';
  mesh.sortObjects = false;
  // The batch culls its items itself; its own sphere would only repeat that.
  mesh.frustumCulled = false;
  const add = (geometry: BufferGeometry | null): number => {
    if (!geometry) return -1;
    const id = mesh.addInstance(mesh.addGeometry(geometry));
    mesh.setVisibleAt(id, false);
    geometry.dispose();
    return id;
  };
  const items = built.map(({ sector, near, far }) => ({
    x: sector.x,
    z: sector.z,
    near: add(near),
    far: add(far),
    look: 'none' as const,
  }));
  return { mesh, items };
}

export const createTownLife: CreateTownPart = (context) => {
  const group = new Group();
  group.name = 'town:life';
  const { uniforms, sectors } = context;
  const material = smallPropMaterial(uniforms, context.fade);
  const heightAt = (x: number, z: number) => context.heightAt(x, z);
  let detail: TownDetail = 'low';
  let small: SmallProps | null = null;
  let smallLow: boolean | null = null;

  // --- lights ------------------------------------------------------------------------------------
  const lights = townLightSources(sectors, context);
  const unregister = lights
    .filter((light) => light.intensity > 0)
    .map((light) => registerNightLight(light.x, light.y, light.z, light.color, light.intensity));
  const pools = lightPoolMesh(townLightPools(sectors, lights, heightAt), 'town:pools');
  const streaks = createReflections(planReflections(sectors, lights, context), uniforms);
  if (pools) group.add(pools);
  if (streaks) group.add(streaks.mesh);
  const mirrors = createBoatMirrors(
    planBoatMirrors(sectors, (x, z) => context.waterLevelAt(x, z)),
    uniforms,
  );
  if (mirrors) group.add(mirrors.mesh);

  const basin = sectors.flatMap((sector) => sector.small).find((p) => p.model === 'fountain');
  const water = basin
    ? createFountainWater(basin, heightAt(basin.x, basin.z), lights, uniforms)
    : null;
  if (water) group.add(water.mesh);

  // M6.4: the brine of the salt pans of Slaniska.
  const brine = createBrine(
    sectors.flatMap((sector) => sector.small).filter((prop) => prop.model === 'salt_pan'),
    (prop) => dykeLevel(prop, { heightAt }),
    uniforms,
  );
  if (brine) group.add(brine.mesh);

  // --- beam, smoke, gulls ------------------------------------------------------------------------
  const lamp = beaconLamp(sectors, heightAt);
  const beam = lamp ? createLighthouseBeam(new Vector3(lamp.x, lamp.y, lamp.z), uniforms) : null;
  if (beam) group.add(beam.mesh);
  const smoke = createSmoke(smokeSources(sectors, heightAt), uniforms);
  if (smoke) group.add(smoke.points);
  const perches = sectors
    .flatMap((sector) => sector.small)
    .filter((prop) => prop.model === 'boat' || prop.model === 'crane' || prop.model === 'net_rack')
    .map((prop) => ({
      x: prop.x,
      y: context.heightAt(prop.x, prop.z) + propSize(prop).height * 0.5,
      z: prop.z,
    }));
  const gulls = createGulls(perches, uniforms);
  if (gulls) group.add(gulls.mesh);
  // M6.4: ravens over the basalt ring on the cliffs.
  const ravens = createGulls(
    sectors
      .flatMap((sector) => sector.small)
      .filter(isBasaltStone)
      .map((prop) => ({
        x: prop.x,
        y: heightAt(prop.x, prop.z) + propSize(prop).height,
        z: prop.z,
      })),
    uniforms,
    true,
  );
  if (ravens) group.add(ravens.mesh);

  const showSmall = (low: boolean) => {
    if (smallLow === low) return;
    smallLow = low;
    small?.mesh.removeFromParent();
    small?.mesh.dispose();
    small = buildSmallProps(context, low, material);
    if (small) group.add(small.mesh);
  };

  return {
    group,
    setQuality(quality: RenderQuality) {
      detail = townDetailOf(quality);
      showSmall(detail === 'low');
      if (small) {
        small.mesh.castShadow = quality.shadows;
        small.mesh.receiveShadow = quality.shadows;
      }
      if (pools) pools.visible = detail !== 'low';
      if (streaks) streaks.mesh.visible = detail !== 'low';
      beam?.setView(quality.landmarkViewM);
      smoke?.setBudget(quality.particleBudget);
      gulls?.setCount(gullCount(detail));
      ravens?.setCount(Math.min(gullCount(detail), RAVENS));
      brine?.setPlain(detail === 'low');
    },
    updateView(camera) {
      if (small) {
        for (const item of small.items) {
          const look = sectorLook(
            Math.hypot(camera.x - item.x, camera.z - item.z),
            detail,
            item.look,
          );
          if (look === item.look) continue;
          item.look = look;
          if (item.near >= 0) small.mesh.setVisibleAt(item.near, look === 'near');
          if (item.far >= 0) small.mesh.setVisibleAt(item.far, look === 'far');
        }
      }
      beam?.update(camera);
      gulls?.update(camera);
      ravens?.update(camera);
      water?.update(camera);
      brine?.update(camera);
      if (water && detail === 'low') water.mesh.visible = false;
    },
    pendingWork: () => 0,
    dispose() {
      for (const remove of unregister) remove();
      small?.mesh.dispose();
      small = null;
      material.dispose();
      pools?.geometry.dispose();
      streaks?.dispose();
      mirrors?.dispose();
      beam?.dispose();
      smoke?.dispose();
      gulls?.dispose();
      ravens?.dispose();
      water?.dispose();
      brine?.dispose();
      group.removeFromParent();
    },
  };
};
