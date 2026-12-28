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
 * M6.5: a look with `worn` pieces wears those instead of the outfit of its class and is one mesh
 * (`wardrobe/dressed-character.ts`).
 *
 * M4.8 (ADR 0025 §12): `setSitting` blends a seated pose in and out (`sit-pose.ts`): the GLB plays
 * idle with bent thighs, knees and spine and a lowered root, the procedural figure sits down on a
 * shortened torso. Death wins over sitting (the death clip plays standing up from the seat).
 */
import type { FigureRules, TintTarget } from '@ronnage/content-schema';
import {
  type Bone,
  Color,
  Group,
  type Material,
  Mesh,
  MeshLambertMaterial,
  type Object3D,
  Skeleton,
  SkinnedMesh,
} from 'three';
import {
  cloneModel,
  disposeClone,
  type AssetRegistry,
  type LoadedModel,
} from '../assets/asset-registry';
import type { SitPoseName } from '@ronnage/content-schema';
import type { RenderCatalog } from '../assets/catalog';
import {
  buildCharacterModel,
  CHARACTER_MODEL_HEIGHT,
  proceduralSitDrop,
  type CharacterModel,
  type ProceduralColors,
} from '../character-model';
import { EntityFx } from '../entity-fx';
import { patchEmberBody, type EmberUniforms } from './ember-body';
import { bobOffset, bobPhaseStep } from '../walk-bob';
import { worldCovered } from '../world-cover';
import { deadElapsedS } from './anim-state';
import { Animator } from './animator';
import {
  clipRefCandidates,
  lookModelKey,
  multiplyColors,
  type CharacterLook,
} from './appearance-render';
import { meshesOf, type AssembledCharacter, type CharacterAssets } from './assembled-character';
import { animationAssetIds, characterClips } from './character-clips';
import { attachGear, loadGear, patchSurface, peekGear, type LoadedGear } from './character-gear';
import { CHARACTER_CULL_CENTER_Y, CHARACTER_CULL_RADIUS, setCullingSphere } from './culling';
import { animRulesOf, figureRulesOf, STAND_IN_AFTER_S } from './figure-rules';
import {
  OUTFIT_TINT_ATTRIBUTE,
  patchOutfitTint,
  setOutfitTint,
  type OutfitTintUniforms,
} from './outfit-tint';
import { patchShadeFill } from './shade-fill';
import { Life, STILL } from './life';
import { Presence } from './presence';
import { slimmer, STANCES } from './stances';
import {
  type GroundSlope,
  type SitRules,
  SitPoseApplier,
  eased,
  sitBlend,
  sitRulesOf,
} from './sit-pose';
import { dressCacheOf } from './wardrobe/dress-cache';
import { dressKey } from './wardrobe/dressed-body';
import { assembleDressed, dressedParts, isDressed } from './wardrobe/dressed-character';
import { loadWorn, peekWorn } from './wardrobe/worn-parts';

/** How quickly the walk bob of the procedural figure fades in/out (1/s). */
const BOB_FADE_RATE = 10;
/** A drawn step longer than this is a snap (spawn, teleport), not walking (m). */
const SNAP_M = 2;

const TINTED_ROLES: ReadonlySet<string> = new Set<TintTarget>(['skin', 'hair', 'outfit']);

function bonesByName(root: Object3D): Map<string, Bone> {
  const bones = new Map<string, Bone>();
  root.traverse((node) => {
    if ((node as Bone).isBone && !bones.has(node.name)) bones.set(node.name, node as Bone);
  });
  return bones;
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

  const hanging = attachGear(object, bones, assets.gear);

  // Materials by role: a material shared by meshes of different roles is split per role (cloth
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
    const key = hasMask ? 'outfit:mask' : role;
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
  // M6.5: weapons and shields with an atlas have the surface of armour, on top of everything else.
  for (const mesh of meshes) patchSurface(mesh);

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

  const clips = characterClips(look, assets.body, assets.animations, catalog);
  let disposed = false;
  return {
    object,
    materials,
    clips,
    meshCount: meshes.length,
    setTints,
    steady: () => hanging.steady(),
    dispose() {
      if (disposed) return;
      disposed = true;
      object.removeFromParent();
      // Every material (split ones included) sits on a mesh of the object.
      disposeClone(object);
    },
  };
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
  const bodyModel = registry.model(look.body);

  const [body, clothes, gear, animations] = await Promise.all([
    bodyModel,
    look.worn
      ? loadWorn(look.worn, look.parts, registry, bodyModel)
      : Promise.all(
          look.parts.map((id) =>
            required.has(id) ? registry.model(id) : optional(registry.model(id)),
          ),
        ).then((parts) => ({ parts: parts.filter((part) => part !== null), pieces: [] })),
    Promise.all(look.gear.map((piece) => loadGear(piece, registry))),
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
    parts: clothes.parts,
    worn: clothes.pieces,
    gear: gear.filter((entry) => entry !== null),
    animations: sets,
    ...(look.headless ? { headless: true } : {}),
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
  const worn = look.worn ? peekWorn(look.worn, look.parts, registry, body) : null;
  if (look.worn && !worn) return null;
  const parts: LoadedModel[] = [];
  for (const id of worn ? [] : look.parts) {
    const part = registry.peekModel(id);
    if (!part) return null;
    parts.push(part);
  }
  const gear: LoadedGear[] = [];
  for (const piece of look.gear) {
    const loaded = peekGear(piece, registry);
    if (!loaded) return null;
    gear.push(loaded);
  }
  const animations = new Map<string, LoadedModel>();
  for (const id of animationAssetIds(look, catalog)) {
    const model = registry.peekModel(id);
    if (!model) return null;
    animations.set(id, model);
  }
  const headless = look.headless ? { headless: true as const } : {};
  const clothes = { parts: worn?.parts ?? parts, worn: worn?.pieces ?? [] };
  return { body, ...clothes, gear, animations, ...headless };
}

/** M6.5: whoever wears pieces is one mesh; the first one in those clothes joins it, which takes a while. */
function needsJoining(assets: CharacterAssets, registry: AssetRegistry): boolean {
  return isDressed(assets) && !dressCacheOf(registry).has(dressKey(dressedParts(assets)));
}

function assemble(
  look: CharacterLook,
  assets: CharacterAssets,
  registry: AssetRegistry,
  catalog: RenderCatalog,
): AssembledCharacter {
  return isDressed(assets)
    ? assembleDressed(look, assets, catalog, dressCacheOf(registry))
    : assembleCharacter(look, assets, catalog);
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
  /** Somebody shown to the player (lobby, character window): stands in a stance of its own and looks at the viewer (`presence.ts`). */
  readonly showWeapon?: boolean;
  /** The picture is narrow: a long weapon is held closer (`stances.ts`). */
  readonly slim?: boolean;
  /** R2.2: whoever falls fades away like a creature (`defeat: fall`); a player lies there until it gets up. */
  readonly corpseFades?: boolean;
  /** R2.4: a fire glows in this one (`ember-body.ts`); the caller moves its numbers. */
  readonly ember?: EmberUniforms;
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
  /** The ground under somebody seated (model space); absent = level. */
  readonly slope?: GroundSlope | null;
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
  /** Of the model that is drawn. */
  private shownKey: string | null = null;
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
  private sitRules: SitRules;
  private sitName: SitPoseName | undefined;
  private sitPose: SitPoseApplier | null = null;
  /** Lobby and window „Postava“ (`showWeapon`): a stance of its own that looks at the viewer. */
  private presence: Presence | null = null;
  private readonly life = new Life();
  private viewer = { yaw: 0, calm: false, near: 0 };
  /** Class and body somebody was already greeted by. */
  private greeted = '';
  /**
   * M6.5: the model that was just replaced and the updates it has left. Its materials go only after the new ones were
   * drawn: a material nobody uses takes its shader along, and the only person around would compile it again.
   */
  private outgoing: { readonly model: AssembledCharacter; updates: number } | null = null;
  /** R2.2 (`vanish`). */
  private vanishing: [atMs: number, lastsS: number] | null = null;

  constructor(
    look: CharacterLook,
    private readonly options: CharacterFigureOptions,
  ) {
    this.look = look;
    this.modelKey = lookModelKey(look);
    this.models = options.models;
    this.rules = figureRulesOf(options.catalog);
    this.sitRules = sitRulesOf(this.rules, look.classId);
    this.procedural = buildCharacterModel(proceduralColorsOf(look), options.shadows ?? false);
    if (options.ember) patchEmberBody(this.procedural.materials, options.ember);
    this.proceduralFx = new EntityFx(this.procedural.body, this.procedural.materials, {
      fade: options.corpseFades === true,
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

  /** True when what is drawn is the look it was given last: no model of it is on its way. */
  get settled(): boolean {
    return (
      !this.waiting && (!this.models || this.look.body === null || this.shownKey === this.modelKey)
    );
  }

  /** Height of the head top (m): nameplate, picking, preview framing (M4.8: lower when seated). */
  get height(): number {
    const { dropM, pose } = this.sitRules;
    if (this.model || this.waiting) {
      return this.rules.character_height_m - (pose ? dropM * eased(this.sitWeight) : 0);
    }
    return (
      CHARACTER_MODEL_HEIGHT -
      proceduralSitDrop(eased(this.sitWeight), dropM, this.rules.character_height_m)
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

  /** `landsMs` = when the picture of the blow reaches the body: then it glows. */
  hit(nowMs: number, landsMs = nowMs): void {
    this.proceduralFx.flash(landsMs);
    this.modelFx?.flash(landsMs);
    this.animator?.hit(nowMs);
  }

  /** R2.2: a clip of its own (`CharacterLook.acts`), once; false = it has none, or no model. */
  act(name: string, nowMs: number): boolean {
    return this.animator?.act(`act:${name}`, nowMs) === true;
  }

  /** R2.2: goes into such a clip and stays there (`loop` = goes round in it) until null. */
  hold(name: string | null, nowMs: number, loop = false): void {
    this.animator?.hold(name === null ? null : `act:${name}`, nowMs, loop);
  }

  /** R2.2: goes out from `atMs` on, null = is there again. */
  vanish(atMs: number | null, lastsS = 0): void {
    this.vanishing = atMs === null ? null : [atMs, lastsS];
    this.proceduralFx.vanish(atMs, lastsS);
    this.modelFx?.vanish(atMs, lastsS);
  }

  /** R2.2: what is drawn now, for a thing that hangs on it: the bone of the model, or the procedural body. */
  carrierOf(bone: string): Object3D {
    return this.model?.object.getObjectByName(bone) ?? this.procedural.body;
  }

  /** V3: what `carrierOf` searches in; another object = the figure has another body now. */
  get bodyNow(): Object3D {
    return this.model?.object ?? this.procedural.body;
  }

  /** M4.8: seated (`PlayerSnapshot.sitting`), as its class rests or in the pose `name` (`rules.sitting`). */
  setSitting(sitting: boolean, name?: SitPoseName): void {
    this.sitting = sitting;
    if (!sitting || (this.sitWeight > 0 && name === this.sitName)) return;
    this.sitName = name;
    this.sitRules = sitRulesOf(this.rules, this.look.classId, name);
  }

  setDead(dead: boolean, nowMs: number): void {
    this.dead = dead;
    this.proceduralFx.setDead(dead, nowMs);
    this.modelFx?.setDead(dead, nowMs);
  }

  update(dtS: number, nowMs: number, frame: FigureFrame): void {
    this.lastNowMs = nowMs;
    if (this.outgoing && --this.outgoing.updates <= 0) this.freeOutgoing();
    if (this.waiting && (this.waitedS += dtS) >= STAND_IN_AFTER_S) this.setWaiting(false);
    // M4.8: death wins over sitting (the corpse lies where the figure stood up from).
    const wasSeated = this.sitWeight > 0;
    const down = this.sitting && !this.dead;
    const { downS, upS, dropM } = this.sitRules;
    this.sitWeight = sitBlend(this.sitWeight, down, dtS, down ? downS : upS);
    if (this.model && this.animator && this.modelFx) {
      const walked = frame.walkedM < SNAP_M ? frame.walkedM : 0;
      // Seated figures idle (the server stops them; interpolation noise must not walk them).
      const speed = dtS > 0 && this.sitWeight === 0 ? walked / dtS : 0;
      // A seated pose needs a fresh mixer pose every frame (the offset goes on top of it).
      const full = frame.full || wasSeated || this.sitWeight > 0;
      this.animator.update(dtS, nowMs, speed, this.dead, full);
      this.applySeat(nowMs, frame.slope);
      this.attend(dtS);
      this.model.steady();
      this.modelFx.apply(nowMs);
      return;
    }
    const seated = eased(this.sitWeight);
    this.procedural.setSit(
      seated,
      proceduralSitDrop(seated, dropM, this.rules.character_height_m),
      !this.sitRules.skirt,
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

  private applySeat(nowMs: number, slope: GroundSlope | null = null): void {
    const { pose } = this.sitRules;
    if (!this.sitPose || !pose) return;
    if (this.sitWeight > 0) this.sitPose.use(pose);
    // Not everybody breathes in step.
    this.sitPose.apply(this.sitWeight, nowMs / 1000 + (this.root.id % 7), slope);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loading += 1;
    this.dropModel();
    this.freeOutgoing();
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
    const wanted = () => token === this.loading && !this.disposed;
    const ready = peekCharacterAssets(look, registry, catalog);
    if (ready && !needsJoining(ready, registry)) {
      this.showModel(assemble(look, ready, registry, catalog), false);
      return;
    }
    (ready ? Promise.resolve(ready) : loadCharacterAssets(look, registry, catalog))
      .then(async (assets) => {
        if (!wanted()) return;
        const show = () => {
          let model: AssembledCharacter;
          try {
            // Tints may have changed meanwhile.
            model = assemble(this.look, assets, registry, catalog);
          } catch (error) {
            // eslint-disable-next-line no-console -- files that load but do not fit together: a broken build
            console.warn(`[figure] ${lookModelKey(look)}: ${String(error)}`);
            throw error;
          }
          // A changed look replaces the shown model without a fade.
          this.showModel(model, this.waiting);
        };
        if (needsJoining(assets, registry)) await dressCacheOf(registry).queue.run(show, wanted);
        else show();
      })
      .catch(() => {
        // Logged once by the registry; the procedural figure is the fallback.
        if (!wanted()) return;
        const appeared = this.waiting;
        this.dropModel();
        if (appeared) this.options.onModelChange?.();
      });
  }

  private setWaiting(waiting: boolean): void {
    this.waiting = waiting;
    this.procedural.root.visible = !waiting && this.model === null;
  }

  private freeOutgoing(): void {
    this.outgoing?.model.dispose();
    this.outgoing = null;
  }

  private showModel(model: AssembledCharacter, late: boolean): void {
    this.dropModel(true);
    model.setTints(this.look.tints);
    if (this.options.ember) patchEmberBody(model.materials, this.options.ember);
    this.model = model;
    this.shownKey = lookModelKey(this.look);
    this.animator = new Animator(model.object, model.clips, animRulesOf(this.rules), {
      deadElapsedS: this.deadElapsedS(),
    });
    this.modelFx = new EntityFx(model.object, model.materials, {
      fade: this.options.corpseFades === true,
      motion: false,
    });
    if (this.vanishing) this.modelFx.vanish(...this.vanishing);
    const { sitting } = this.rules;
    this.sitPose = sitting ? new SitPoseApplier(model.object, sitting) : null;
    this.presence = this.presenceOf(model.object);
    const who = `${this.look.classId}|${this.look.appearance.body ?? ''}`;
    if (who !== this.greeted && !this.viewer.calm) this.presence?.arrive();
    this.greeted = who;
    this.modelFx.setDead(this.dead, 0, this.proceduralFx.deadSinceMs);
    this.root.add(model.object);
    this.setWaiting(false);
    if (late && !worldCovered() && this.options.fade?.() !== false) this.modelFx.fadeIn();
    if (!this.castShadow) this.applyCastShadow();
    // First pose right away (no T-pose frame), seated when the figure already sits.
    this.animator.update(0, 0, 0, this.dead, true);
    this.applySeat(this.lastNowMs ?? 0);
    this.attend(0);
    model.steady();
    this.options.onModelChange?.();
  }

  /**
   * Where the viewer stands from the chest of the figure (rad, positive to its left); `calm` = nothing moves by itself, `near`
   * (0–1) = how close to the face: what the hands hold sinks out of the picture.
   */
  setViewer(yaw: number, calm: boolean, near = 0): void {
    this.viewer = { yaw, calm, near };
  }

  private attend(dtS: number): void {
    if (this.dead || this.sitWeight > 0) return;
    const { yaw, calm, near } = this.viewer;
    this.presence?.apply(dtS, yaw, calm ? STILL : this.life.step(dtS), near);
  }

  private presenceOf(object: Object3D): Presence | null {
    const stance = STANCES[this.look.attackClip][this.look.appearance.body ?? ''];
    if (!this.options.showWeapon || !stance) return null;
    return new Presence(object, this.options.slim ? slimmer(stance) : stance);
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

  /** `replaced` = the next model is there already. */
  private dropModel(replaced = false): void {
    if (!this.model) {
      this.setWaiting(false);
      return;
    }
    this.animator?.dispose();
    if (replaced) {
      this.freeOutgoing();
      this.model.object.removeFromParent();
      // Updates come before the picture: the one after the next picture frees it.
      this.outgoing = { model: this.model, updates: 2 };
    } else this.model.dispose();
    this.model = null;
    this.animator = null;
    this.modelFx = null;
    this.sitPose = null;
    this.presence = null;
    this.setWaiting(false);
    if (!replaced) this.options.onModelChange?.();
  }
}

/** Colours of the procedural figure for a look. */
export function proceduralColorsOf(look: CharacterLook): ProceduralColors {
  return {
    classColor: look.classColor,
    outfitTint: look.tints.outfit,
    skin: look.tints.skin,
    hair: look.hasHair ? look.tints.hair : null,
    ...(look.worn ? { armour: look.worn.low } : {}),
    ...(look.headless ? { headless: true } : {}),
  };
}
