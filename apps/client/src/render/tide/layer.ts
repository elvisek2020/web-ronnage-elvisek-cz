/**
 * P1 (docs/milestones/T1.md §7.4, docs/modules/client-tide.md): the shoals in the 3D world: the sheet of water, the chain and its light. Added by
 * `features/tide` only for a content with a tide; a zone without one gets not a single object. When and how high says `TideSource`, never a clock here.
 */
import type { ZoneScene } from '@ronnage/content-schema';
import type { TideCarry } from '@ronnage/protocol';
import type { TideGround, TideNow } from '@ronnage/shared';
import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  Uint32BufferAttribute,
  type MeshLambertMaterial,
  type Scene,
} from 'three';
import type { BoatGround, TideSource } from '../../tide/tide-now';
import { atmosphereOf, type Atmosphere } from '../atmosphere';
import { fxGainOf, fxLightNow } from '../fx/shared';
import { mustBeSeen } from '../patient-shaders';
import type { RenderQuality } from '../render-quality';
import { smallPropMaterial } from '../town/town-life';
import { drawOnceCovered } from '../warm-draw';
import type { LayerContext, LayerFrame, WorldLayer } from '../world-layer';
import { SEA_SHORE_CAP_M } from '../world/sea-field';
import { WATER_ATTRIBUTES } from '../world/water-surfaces';
import { TidalBoats, tidalBoats } from './boats';
import { CarryRing, type CarryWords } from './carry-ring';
import { Chain } from './chain';
import { chainLightOf, type ChainLight } from './chain-light';
import { bareSand, Crabs } from './crabs';
import { Landmarks, LANDMARKS_MAP, MAST } from './landmarks';
import { warmRidePlank } from './ride-plank';
import { buildSheet, FAR_SHEET_STEP_M, type SheetArrays } from './sheet-geometry';
import {
  createPlainSheetMaterial,
  createSheetMaterial,
  isQuay,
  tideUniforms,
  type SheetMaterial,
} from './sheet-material';
import { drawnGround, setShore, shoreFieldOf } from './shore-field';
import { floatAt, setSea } from './surface';

export interface TideLayerOptions {
  readonly tide: TideSource;
  /** The scene the ground is opened from: before this layer asks `tide.ground`. */
  setScene(scene: ZoneScene | null): void;
  /** Photo mode holds the light where it likes; else it follows the warning. */
  readonly light?: () => ChainLight;
}

type Spot = { readonly x: number; readonly z: number };
export interface TideSounds {
  readonly bell: Spot | null;
  readonly boat: Spot | null;
  readonly link: Spot | null;
}

/** The gullies turn round within this time (s). */
const TURN_S = 4;
/** The far sheet, while the figure is so far north of the tide (m), and how far it comes back before the near one returns. */
const FAR = { fromM: 90, backM: 15 } as const;
/** Shore distance the sea material is told: waves of the shallows, no surf (m). */
const SHALLOWS_M = 5;

const SPECK: SheetArrays = {
  positions: new Float32Array(9),
  tide: new Float32Array(12),
  flows: new Float32Array(9),
  index: new Uint32Array([0, 1, 2]),
};

interface Shown {
  readonly ground: TideGround;
  readonly sheets: readonly Mesh<BufferGeometry, SheetMaterial['material']>[];
  /** Where the sheet begins in the north (m). */
  readonly northZ: number;
  readonly chain: Chain | null;
  readonly boats: TidalBoats | null;
  readonly landmarks: Landmarks | null;
}

export class TideLayer implements WorldLayer {
  readonly id = 'tide';
  private readonly group = new Group();
  private readonly uniforms = tideUniforms();
  private readonly atmosphere: Atmosphere | null;
  private readonly calm: boolean;
  private readonly scene: Scene;
  private readonly ring = new CarryRing();
  /** One triangle without a size: the shader of the water is made behind the loading screen, wherever the character comes in. */
  private speck: Shown['sheets'][number] | null = null;
  private crabs: Crabs | null = null;
  private wood: MeshLambertMaterial | null = null;
  private map: ZoneScene | null = null;
  private quality: RenderQuality;
  private water: SheetMaterial | null = null;
  private shown: Shown | null = null;
  private frozenS: number | null = null;
  private loaded: BoatGround | null = null;

  constructor(
    ctx: LayerContext,
    private readonly options: TideLayerOptions,
  ) {
    this.group.name = 'tide';
    this.quality = ctx.quality();
    this.atmosphere = atmosphereOf(ctx.scene);
    this.calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.scene = ctx.scene;
    this.group.add(this.ring.mesh, warmRidePlank());
    ctx.scene.add(this.group);
  }

  setScene(scene: ZoneScene | null): void {
    this.options.setScene(scene);
    this.map = scene;
    this.build();
  }

  applyQuality(quality: RenderQuality): void {
    this.quality = quality;
    this.water?.dispose();
    this.water = null;
    for (const sheet of [...(this.shown?.sheets ?? []), ...(this.speck ? [this.speck] : [])])
      sheet.material = this.waterOf().material;
    this.throwShadows();
  }

  /** The current is about to take the own character along, or no longer (null). `say` = the words beside the ring (`CarryRing.show`). */
  carry(carry: TideCarry | null, say?: CarryWords, nowMs = performance.now()): void {
    this.ring.show(carry, say, nowMs);
  }

  /** P5: the boat nearest to the middle of that ground has the goods of Brodec on board, null = none has. */
  loadBoat(ground: BoatGround | null): void {
    this.loaded = ground;
    this.shown?.boats?.load(ground);
  }

  update({ dtS, focus, heightAt, nowMs, self }: LayerFrame): void {
    const { tide } = this.options;
    // The zone may be known after its scene.
    if ((this.shown?.ground ?? null) !== tide.ground) this.build();
    const now = tide.now();
    this.group.visible = now !== null;
    if (!now || !tide.zone || !this.shown) return;
    const { uTideRun, uTideSea, uTideShare } = this.uniforms;
    uTideSea.value.set(...tide.zone.sea_m);
    uTideShare.value = now.share;
    uTideRun.value += Math.max(-dtS / TURN_S, Math.min(dtS / TURN_S, now.flow - uTideRun.value));
    const timeS = this.atmosphere?.uniforms.uTime.value ?? 0;
    this.frozenS = this.quality.waterAnimated ? null : (this.frozenS ?? timeS);
    this.water?.setTime(this.frozenS ?? timeS);
    this.showSheet(this.shown, focus.z);
    const light = this.options.light?.() ?? chainLightOf(now, tide.warningMs);
    const { gain } = fxLightNow(fxGainOf(this.quality));
    const fromAfar = this.shown.sheets[1]?.visible ?? false;
    this.shown.chain?.update(focus, this.calm ? { ...light, pull: 0 } : light, gain, fromAfar);
    const [low, high] = tide.zone.sea_m;
    const levelOf = (rise: number) => low + (high - low) * now.share * rise;
    this.shown.boats?.update(focus, levelOf, timeS, !this.quality.waterDetail);
    this.showCrabs(this.shown.ground, dtS, timeS, self ?? focus, heightAt, levelOf);
    const groundM = self && heightAt(self.x, self.z);
    this.shown.landmarks?.update(
      this.calm ? null : sinceWarning(now, tide.zone.warning_s * 1000),
      self && groundM !== null ? { x: self.x, y: groundM, z: self.z } : null,
      dtS,
    );
    this.ring.update(
      self && groundM !== null
        ? { ...self, y: floatAt(this.scene, self.x, self.z, groundM) ?? groundM }
        : null,
      nowMs,
    );
  }

  /** Where something of the tide may be heard from `at`: the bell of Brodec, a link the water moves, a boat that swims. */
  heardFrom(
    at: { readonly x: number; readonly z: number },
    reach: { readonly boatM: number; readonly linkM: number },
  ): TideSounds {
    const { tide } = this.options;
    const now = tide.now();
    if (!now || !tide.zone || !this.shown) return { bell: null, boat: null, link: null };
    const { boats, chain, landmarks } = this.shown;
    const [low, high] = tide.zone.sea_m;
    const levelOf = (rise: number) => low + (high - low) * now.share * rise;
    return {
      bell: landmarks ? MAST : null,
      boat: boats?.creaks(at, levelOf, reach.boatM) ?? null,
      link: now.flow === 0 ? null : (chain?.linkBy(at, reach.linkM) ?? null),
    };
  }

  leave(): void {
    this.ring.show(null);
  }

  dispose(): void {
    this.clear();
    this.water?.dispose();
    this.water = null;
    this.ring.dispose();
    this.speck?.geometry.dispose();
    this.speck = null;
    this.crabs?.dispose();
    this.crabs = null;
    this.wood?.dispose();
    this.wood = null;
    this.group.removeFromParent();
    this.options.setScene(null);
  }

  private showSheet({ northZ, sheets: [near, far] }: Shown, z: number): void {
    if (!near || !far) return;
    const isFar = northZ - z > (far.visible ? FAR.fromM - FAR.backM : FAR.fromM);
    far.visible = isFar;
    near.visible = !isFar;
  }

  private throwShadows(): void {
    const { boats, landmarks } = this.shown ?? {};
    for (const mesh of [boats?.mesh, ...(landmarks?.meshes ?? [])]) {
      if (mesh) mesh.castShadow = mesh.receiveShadow = this.quality.shadows;
    }
  }

  private showCrabs(
    ground: TideGround,
    dtS: number,
    timeS: number,
    self: { readonly x: number; readonly z: number },
    heightAt: (x: number, z: number) => number,
    levelOf: (rise: number) => number,
  ): void {
    if (!this.quality.waterDetail) {
      this.crabs?.dispose();
      this.crabs = null;
      return;
    }
    if (!this.crabs) this.group.add((this.crabs = new Crabs()).mesh);
    const levelAt = (x: number, z: number) => levelOf(ground.riseAt(x, z));
    this.crabs.update(dtS, timeS, self, bareSand(ground, levelAt), heightAt);
  }

  private build(): void {
    this.clear();
    const { tide } = this.options;
    const { ground, zone } = tide;
    const air = this.atmosphere?.uniforms;
    if (!ground || !zone || !air || !this.map) return;
    const { width_m: width, depth_m: depth, id, props } = this.map;
    const drawn = drawnGround(ground);
    const built = [undefined, FAR_SHEET_STEP_M].flatMap((step) => {
      const arrays = buildSheet(drawn, tide.gullies, width, depth, step);
      return arrays ? [arrays] : [];
    });
    const sheets = built.map(
      (arrays) => new Mesh(sheetGeometry(arrays, zone.sea_m[1]), this.waterOf().material),
    );
    for (const sheet of sheets) {
      sheet.name = 'tide:sheet';
      sheet.renderOrder = 2;
      sheet.receiveShadow = true;
      this.group.add(sheet);
    }
    if (!this.speck) {
      this.speck = new Mesh(sheetGeometry(SPECK, 0), this.waterOf().material);
      this.speck.name = 'tide:sheet_speck';
      this.speck.receiveShadow = true;
      this.speck.visible = false;
      this.group.add(drawOnceCovered(this.speck));
    }
    const chain = zone.chain ? new Chain(zone.chain, ground, air) : null;
    if (chain) this.group.add(chain.group);
    this.wood ??= smallPropMaterial(air);
    const afloat = tidalBoats(props, (x, z) => ground.riseAt(x, z));
    const boats = afloat.length > 0 ? new TidalBoats(afloat, ground, this.wood, air) : null;
    boats?.load(this.loaded);
    if (boats) this.group.add(boats.mesh, ...(boats.mirrors ? [boats.mirrors] : []));
    const landmarks = id === LANDMARKS_MAP ? new Landmarks(ground, air) : null;
    if (landmarks) this.group.add(...landmarks.meshes);
    setSea(this.scene, (x, z) => tide.levelAt(x, z), tide.rules.wade_from_m);
    const northZ = built[0]?.positions.reduce(
      (z, at, i) => (i % 3 === 2 ? Math.min(z, at) : z),
      Infinity,
    );
    setShore(
      this.uniforms,
      northZ === undefined || northZ === Infinity
        ? null
        : shoreFieldOf(drawn, width, depth, northZ, isQuay),
    );
    this.shown = { ground, sheets, northZ: northZ ?? 0, chain, boats, landmarks };
    this.throwShadows();
  }

  private waterOf(): SheetMaterial {
    const air = this.atmosphere!.uniforms;
    this.water ??= this.quality.waterDetail
      ? createSheetMaterial(air, this.uniforms, this.quality.postProcessing !== 'full')
      : createPlainSheetMaterial(air, this.uniforms);
    // Nobody may stand in a sea he does not see: it slows down and carries away.
    mustBeSeen(this.water.material);
    return this.water;
  }

  private clear(): void {
    for (const sheet of this.shown?.sheets ?? []) {
      sheet.removeFromParent();
      sheet.geometry.dispose();
    }
    this.shown?.chain?.dispose();
    this.shown?.boats?.dispose();
    this.shown?.landmarks?.dispose();
    setSea(this.scene, null);
    if (this.shown) setShore(this.uniforms, null);
    this.shown = null;
  }
}

/** How long the warning has lasted (ms), null = there is none. */
const sinceWarning = ({ leftMs, warning }: TideNow, warningMs: number): number | null =>
  warning ? warningMs - leftMs : null;

function sheetGeometry(arrays: SheetArrays, highM: number): BufferGeometry {
  const { flows, index, positions, tide } = arrays;
  const count = positions.length / 3;
  const all = (...values: number[]) =>
    Float32Array.from({ length: count * values.length }, (_, i) => values[i % values.length]!);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(all(0, 1, 0), 3));
  geometry.setAttribute('aTide', new Float32BufferAttribute(tide, 4));
  geometry.setAttribute(WATER_ATTRIBUTES.depth, new Float32BufferAttribute(all(1), 1));
  geometry.setAttribute(WATER_ATTRIBUTES.flow, new Float32BufferAttribute(flows, 3));
  geometry.setAttribute(
    WATER_ATTRIBUTES.sea,
    new Float32BufferAttribute(all(1, Math.min(SHALLOWS_M, SEA_SHORE_CAP_M), 0), 3),
  );
  geometry.setIndex(new Uint32BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  // The water rises over the ground the sphere was made of.
  if (geometry.boundingSphere) geometry.boundingSphere.radius += Math.abs(highM);
  return geometry;
}
