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
 *
 * M6.5 (ADR 0085, docs/modules/walkers.md): somebody who walks has its home where `WalkerSource` says, everything here asks
 * `Person.home`, never the guide. Its companion comes and goes with it and is not counted.
 */
import type { NpcGuideEntry } from '@ronnage/content-schema';
import type { CollisionGrid } from '@ronnage/shared';
import { Group, MathUtils, Vector3, type Mesh, type Scene } from 'three';
import type { Translate } from '../i18n/translator';
import type { GroundPoint, NpcLayer, NpcMark, PlateSign } from '../npc/contracts';
import { isHere, presenceVersion } from '../npc/presence';
import type { WalkerSource } from '../npc/walkers';
import { nameplateVisible, type PickCandidate } from '../util/targeting';
import type { AssetRegistry } from './assets/asset-registry';
import { sharedAssetRegistry } from './assets/asset-registry';
import { renderCatalog, type RenderCatalog } from './assets/catalog';
import { registerCarriedLight, registerNightLight } from './atmosphere';
import { roomAt } from './atmosphere/indoors';
import { nightLightLevel, nightLightSources, type CarriedLight } from './atmosphere/night-lights';
import { DEFAULT_CAMERA_RIG } from './camera-rig';
import { FadeIns } from './fade-in';
import { CHARACTER_CULL_CENTER_Y } from './figures/culling';
import { buildLantern, LANTERN_LIGHT, LANTERN_POST_M } from './figures/lantern';
import { resolvePersonLook, variationOf } from './figures/npc-look';
import { PersonFigure, type PersonGesture } from './figures/npc-figure';
import type { NameplateRef } from './nameplate-declutter';
import { MARK_VIEW_M } from './quest-marks';
import { blockedAt, buildKit, disposeKit, freePieces, kitPieces, piecePlace } from './npc-kits';
import {
  PASSING_ROOM_M,
  ROUND_M,
  roomBeside,
  roundTheWay,
  TALK_ROOM_M,
  type InTheWay,
} from './npc-space';
import { NpcPlate } from './npc-plates';
import type { RenderQuality } from './render-quality';
import { angleDelta, lerpAngle, smoothingFactor } from './smoothing';
import { ASIDE_MPS, WalkCompanion } from './walk-companion';
import { worldCovered } from './world-cover';
import { PICK_IDS } from './pick-ids';

/** Figures on `medium`; M6.5: 10 (was 8), measured in the fullest places of Kotvín and Lipovec. */
const MEDIUM_PEOPLE = 10;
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
/** So much higher or lower (m) is another place: nobody up there talks to him. */
const OTHER_STOREY_M = 20;
const PICK_RADIUS_M = 0.5;
/**
 * Light at full night of a carried lantern and of one on a post: enough to know the face, never so much that
 * skin and clothes burn out to white.
 */
const LANTERN_CARRIED = 2.2;
const LANTERN_POST = 1.8;
/** The carried light works from this far before the hand (m), not from the chest; nearer when the whole body moves. */
const CARRIED_OUT_M = 0.7;
const CARRIED_WALKING_M = 0.35;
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
/** Whoever is on the road takes a lantern along while the night lights are at least this bright, and puts it away below. */
const LANTERN_FROM = 0.5;
/** Two who walk and meet in a gate: each leaves the other this much (m), and looks out for whoever is nearer than this. */
const MEETING_ROOM_M = 0.4;
const MEETING_M = 8;
/** A place farther than this from the one before (m) is another place, nobody walked there. */
const ELSEWHERE_M = 5;

export interface NpcLimits {
  /** At most this many figures at once. */
  readonly count: number;
  /** Nobody farther than this from the camera target gets one (m). */
  readonly distanceM: number;
}

/** Figures per graphics preset: low 6 / 40 m, medium 10 / 60 m, high 12 / 80 m. Pure. */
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

/** A street lamp, a forge or a lit front near the person (`registerNightLight`); lanterns of people are weaker. A room has lamps of its own (H1). */
export function litByLamp({ x, z }: GroundPoint): boolean {
  if (roomAt(x, z) !== null) return true;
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
  /** Without a place: that is `home`. */
  readonly entry: Omit<NpcGuideEntry, 'x' | 'z' | 'heading'>;
  readonly plate: NpcPlate;
  readonly root: Group;
  figure: PersonFigure | null;
  /** The place of the guide, or where its walk has brought it (M6.5). */
  readonly home: { x: number; z: number; heading: number };
  /** It takes steps now (M6.5). */
  moving: boolean;
  /** It is between two stops, maybe held. */
  onRoad: boolean;
  companion: WalkCompanion | null;
  /** The lantern in the hand of somebody who walks by night. */
  carried: CarriedLight | null;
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
  /** Every row of the guide; the index is the pick id. */
  private rows: Person[] = [];
  /** Those of them who are there for the own character (P4), usually all. */
  private people: Person[] = [];
  private presence = presenceVersion();
  private source: readonly NpcGuideEntry[] | null = null;
  private readonly byId = new Map<string, Person>();
  /** M6.1: quest marks, also of people that are not there yet. */
  private readonly marks = new Map<string, NpcMark>();
  /** R3: whoever has a button to teach that can be afforded now. */
  private readonly teaching = new Set<string>();
  private readonly fadeIns = new FadeIns();
  private readonly registry: AssetRegistry;
  private readonly catalog: RenderCatalog | null;
  readonly promptRangeM: number;
  private limits: NpcLimits;
  private models: boolean;
  private kitShadows: boolean;
  private gate: NpcGate | null = null;
  private walkers: WalkerSource | null = null;
  private walkingTo: string | null = null;
  private hovered: string | null = null;
  private platesHidden = false;
  /** Of the last frame. */
  private nowMs = 0;
  private chooseInS = 0;
  private readonly chosenAt = { x: Infinity, z: Infinity };
  private blocked: (x: number, z: number) => boolean = blockedAt(null);
  private readonly flame = new Vector3();
  /** The lantern of the last `flameOf`: its glow is seen here. */
  private readonly glass = new Vector3();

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
    this.rows = entries.map((entry, index) => {
      const root = new Group();
      root.name = entry.id;
      root.visible = false;
      this.scene.add(root);
      const plate = new NpcPlate(entry, index, this.t);
      this.scene.add(plate.label);
      plate.setStill(!this.models);
      const person: Person = {
        index,
        entry,
        plate,
        root,
        figure: null,
        home: { x: entry.x, z: entry.z, heading: entry.heading },
        moving: false,
        onRoad: false,
        companion: null,
        carried: null,
        heading: entry.heading,
        at: { x: entry.x, z: entry.z },
        facing: null,
        talking: false,
        fullRate: true,
        kit: null,
      };
      return person;
    });
    this.look();
  }

  /** P4: who is there now. Nobody listens for a finished quest: whoever asks about people looks first whether something changed. */
  private sync(): void {
    if (this.presence !== presenceVersion()) this.look();
  }

  private look(): void {
    this.presence = presenceVersion();
    this.people = this.rows.filter(({ entry }) => isHere(entry));
    this.byId.clear();
    for (const person of this.people) this.byId.set(person.entry.id, person);
    for (const person of this.rows) {
      const { entry, plate } = person;
      const here = this.byId.get(entry.id) === person;
      plate.setMark(here ? this.signOf(entry.id) : null);
      if (here) continue;
      this.drop(person);
      person.talking = false;
      plate.setPrompt(null);
      plate.setWalking(false);
      plate.setHovered(false);
      plate.hide();
    }
    this.chooseInS = 0;
  }

  /** The map's blocked cells: no anvil inside a wall. */
  setCollisionGrid(grid: CollisionGrid | null): void {
    this.blocked = blockedAt(grid);
    for (const person of this.rows) this.dropKit(person);
  }

  setGate(gate: NpcGate | null): void {
    this.gate = gate;
  }

  /** M6.5: where the people who walk are, null = they stay where they are. */
  setWalkers(source: WalkerSource | null): void {
    this.walkers = source;
    this.chooseInS = 0;
  }

  setQuality(quality: RenderQuality): void {
    this.limits = npcLimits(quality);
    this.models = quality.models;
    this.kitShadows = this.limits.count > MEDIUM_PEOPLE;
    this.chooseInS = 0;
    for (const person of this.rows) {
      person.figure?.setModels(quality.models);
      person.companion?.setModels(quality.models);
      person.plate.setStill(!quality.models);
      if (!quality.models) this.dropKit(person);
    }
  }

  // --- NpcLayer --------------------------------------------------------------------------------

  *pickCandidates(): Iterable<PickCandidate> {
    this.sync();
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
    this.sync();
    const person = this.byId.get(npcId);
    return person ? { x: person.at.x, z: person.at.z } : null;
  }

  nearest(x: number, z: number, radius: number): string | null {
    this.sync();
    let best: Person | null = null;
    let bestDistance = radius;
    for (const person of this.people) {
      const distance = Math.hypot(person.home.x - x, person.home.z - z);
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
    this.byId.get(npcId)?.plate.setMark(this.signOf(npcId));
  }

  setTeaches(npcId: string, on: boolean): void {
    if (on) this.teaching.add(npcId);
    else this.teaching.delete(npcId);
    this.byId.get(npcId)?.plate.setMark(this.signOf(npcId));
  }

  /** A quest speaks first. */
  private signOf(npcId: string): PlateSign | null {
    return this.marks.get(npcId) ?? (this.teaching.has(npcId) ? 'lesson' : null);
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

  say(npcId: string, text: string, showS: number): void {
    this.byId.get(npcId)?.plate.say(text, showS, this.nowMs);
  }

  maySay(npcId: string): boolean {
    return npcId !== this.walkingTo && this.byId.get(npcId)?.plate.readable === true;
  }

  // --- world view --------------------------------------------------------------------------------

  /** M6.1: everybody of the zone who is there. */
  ids(): string[] {
    this.sync();
    return this.people.map(({ entry }) => entry.id);
  }

  /** Id of the person at a pick index, null = nobody. */
  idAt(index: number | null): string | null {
    this.sync();
    const person = index === null ? undefined : this.rows[index];
    return person && this.people.includes(person) ? person.entry.id : null;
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
    this.nowMs = nowMs;
    this.sync();
    for (const person of this.people) if (person.entry.walk) this.follow(person, nowMs);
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
      const { figure, plate, root, home, companion } = person;
      const distance = self ? Math.hypot(home.x - self.x, home.z - self.z) : null;
      const named = distance !== null && nameplateVisible(distance);
      // M6.1: a quest mark is seen farther than the plate it stands on.
      const plateShown =
        !this.platesHidden &&
        distance !== null &&
        !this.isOtherStorey(person, self, heightAt) &&
        (named || (plate.marked && distance <= MARK_VIEW_M));
      plate.label.visible = plateShown;
      if (plateShown) plate.setDistance(distance, !named);
      if (plateShown && named) plate.update(nowMs);
      else plate.hush();
      if (!figure && !plateShown) continue;
      this.makeRoom(person, self, distance, dtS);
      const { at } = person;
      const y = heightAt(at.x, at.z);
      if (figure) {
        const wanted = this.headingOf(person, self, distance, cameraYaw);
        person.heading = lerpAngle(person.heading, wanted, turn);
        // The root still stands where the last frame drew it.
        const walkedM =
          (at.x - root.position.x) * Math.sin(person.heading) +
          (at.z - root.position.z) * Math.cos(person.heading);
        root.position.set(at.x, y, at.z);
        root.rotation.y = person.heading;
        if (person.entry.walk) this.carryLight(person);
        else this.updateKit(person, heightAt(home.x, home.z), heightAt);
        const mayBuild = figure.buildPending && builds > 0;
        if (mayBuild) builds -= 1;
        const full = person.fullRate || person.talking;
        figure.update(dtS, nowMs, {
          full,
          walking: person.moving,
          walkedM,
          lookYaw:
            self && distance !== null && distance <= LOOK_AT_M && distance > 0.1
              ? this.lookOf(person, self, cameraYaw)
              : null,
          mayBuild,
        });
        this.fadeIns.apply(person.index, root, null, nowMs);
        const behind = companion && this.walkers?.companionOf(person.entry.id);
        if (companion && behind) {
          const mayJoin = companion.buildPending && builds > 0;
          if (mayJoin) builds -= 1;
          companion.update(behind, {
            ...{ dtS, nowMs, heightAt, full, mayBuild: mayJoin },
            ...{ self, blocked: this.blocked },
          });
        }
      }
      if (plateShown) {
        const above = (figure?.height ?? 1.8) + PLATE_GAP_M;
        plate.ref.slide.bodyM = above;
        plate.label.position.set(at.x, y + above, at.z);
      }
    }
  }

  /** R2.4: he stands far below or above (Ignác under the top of Černá Hláska): his mark would shine through the rock. */
  private isOtherStorey(
    { home }: Person,
    self: GroundPoint | null,
    heightAt: (x: number, z: number) => number,
  ): boolean {
    return (
      self !== null &&
      Math.hypot(home.x - self.x, home.z - self.z) <= MARK_VIEW_M &&
      Math.abs(heightAt(home.x, home.z) - heightAt(self.x, self.z)) > OTHER_STOREY_M
    );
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
      person.companion?.setCastShadow(cast);
      // The tools stand on the ground: their shadow matters less than its price on `medium`.
      if (person.kit?.mesh) person.kit.mesh.castShadow = cast && this.kitShadows;
    });
  }

  /** People near a point whose body or workplace is not on the screen yet (loading screen, M4.15). */
  loadingNear(x: number, z: number, radius: number): number {
    if (this.chooseInS <= 0) return this.people.length;
    return this.people.filter(
      ({ entry, home, figure, kit, companion }) =>
        figure !== null &&
        (!figure.bodyShown ||
          companion?.bodyShown === false ||
          (this.models && !entry.walk && kit?.pending !== false)) &&
        Math.hypot(home.x - x, home.z - z) <= radius,
    ).length;
  }

  stats(): { figures: number; models: number; drawCalls: number } {
    const shown = this.people.flatMap(({ figure, companion }) =>
      [figure, companion].filter((one) => one !== null),
    );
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
    for (const person of this.rows) {
      this.drop(person);
      person.plate.dispose();
      person.root.removeFromParent();
    }
    this.rows = [];
    this.people = [];
    this.byId.clear();
    this.source = null;
  }

  private chooseFigures(focus: GroundPoint, nowMs: number): void {
    const wanted = new Set(
      chooseFigures(
        this.people.map(({ home }) => Math.hypot(home.x - focus.x, home.z - focus.z)),
        (index) => this.people[index]?.figure !== null,
        this.limits,
      ),
    );
    this.people.forEach((person, place) => {
      if (!wanted.has(place)) this.drop(person);
      else if (!person.figure) {
        person.figure = new PersonFigure(resolvePersonLook(this.catalog, person.entry), {
          registry: this.registry,
          catalog: this.catalog,
          models: this.models,
          variation: variationOf(person.entry.id),
          walks: person.entry.walk !== undefined,
        });
        person.figure.setTalking(person.talking);
        const companion = person.entry.walk?.companion;
        if (companion) {
          person.companion = new WalkCompanion(companion, {
            npcId: person.entry.id,
            registry: this.registry,
            catalog: this.catalog,
            models: this.models,
          });
          this.scene.add(person.companion.root);
        }
        person.root.add(person.figure.root);
        person.root.visible = true;
        person.root.scale.setScalar(1);
        if (!worldCovered()) this.fadeIns.begin(person.index, nowMs);
      }
    });
  }

  private drop(person: Person): void {
    const { home } = person;
    person.figure?.dispose();
    person.figure = null;
    person.companion?.dispose();
    person.companion = null;
    person.carried?.remove();
    person.carried = null;
    this.dropKit(person);
    person.root.visible = false;
    person.heading = home.heading;
    Object.assign(person.at, { x: home.x, z: home.z });
    this.fadeIns.forget(person.index);
  }

  /** M6.5: the home of somebody who walks moves, and whoever is drawn there with it. */
  private follow(person: Person, nowMs: number): void {
    const place = this.walkers?.placeOf(person.entry.id);
    if (!place) {
      person.moving = false;
      return;
    }
    const { home, at } = person;
    const dx = place.x - home.x;
    const dz = place.z - home.z;
    Object.assign(home, { x: place.x, z: place.z, heading: place.heading });
    at.x += dx;
    at.z += dz;
    person.moving = place.moving;
    person.onRoad = place.to !== null;
    if (Math.hypot(dx, dz) <= ELSEWHERE_M) return;
    Object.assign(at, { x: place.x, z: place.z });
    person.heading = place.heading;
    if (person.figure && !worldCovered()) this.fadeIns.begin(person.index, nowMs);
  }

  /** M6.5: on the road a lantern hangs from the hand as soon as it gets dark; at a stop there is a lamp or a fire. */
  private carryLight(person: Person): void {
    const { figure, entry } = person;
    if (!figure) return;
    const lit = entry.idle === 'lantern' || (person.onRoad && nightLightLevel() >= LANTERN_FROM);
    figure.setLantern(lit);
    // Under a lamp of the street the glass still burns, but two lights would burn the face out to white.
    const flame = litByLamp(person.home) ? null : this.flameOf(person);
    if (!flame) {
      person.carried?.remove();
      person.carried = null;
    } else if (person.carried) person.carried.move(flame.x, flame.y - FLAME_M, flame.z, this.glass);
    else {
      const { x, y, z } = flame;
      person.carried = registerCarriedLight(
        ...([x, y - FLAME_M, z] as const),
        ...([LANTERN_LIGHT, LANTERN_CARRIED, this.glass] as const),
      );
    }
  }

  /** M6.3: the light of the lantern in the hand works a little before it, not from the chest; null = there is none. */
  private flameOf({ figure, at, moving, heading }: Person): Vector3 | null {
    const hand = figure?.carriedLantern?.getWorldPosition(this.flame) ?? null;
    if (!hand) return null;
    this.glass.copy(hand);
    // The hand of somebody who walks swings to and fro: the light stays before them.
    const away = moving ? heading : Math.atan2(hand.x - at.x, hand.z - at.z);
    const out = moving ? CARRIED_WALKING_M : CARRIED_OUT_M;
    hand.x += Math.sin(away) * out;
    hand.z += Math.cos(away) * out;
    return hand;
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
    const { entry, home } = person;
    const kit: NonNullable<Person['kit']> = { mesh: null, pending: true, groundY, light: null };
    person.kit = kit;
    buildKit(entry.kit, home, this.registry, heightAt, this.blocked, leftToCamera(home)).then(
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
    const { home } = person;
    if (person.entry.idle === 'lantern') {
      const at = this.flameOf(person);
      if (!at) return null;
      if (litByLamp(home)) return dark;
      const light = registerCarriedLight(
        at.x,
        at.y - FLAME_M,
        at.z,
        LANTERN_LIGHT,
        LANTERN_CARRIED,
        this.glass,
      );
      return {
        darken: light.remove,
        follow: () => {
          const now = this.flameOf(person);
          if (now) light.move(now.x, now.y - FLAME_M, now.z, this.glass);
        },
      };
    }
    if (litByLamp(home)) return dark;
    const side = leftToCamera(home) ? -1 : 1;
    const pieces = this.standing(person);
    const at = LANTERN_PLACES.map(({ x, z }) => piecePlace(home, { x: x * side, z })).find(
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
    object.rotation.y = Math.atan2(home.x - at.x, home.z - at.z) - Math.PI / 2;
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
    { home, moving, at, talking, facing, heading }: Person,
    self: GroundPoint | null,
    distance: number | null,
    cameraYaw: number,
  ): number {
    // Whoever walks looks where it goes; only the head greets.
    if (moving) return home.heading;
    const to = (point: GroundPoint) => Math.atan2(point.x - at.x, point.z - at.z);
    if (talking && self) return stageHeading(to(self), cameraYaw, heading);
    if (facing) return to(facing);
    if (
      !self ||
      distance === null ||
      distance > LOOK_AT_M ||
      Math.hypot(self.x - at.x, self.z - at.z) < 0.1
    ) {
      return home.heading;
    }
    const turn = angleDelta(home.heading, to(self));
    const greeting = home.heading + Math.max(-GREET_TURN, Math.min(GREET_TURN, turn));
    return stageHeading(greeting, cameraYaw, heading, home.heading);
  }

  /** Where the head turns, off the chest: to the player, but the camera keeps at least the profile. */
  private lookOf({ at, heading }: Person, self: GroundPoint, cameraYaw: number): number {
    const look = angleDelta(heading, Math.atan2(self.x - at.x, self.z - at.z));
    const chest = angleDelta(cameraYaw, heading);
    return Math.max(-FACE_TURN - chest, Math.min(FACE_TURN - chest, look));
  }

  /** The others who walk and whoever follows them, near `person`: two of them may use the same gate, and one may be late. */
  private othersOnTheRoad(person: Person): InTheWay[] {
    const { home } = person;
    return this.people.flatMap((other) => {
      if (other === person || !other.entry.walk || !other.figure) return [];
      if (Math.hypot(other.home.x - home.x, other.home.z - home.z) > MEETING_M) return [];
      const beast = other.companion?.inTheWay();
      const { x, z } = other.home;
      return [
        { x, z, room: other.moving ? MEETING_ROOM_M : PASSING_ROOM_M },
        ...(beast ? [{ ...beast, roundM: ROUND_M }] : []),
      ];
    });
  }

  /** M6.3: nobody stands inside the own character (`npc-space.ts`). M6.5: whoever walks goes round it and its companion. */
  private makeRoom(
    person: Person,
    self: GroundPoint | null,
    distance: number | null,
    dtS: number,
  ): void {
    const { home, at, talking, moving, kit, companion } = person;
    if (moving) {
      const beast = companion?.inTheWay();
      const { x, z } = roundTheWay(
        home,
        home.heading,
        [
          ...(self ? [{ x: self.x, z: self.z, room: PASSING_ROOM_M }] : []),
          ...(beast ? [beast] : []),
          ...this.othersOnTheRoad(person),
        ],
        this.blocked,
      );
      const toX = home.x + x - at.x;
      const toZ = home.z + z - at.z;
      const metres = Math.hypot(toX, toZ);
      const share = metres > 0 ? Math.min(1, (ASIDE_MPS * dtS) / metres) : 0;
      at.x += toX * share;
      at.z += toZ * share;
      return;
    }
    const room = talking ? TALK_ROOM_M : PASSING_ROOM_M;
    let wanted: GroundPoint = home;
    if (self && distance !== null && distance < room) {
      const pieces = kit?.mesh ? this.standing(person) : [];
      wanted = roomBeside(
        home,
        home.heading,
        self,
        room,
        (x, z) =>
          this.blocked(x, z) ||
          pieces.some((piece) => Math.hypot(piece.x - x, piece.z - z) < KIT_ROOM_M),
      );
    } else if (at.x === home.x && at.z === home.z) return;
    const step = smoothingFactor(dtS, STEP_RATE);
    at.x += (wanted.x - at.x) * step;
    at.z += (wanted.z - at.z) * step;
    if (wanted === home && Math.hypot(at.x - home.x, at.z - home.z) < 0.01) {
      Object.assign(at, { x: home.x, z: home.z });
    }
  }

  /** World places of what stands around a person. */
  private standing({ entry, home }: Person): GroundPoint[] {
    if (entry.kit === 'none') return [];
    return freePieces(kitPieces(entry.kit, leftToCamera(home)), home, this.blocked)
      .filter((piece) => piece.y === undefined)
      .map((piece) => piecePlace(home, piece));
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
