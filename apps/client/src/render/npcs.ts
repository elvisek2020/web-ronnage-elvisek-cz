/**
 * M6 (docs/milestones/M6.md §11, docs/modules/client-render-world.md „Lidé“): the people of the zone in the 3D
 * world. They are static content of the build (`__NPC_GUIDE__`), not entities of the state: this layer
 * owns their figures, plates and pick volumes and never talks to the server.
 *
 * Only the nearest people have a figure (`npcLimits`); it goes `DROP_MARGIN_M` beyond the distance at
 * which it came. At most `FULL_RATE_PEOPLE` near ones animate every frame and `SHADOW_PEOPLE` cast a
 * shadow, whatever the settings allow players and creatures.
 *
 * People are neighbours, not signposts: each has an own phase in the loop, looks at the player who
 * comes close, turns to the one who talks and back home afterwards.
 */
import type { NpcGuideEntry } from '@ronnage/content-schema';
import type { CollisionGrid } from '@ronnage/shared';
import { Group, MathUtils, Vector3, type Mesh, type Scene } from 'three';
import type { Translate } from '../i18n/translator';
import type { GroundPoint, NpcLayer, NpcMark } from '../npc/contracts';
import { nameplateVisible, type PickCandidate } from '../util/targeting';
import type { AssetRegistry } from './assets/asset-registry';
import { sharedAssetRegistry } from './assets/asset-registry';
import { renderCatalog, type RenderCatalog } from './assets/catalog';
import { registerCarriedLight, registerNightLight } from './atmosphere';
import { nightLightSources } from './atmosphere/night-lights';
import { DEFAULT_CAMERA_RIG } from './camera-rig';
import { FadeIns } from './fade-in';
import { CHARACTER_CULL_CENTER_Y } from './figures/culling';
import { buildLantern, LANTERN_LIGHT, LANTERN_POST_M } from './figures/lantern';
import { resolvePersonLook, variationOf } from './figures/npc-look';
import { PersonFigure, type PersonGesture } from './figures/npc-figure';
import type { NameplateRef } from './nameplate-declutter';
import { MARK_VIEW_M } from './quest-marks';
import { blockedAt, buildKit, disposeKit, freePieces, kitPieces, piecePlace } from './npc-kits';
import { PASSING_ROOM_M, roomBeside, TALK_ROOM_M } from './npc-space';
import { NpcPlate } from './npc-plates';
import type { RenderQuality } from './render-quality';
import { angleDelta, lerpAngle, smoothingFactor } from './smoothing';
import { worldCovered } from './world-cover';
import { PICK_IDS } from './pick-ids';

/** Figures on `medium`. */
const MEDIUM_PEOPLE = 8;
/** A figure goes this far beyond the distance at which it came (m). */
export const DROP_MARGIN_M = 15;
/** Near people animated every frame, and how near (docs/milestones/M6.md §11). */
export const FULL_RATE_PEOPLE = 4;
export const FULL_RATE_M = 25;
export const SHADOW_PEOPLE = 3;
/** Who gets a figure is decided this often (s). */
const CHOOSE_INTERVAL_S = 0.25;
/**
 * Head and shoulders follow a player this close (m). M6.3: 7 (was 5, and the shoulders only in prompt
 * range): people notice who comes, so nobody greets with a back.
 */
export const LOOK_AT_M = 7;
/** The body turns at most this far to a player who comes near: the workplace stays behind it. */
const GREET_TURN = MathUtils.degToRad(35);
/**
 * The chest never turns farther than this from the camera, and the face not farther than `FACE_TURN`:
 * with the player behind the person the picture showed a back and hair while the portrait smiled.
 */
const CHEST_TURN = MathUtils.degToRad(52);
const FACE_TURN = MathUtils.degToRad(78);
/** The focus moved this far since the figures were chosen: another place, choose at once (m). */
const JUMP_M = 20;
/** A step out of the way of the player (`npc-space.ts`), 1/s. */
const STEP_RATE = 7;
/** No step into a piece of the own workplace (m from its middle). */
const KIT_ROOM_M = 0.6;
/** A turn of the body is as good as done after 0.35 s. */
const TURN_RATE = 10;
const PLATE_GAP_M = 0.3;
const PICK_RADIUS_M = 0.5;
/**
 * Light at full night of a carried lantern and of one on a post: enough to know the face, never so much that
 * skin and clothes burn out to white.
 */
const LANTERN_CARRIED = 2.2;
const LANTERN_POST = 1.8;
/** The carried light works from this far before the hand (m), not from the chest. */
const CARRIED_OUT_M = 0.7;
/** A lamp of the street (or a forge) this near lights the person already (m), from this strength on. */
const LIT_BY_LAMP_M = 6;
const LAMP_INTENSITY = 3;
/**
 * Where a post may stand (m, x = to the side away from the default camera): beside the person and a little
 * behind, never between it and whoever comes to talk. The first free place counts.
 */
export const LANTERN_PLACES: readonly { readonly x: number; readonly z: number }[] = [
  { x: 1.35, z: -0.3 },
  { x: -1.35, z: -0.3 },
  { x: 1.3, z: -0.95 },
  { x: -1.3, z: -0.95 },
];
/** … with this much room to a piece of the workplace (m). */
const LANTERN_ROOM_M = 0.75;
/** The flame below the ring a lantern hangs from (m). */
const FLAME_M = 0.18;

export interface NpcLimits {
  /** At most this many figures at once. */
  readonly count: number;
  /** Nobody farther than this from the camera target gets one (m). */
  readonly distanceM: number;
}

/** Figures per graphics preset: low 6 / 40 m, medium 8 / 60 m, high 12 / 80 m. Pure. */
export function npcLimits(
  quality: Pick<RenderQuality, 'models' | 'maxAnimatedFigures'>,
): NpcLimits {
  if (!quality.models) return { count: 6, distanceM: 40 };
  return quality.maxAnimatedFigures > 24
    ? { count: 12, distanceM: 80 }
    : { count: MEDIUM_PEOPLE, distanceM: 60 };
}

/**
 * Indices of the people that keep or get a figure: nearest first, `limits.count` at most, a shown one
 * stays up to `DROP_MARGIN_M` beyond the limit. Pure.
 */
export function chooseFigures(
  distances: readonly number[],
  shown: (index: number) => boolean,
  limits: NpcLimits,
): number[] {
  return distances
    .map((distance, index) => ({ distance, index }))
    .filter(
      ({ distance, index }) => distance <= limits.distanceM + (shown(index) ? DROP_MARGIN_M : 0),
    )
    .sort((a, b) => a.distance - b.distance || a.index - b.index)
    .slice(0, limits.count)
    .map(({ index }) => index);
}

/** The default camera sees the person from its left (+x): the workplace stands on the other side. */
const leftToCamera = ({ heading }: Pick<NpcGuideEntry, 'heading'>): boolean =>
  angleDelta(DEFAULT_CAMERA_RIG.yaw, heading) < 0;

/** Nothing to put out. */
const dark: { darken: () => void } = { darken: () => {} };

/** A street lamp, a forge or a lit front near the person (`registerNightLight`); lanterns of people are weaker. */
export function litByLamp({ x, z }: GroundPoint): boolean {
  for (const source of nightLightSources()) {
    if (
      source.intensity >= LAMP_INTENSITY &&
      Math.hypot(source.x - x, source.z - z) <= LIT_BY_LAMP_M
    )
      return true;
  }
  return false;
}

/** What the game around the people allows right now (`attachNpcWorld`). */
export interface NpcGate {
  /** The player may act in the world (alive, no overlay): prompt, hover. */
  enabled(): boolean;
  /** Text of the talk key for the prompt, '' = none bound, null = no prompt at all now. */
  promptKey(self: GroundPoint): string | null;
  /** M6.1: the same key for a quest object, null = it cannot be used now (own drop, window, dead). */
  objectKey?(): string | null;
}

/**
 * Heading of a person who wants to face `wanted` (all radians): held in a three-quarter view of the
 * camera at `camera`, unless `home` already looks farther away. `now` decides the side when the camera
 * and the player stand on opposite sides. Pure.
 */
export function stageHeading(wanted: number, camera: number, now: number, home?: number): number {
  const away = angleDelta(camera, wanted);
  const limit = Math.max(CHEST_TURN, home === undefined ? 0 : Math.abs(angleDelta(camera, home)));
  if (Math.abs(away) <= limit) return wanted;
  const side = Math.abs(away) > Math.PI * 0.8 ? angleDelta(camera, now) || away : away;
  return camera + Math.sign(side) * limit;
}

interface Person {
  readonly index: number;
  readonly entry: NpcGuideEntry;
  readonly plate: NpcPlate;
  readonly root: Group;
  figure: PersonFigure | null;
  heading: number;
  /** Where it is drawn: at home, or a step beside for the player's sake. */
  readonly at: { x: number; z: number };
  /** Point the person faces (`face`), null = home. */
  facing: GroundPoint | null;
  talking: boolean;
  fullRate: boolean;
  /** The workplace (`npc-kits.ts`), with the ground height it was built on; `mesh` null = none (yet). */
  kit: {
    mesh: Mesh | null;
    pending: boolean;
    groundY: number;
    /** The night light; `follow` = it hangs from the hand. */
    light: { follow?: () => void; darken: () => void } | null;
  } | null;
}

export interface NpcFiguresOptions {
  readonly registry?: AssetRegistry;
  readonly catalog?: RenderCatalog | null;
  readonly quality: RenderQuality;
  /** `NpcGuide.rules.promptRangeM`. */
  readonly promptRangeM: number;
}

export class NpcFigures implements NpcLayer {
  private people: Person[] = [];
  private source: readonly NpcGuideEntry[] | null = null;
  private readonly byId = new Map<string, Person>();
  /** M6.1: quest marks, also of people that are not there yet. */
  private readonly marks = new Map<string, NpcMark>();
  private readonly fadeIns = new FadeIns();
  private readonly registry: AssetRegistry;
  private readonly catalog: RenderCatalog | null;
  readonly promptRangeM: number;
  private limits: NpcLimits;
  private models: boolean;
  private kitShadows: boolean;
  private gate: NpcGate | null = null;
  private walkingTo: string | null = null;
  private hovered: string | null = null;
  private platesHidden = false;
  private chooseInS = 0;
  private readonly chosenAt = { x: Infinity, z: Infinity };
  private blocked: (x: number, z: number) => boolean = blockedAt(null);
  private readonly flame = new Vector3();

  constructor(
    private readonly scene: Scene,
    private readonly t: Translate,
    options: NpcFiguresOptions,
  ) {
    this.catalog = options.catalog === undefined ? renderCatalog() : options.catalog;
    this.registry = options.registry ?? sharedAssetRegistry();
    this.limits = npcLimits(options.quality);
    this.models = options.quality.models;
    this.kitShadows = this.limits.count > MEDIUM_PEOPLE;
    this.promptRangeM = options.promptRangeM;
  }

  /** The people of the zone; the same list again (reconnection) keeps them. */
  setPeople(entries: readonly NpcGuideEntry[]): void {
    if (entries === this.source) return;
    this.clear();
    this.source = entries;
    this.people = entries.map((entry, index) => {
      const root = new Group();
      root.name = entry.id;
      root.visible = false;
      this.scene.add(root);
      const plate = new NpcPlate(entry, index, this.t);
      this.scene.add(plate.label);
      plate.setStill(!this.models);
      plate.setMark(this.marks.get(entry.id) ?? null);
      const person: Person = {
        index,
        entry,
        plate,
        root,
        figure: null,
        heading: entry.heading,
        at: { x: entry.x, z: entry.z },
        facing: null,
        talking: false,
        fullRate: true,
        kit: null,
      };
      this.byId.set(entry.id, person);
      return person;
    });
    this.chooseInS = 0;
  }

  /** The map's blocked cells: no anvil inside a wall. */
  setCollisionGrid(grid: CollisionGrid | null): void {
    this.blocked = blockedAt(grid);
    for (const person of this.people) this.dropKit(person);
  }

  setGate(gate: NpcGate | null): void {
    this.gate = gate;
  }

  setQuality(quality: RenderQuality): void {
    this.limits = npcLimits(quality);
    this.models = quality.models;
    this.kitShadows = this.limits.count > MEDIUM_PEOPLE;
    this.chooseInS = 0;
    for (const person of this.people) {
      person.figure?.setModels(quality.models);
      person.plate.setStill(!quality.models);
      if (!quality.models) this.dropKit(person);
    }
  }

  // --- NpcLayer --------------------------------------------------------------------------------

  *pickCandidates(): Iterable<PickCandidate> {
    for (const { index, at, root, figure } of this.people) {
      if (!figure) continue;
      yield {
        id: PICK_IDS.person.id(index),
        x: at.x,
        y: root.position.y,
        z: at.z,
        radius: PICK_RADIUS_M,
        height: figure.height,
      };
    }
  }

  positionOf(npcId: string): GroundPoint | null {
    const person = this.byId.get(npcId);
    return person ? { x: person.at.x, z: person.at.z } : null;
  }

  nearest(x: number, z: number, radius: number): string | null {
    let best: Person | null = null;
    let bestDistance = radius;
    for (const person of this.people) {
      const distance = Math.hypot(person.entry.x - x, person.entry.z - z);
      if (distance > bestDistance || (distance === bestDistance && best)) continue;
      best = person;
      bestDistance = distance;
    }
    return best?.entry.id ?? null;
  }

  face(npcId: string, target: GroundPoint | null): void {
    const person = this.byId.get(npcId);
    if (person) person.facing = target ? { x: target.x, z: target.z } : null;
  }

  gesture(npcId: string, gesture: PersonGesture): void {
    this.byId.get(npcId)?.figure?.gesture(gesture);
  }

  setTalking(npcId: string, on: boolean): void {
    const person = this.byId.get(npcId);
    if (!person) return;
    person.talking = on;
    person.figure?.setTalking(on);
  }

  setMarker(npcId: string, mark: NpcMark | 'none'): void {
    if (mark === 'none') this.marks.delete(npcId);
    else this.marks.set(npcId, mark);
    this.byId.get(npcId)?.plate.setMark(mark === 'none' ? null : mark);
  }

  setWalkingTo(npcId: string | null): void {
    if (npcId === this.walkingTo) return;
    if (this.walkingTo !== null) this.byId.get(this.walkingTo)?.plate.setWalking(false);
    this.walkingTo = npcId;
    if (npcId !== null) this.byId.get(npcId)?.plate.setWalking(true);
  }

  setHovered(npcId: string | null): void {
    if (npcId === this.hovered) return;
    if (this.hovered !== null) this.byId.get(this.hovered)?.plate.setHovered(false);
    this.hovered = npcId;
    if (npcId !== null) this.byId.get(npcId)?.plate.setHovered(true);
  }

  setPlatesHidden(hidden: boolean): void {
    this.platesHidden = hidden;
  }

  // --- world view --------------------------------------------------------------------------------

  /** M6.1: everybody of the zone. */
  ids(): string[] {
    return this.people.map(({ entry }) => entry.id);
  }

  /** Id of the person at a pick index, null = nobody. */
  idAt(index: number | null): string | null {
    return index === null ? null : (this.people[index]?.entry.id ?? null);
  }

  /** Pick id of a person, null for nobody. */
  pickIdOf(npcId: string | null): number | null {
    const person = npcId === null ? undefined : this.byId.get(npcId);
    return person ? PICK_IDS.person.id(person.index) : null;
  }

  /** The person whose drawn plate is under a client point (plates are over the canvas). */
  plateAt(clientX: number, clientY: number): string | null {
    for (const { plate, entry } of this.people) {
      if (plate.contains(clientX, clientY)) return entry.id;
    }
    return null;
  }

  /**
   * Every frame. `focus` = the camera target (who gets a figure), `self` = drawn position of the own
   * character (plates, prompt, looks), null before it is known; `cameraYaw` = direction from the
   * target to the camera.
   */
  update(
    dtS: number,
    nowMs: number,
    heightAt: (x: number, z: number) => number,
    focus: GroundPoint,
    self: GroundPoint | null,
    cameraYaw = DEFAULT_CAMERA_RIG.yaw,
  ): void {
    this.chooseInS -= dtS;
    const { chosenAt } = this;
    // After a jump at once: the veil waits only for people who already have a figure.
    const jumped = Math.hypot(focus.x - chosenAt.x, focus.z - chosenAt.z) > JUMP_M;
    if (this.chooseInS <= 0 || jumped) {
      chosenAt.x = focus.x;
      chosenAt.z = focus.z;
      this.chooseInS = CHOOSE_INTERVAL_S;
      this.chooseFigures(focus, nowMs);
    }
    this.updatePrompt(self);
    const turn = smoothingFactor(dtS, TURN_RATE);
    // Behind the loading screen everybody is put together at once.
    let builds = worldCovered() ? Number.POSITIVE_INFINITY : 1;
    for (const person of this.people) {
      const { entry, figure, plate, root } = person;
      const distance = self ? Math.hypot(entry.x - self.x, entry.z - self.z) : null;
      const named = distance !== null && nameplateVisible(distance);
      // M6.1: a quest mark is seen farther than the plate it stands on.
      const plateShown =
        !this.platesHidden &&
        distance !== null &&
        (named || (plate.marked && distance <= MARK_VIEW_M));
      plate.label.visible = plateShown;
      if (plateShown) plate.setDistance(distance, !named);
      if (!figure && !plateShown) continue;
      this.makeRoom(person, self, distance, dtS);
      const { at } = person;
      const y = heightAt(at.x, at.z);
      if (figure) {
        const wanted = this.headingOf(person, self, distance, cameraYaw);
        person.heading = lerpAngle(person.heading, wanted, turn);
        root.position.set(at.x, y, at.z);
        root.rotation.y = person.heading;
        this.updateKit(person, heightAt(entry.x, entry.z), heightAt);
        const mayBuild = figure.buildPending && builds > 0;
        if (mayBuild) builds -= 1;
        figure.update(dtS, nowMs, {
          full: person.fullRate || person.talking,
          lookYaw:
            self && distance !== null && distance <= LOOK_AT_M && distance > 0.1
              ? this.lookOf(person, self, cameraYaw)
              : null,
          mayBuild,
        });
        this.fadeIns.apply(person.index, root, null, nowMs);
      }
      if (plateShown) {
        const above = (figure?.height ?? 1.8) + PLATE_GAP_M;
        plate.ref.slide.bodyM = above;
        plate.label.position.set(at.x, y + above, at.z);
      }
    }
  }

  collectPlates(out: NameplateRef[]): void {
    for (const { plate } of this.people) if (plate.label.visible) out.push(plate.ref);
  }

  /** Animation rate and shadows of the near people (with the interval of the other figures). */
  assignLod(
    focus: GroundPoint,
    onScreen: (x: number, y: number, z: number) => boolean,
    shadows: boolean,
  ): void {
    const near = this.people
      .filter((person) => person.figure !== null)
      .map((person) => {
        const { x, z } = person.at;
        return {
          person,
          distance: Math.hypot(x - focus.x, z - focus.z),
          visible: onScreen(x, person.root.position.y + CHARACTER_CULL_CENTER_Y, z),
        };
      })
      .sort((a, b) => Number(b.visible) - Number(a.visible) || a.distance - b.distance);
    near.forEach(({ person, distance, visible }, rank) => {
      person.fullRate = visible && rank < FULL_RATE_PEOPLE && distance <= FULL_RATE_M;
      const cast = shadows && visible && rank < SHADOW_PEOPLE;
      person.figure?.setCastShadow(cast);
      // The tools stand on the ground: their shadow matters less than its price on `medium`.
      if (person.kit?.mesh) person.kit.mesh.castShadow = cast && this.kitShadows;
    });
  }

  /** People near a point whose body or workplace is not on the screen yet (loading screen, M4.15). */
  loadingNear(x: number, z: number, radius: number): number {
    if (this.chooseInS <= 0) return this.people.length;
    return this.people.filter(
      ({ entry, figure, kit }) =>
        figure !== null &&
        (!figure.bodyShown || (this.models && kit?.pending !== false)) &&
        Math.hypot(entry.x - x, entry.z - z) <= radius,
    ).length;
  }

  stats(): { figures: number; models: number; drawCalls: number } {
    const shown = this.people.flatMap(({ figure }) => (figure ? [figure] : []));
    return {
      figures: shown.length,
      models: shown.filter((figure) => figure.modelShown).length,
      drawCalls:
        shown.reduce((sum, figure) => sum + figure.drawCalls, 0) +
        this.people.filter(({ kit }) => kit?.mesh).length,
    };
  }

  /** The world is left: nobody talks, no plate stays on the page; the people stay for the next visit. */
  leave(): void {
    this.setWalkingTo(null);
    this.setHovered(null);
    this.setPlatesHidden(false);
    for (const person of this.people) {
      person.talking = false;
      person.facing = null;
      person.figure?.setTalking(false);
      person.plate.setPrompt(null);
      person.plate.hide();
    }
  }

  /** Removes everybody (another zone, page teardown). */
  clear(): void {
    this.setWalkingTo(null);
    this.setHovered(null);
    for (const person of this.people) {
      this.drop(person);
      person.plate.dispose();
      person.root.removeFromParent();
    }
    this.people = [];
    this.byId.clear();
    this.source = null;
  }

  private chooseFigures(focus: GroundPoint, nowMs: number): void {
    const wanted = new Set(
      chooseFigures(
        this.people.map(({ entry }) => Math.hypot(entry.x - focus.x, entry.z - focus.z)),
        (index) => this.people[index]?.figure !== null,
        this.limits,
      ),
    );
    for (const person of this.people) {
      if (!wanted.has(person.index)) this.drop(person);
      else if (!person.figure) {
        person.figure = new PersonFigure(resolvePersonLook(this.catalog, person.entry), {
          registry: this.registry,
          catalog: this.catalog,
          models: this.models,
          variation: variationOf(person.entry.id),
        });
        person.figure.setTalking(person.talking);
        person.root.add(person.figure.root);
        person.root.visible = true;
        person.root.scale.setScalar(1);
        if (!worldCovered()) this.fadeIns.begin(person.index, nowMs);
      }
    }
  }

  private drop(person: Person): void {
    person.figure?.dispose();
    person.figure = null;
    this.dropKit(person);
    person.root.visible = false;
    person.heading = person.entry.heading;
    Object.assign(person.at, { x: person.entry.x, z: person.entry.z });
    this.fadeIns.forget(person.index);
  }

  /** Sets the workplace up once the person is there; again when the ground under it changed. */
  private updateKit(
    person: Person,
    groundY: number,
    heightAt: (x: number, z: number) => number,
  ): void {
    if (!this.models) return;
    if (person.kit && Math.abs(person.kit.groundY - groundY) < 0.02) {
      person.kit.light ??= this.lightLantern(person, heightAt);
      person.kit.light?.follow?.();
      return;
    }
    this.dropKit(person);
    const { entry } = person;
    const kit: NonNullable<Person['kit']> = { mesh: null, pending: true, groundY, light: null };
    person.kit = kit;
    buildKit(entry.kit, entry, this.registry, heightAt, this.blocked, leftToCamera(entry)).then(
      (mesh) => {
        kit.pending = false;
        if (!mesh) return;
        if (person.kit !== kit) {
          disposeKit(mesh);
          return;
        }
        kit.mesh = mesh;
        this.scene.add(mesh);
      },
      () => {
        kit.pending = false;
      },
    );
  }

  /**
   * The night light of a person at the lantern in the hand or, without one, at a lantern on a post beside
   * it at chest height; none where a lamp of the street does it or where no post finds a free place. Null =
   * the figure that carries the lantern is not there yet.
   */
  private lightLantern(
    person: Person,
    heightAt: (x: number, z: number) => number,
  ): NonNullable<Person['kit']>['light'] {
    const { entry } = person;
    if (entry.idle === 'lantern') {
      // M6.3: the light works a little before the hand, not from the chest.
      const flame = () => {
        const hand = person.figure?.carriedLantern?.getWorldPosition(this.flame) ?? null;
        if (!hand) return null;
        const away = Math.atan2(hand.x - person.at.x, hand.z - person.at.z);
        hand.x += Math.sin(away) * CARRIED_OUT_M;
        hand.z += Math.cos(away) * CARRIED_OUT_M;
        return hand;
      };
      const at = flame();
      if (!at) return null;
      if (litByLamp(entry)) return dark;
      const light = registerCarriedLight(
        at.x,
        at.y - FLAME_M,
        at.z,
        LANTERN_LIGHT,
        LANTERN_CARRIED,
      );
      return {
        darken: light.remove,
        follow: () => {
          const now = flame();
          if (now) light.move(now.x, now.y - FLAME_M, now.z);
        },
      };
    }
    if (litByLamp(entry)) return dark;
    const side = leftToCamera(entry) ? -1 : 1;
    const pieces = this.standing(entry);
    const at = LANTERN_PLACES.map(({ x, z }) => piecePlace(entry, { x: x * side, z })).find(
      (place) =>
        !this.blocked(place.x, place.z) &&
        pieces.every((piece) => Math.hypot(piece.x - place.x, piece.z - place.z) >= LANTERN_ROOM_M),
    );
    if (!at) return dark;
    const y = heightAt(at.x, at.z) + LANTERN_POST_M;
    const darken = registerNightLight(at.x, y - FLAME_M, at.z, LANTERN_LIGHT, LANTERN_POST);
    const { object, materials } = buildLantern(true);
    object.position.set(at.x, y, at.z);
    // The arm of the post points at the person.
    object.rotation.y = Math.atan2(entry.x - at.x, entry.z - at.z) - Math.PI / 2;
    this.scene.add(object);
    return {
      darken: () => {
        darken();
        object.removeFromParent();
        for (const material of materials) material.dispose();
      },
    };
  }

  private dropKit(person: Person): void {
    if (person.kit?.mesh) disposeKit(person.kit.mesh);
    person.kit?.light?.darken();
    person.kit = null;
  }

  /**
   * Where the body turns: to the one it talks to, to the point of `face`, a bit towards the player who
   * comes near (the head does the rest), else home. The camera keeps seeing the chest (`stageHeading`).
   */
  private headingOf(
    { entry, at, talking, facing, heading }: Person,
    self: GroundPoint | null,
    distance: number | null,
    cameraYaw: number,
  ): number {
    const to = (point: GroundPoint) => Math.atan2(point.x - at.x, point.z - at.z);
    if (talking && self) return stageHeading(to(self), cameraYaw, heading);
    if (facing) return to(facing);
    if (
      !self ||
      distance === null ||
      distance > LOOK_AT_M ||
      Math.hypot(self.x - at.x, self.z - at.z) < 0.1
    ) {
      return entry.heading;
    }
    const turn = angleDelta(entry.heading, to(self));
    const greeting = entry.heading + Math.max(-GREET_TURN, Math.min(GREET_TURN, turn));
    return stageHeading(greeting, cameraYaw, heading, entry.heading);
  }

  /** Where the head turns, off the chest: to the player, but the camera keeps at least the profile. */
  private lookOf({ at, heading }: Person, self: GroundPoint, cameraYaw: number): number {
    const look = angleDelta(heading, Math.atan2(self.x - at.x, self.z - at.z));
    const chest = angleDelta(cameraYaw, heading);
    return Math.max(-FACE_TURN - chest, Math.min(FACE_TURN - chest, look));
  }

  /** M6.3: nobody stands inside the own character (`npc-space.ts`). */
  private makeRoom(
    { entry, at, talking, kit }: Person,
    self: GroundPoint | null,
    distance: number | null,
    dtS: number,
  ): void {
    const room = talking ? TALK_ROOM_M : PASSING_ROOM_M;
    let wanted: GroundPoint = entry;
    if (self && distance !== null && distance < room) {
      const pieces = kit?.mesh && entry.kit !== 'none' ? this.standing(entry) : [];
      wanted = roomBeside(
        entry,
        entry.heading,
        self,
        room,
        (x, z) =>
          this.blocked(x, z) ||
          pieces.some((piece) => Math.hypot(piece.x - x, piece.z - z) < KIT_ROOM_M),
      );
    } else if (at.x === entry.x && at.z === entry.z) return;
    const step = smoothingFactor(dtS, STEP_RATE);
    at.x += (wanted.x - at.x) * step;
    at.z += (wanted.z - at.z) * step;
    if (wanted === entry && Math.hypot(at.x - entry.x, at.z - entry.z) < 0.01) {
      Object.assign(at, { x: entry.x, z: entry.z });
    }
  }

  /** World places of what stands around a person. */
  private standing(entry: NpcGuideEntry): GroundPoint[] {
    if (entry.kit === 'none') return [];
    return freePieces(kitPieces(entry.kit, leftToCamera(entry)), entry, this.blocked)
      .filter((piece) => piece.y === undefined)
      .map((piece) => piecePlace(entry, piece));
  }

  private updatePrompt(self: GroundPoint | null): void {
    const key =
      self && !this.platesHidden && this.gate?.enabled() ? this.gate.promptKey(self) : null;
    const chosen = key === null || !self ? null : this.nearest(self.x, self.z, this.promptRangeM);
    for (const { entry, plate } of this.people) {
      plate.setPrompt(entry.id === chosen && entry.id !== this.walkingTo ? key : null);
    }
  }
}
