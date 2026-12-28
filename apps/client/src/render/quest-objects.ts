/**
 * M6.1 (docs/milestones/M6.1.md §9.6): the objects of the running quests in the world. Decoration of
 * the client from the quest catalog: no collision, no server entity. Only what the character still
 * needs is there (`QuestStore.openObjects`), within `OBJECT_VIEW_M`; a used point flares up and is
 * gone, a lantern or a candle keeps burning until the character leaves.
 *
 * One mesh per point (`quest-models.ts`) and two draw calls for all the light (`quest-glow.ts`).
 */
import {
  Group,
  MathUtils,
  Mesh,
  Quaternion,
  Vector3,
  type BufferGeometry,
  Scene,
  type MeshLambertMaterial,
} from 'three';
import { bowlBeside } from '../encounters/encounter-guide';
import type { OpenQuestObject, QuestObjectRef } from '../quests/contracts';
import type { PickCandidate } from '../util/targeting';
import { sharedAssetRegistry, type AssetRegistry } from './assets/asset-registry';
import { registerNightLight } from './atmosphere';
import { FADE_IN_S, fadeInProgress } from './fade-in';
import { bowlHeldUntilMs } from './figures/ember-state';
import { WorldLabel } from './label-layer';
import { isPlateShown, type NameplateRef, type OwnedNameplateRef } from './nameplate-declutter';
import { GLOW_OUT_S, QuestGlow, type GlowSource } from './quest-glow';
import {
  QUEST_SHAPE_LOOKS,
  questAnchorOf,
  questAssetGeometry,
  questModelGeometry,
  questObjectMaterial,
  questShapeOf,
  type QuestShape,
} from './quest-models';
import { isCovered } from './tide/surface';
import '../ui/styles/quest-marks.css';
import { PICK_IDS } from './pick-ids';

/** Points farther than this are not there (m), with a margin before a shown one goes. */
export const OBJECT_VIEW_M = 60;
const OBJECT_KEEP_M = 68;
/** The nearest point of an object within this distance says what to do (m). */
export const LABEL_VIEW_M = 12;
/** What is shown is decided this often (s). */
const CHOOSE_INTERVAL_S = 0.25;
/** At most this many points at once (budget of §16: 12 draw calls). */
export const MAX_SHOWN = 10;
/** A used object sinks this fast after its light went out (s). */
const SINK_S = 0.45;
/** The use of a point is known a moment before the store drops it (ms). */
const USED_WINDOW_MS = 1_500;
const PICK_RADIUS_M = 0.6;
/** Tallest part of a thing one pick volume covers (m). */
const PICK_PART_M = 1.2;
/** P2: only there while the sea stands over them (`under_water` in the content). */
const UNDER_WATER: ReadonlySet<QuestShape> = new Set(['oyster']);
/** A flat thing follows the slope up to this (rad). */
const MAX_LEAN = MathUtils.degToRad(14);

interface Ground {
  readonly x: number;
  readonly z: number;
}
export type HeightAt = (x: number, z: number) => number;

/** One point of the store with its look. */
interface Wanted {
  readonly key: string;
  readonly ref: QuestObjectRef;
  readonly shape: QuestShape;
  readonly label: string;
}

interface Shown extends Wanted {
  readonly root: Group;
  readonly pickId: number;
  /** Ground at the point (the ring lies there). */
  readonly y: number;
  /** Foot of the drawn thing: the point itself, or the wall the sign is on. */
  readonly at: { readonly x: number; readonly y: number; readonly z: number };
  readonly normal: Vector3;
  readonly bornS: number;
  mesh: Mesh | null;
  /** Owned geometry (the lit look replaces the first one). */
  geometry: BufferGeometry | null;
  goneS: number | null;
  sparks: boolean;
  /** Stays after the use with its other look; no pick, no label. */
  lit: boolean;
  darken: (() => void) | null;
}

/** Points of all open objects that should be on screen: near ones first, at most `MAX_SHOWN`. Pure. */
export function choosePoints(
  points: readonly Wanted[],
  shown: (key: string) => boolean,
  focus: Ground,
): Wanted[] {
  return points
    .map((point) => ({ point, d: Math.hypot(point.ref.x - focus.x, point.ref.z - focus.z) }))
    .filter(({ point, d }) => d <= (shown(point.key) ? OBJECT_KEEP_M : OBJECT_VIEW_M))
    .sort((a, b) => a.d - b.d || (a.point.key < b.point.key ? -1 : 1))
    .slice(0, MAX_SHOWN)
    .map(({ point }) => point);
}

const pointKey = (objectId: string, index: number) => `${objectId}:${index}`;

/** The two quests of a contract and the story may want the same object: every point counts once. */
export function wantedPoints(objects: readonly OpenQuestObject[]): Wanted[] {
  const all = new Map<string, Wanted>();
  for (const { objectId, model, label, points } of objects) {
    for (const { index, x, z } of points) {
      const key = pointKey(objectId, index);
      if (!all.has(key))
        all.set(key, {
          key,
          ref: { objectId, index, x, z },
          shape: questShapeOf(objectId, model),
          label,
        });
    }
  }
  return [...all.values()];
}

export interface QuestObjectsOptions {
  readonly registry?: AssetRegistry;
  /** Shipped models, motes and motion (`low`: none of them). */
  readonly models: boolean;
  readonly reducedMotion: boolean;
}

/** What the plate of the nearest point says: null = no plate, `key` null = not at hand. */
export interface SpotPrompt {
  readonly key: string | null;
}

export class QuestObjects {
  private readonly group = new Group();
  private readonly glow = new QuestGlow();
  private readonly material: MeshLambertMaterial;
  private readonly sample: Mesh;
  private readonly time: { value: number };
  private readonly registry: AssetRegistry;
  private readonly shown = new Map<string, Shown>();
  private wanted: Wanted[] = [];
  private models: boolean;
  private readonly reducedMotion: boolean;
  private nextPick = 0;
  private timeS = 0;
  private chooseInS = 0;
  private dirty = true;
  private readonly usedAt = new Map<string, number>();
  private activeObject: string | null = null;
  private activeKey: string | null = null;
  private hovered: number | null = null;
  private platesHidden = false;
  private readonly spot: Spot;
  private readonly hoverSpot: Spot;

  constructor(scene: Scene, options: QuestObjectsOptions) {
    this.registry = options.registry ?? sharedAssetRegistry();
    this.models = options.models;
    this.reducedMotion = options.reducedMotion;
    const { material, time } = questObjectMaterial();
    this.material = material;
    this.time = time;
    this.group.name = 'quest-objects';
    this.spot = new Spot(0);
    this.hoverSpot = new Spot(1);
    // Never drawn: `WorldView` compiles the shader of the objects with it before the world opens.
    this.sample = new Mesh(questModelGeometry('rune_glow', 0), material);
    this.sample.receiveShadow = true;
    this.sample.visible = false;
    this.group.add(this.glow.group, this.sample, this.spot.label, this.hoverSpot.label);
    this.glow.setMotion(this.models && !this.reducedMotion);
    scene.add(this.group);
  }

  /** The open objects of the store (after every change). */
  setObjects(objects: readonly OpenQuestObject[]): void {
    this.wanted = wantedPoints(objects);
    this.chooseInS = 0;
  }

  setModels(models: boolean): void {
    if (models === this.models) return;
    this.models = models;
    this.glow.setMotion(models && !this.reducedMotion);
    // What burns already looks the same on every preset (and is not wanted any more).
    for (const [key, point] of this.shown) {
      if (point.goneS === null && !point.lit) this.drop(key);
    }
    this.chooseInS = 0;
  }

  /** A channel runs at the nearest point of this object, null = none. */
  setActive(objectId: string | null, self: Ground | null): void {
    this.activeObject = objectId;
    this.activeKey = objectId === null || !self ? null : this.nearestKey(self, objectId);
    this.dirty = true;
  }

  /**
   * The channel at this point ended well: when the store drops it, it was used. The last use drops the
   * spare points of the object as well; those only go.
   */
  used(objectId: string, index: number, nowMs: number): void {
    this.usedAt.set(pointKey(objectId, index), nowMs);
    this.chooseInS = 0;
  }

  setPlatesHidden(hidden: boolean): void {
    this.platesHidden = hidden;
  }

  // --- picking -----------------------------------------------------------------------------------

  /** Nearest usable point within `radius` metres. */
  nearest(at: Ground, radius: number): QuestObjectRef | null {
    let best: QuestObjectRef | null = null;
    let bestD = radius;
    for (const { ref, goneS, lit } of this.shown.values()) {
      if (goneS !== null || lit) continue;
      const d = Math.hypot(ref.x - at.x, ref.z - at.z);
      if (d > bestD || (d === bestD && best)) continue;
      best = ref;
      bestD = d;
    }
    return best;
  }

  /** The point of one object the server would take from here. */
  nearestOf(objectId: string, at: Ground | null): QuestObjectRef | null {
    const key = at && this.nearestKey(at, objectId);
    return this.wanted.find((point) => point.key === key)?.ref ?? null;
  }

  refOf(pickId: number): QuestObjectRef | null {
    return this.byPick(pickId)?.ref ?? null;
  }

  /** M6.7: what to do there. */
  nameOf(pickId: number): string | null {
    return this.byPick(pickId)?.label ?? null;
  }

  *pickCandidates(): Iterable<PickCandidate> {
    for (const { pickId, ref, y, at, shape, goneS, lit } of this.shown.values()) {
      if (goneS !== null || lit) continue;
      const { height, haloM } = QUEST_SHAPE_LOOKS[shape];
      if (at.x === ref.x && at.z === ref.z) {
        // A pick volume is a sphere: a tall thin thing is two small ones instead of a wide one.
        const parts = Math.ceil(height / PICK_PART_M);
        const part = height / parts;
        for (let i = 0; i < parts; i += 1) {
          yield { id: pickId, ...at, y: at.y + i * part, radius: PICK_RADIUS_M, height: part };
        }
        continue;
      }
      // The sign, and the ring on the ground in front of it.
      yield { id: pickId, ...at, radius: haloM / 2, height };
      yield { id: pickId, x: ref.x, y, z: ref.z, radius: PICK_RADIUS_M, height: 0.4 };
    }
  }

  /** Where the drawn thing stands (the character looks at it), null = not shown. */
  placeOf({ objectId, index }: QuestObjectRef): Ground | null {
    return this.shown.get(pointKey(objectId, index))?.at ?? null;
  }

  setHovered(pickId: number | null): void {
    this.hovered = pickId;
  }

  /** The point whose drawn plate is under a client point. */
  plateAt(clientX: number, clientY: number): number | null {
    for (const spot of [this.spot, this.hoverSpot]) {
      if (spot.pickId !== null && spot.contains(clientX, clientY)) return spot.pickId;
    }
    return null;
  }

  collectPlates(out: NameplateRef[]): void {
    for (const { label, ref } of [this.spot, this.hoverSpot]) if (label.visible) out.push(ref);
  }

  // --- frame -------------------------------------------------------------------------------------

  /** `prompt(ref)` = text of the key when this point is the one at hand, null = it is not. */
  update(
    dtS: number,
    nowMs: number,
    heightAt: HeightAt,
    self: Ground | null,
    prompt: (ref: QuestObjectRef) => string | null,
  ): void {
    this.timeS += dtS;
    this.time.value = this.reducedMotion ? 0 : this.timeS;
    this.glow.update(this.timeS);
    this.chooseInS -= dtS;
    if (this.chooseInS <= 0 && self) {
      this.chooseInS = CHOOSE_INTERVAL_S;
      this.choose(self, nowMs, heightAt);
    }
    for (const [key, point] of this.shown) this.animate(key, point);
    if (this.dirty) {
      this.dirty = false;
      this.glow.setSources([...this.shown.values()].map((point) => this.sourceOf(point)));
    }
    this.placeSpots(self, prompt);
  }

  /** The world is left: no plate stays on the page. */
  leave(): void {
    this.wanted = [];
    for (const key of [...this.shown.keys()]) this.drop(key);
    this.usedAt.clear();
    this.activeObject = null;
    this.activeKey = null;
    this.hovered = null;
    this.spot.hide();
    this.hoverSpot.hide();
    this.dirty = true;
  }

  dispose(): void {
    this.leave();
    this.glow.dispose();
    this.sample.geometry.dispose();
    this.material.dispose();
    this.group.removeFromParent();
  }

  /** Shown points near by whose model is still on its way (loading screen, M4.15). */
  loadingNear(x: number, z: number, radius: number): number {
    return [...this.shown.values()].filter(
      ({ mesh, ref }) => mesh === null && Math.hypot(ref.x - x, ref.z - z) <= radius,
    ).length;
  }

  stats(): { points: number; drawCalls: number } {
    const points = [...this.shown.values()].filter(({ mesh }) => mesh?.visible).length;
    return { points, drawCalls: points + (this.shown.size > 0 ? 2 : 0) };
  }

  // --- parts -------------------------------------------------------------------------------------

  private byPick(pickId: number | null): Shown | null {
    if (pickId === null) return null;
    for (const point of this.shown.values()) {
      if (point.pickId === pickId && point.goneS === null && !point.lit) return point;
    }
    return null;
  }

  private nearestKey(at: Ground, objectId: string): string | null {
    let best: string | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const { key, ref } of this.wanted) {
      const d = Math.hypot(ref.x - at.x, ref.z - at.z);
      if (ref.objectId !== objectId || d >= bestD) continue;
      best = key;
      bestD = d;
    }
    return best;
  }

  private choose(self: Ground, nowMs: number, heightAt: HeightAt): void {
    const open = new Set(this.wanted.map(({ key }) => key));
    const held = nowMs < bowlHeldUntilMs();
    const wanted = held ? this.wanted.filter(({ shape }) => shape !== 'fire_bowl') : this.wanted;
    const { parent } = this.group;
    const there = wanted.filter(
      ({ ref: { x, z }, shape }) =>
        !UNDER_WATER.has(shape) ||
        !(parent instanceof Scene) ||
        isCovered(parent as Scene, x, z, heightAt(x, z)),
    );
    const chosen = choosePoints(there, (key) => this.shown.has(key), self);
    const keep = new Set(chosen.map(({ key }) => key));
    for (const [key, point] of this.shown) {
      if (point.goneS !== null) continue;
      if (point.lit) {
        const { x, z } = point.ref;
        // Open again (the quest was dropped and taken anew) or out of sight.
        if (open.has(key) || Math.hypot(x - self.x, z - self.z) > OBJECT_KEEP_M) this.drop(key);
        continue;
      }
      if (keep.has(key)) continue;
      if (open.has(key)) this.drop(key);
      else this.finish(point, nowMs);
    }
    for (const point of chosen) if (!this.shown.has(point.key)) this.add(point, heightAt);
  }

  private add(wanted: Wanted, heightAt: HeightAt): void {
    const { x, z } = wanted.ref;
    const look = QUEST_SHAPE_LOOKS[wanted.shape];
    const y = heightAt(x, z);
    const r = look.ringM * 0.7;
    const normal = new Vector3(
      heightAt(x - r, z) - heightAt(x + r, z),
      2 * r,
      heightAt(x, z - r) - heightAt(x, z + r),
    ).normalize();
    const anchor =
      questAnchorOf(wanted.ref.objectId, wanted.ref.index) ??
      (wanted.shape === 'fire_bowl' ? bowlBeside(wanted.ref) : null);
    const under =
      anchor && !('level' in anchor && anchor.level) ? heightAt(x + anchor.dx, z + anchor.dz) : y;
    const at = anchor ? { x: x + anchor.dx, y: under + anchor.up, z: z + anchor.dz } : { x, y, z };
    const root = new Group();
    root.name = `quest-object:${wanted.key}`;
    root.position.set(at.x, at.y, at.z);
    // At the waterside the surface breaks off: nothing leans more than a little.
    if (look.lies) {
      root.quaternion.identity().rotateTowards(TURN.setFromUnitVectors(UP, normal), MAX_LEAN);
    }
    // A sign on a wall looks at the point; everything else has a turn of its own.
    const turn = anchor ? Math.atan2(-anchor.dx, -anchor.dz) : turnOf(wanted);
    root.quaternion.multiply(TURN.setFromAxisAngle(UP, turn));
    this.group.add(root);
    const point: Shown = {
      ...wanted,
      root,
      pickId: PICK_IDS.questObject.id(this.nextPick),
      y,
      at,
      normal,
      bornS: this.timeS,
      mesh: null,
      geometry: null,
      goneS: null,
      sparks: false,
      lit: false,
      darken: null,
    };
    this.nextPick = (this.nextPick + 1) % PICK_IDS.questObject.count;
    this.shown.set(point.key, point);
    this.dirty = true;
    this.build(point);
  }

  /** The shipped model where there is one; the procedural look for `low` and for a failed file. */
  private build(point: Shown): void {
    const { shape } = point;
    const { asset } = QUEST_SHAPE_LOOKS[shape];
    const own = () => this.setGeometry(point, questModelGeometry(shape, variantOf(point)));
    if (!asset || !this.models) {
      own();
      return;
    }
    this.registry.model(asset.id).then(
      (loaded) => {
        if (this.shown.get(point.key) === point) {
          this.setGeometry(point, questAssetGeometry(loaded, asset.scale));
        }
      },
      () => {
        if (this.shown.get(point.key) === point) own();
      },
    );
  }

  private setGeometry(point: Shown, geometry: BufferGeometry): void {
    point.geometry?.dispose();
    point.geometry = geometry;
    if (point.mesh) point.mesh.geometry = geometry;
    else {
      point.mesh = new Mesh(geometry, this.material);
      point.mesh.castShadow = QUEST_SHAPE_LOOKS[point.shape].shadow;
      point.mesh.receiveShadow = true;
      point.root.add(point.mesh);
    }
  }

  /** The store no longer needs the point: it was used (sparks) or the quest is gone. */
  private finish(point: Shown, nowMs: number): void {
    const usedAt = this.usedAt.get(point.key);
    const used = usedAt !== undefined && nowMs - usedAt <= USED_WINDOW_MS;
    const look = QUEST_SHAPE_LOOKS[point.shape];
    this.dirty = true;
    if (used && look.stays) {
      point.lit = true;
      this.setGeometry(point, questModelGeometry(point.shape, 0, true));
      const { x, z } = point.ref;
      point.darken = registerNightLight(x, point.y + look.haloY, z, look.light, 6);
      point.sparks = true;
      return;
    }
    point.goneS = this.timeS;
    point.sparks = used;
  }

  private animate(key: string, point: Shown): void {
    const { goneS, root, at } = point;
    if (goneS === null) {
      const born = this.reducedMotion ? 1 : fadeInProgress(this.timeS - point.bornS);
      if (this.timeS - point.bornS < FADE_IN_S + 0.1) {
        root.scale.setScalar(0.6 + 0.4 * born);
        root.position.y = at.y - (1 - born) * 0.4;
      }
      return;
    }
    const age = this.timeS - goneS;
    if (point.mesh) {
      const left = this.reducedMotion ? 0 : 1 - Math.min(1, age / SINK_S);
      point.mesh.visible = left > 0;
      if (left > 0) root.scale.setScalar(left);
    }
    if (age >= GLOW_OUT_S) this.drop(key);
  }

  private sourceOf(point: Shown): GlowSource {
    const { ref, y, at, shape, normal, bornS, goneS, sparks, lit, key } = point;
    const { light, haloM, haloY, halo, ring, ringM } = QUEST_SHAPE_LOOKS[shape];
    return {
      x: ref.x,
      y,
      z: ref.z,
      lightAt: at,
      color: light,
      haloM: lit ? haloM * 1.35 : haloM,
      haloY,
      halo: lit ? 1 : halo,
      ring,
      ringM: lit ? 0 : ringM,
      normal,
      bornS,
      goneS,
      sparks: sparks && goneS !== null,
      active: key === this.activeKey,
    };
  }

  private drop(key: string): void {
    const point = this.shown.get(key);
    if (!point) return;
    point.root.removeFromParent();
    point.geometry?.dispose();
    point.darken?.();
    this.shown.delete(key);
    this.dirty = true;
  }

  private placeSpots(self: Ground | null, prompt: (ref: QuestObjectRef) => string | null): void {
    const near = self && !this.platesHidden ? this.nearest(self, LABEL_VIEW_M) : null;
    const point = near ? (this.shown.get(pointKey(near.objectId, near.index)) ?? null) : null;
    const busy = point !== null && point.ref.objectId === this.activeObject;
    this.spot.show(busy ? null : point, point ? prompt(point.ref) : null, this.hovered);
    const under = this.platesHidden ? null : this.byPick(this.hovered);
    this.hoverSpot.show(under === point ? null : under, null, this.hovered);
  }
}

const UP = new Vector3(0, 1, 0);
const TURN = new Quaternion();

/** A steady own turn per point, so three stones do not stand like soldiers. */
const turnOf = ({ ref }: Wanted): number => ((ref.x * 0.73 + ref.z * 1.31) % 1) * 1.2 - 0.6;
/** A spoon looks like the place it lies in (`SPOON_PLACES`), everything else has a sign of its own. */
const variantOf = ({ ref, shape }: Wanted): number =>
  shape === 'castle_spoon' ? ref.index : ref.index + signOf(ref);
/** Stones of different places carry different signs. */
const signOf = ({ objectId }: QuestObjectRef): number =>
  [...objectId].reduce((sum, letter) => sum + letter.charCodeAt(0), 0);

/** The one plate over a point: what to do there, with the key when it is at hand. */
class Spot {
  readonly label: WorldLabel;
  readonly ref: OwnedNameplateRef & { slide?: NameplateRef['slide'] };
  pickId: number | null = null;
  private readonly element: HTMLElement;
  private readonly key: HTMLElement;
  private readonly words: HTMLElement;
  private state = '';

  constructor(index: number) {
    this.key = document.createElement('kbd');
    this.key.className = 'npc-plate__key';
    this.words = document.createElement('span');
    this.element = document.createElement('div');
    this.element.className = 'nameplate quest-spot';
    this.element.append(this.key, this.words);
    this.label = new WorldLabel(this.element);
    this.label.center.set(0.5, 1);
    this.label.visible = false;
    this.ref = {
      // The plate itself is one for all points.
      id: PICK_IDS.questPlate.id(index),
      object: this.label,
      element: this.element,
      extraLeftPx: 0,
      sizeKey: 0,
      bodyRadiusM: 0.8,
    };
  }

  show(point: Shown | null, key: string | null, hovered: number | null): void {
    this.pickId = point?.pickId ?? null;
    this.label.visible = point !== null;
    if (!point) return;
    const { at, shape, label } = point;
    this.label.position.set(at.x, at.y + QUEST_SHAPE_LOOKS[shape].height + 0.25, at.z);
    // The thing is away from the character: at hand its plate comes out from under the HUD.
    const away = at.x !== point.ref.x || at.z !== point.ref.z;
    if (away && key !== null)
      this.ref.slide = { bodyM: QUEST_SHAPE_LOOKS[shape].height, keep: true };
    else delete this.ref.slide;
    const lit = hovered === point.pickId;
    const state = `${label}|${key ?? '-'}|${lit}`;
    if (state === this.state) return;
    this.state = state;
    this.words.textContent = label;
    this.key.textContent = key ?? '';
    this.key.hidden = !key;
    this.element.classList.toggle('quest-spot--near', key !== null);
    this.element.classList.toggle('quest-spot--bare', key === '');
    this.element.classList.toggle('quest-spot--hover', lit);
    this.ref.sizeKey += 1;
  }

  contains(clientX: number, clientY: number): boolean {
    if (!this.label.visible || !this.element.isConnected) return false;
    if (!isPlateShown(this.element)) return false;
    const { left, right, top, bottom } = this.element.getBoundingClientRect();
    return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
  }

  hide(): void {
    this.label.visible = false;
    this.pickId = null;
    this.element.remove();
  }
}
