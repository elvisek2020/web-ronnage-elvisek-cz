/**
 * A player character figure (M4.3 §7.3): the rigged GLB model, shown once body, outfit, gear and
 * animation assets are loaded. The body clone owns the skeleton; hair, beard and outfit SkinnedMeshes are
 * re-bound to its bones by name; gear hangs from socket bones with the content mounts; tints are
 * multiplied into the materials by mesh role (`userData.role`). Used by the world (`players.ts`)
 * and the lobby preview (`character-preview.ts`), so both show the same model.
 *
 * The procedural figure (tinted with the appearance) is the `low` look (`models: false`) and the
 * fallback on load errors and without a render catalog. M4.15: it is **never drawn while the model
 * loads**: the body stays hidden (nameplate, ring and picking work) and the model fades in, unless
 * it was cached or the world is covered. Models turned on while the figure is on screen (`low` →
 * `medium`) keep the procedural body until the model is in.
 *
 * M4.8 (ADR 0025 §12): `setSitting` blends a seated pose in and out (`sit-pose.ts`): the GLB plays
 * idle with bent thighs, knees and spine and a lowered root, the procedural figure sits down on a
 * shortened torso. Death wins over sitting (the death clip plays standing up from the seat).
 */
import type { CharacterClip, FigureRules, TintTarget } from '@ronnage/content-schema';
import {
  Color,
  Group,
  type Material,
  MathUtils,
  Mesh,
  MeshLambertMaterial,
  type Object3D,
  Skeleton,
  SkinnedMesh,
  type Bone,
} from 'three';
import {
  cloneModel,
  disposeClone,
  type AssetRegistry,
  type LoadedModel,
} from '../assets/asset-registry';
import type { RenderCatalog } from '../assets/catalog';
import {
  buildCharacterModel,
  CHARACTER_MODEL_HEIGHT,
  proceduralSitDrop,
  type CharacterModel,
} from '../character-model';
import { EntityFx } from '../entity-fx';
import { bobOffset, bobPhaseStep } from '../walk-bob';
import { worldCovered } from '../world-cover';
import { deadElapsedS, type LogicalClip } from './anim-state';
import { Animator, type ClipSet } from './animator';
import {
  clipRefCandidates,
  lookModelKey,
  multiplyColors,
  type CharacterLook,
  type GearPiece,
} from './appearance-render';
import { clipForBody } from './clips';
import {
  OUTFIT_TINT_ATTRIBUTE,
  patchOutfitTint,
  setOutfitTint,
  type OutfitTintUniforms,
} from './outfit-tint';
import { mergedGear } from './gear-merge';
import { CHARACTER_CULL_CENTER_Y, CHARACTER_CULL_RADIUS, setCullingSphere } from './culling';
import { animRulesOf, figureRulesOf, STAND_IN_AFTER_S } from './figure-rules';
import { patchShadeFill } from './shade-fill';
import { SitPoseApplier, sitBlend, sitPoseOf } from './sit-pose';

/** How quickly the walk bob of the procedural figure fades in/out (1/s). */
const BOB_FADE_RATE = 10;
/** A drawn step longer than this is a snap (spawn, teleport), not walking (m). */
const SNAP_M = 2;

/** Everything a character model needs, loaded. */
export interface CharacterAssets {
  readonly body: LoadedModel;
  readonly parts: readonly LoadedModel[];
  readonly gear: readonly { readonly piece: GearPiece; readonly model: LoadedModel }[];
  /** Animation asset id -> loaded animation set. */
  readonly animations: ReadonlyMap<string, LoadedModel>;
}

export interface AssembledCharacter {
  /** Body clone root (skeleton owner) with parts and gear attached; feet at y = 0, facing +Z. */
  readonly object: Group;
  readonly materials: readonly Material[];
  readonly clips: ClipSet;
  /** Number of meshes (draw calls without shadows). */
  readonly meshCount: number;
  /** Re-tints the materials by role. */
  setTints(tints: Readonly<Record<TintTarget, string>>): void;
  dispose(): void;
}

const TINTED_ROLES: ReadonlySet<string> = new Set<TintTarget>(['skin', 'hair', 'outfit']);

function bonesByName(root: Object3D): Map<string, Bone> {
  const bones = new Map<string, Bone>();
  root.traverse((node) => {
    if ((node as Bone).isBone && !bones.has(node.name)) bones.set(node.name, node as Bone);
  });
  return bones;
}

function meshesOf(root: Object3D): Mesh[] {
  const meshes: Mesh[] = [];
  root.traverse((node) => {
    if (node instanceof Mesh) meshes.push(node as Mesh);
  });
  return meshes;
}

/**
 * Re-binds a part's skinned mesh to the body bones of the same names (keeping the part's inverse
 * bind matrices). False when a joint is missing on the body (the mesh is then left out).
 */
export function rebindToBody(mesh: SkinnedMesh, bones: ReadonlyMap<string, Bone>): boolean {
  const target: Bone[] = [];
  for (const bone of mesh.skeleton.bones) {
    const match = bones.get(bone.name);
    if (!match) return false;
    target.push(match);
  }
  mesh.bind(
    new Skeleton(
      target,
      mesh.skeleton.boneInverses.map((inverse) => inverse.clone()),
    ),
    mesh.bindMatrix,
  );
  return true;
}

/** The logical clips of a character (attack = the class attack clip). */
export function characterClipNames(look: CharacterLook): Record<LogicalClip, CharacterClip> {
  return {
    idle: 'idle',
    walk: 'walk',
    run: 'run',
    attack: look.attackClip,
    hit: 'hit',
    death: 'death',
  };
}

/** Builds the model of a look from loaded assets (three.js only, no I/O). */
export function assembleCharacter(
  look: CharacterLook,
  assets: CharacterAssets,
  catalog: RenderCatalog,
): AssembledCharacter {
  const object = cloneModel(assets.body);
  object.name = 'character-model:glb';
  const bones = bonesByName(object);

  for (const part of assets.parts) {
    const clone = cloneModel(part);
    for (const mesh of meshesOf(clone)) {
      if (mesh instanceof SkinnedMesh) {
        if (!rebindToBody(mesh as SkinnedMesh, bones)) {
          disposeClone(mesh);
          continue;
        }
      }
      object.add(mesh);
    }
  }

  for (const { piece, model } of assets.gear) {
    const socket = bones.get(piece.mount.socket);
    if (!socket) continue;
    const gear = cloneModel(mergedGear(model));
    const [x, y, z] = piece.mount.position;
    const [rx, ry, rz] = piece.mount.rotation_deg;
    gear.position.set(x, y, z);
    gear.rotation.set(MathUtils.degToRad(rx), MathUtils.degToRad(ry), MathUtils.degToRad(rz));
    gear.scale.setScalar(piece.mount.scale);
    gear.traverse((node) => {
      if (node instanceof Mesh) node.userData.role = 'gear';
    });
    socket.add(gear);
  }

  // Materials by role: a material shared by meshes of different roles is split per role (outfit
  // materials also per presence of the cloth mask attribute, which picks the shader variant).
  const rules = figureRulesOf(catalog);
  const recolour = rules.outfit_tint_strength !== undefined;
  const keyOf = new Map<Material, string>();
  const materials: Material[] = [];
  const byRole = new Map<string, Material[]>();
  const masked = new Set<Material>();
  const meshes = meshesOf(object);
  for (const mesh of meshes) {
    const role = typeof mesh.userData.role === 'string' ? mesh.userData.role : 'outfit';
    const hasMask = role === 'outfit' && mesh.geometry.hasAttribute(OUTFIT_TINT_ATTRIBUTE);
    const key = hasMask ? `${role}:mask` : role;
    const register = (material: Material): Material => {
      keyOf.set(material, key);
      materials.push(material);
      if (hasMask) masked.add(material);
      const list = byRole.get(role) ?? [];
      list.push(material);
      byRole.set(role, list);
      return material;
    };
    const own = (material: Material): Material => {
      const known = keyOf.get(material);
      if (known === key) return material;
      if (known === undefined) return register(material);
      const split = material.clone();
      split.userData = { ...material.userData };
      return register(split);
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(own) : own(mesh.material);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
  }
  // One fixed culling sphere for every clip (lazy skinned bounds would use a stale pose).
  setCullingSphere(object, CHARACTER_CULL_CENTER_Y, CHARACTER_CULL_RADIUS);

  // Outfit colour v2 (§6.3): cloth re-coloured in the shader instead of a plain multiply.
  const outfitUniforms = new Map<Material, OutfitTintUniforms>();
  if (recolour) {
    for (const material of byRole.get('outfit') ?? []) {
      if ((material as { map?: unknown }).map) {
        outfitUniforms.set(material, patchOutfitTint(material, masked.has(material)));
      }
    }
  }

  // M4.14: the side away from the sun keeps its colours (after the outfit patch, on top of it).
  for (const material of materials) {
    if (material instanceof MeshLambertMaterial) patchShadeFill(material);
  }

  const setTints = (tints: Readonly<Record<TintTarget, string>>): void => {
    for (const [role, list] of byRole) {
      if (!TINTED_ROLES.has(role)) continue;
      const tint = tints[role as TintTarget];
      for (const material of list) {
        const color = (material as { color?: Color }).color;
        if (!(color instanceof Color)) continue;
        const base: unknown = material.userData.baseColor;
        const baseColor = typeof base === 'string' ? base : '#ffffff';
        const uniforms = outfitUniforms.get(material);
        if (uniforms) {
          color.set(baseColor);
          setOutfitTint(uniforms, tint, rules.outfit_tint_strength ?? 0);
        } else {
          color.set(multiplyColors(baseColor, tint));
        }
      }
    }
  };
  setTints(look.tints);

  // Clips: the shared animation sets, adapted to this body.
  // The class override first (M4.3.1 §6.2), the shared clip when the override is unavailable.
  const clips: ClipSet = {};
  const visuals = catalog.visuals.characters;
  for (const [logical, name] of Object.entries(characterClipNames(look)) as [
    LogicalClip,
    CharacterClip,
  ][]) {
    for (const ref of clipRefCandidates(visuals, look.classId, name)) {
      const source = assets.animations.get(ref.asset);
      const clip = source?.animations.find((candidate) => candidate.name === ref.clip);
      if (!source || !clip) continue;
      clips[logical] = clipForBody(assets.body.scene, source.scene, clip);
      break;
    }
  }

  let disposed = false;
  return {
    object,
    materials,
    clips,
    meshCount: meshes.length,
    setTints,
    dispose() {
      if (disposed) return;
      disposed = true;
      object.removeFromParent();
      // Every material (split ones included) sits on a mesh of the object.
      disposeClone(object);
    },
  };
}

/** Animation asset ids a look may use (class overrides and shared clips), in first-use order. */
export function animationAssetIds(look: CharacterLook, catalog: RenderCatalog): string[] {
  const visuals = catalog.visuals.characters;
  const ids = new Set<string>();
  for (const name of Object.values(characterClipNames(look))) {
    for (const ref of clipRefCandidates(visuals, look.classId, name)) ids.add(ref.asset);
  }
  return [...ids];
}

/** Loads every asset of a look; rejects when a required one (body, outfit, idle clip) fails. */
export async function loadCharacterAssets(
  look: CharacterLook,
  registry: AssetRegistry,
  catalog: RenderCatalog,
): Promise<CharacterAssets> {
  if (look.body === null) throw new Error('look without a body model');
  const optional = <T>(promise: Promise<T>): Promise<T | null> => promise.catch(() => null);
  const visuals = catalog.visuals.characters;
  const animationIds = animationAssetIds(look, catalog);
  // The shared idle set is required; class overrides are optional (they fall back to it).
  const idleAsset = visuals.animations.idle.asset;
  const required = new Set(look.required);

  const [body, parts, gear, animations] = await Promise.all([
    registry.model(look.body),
    Promise.all(
      look.parts.map((id) =>
        required.has(id) ? registry.model(id) : optional(registry.model(id)),
      ),
    ),
    Promise.all(
      look.gear.map(async (piece) => {
        const model = await optional(registry.model(piece.assetId));
        return model ? { piece, model } : null;
      }),
    ),
    Promise.all(
      animationIds.map(async (id) => {
        const model = await (id === idleAsset ? registry.model(id) : optional(registry.model(id)));
        return [id, model] as const;
      }),
    ),
  ]);
  const sets = new Map<string, LoadedModel>();
  for (const [id, model] of animations) if (model) sets.set(id, model);
  const idle = clipRefCandidates(visuals, look.classId, 'idle').some((ref) =>
    sets.get(ref.asset)?.animations.some((clip) => clip.name === ref.clip),
  );
  if (!idle) throw new Error(`idle clip ${visuals.animations.idle.clip} missing`);
  return {
    body,
    parts: parts.filter((part): part is LoadedModel => part !== null),
    gear: gear.filter((entry): entry is NonNullable<typeof entry> => entry !== null),
    animations: sets,
  };
}

/** The loaded assets of a look if they are all cached already (synchronous swap-in), else null. */
function peekCharacterAssets(
  look: CharacterLook,
  registry: AssetRegistry,
  catalog: RenderCatalog,
): CharacterAssets | null {
  if (look.body === null) return null;
  const body = registry.peekModel(look.body);
  if (!body) return null;
  const parts: LoadedModel[] = [];
  for (const id of look.parts) {
    const part = registry.peekModel(id);
    if (!part) return null;
    parts.push(part);
  }
  const gear: { piece: GearPiece; model: LoadedModel }[] = [];
  for (const piece of look.gear) {
    const model = registry.peekModel(piece.assetId);
    if (!model) return null;
    gear.push({ piece, model });
  }
  const animations = new Map<string, LoadedModel>();
  for (const id of animationAssetIds(look, catalog)) {
    const model = registry.peekModel(id);
    if (!model) return null;
    animations.set(id, model);
  }
  return { body, parts, gear, animations };
}

export interface CharacterFigureOptions {
  readonly registry: AssetRegistry;
  readonly catalog: RenderCatalog | null;
  /** Load and show the GLB model (`RenderQuality.models`). */
  readonly models: boolean;
  /** Procedural meshes cast/receive shadows (world figures). */
  readonly shadows?: boolean;
  /** Called when the GLB model was swapped in (or out), M4.15: also when the fallback appears. */
  readonly onModelChange?: () => void;
  /** M4.15: may a late model fade in? No = at once (a figure without a frame loop). Default yes. */
  readonly fade?: () => boolean;
}

export interface FigureFrame {
  /** Distance the figure was drawn moving this frame (m). */
  readonly walkedM: number;
  /** The server says it walks (procedural bob). */
  readonly moving: boolean;
  /** Animate the GLB mixer every frame (else at the reduced rate). */
  readonly full: boolean;
  /** Lobby: breathing bob of the procedural figure at this time (s) instead of the walk bob. */
  readonly idleTimeS?: number;
}

export class CharacterFigure {
  /** Add this to the figure's root (which carries position and heading). */
  readonly root = new Group();
  private readonly procedural: CharacterModel;
  private readonly proceduralFx: EntityFx;
  private model: AssembledCharacter | null = null;
  private modelFx: EntityFx | null = null;
  private animator: Animator | null = null;
  private look: CharacterLook;
  private modelKey: string;
  private models: boolean;
  private loading = 0;
  private dead = false;
  /** `nowMs` of the last frame (null before the first): death time of a model swapped in. */
  private lastNowMs: number | null = null;
  private disposed = false;
  private bobPhase = 0;
  private bobAmount = 0;
  private castShadow = true;
  private readonly rules: FigureRules;
  /** M4.15: the model is loading and the procedural body is kept hidden meanwhile. */
  private waiting = false;
  private waitedS = 0;
  /** M4.8: the server says the character sits (`PlayerSnapshot.sitting`). */
  private sitting = false;
  /** M4.8: blend weight of the seated pose (0 standing … 1 seated). */
  private sitWeight = 0;
  private sitPose: SitPoseApplier | null = null;

  constructor(
    look: CharacterLook,
    private readonly options: CharacterFigureOptions,
  ) {
    this.look = look;
    this.modelKey = lookModelKey(look);
    this.models = options.models;
    this.rules = figureRulesOf(options.catalog);
    this.procedural = buildCharacterModel(proceduralColorsOf(look), options.shadows ?? false);
    this.proceduralFx = new EntityFx(this.procedural.body, this.procedural.materials, {
      fade: false,
    });
    this.root.add(this.procedural.root);
    // Only a new figure waits hidden: a body already on screen stays until the next one is in.
    this.setWaiting(true);
    this.requestModel();
  }

  /** True while the GLB model is shown. */
  get modelShown(): boolean {
    return this.model !== null;
  }

  /** M4.15: true when a body is drawn (false while the model of a new figure loads). */
  get bodyShown(): boolean {
    return !this.waiting;
  }

  /** Height of the head top (m): nameplate, picking, preview framing (M4.8: lower when seated). */
  get height(): number {
    const pose = sitPoseOf(this.rules);
    if (this.model || this.waiting) {
      return this.rules.character_height_m - pose.drop_m * this.sitWeight;
    }
    return (
      CHARACTER_MODEL_HEIGHT -
      proceduralSitDrop(this.sitWeight, pose.drop_m, this.rules.character_height_m)
    );
  }

  /** M4.8: current blend weight of the seated pose (tests, debug). */
  get seatedWeight(): number {
    return this.sitWeight;
  }

  /** Meshes drawn for this figure (debug stats). */
  get meshCount(): number {
    return this.model ? this.model.meshCount : this.procedural.body.children.length;
  }

  /** Whether the GLB model's mixer runs (debug stats, LOD). */
  get animated(): boolean {
    return this.animator !== null;
  }

  /** New look: tints change in place; other models load and swap in when ready (no flicker). */
  setLook(look: CharacterLook): void {
    this.look = look;
    this.procedural.setColors(proceduralColorsOf(look));
    const key = lookModelKey(look);
    if (key === this.modelKey) {
      this.model?.setTints(look.tints);
      return;
    }
    this.modelKey = key;
    this.requestModel();
  }

  /** `RenderQuality.models` changed. */
  setModels(enabled: boolean): void {
    if (enabled === this.models) return;
    this.models = enabled;
    if (enabled) this.requestModel();
    else {
      this.loading += 1;
      this.dropModel();
    }
  }

  /** Shadow casting of the figure (the world view limits casters to the nearest figures). */
  setCastShadow(cast: boolean): void {
    if (cast === this.castShadow) return;
    this.castShadow = cast;
    this.applyCastShadow();
  }

  attack(nowMs: number): void {
    if (this.animator) this.animator.attack(nowMs);
    else this.proceduralFx.lunge(nowMs);
  }

  hit(nowMs: number): void {
    this.proceduralFx.flash(nowMs);
    this.modelFx?.flash(nowMs);
    this.animator?.hit(nowMs);
  }

  /** M4.8: seated (`PlayerSnapshot.sitting`); the pose blends in over `sit_pose.blend_s`. */
  setSitting(sitting: boolean): void {
    this.sitting = sitting;
  }

  setDead(dead: boolean, nowMs: number): void {
    this.dead = dead;
    this.proceduralFx.setDead(dead, nowMs);
    this.modelFx?.setDead(dead, nowMs);
  }

  update(dtS: number, nowMs: number, frame: FigureFrame): void {
    this.lastNowMs = nowMs;
    if (this.waiting && (this.waitedS += dtS) >= STAND_IN_AFTER_S) this.setWaiting(false);
    // M4.8: death wins over sitting (the corpse lies where the figure stood up from).
    const pose = sitPoseOf(this.rules);
    const wasSeated = this.sitWeight > 0;
    this.sitWeight = sitBlend(this.sitWeight, this.sitting && !this.dead, dtS, pose.blend_s);
    if (this.model && this.animator && this.modelFx) {
      const walked = frame.walkedM < SNAP_M ? frame.walkedM : 0;
      // Seated figures idle (the server stops them; interpolation noise must not walk them).
      const speed = dtS > 0 && this.sitWeight === 0 ? walked / dtS : 0;
      // A seated pose needs a fresh mixer pose every frame (the offset goes on top of it).
      const full = frame.full || wasSeated || this.sitWeight > 0;
      this.animator.update(dtS, nowMs, speed, this.dead, full);
      this.sitPose?.apply(this.sitWeight);
      this.modelFx.apply(nowMs);
      return;
    }
    this.procedural.setSit(
      this.sitWeight,
      proceduralSitDrop(this.sitWeight, pose.drop_m, this.rules.character_height_m),
    );
    if (frame.idleTimeS !== undefined) {
      this.procedural.animate(frame.idleTimeS);
    } else {
      if (frame.walkedM < SNAP_M) {
        this.bobPhase = (this.bobPhase + bobPhaseStep(frame.walkedM)) % (Math.PI * 2);
      }
      const fade = 1 - Math.exp(-BOB_FADE_RATE * Math.max(dtS, 0));
      this.bobAmount += ((frame.moving ? 1 : 0) - this.bobAmount) * fade;
      this.procedural.body.position.y = bobOffset(this.bobPhase, this.bobAmount);
    }
    this.proceduralFx.apply(nowMs);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loading += 1;
    this.dropModel();
    this.procedural.dispose();
    this.root.removeFromParent();
  }

  private requestModel(): void {
    const { catalog, registry } = this.options;
    const token = ++this.loading;
    if (!this.models || !catalog || this.look.body === null) {
      this.dropModel();
      return;
    }
    const look = this.look;
    const ready = peekCharacterAssets(look, registry, catalog);
    if (ready) {
      this.showModel(assembleCharacter(look, ready, catalog), false);
      return;
    }
    loadCharacterAssets(look, registry, catalog).then(
      (assets) => {
        if (token !== this.loading || this.disposed) return;
        // A changed look replaces the shown model without a fade (no flicker).
        this.showModel(assembleCharacter(this.look, assets, catalog), this.waiting);
      },
      () => {
        // Logged once by the registry; the procedural figure is the fallback.
        if (token !== this.loading || this.disposed) return;
        const appeared = this.waiting;
        this.dropModel();
        if (appeared) this.options.onModelChange?.();
      },
    );
  }

  private setWaiting(waiting: boolean): void {
    this.waiting = waiting;
    this.procedural.root.visible = !waiting && this.model === null;
  }

  private showModel(model: AssembledCharacter, late: boolean): void {
    this.dropModel(false);
    model.setTints(this.look.tints);
    this.model = model;
    this.animator = new Animator(model.object, model.clips, animRulesOf(this.rules), {
      deadElapsedS: this.deadElapsedS(),
    });
    this.modelFx = new EntityFx(model.object, model.materials, { fade: false, motion: false });
    this.sitPose = new SitPoseApplier(model.object, sitPoseOf(this.rules));
    this.modelFx.setDead(this.dead, 0, this.proceduralFx.deadSinceMs);
    this.root.add(model.object);
    this.setWaiting(false);
    if (late && !worldCovered() && this.options.fade?.() !== false) this.modelFx.fadeIn();
    if (!this.castShadow) this.applyCastShadow();
    // First pose right away (no T-pose frame), seated when the figure already sits.
    this.animator.update(0, 0, 0, this.dead, true);
    this.sitPose.apply(this.sitWeight);
    this.options.onModelChange?.();
  }

  /** Seconds since death for a model swapped in now (null alive, Infinity when unknown). */
  private deadElapsedS(): number | null {
    return deadElapsedS(this.dead, this.proceduralFx.deadSinceMs, this.lastNowMs);
  }

  private applyCastShadow(): void {
    const cast = this.castShadow;
    if (this.options.shadows) {
      this.procedural.root.traverse((node) => {
        if (node instanceof Mesh) node.castShadow = cast;
      });
    }
    this.model?.object.traverse((node) => {
      if (node instanceof Mesh) node.castShadow = cast;
    });
  }

  private dropModel(notify = true): void {
    if (!this.model) {
      this.setWaiting(false);
      return;
    }
    this.animator?.dispose();
    this.model.dispose();
    this.model = null;
    this.animator = null;
    this.modelFx = null;
    this.sitPose = null;
    this.setWaiting(false);
    if (notify) this.options.onModelChange?.();
  }
}

/** Colours of the procedural figure for a look. */
export function proceduralColorsOf(look: CharacterLook): {
  classColor: string;
  outfitTint: string;
  skin: string;
  hair: string | null;
} {
  return {
    classColor: look.classColor,
    outfitTint: look.tints.outfit,
    skin: look.tints.skin,
    hair: look.hasHair ? look.tints.hair : null,
  };
}
