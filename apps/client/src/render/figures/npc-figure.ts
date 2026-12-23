/**
 * M6 (docs/milestones/M6.md §11): the figure of one person of the world. Built once from the shared
 * character models and merged (`character-merge.ts`): body, clothes and one draw call per tool. It
 * stands in its own loop (folded arms, lantern, plain idle; every person at another phase), talks
 * while the player's conversation is open, nods or gestures once, and turns the head to the player
 * who comes close.
 *
 * Optional clips `npc_*` of content/visuals/characters.yaml: a missing loop is the plain idle, a
 * missing gesture is skipped. `low` and a failed load draw the procedural figure in the person's
 * colours; while the model loads nothing is drawn (M4.15 rule), only the plate stands there.
 */
import type { ClipRef, NpcClip } from '@ronnage/content-schema';
import {
  AnimationMixer,
  Box3,
  Color,
  Group,
  LoopOnce,
  LoopRepeat,
  MathUtils,
  Mesh,
  MeshLambertMaterial,
  Vector3,
  type AnimationAction,
  type Material,
  type Object3D,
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
  type CharacterModel,
} from '../character-model';
import { EntityFx } from '../entity-fx';
import { worldCovered } from '../world-cover';
import { reducedStep } from './animator';
import { assembleCharacter, proceduralColorsOf } from './character-figure';
import { mergeCharacter, type MergedCharacter } from './character-merge';
import { clipForBody } from './clips';
import { CHARACTER_CULL_CENTER_Y, CHARACTER_CULL_RADIUS, setCullingSphere } from './culling';
import { figureRulesOf, STAND_IN_AFTER_S } from './figure-rules';
import { mergedGear } from './gear-merge';
import { HeadLook } from './head-look';
import { idleClipOf, type PersonLook } from './npc-look';
import { buildGarments } from './garments';
import { buildLantern } from './lantern';
import { patchPersonCloth } from './person-cloth';
import { NIGHT_FILL, patchShadeFill } from './shade-fill';
import { RelaxedStance } from './stance';

export type PersonGesture = 'yes' | 'interact';

/** Crossfade between two loops and around a gesture (s). */
const FADE_S = 0.3;
/** Cloth moved by these bones is the trousers. */
const LEG_BONE = /^(thigh|calf|foot|ball)_/;
/** From the hand joint to the middle of the fist (m). */
const GRIP_M = 0.085;
/** Playback speed of the loops varies by this much between people. */
const TEMPO_SPREAD = 0.08;

type Loop = 'idle' | 'talk';
type ClipName = Loop | PersonGesture;

interface PersonAssets {
  readonly body: LoadedModel;
  readonly parts: readonly LoadedModel[];
  readonly gear: ReadonlyMap<string, LoadedModel>;
  readonly animations: ReadonlyMap<string, LoadedModel>;
}

/** Clip refs to try per logical clip, best first. */
function clipRefs(look: PersonLook, catalog: RenderCatalog): Record<ClipName, ClipRef[]> {
  const clips = catalog.visuals.characters.animations;
  const optional = (name: NpcClip | null): ClipRef[] => {
    const ref = name === null ? undefined : clips[name];
    return ref ? [ref] : [];
  };
  const idle = [...optional(idleClipOf(look.idle)), clips.idle];
  return {
    idle,
    talk: [...optional('npc_talk'), ...idle],
    yes: optional('npc_yes'),
    interact: optional('npc_interact'),
  };
}

/** Every model a person needs. */
export function personAssetIds(look: PersonLook, catalog: RenderCatalog): string[] {
  const { body, parts } = look.character;
  if (body === null) return [];
  const clips = Object.values(clipRefs(look, catalog)).flatMap((refs) => refs.map((r) => r.asset));
  return [...new Set([body, ...parts, ...look.gear.map((g) => g.assetId), ...clips])];
}

async function loadPerson(
  look: PersonLook,
  registry: AssetRegistry,
  catalog: RenderCatalog,
): Promise<PersonAssets> {
  const { body, parts, required } = look.character;
  if (body === null) throw new Error('person without a body model');
  const loaded = new Map<string, LoadedModel>();
  const must = new Set([...required, catalog.visuals.characters.animations.idle.asset]);
  await Promise.all(
    personAssetIds(look, catalog).map(async (id) => {
      try {
        loaded.set(id, await registry.model(id));
      } catch (error) {
        if (must.has(id)) throw error;
      }
    }),
  );
  const of = (ids: readonly string[]) =>
    ids.map((id) => loaded.get(id)).filter((model): model is LoadedModel => model !== undefined);
  return { body: loaded.get(body)!, parts: of(parts), gear: loaded, animations: loaded };
}

/** A staff, spear or lantern at a hand. */
interface Shaft {
  readonly part: Object3D;
  readonly hand: Object3D;
  /** From the hand joint to the palm, sideways out of the body (m). */
  readonly side: number;
}

const handAt = new Vector3();

/** After every step of the pose: loose things follow the place of the hand, not its rotation. */
function followHands({ object, shafts, hanging }: PersonModel, holding: boolean): void {
  const place = ({ part, hand, side }: Shaft, onGround: boolean) => {
    handAt.set(0, GRIP_M, 0);
    for (let node: Object3D | null = hand; node && node !== object; node = node.parent) {
      handAt.multiply(node.scale).applyQuaternion(node.quaternion).add(node.position);
    }
    part.position.set(handAt.x + side, onGround ? -object.position.y : handAt.y, handAt.z);
  };
  // Busy hands let go of the shaft: it waits where it stood.
  if (holding) for (const shaft of shafts) place(shaft, true);
  for (const lantern of hanging) place(lantern, false);
}

interface PersonModel {
  readonly object: Group;
  readonly merged: MergedCharacter;
  readonly gear: Group[];
  /** Shafts standing on the ground beside a hand; a lantern hanging from one. */
  readonly shafts: readonly Shaft[];
  readonly hanging: readonly Shaft[];
  readonly gearMaterials: readonly Material[];
  readonly mixer: AnimationMixer;
  readonly actions: ReadonlyMap<ClipName, AnimationAction>;
  readonly stance: RelaxedStance;
  readonly head: HeadLook;
  readonly fx: EntityFx;
}

function buildPerson(look: PersonLook, assets: PersonAssets, catalog: RenderCatalog): PersonModel {
  const rules = figureRulesOf(catalog);
  const assembled = assembleCharacter(
    look.character,
    { body: assets.body, parts: assets.parts, gear: [], animations: new Map() },
    catalog,
  );
  const { object } = assembled;
  const stance = new RelaxedStance(object);
  const { pieces, covered } = buildGarments(object, look.wear);
  for (const piece of pieces) object.add(piece);
  const shirt = look.shirt === null ? null : new Color(look.shirt);
  const legs = look.legs === null ? null : new Color(look.legs);
  const merged = mergeCharacter(object, {
    cloth: (bone) => (LEG_BONE.test(bone) ? legs : shirt),
    hidden: covered,
  });
  for (const material of assembled.materials) material.dispose();
  const strength = look.shirt === null ? 0 : (rules.outfit_tint_strength ?? 0);
  for (const [index, material] of merged.materials.entries()) {
    patchPersonCloth(material, strength);
    patchShadeFill(material, NIGHT_FILL);
    const mesh = merged.meshes[index]!;
    mesh.castShadow = true;
    mesh.userData.role = 'outfit';
  }
  setCullingSphere(object, CHARACTER_CULL_CENTER_Y, CHARACTER_CULL_RADIUS);

  const gear: Group[] = [];
  const gearMaterials: Material[] = [];
  const shafts: Shaft[] = [];
  const hanging: Shaft[] = [];
  const hang = (part: Group, bone: string): boolean => {
    const socket = object.getObjectByName(bone);
    if (!socket) return false;
    socket.add(part);
    gear.push(part);
    return true;
  };
  for (const piece of look.gear) {
    const model = assets.gear.get(piece.assetId);
    if (!model) continue;
    const part = cloneModel(mergedGear(model));
    part.position.set(...piece.position);
    const [x, y, z] = piece.rotationDeg;
    part.rotation.set(MathUtils.degToRad(x), MathUtils.degToRad(y), MathUtils.degToRad(z));
    part.scale.setScalar(piece.scale);
    const hand = piece.upright ? object.getObjectByName(piece.bone) : undefined;
    if (hand) {
      // The model may have its origin at the grip: the foot of the shaft goes to the ground.
      part.rotation.set(0, 0, 0);
      const holder = new Group();
      const side = piece.bone.endsWith('_l') ? 1 : -1;
      holder.rotation.set(0.03, 0, -side * 0.05);
      part.position.set(0, -new Box3().setFromObject(part).min.y, 0);
      holder.add(part);
      object.add(holder);
      gear.push(holder);
      shafts.push({ part: holder, hand, side: side * 0.02 });
    } else if (!hang(part, piece.bone)) continue;
    part.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      node.castShadow = true;
      const material = (node as Mesh).material as Material;
      gearMaterials.push(material);
      if (material instanceof MeshLambertMaterial) patchShadeFill(material, NIGHT_FILL);
    });
  }
  if (look.lantern) {
    const lantern = buildLantern();
    const hand = object.getObjectByName(LANTERN_BONE);
    if (hand) {
      object.add(lantern.object);
      gear.push(lantern.object);
      hanging.push({ part: lantern.object, hand, side: 0 });
      gearMaterials.push(...lantern.materials);
    }
  }

  const mixer = new AnimationMixer(object);
  const actions = new Map<ClipName, AnimationAction>();
  for (const [name, refs] of Object.entries(clipRefs(look, catalog)) as [ClipName, ClipRef[]][]) {
    for (const ref of refs) {
      const source = assets.animations.get(ref.asset);
      const clip = source?.animations.find((candidate) => candidate.name === ref.clip);
      if (!source || !clip) continue;
      // `talk` may fall back to the very clip of `idle`: it needs an action of its own.
      const adapted = clipForBody(assets.body.scene, source.scene, clip);
      actions.set(name, mixer.clipAction(name === 'talk' ? adapted.clone() : adapted));
      break;
    }
  }
  return {
    object,
    merged,
    gear,
    shafts,
    hanging,
    gearMaterials,
    mixer,
    actions,
    stance,
    head: new HeadLook(object),
    fx: new EntityFx(object, [...merged.materials, ...gearMaterials], {
      fade: false,
      motion: false,
    }),
  };
}

/** The ring of the lantern in the raised fist; it hangs straight down whatever the hand does. */
const LANTERN_BONE = 'hand_r';

export interface PersonFigureOptions {
  readonly registry: AssetRegistry;
  readonly catalog: RenderCatalog | null;
  /** `RenderQuality.models`. */
  readonly models: boolean;
  /** 0–1, another value per person: phase and tempo of the loops. */
  readonly variation: number;
}

export interface PersonFrame {
  /** Animate every frame, else at the reduced rate. */
  readonly full: boolean;
  /** Direction of the player relative to the chest (radians, + = to the left), null = straight on. */
  readonly lookYaw: number | null;
  /** A loaded model may be put together now (a few ms each: one per frame while the player looks). */
  readonly mayBuild: boolean;
}

export class PersonFigure {
  /** Add to the root that carries position and heading. */
  readonly root = new Group();
  private readonly procedural: CharacterModel;
  private model: PersonModel | null = null;
  private loop: Loop = 'idle';
  private playing: ClipName | null = null;
  private gestureEndsS = 0;
  private timeS = 0;
  private pendingS = 0;
  private waiting = false;
  private waitedS = 0;
  private loading = 0;
  /** Loaded files waiting for their turn (`PersonFrame.mayBuild`). */
  private loaded: { assets: PersonAssets; cached: boolean } | null = null;
  private models: boolean;
  private castShadow = true;

  constructor(
    private readonly look: PersonLook,
    private readonly options: PersonFigureOptions,
  ) {
    this.models = options.models;
    this.procedural = buildCharacterModel(proceduralColorsOf(look.character), true);
    this.root.add(this.procedural.root);
    this.setWaiting(true);
    this.request();
  }

  get modelShown(): boolean {
    return this.model !== null;
  }

  /** A body is drawn (false while the model loads). */
  get bodyShown(): boolean {
    return !this.waiting;
  }

  /** The files are in, the model waits for its turn. */
  get buildPending(): boolean {
    return this.loaded !== null;
  }

  get height(): number {
    return this.model || this.waiting
      ? figureRulesOf(this.options.catalog).character_height_m
      : CHARACTER_MODEL_HEIGHT;
  }

  /** The lantern in the hand (its ring), null while there is none on the screen. */
  get carriedLantern(): Object3D | null {
    return this.model?.hanging[0]?.part ?? null;
  }

  /** Draw calls without shadows (budget of docs/milestones/M6.md §11). */
  get drawCalls(): number {
    let calls = 0;
    this.root.traverseVisible((node) => {
      if (node instanceof Mesh) calls += 1;
    });
    return calls;
  }

  setModels(enabled: boolean): void {
    if (enabled === this.models) return;
    this.models = enabled;
    this.request();
  }

  setCastShadow(cast: boolean): void {
    if (cast === this.castShadow) return;
    this.castShadow = cast;
    this.applyShadow();
  }

  setTalking(on: boolean): void {
    this.loop = on ? 'talk' : 'idle';
  }

  gesture(name: PersonGesture): void {
    const action = this.model?.actions.get(name);
    if (!action) return;
    this.play(name);
    this.gestureEndsS = this.timeS + action.getClip().duration - FADE_S;
  }

  update(dtS: number, nowMs: number, frame: PersonFrame): void {
    this.timeS += dtS;
    const { catalog } = this.options;
    if (this.loaded && frame.mayBuild && catalog) {
      const { assets, cached } = this.loaded;
      this.showModel(buildPerson(this.look, assets, catalog), cached);
    }
    if (this.waiting && (this.waitedS += dtS) >= STAND_IN_AFTER_S) this.setWaiting(false);
    const { model } = this;
    if (!model) {
      this.procedural.animate(this.timeS + this.options.variation * 10);
      return;
    }
    const gesturing = this.playing === 'yes' || this.playing === 'interact';
    if (gesturing ? this.timeS >= this.gestureEndsS : this.playing !== this.loop) {
      this.play(this.loop);
    }
    const [step, rest] = reducedStep(this.pendingS, dtS, frame.full);
    this.pendingS = rest;
    if (step !== null) {
      model.mixer.update(step);
      model.stance.apply(step);
      followHands(model, this.playing === 'idle');
      model.head.follow(frame.lookYaw, step);
    }
    model.fx.apply(nowMs);
  }

  dispose(): void {
    this.loading += 1;
    this.dropModel();
    this.procedural.dispose();
    this.root.removeFromParent();
  }

  private play(name: ClipName): void {
    const { model } = this;
    const next = model?.actions.get(name);
    if (!model || !next || name === this.playing) return;
    const previous = this.playing === null ? null : model.actions.get(this.playing);
    const loop = name === 'idle' || name === 'talk';
    next.reset();
    next.setLoop(loop ? LoopRepeat : LoopOnce, Infinity);
    next.clampWhenFinished = !loop;
    if (loop) {
      const { variation } = this.options;
      next.time = variation * next.getClip().duration;
      next.setEffectiveTimeScale(1 + (variation * 2 - 1) * TEMPO_SPREAD);
    }
    next.setEffectiveWeight(1);
    next.play();
    if (previous) next.crossFadeFrom(previous, FADE_S, false);
    this.playing = name;
  }

  private request(): void {
    const { catalog, registry } = this.options;
    const token = ++this.loading;
    if (!this.models || !catalog || this.look.character.body === null) {
      this.dropModel();
      return;
    }
    const ids = personAssetIds(this.look, catalog);
    const cached = ids.every((id) => registry.peekModel(id) !== null);
    loadPerson(this.look, registry, catalog).then(
      (assets) => {
        if (token === this.loading) this.loaded = { assets, cached };
      },
      () => {
        if (token === this.loading) this.dropModel();
      },
    );
  }

  private showModel(model: PersonModel, cached: boolean): void {
    this.dropModel();
    this.model = model;
    this.root.add(model.object);
    this.procedural.root.visible = false;
    this.applyShadow();
    this.play(this.loop);
    model.mixer.update(0);
    model.stance.apply(0);
    followHands(model, true);
    if (!cached && !worldCovered()) model.fx.fadeIn();
  }

  private dropModel(): void {
    const { model } = this;
    this.model = null;
    this.loaded = null;
    this.playing = null;
    if (model) {
      model.mixer.stopAllAction();
      model.mixer.uncacheRoot(model.object);
      model.object.removeFromParent();
      model.merged.dispose();
      for (const part of model.gear) disposeClone(part);
    }
    this.setWaiting(false);
  }

  private setWaiting(waiting: boolean): void {
    this.waiting = waiting;
    this.procedural.root.visible = !waiting && this.model === null;
  }

  private applyShadow(): void {
    this.root.traverse((node) => {
      if (node instanceof Mesh) node.castShadow = this.castShadow;
    });
  }
}
