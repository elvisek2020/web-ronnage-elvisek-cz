/**
 * A mob figure (M4.3 §7.5): its GLB model once that loaded, else the procedural creature. The GLB loads lazily, on the first mob of that model in the area of interest
 * (shared registry cache); it is scaled to `height_m` (the parent applies the mob scale), turned
 * by `yaw_deg`, optionally tinted with the mob colour, and animated by the same state machine as
 * the characters with the creature's own clips. The procedural creature (walk bob, leg swing,
 * lunge, fall) is the look of creatures without a model, of `models: false` and of a failed load.
 * M4.15: while the model loads no body is drawn (nameplate, ring and picking work); it then fades
 * in, unless it was cached or the world is covered (same rules as `character-figure.ts`).
 */
import type { CreatureClip } from '@ronnage/content-schema';
import {
  type AnimationClip,
  Box3,
  Color,
  Group,
  type Material,
  Mesh,
  type Object3D,
  SkinnedMesh,
  Vector3,
} from 'three';
import {
  cloneModel,
  disposeClone,
  type AssetRegistry,
  type LoadedModel,
} from '../assets/asset-registry';
import type { RenderCatalog } from '../assets/catalog';
import { buildCreature, paletteColor, poseLegs, type Creature } from '../creatures';
import { EntityFx } from '../entity-fx';
import { bobOffset, bobPhaseStep } from '../walk-bob';
import { worldCovered } from '../world-cover';
import { deadElapsedS } from './anim-state';
import { Animator, type ClipSet } from './animator';
import { resolveCreature, type CreatureModelVisual } from './creature-render';
import { setCullingSphere } from './culling';
import { joinCreature } from './joined-creature';
import { animRulesOf, figureRulesOf, STAND_IN_AFTER_S } from './figure-rules';

const BOB_FADE_RATE = 10;
const SNAP_M = 2;
/** Culling sphere radius relative to the creature's size (lunge, lying dead). */
const CREATURE_CULL_FACTOR = 1.6;

const templateHeights = new WeakMap<LoadedModel, number>();

/** Rest-pose height of a model template (cached): the GLB is scaled from it to `height_m`. */
export function templateHeight(model: LoadedModel): number {
  let height = templateHeights.get(model);
  if (height === undefined) {
    model.scene.updateMatrixWorld(true);
    const box = new Box3().setFromObject(model.scene);
    height = box.isEmpty() ? 0 : box.max.y;
    templateHeights.set(model, height);
  }
  return height;
}

/** Creature clips of a model by the content mapping (missing names are left out). Pure. */
export function creatureClips(
  animations: readonly AnimationClip[],
  mapping: Readonly<Partial<Record<CreatureClip, string>>>,
): ClipSet {
  const clips: ClipSet = {};
  for (const [logical, name] of Object.entries(mapping) as [CreatureClip, string][]) {
    const clip = animations.find((candidate) => candidate.name === name);
    if (clip) clips[logical] = clip;
  }
  return clips;
}

interface CreatureModelInstance {
  readonly object: Group;
  readonly materials: readonly Material[];
  readonly animator: Animator;
  readonly fx: EntityFx;
  readonly meshCount: number;
  /** The one skinned mesh it is made of, null = it has more or none. */
  readonly skin: SkinnedMesh | null;
}

export interface CreatureFigureOptions {
  readonly registry: AssetRegistry;
  readonly catalog: RenderCatalog | null;
  readonly models: boolean;
  readonly onModelChange?: () => void;
  /**
   * M6.5: ground speed (m/s) at which the clip `walk` treads without slipping. With it the walk goes quicker or slower with the
   * ground speed, like `run` does; without it a creature walks at the one speed of its clip.
   */
  readonly walkClipMps?: number;
  /** The procedural body in one mesh per material: for creatures that stand in crowds. */
  readonly joinParts?: boolean;
  /** Once for every body of a fresh model, before it is drawn. */
  readonly prepareSkin?: (skin: SkinnedMesh) => void;
  /** V1: once for the materials of every new body, the procedural one too, after they got their colour; `height` = of the shape, in its own units. */
  readonly prepareMaterials?: (materials: readonly Material[], height: number) => void;
}

export class CreatureFigure {
  /** Add to the scaled group of the mob figure (faces +Z at mob scale 1). */
  readonly root = new Group();
  private readonly procedural: Creature;
  private readonly proceduralFx: EntityFx;
  /** Lets go of what `joinParts` made. */
  private readonly separate: (() => void) | null = null;
  private readonly visual: CreatureModelVisual | null;
  private instance: CreatureModelInstance | null = null;
  private models: boolean;
  private loading = 0;
  private dead = false;
  /** `nowMs` of the last frame (null before the first): death time of a model swapped in. */
  private lastNowMs: number | null = null;
  private disposed = false;
  private bobPhase = 0;
  private bobAmount = 0;
  private castShadow = true;
  /** M4.15: the model is loading and the procedural body is kept hidden meanwhile. */
  private waiting = false;
  private waitedS = 0;

  constructor(
    model: string,
    private readonly color: string,
    private readonly options: CreatureFigureOptions,
  ) {
    const resolved = resolveCreature(options.catalog, model);
    this.visual = resolved.visual;
    this.procedural = buildCreature(resolved.procedural, color);
    if (options.joinParts) this.separate = joinCreature(this.procedural, resolved.procedural);
    options.prepareMaterials?.(this.procedural.materials, this.procedural.height);
    this.proceduralFx = new EntityFx(this.procedural.body, this.procedural.materials, true);
    this.root.add(this.procedural.body);
    this.models = options.models;
    // Only a new figure waits hidden: a body already on screen stays until the next one is in.
    this.setWaiting(true);
    this.requestModel();
  }

  /** Height of the creature's top at mob scale 1 (nameplate, picking). */
  get height(): number {
    return this.useVisual
      ? (this.visual?.heightM ?? this.procedural.height)
      : this.procedural.height;
  }

  /** Picking / selection radius at mob scale 1. */
  get radius(): number {
    return this.useVisual
      ? (this.visual?.radiusM ?? this.procedural.radius)
      : this.procedural.radius;
  }

  get modelShown(): boolean {
    return this.instance !== null;
  }

  /** M4.15: true when a body is drawn (false while the model of a new figure loads). */
  get bodyShown(): boolean {
    return !this.waiting;
  }

  get animated(): boolean {
    return this.instance !== null;
  }

  get meshCount(): number {
    return this.instance ? this.instance.meshCount : this.procedural.materials.length;
  }

  /** The body of the model when it is one skinned mesh and wholly there (not fading in), else null. */
  get skin(): SkinnedMesh | null {
    return this.instance && !this.instance.fx.appearing ? this.instance.skin : null;
  }

  /** V1: a bone of the model, null = it has none of that name, or no model. */
  boneOf(name: string): Object3D | null {
    return this.instance?.object.getObjectByName(name) ?? null;
  }

  setModels(enabled: boolean): void {
    if (enabled === this.models) return;
    this.models = enabled;
    if (enabled) this.requestModel();
    else {
      this.loading += 1;
      this.dropModel();
    }
  }

  /** Shadow casting of the creature (the world view limits casters to the nearest figures). */
  setCastShadow(cast: boolean): void {
    if (cast === this.castShadow) return;
    this.castShadow = cast;
    this.applyCastShadow();
  }

  attack(nowMs: number): void {
    if (this.instance) this.instance.animator.attack(nowMs);
    else this.proceduralFx.lunge(nowMs);
  }

  /** `landsMs` = when the picture of the blow reaches the body: then it glows. */
  hit(nowMs: number, landsMs = nowMs): void {
    this.proceduralFx.flash(landsMs);
    if (this.instance) {
      this.instance.fx.flash(landsMs);
      this.instance.animator.hit(nowMs);
    }
  }

  setDead(dead: boolean, nowMs: number): void {
    this.dead = dead;
    this.proceduralFx.setDead(dead, nowMs);
    this.instance?.fx.setDead(dead, nowMs);
  }

  /** `walkedM` = drawn distance this frame (m, world units), `scale` = mob scale. */
  update(
    dtS: number,
    nowMs: number,
    walkedM: number,
    moving: boolean,
    scale: number,
    full: boolean,
  ): void {
    this.lastNowMs = nowMs;
    if (this.waiting && (this.waitedS += dtS) >= STAND_IN_AFTER_S) this.setWaiting(false);
    if (this.instance) {
      const walked = walkedM < SNAP_M ? walkedM : 0;
      // Thresholds are tuned for characters: compare the speed at mob scale 1.
      const speed = dtS > 0 ? walked / dtS / Math.max(scale, 0.2) : 0;
      this.instance.animator.update(dtS, nowMs, speed, this.dead, full);
      this.instance.fx.apply(nowMs);
      return;
    }
    if (walkedM < SNAP_M) {
      this.bobPhase =
        (this.bobPhase + bobPhaseStep(walkedM / Math.max(scale, 0.2))) % (Math.PI * 2);
    }
    const fade = 1 - Math.exp(-BOB_FADE_RATE * Math.max(dtS, 0));
    this.bobAmount += ((moving && !this.dead ? 1 : 0) - this.bobAmount) * fade;
    this.procedural.body.position.y = bobOffset(this.bobPhase, this.bobAmount) * 0.6;
    poseLegs(this.procedural.legs, this.bobPhase, this.bobAmount);
    this.proceduralFx.apply(nowMs);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loading += 1;
    this.dropModel();
    this.separate?.();
    for (const material of this.procedural.materials) material.dispose();
    this.root.removeFromParent();
  }

  private get useVisual(): boolean {
    return this.visual !== null && this.models;
  }

  private requestModel(): void {
    const token = ++this.loading;
    const visual = this.visual;
    if (!visual || !this.models) {
      this.dropModel();
      return;
    }
    const cached = this.options.registry.peekModel(visual.assetId);
    if (cached) {
      this.showModel(cached, visual, false);
      return;
    }
    this.options.registry.model(visual.assetId).then(
      (loaded) => {
        if (token === this.loading && !this.disposed) this.showModel(loaded, visual, this.waiting);
      },
      () => {
        // Logged once by the registry; the procedural creature is the fallback.
        if (token === this.loading && !this.disposed) this.dropModel();
      },
    );
  }

  private setWaiting(waiting: boolean): void {
    this.waiting = waiting;
    this.procedural.body.visible = !waiting && this.instance === null;
  }

  private showModel(loaded: LoadedModel, visual: CreatureModelVisual, late: boolean): void {
    this.dropModel(false);
    const { walkClipMps } = this.options;
    const own = creatureClips(loaded.animations, visual.clips);
    // The time of the clip `run` follows the ground: whoever only walks walks by it.
    const clips = walkClipMps && own.walk ? { ...own, run: own.walk } : own;
    const rules = animRulesOf(figureRulesOf(this.options.catalog));
    const treads = walkClipMps
      ? { ...rules, runSpeedMps: rules.idleSpeedMps, runClipSpeedMps: walkClipMps }
      : rules;
    if (!clips.idle) return;
    const object = cloneModel(loaded);
    const height = templateHeight(loaded);
    object.scale.setScalar(height > 0 ? visual.heightM / height : 1);
    object.rotation.y = visual.yawRad;
    const materials: Material[] = [];
    const tint = visual.tint ? paletteColor(this.color) : null;
    let meshCount = 0;
    let skin: SkinnedMesh | null = null;
    object.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      meshCount += 1;
      skin = meshCount === 1 && node instanceof SkinnedMesh ? node : null;
      if (node instanceof SkinnedMesh) this.options.prepareSkin?.(node as SkinnedMesh);
      node.castShadow = true;
      node.receiveShadow = false;
      const mesh = node as Mesh;
      const own: Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of own) {
        if (materials.includes(material)) continue;
        materials.push(material);
        const color = (material as { color?: Color }).color;
        if (tint && color instanceof Color) color.multiply(tint);
      }
    });
    if (this.options.prepareMaterials) {
      const { geometry } = (skin as SkinnedMesh | null) ?? {};
      geometry?.computeBoundingBox();
      // The longest side of a creature on four legs lies along its body, twice its height or so.
      const size = geometry?.boundingBox?.getSize(new Vector3());
      this.options.prepareMaterials(
        materials,
        size ? Math.max(size.x, size.y, size.z) / 2 : height,
      );
    }
    const animator = new Animator(object, clips, treads, {
      deadElapsedS: this.deadElapsedS(),
    });
    const fx = new EntityFx(object, materials, { fade: true, motion: false });
    fx.setDead(this.dead, 0, this.proceduralFx.deadSinceMs);
    this.instance = { object, materials, animator, fx, meshCount, skin };
    this.root.add(object);
    // Fixed culling sphere in mob-scale-1 metres (covers the body lying on its side).
    setCullingSphere(
      this.root,
      visual.heightM / 2,
      Math.max(visual.heightM, visual.radiusM * 2) * CREATURE_CULL_FACTOR,
    );
    this.setWaiting(false);
    if (late && !worldCovered()) fx.fadeIn();
    if (!this.castShadow) this.applyCastShadow();
    animator.update(0, 0, 0, this.dead, true);
    this.options.onModelChange?.();
  }

  /** Seconds since death for a model swapped in now (null alive, Infinity when unknown). */
  private deadElapsedS(): number | null {
    return deadElapsedS(this.dead, this.proceduralFx.deadSinceMs, this.lastNowMs);
  }

  private applyCastShadow(): void {
    const cast = this.castShadow;
    for (const root of [this.procedural.body, this.instance?.object]) {
      root?.traverse((node) => {
        if (node instanceof Mesh) node.castShadow = cast;
      });
    }
  }

  private dropModel(notify = true): void {
    const instance = this.instance;
    if (!instance) {
      this.setWaiting(false);
      return;
    }
    instance.animator.dispose();
    instance.object.removeFromParent();
    disposeClone(instance.object);
    this.instance = null;
    this.setWaiting(false);
    if (notify) this.options.onModelChange?.();
  }
}
