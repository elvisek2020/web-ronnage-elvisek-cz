/**
 * Player figures with CSS nameplates. One figure per `state.players` entry (only players in the
 * area of interest are in the state); the own character gets a ground ring. Other players are
 * drawn from an interpolation buffer (~120 ms in the past); the own character's pose comes from
 * `SelfMotion`. Figures turn smoothly.
 *
 * M4.3: each figure is a `CharacterFigure` – the rigged GLB model assembled from the player's
 * appearance (`PlayerSnapshot.appearance`, decoded and resolved against the render catalog), with
 * idle/walk/run/attack or cast/hit/death clips; the procedural figure tinted with the appearance
 * colours shows while the model loads, on load errors and on the `low` preset.
 * M6.5: `PlayerSnapshot.worn` names the clothes; undefined = nobody said, the outfit of the class.
 * M4.8: `PlayerSnapshot.sitting` drives the seated pose of the figure (`CharacterFigure.setSitting`).
 * M4.9 (docs/milestones/M4.9.md §5.2): a seated player's nameplate shows a status line above the
 * name ("Odpočíváš" on the own character, "Odpočívá" on others, `sittingLabelKey`); the nameplate
 * follows the lowered head of the seated pose (`CharacterFigure.height`).
 */
import { MeshBasicMaterial, Mesh, RingGeometry, Group, type Scene, type Vector3 } from 'three';
import type { ItemCatalog } from '@ronnage/content-schema';
import type { Translate } from '../i18n/translator';
import { bakedItemCatalog } from '../inventory/item-catalog';
import type { PlayerSnapshot } from '../net';
import type { PickCandidate } from '../util/targeting';
import { sharedAssetRegistry, type AssetRegistry } from './assets/asset-registry';
import { renderCatalog, type RenderCatalog } from './assets/catalog';
import { equippedGearOf, resolveLook } from './figures/appearance-render';
import { CharacterFigure } from './figures/character-figure';
import { piecesOfWorn, withoutHead } from './figures/wardrobe/pieces';
import { BuckleGlow, GlowingBuckles } from './buckle-glow';
import { InterpolationBuffer, type Pose } from './interpolation';
import { WorldLabel } from './label-layer';
import type { NameplateRef, OwnedNameplateRef } from './nameplate-declutter';
import { FadeIns } from './fade-in';
import { raisedAt } from './ground-marks/raised';
import { softRing } from './soft-ring';
import { createRidePlank, PLANK_M, rockOf } from './tide/ride-plank';
import { floatAt, markOrderAt } from './tide/surface';
import { lerpAngle, smoothingFactor } from './smoothing';
import { botSign } from '../ui/bot-sign';
import type { GroundSlope } from './figures/sit-pose';
import { sittingLabelKey } from '../ui/rest-model';
import '../ui/styles/rest.css';

/** Gap between the head top and the nameplate (m). */
const NAMEPLATE_GAP = 0.3;
/** M4.14: what the nameplate leaves free when the camera looks straight down (m): the own ring. */
const PLATE_CLEAR_RADIUS_M = 1;
/** Picking radius of a player figure (m). */
const PICK_RADIUS = 0.5;
/** M4.19: a click beside a bot goes to the ground: a crowd of them must not get in the way. */
const BOT_PICK_REACH_M = 0.7;
/** Picking volume reaches this far above the head top (m). */
const PICK_HEAD_MARGIN = 0.03;

/** Height of ground decals (selection ring) above the sampled terrain height. */
const GROUND_DECAL_Y = 0.12;
/** Draw order of the ring under the own character on dry land. */
const RING_ORDER = 1;
/** How quickly a figure turns towards its heading (1/s). */
const TURN_RATE = 14;

/** M6: the own ring while a conversation is on screen (the two people matter, not the mark). */
const RING_OPACITY = 0.85;
const RING_QUIET_OPACITY = 0.28;

/** Outer edge of the ring under the own character (m). */
export const SELF_RING_M = 0.92;
const SELF_RING_INNER_M = 0.62;
const ringGeometry = new RingGeometry(SELF_RING_INNER_M, SELF_RING_M, 48);
const ringMaterial = softRing(
  new MeshBasicMaterial({
    color: 0xf4dc8a,
    transparent: true,
    opacity: RING_OPACITY,
    depthWrite: false,
    // Stays visible on bumpy ground (cosmetic heights vary within the ring's radius).
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  }),
  { inner: SELF_RING_INNER_M, outer: SELF_RING_M, line: 0.82 },
);

/** The ref of a figure: whoever goes along is never one of a crowd (D1). */
type PlateRef = Omit<OwnedNameplateRef, 'crowd'> & { crowd?: 'player' | 'bot' };

interface Figure {
  root: Group;
  character: CharacterFigure;
  label: WorldLabel;
  nameplate: HTMLElement;
  nameText: HTMLElement;
  levelText: HTMLElement;
  /** M4.9: status line above the name (seated label), empty and hidden otherwise. */
  statusText: HTMLElement;
  /** i18n key currently shown in `statusText` (null = none). */
  statusKey: string | null;
  /** Layout ref of the nameplate (declutter); `sizeKey` bumps on every content change. */
  plate: PlateRef;
  ring: Mesh;
  buffer: InterpolationBuffer;
  last: PlayerSnapshot;
  /** Displayed ground position and heading (before height). */
  x: number;
  z: number;
  heading: number;
  y: number;
  /** Animate the GLB mixer every frame (level of detail, set by the world view). */
  fullRate: boolean;
  /** P1: the plank under a character a current carries (`PlayerSnapshot.ride`). */
  plank: Group | null;
  /** V3: its buckles that glow, null = none does. */
  buckles: GlowingBuckles | null;
}

export interface PlayerFiguresOptions {
  /** Defaults to the shared registry / the baked catalog. */
  readonly registry?: AssetRegistry;
  readonly catalog?: RenderCatalog | null;
  /** `RenderQuality.models` at creation. */
  readonly models?: boolean;
  /** M5: item catalog (equipped weapon models); defaults to the baked one. */
  readonly itemCatalog?: ItemCatalog | null;
}

/** One figure's level-of-detail candidate (distance to the camera target). */
export interface LodCandidate {
  readonly distanceSq: number;
  /** Ground position of the figure (the world view tests it against the camera frustum). */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Off screen (set by the world view before the assignment): animate at the reduced rate. */
  visible?: boolean;
  setFullRate(full: boolean): void;
  setCastShadow(cast: boolean): void;
}

/** The seat of a seated figure reaches this far (m). */
const SEAT_REACH_M = 0.35;

/** The ground under somebody seated, as the figure sees it (it faces +Z of its model). Pure. */
export function slopeUnder(
  { x, z, heading }: { readonly x: number; readonly z: number; readonly heading: number },
  heightAt: (x: number, z: number) => number,
): GroundSlope {
  const [sin, cos] = [Math.sin(heading) * SEAT_REACH_M, Math.cos(heading) * SEAT_REACH_M];
  const rise = (dx: number, dz: number) =>
    (heightAt(x + dx, z + dz) - heightAt(x - dx, z - dz)) / (2 * SEAT_REACH_M);
  return { left: rise(cos, -sin), ahead: rise(sin, cos) };
}

export class PlayerFigures {
  private readonly figures = new Map<number, Figure>();
  /** M6.2: figures entering the AOI emerge instead of popping in. */
  private readonly fadeIns = new FadeIns();
  private selfId: number | null = null;
  private quiet = false;
  private ownPlateHidden = false;
  private ownHeadHidden = false;
  /** D1: the friends of the bond in sight, colour of the seat by entity. */
  private friends: ReadonlyMap<number, string> = new Map();
  private readonly registry: AssetRegistry;
  private readonly catalog: RenderCatalog | null;
  private readonly itemCatalog: ItemCatalog | null;
  private models: boolean;
  /** V3: the glowing buckles of everybody, one draw call; null until somebody has one. */
  private glow: BuckleGlow | null = null;

  /** `colorOf` maps a class id to a `#rrggbb` colour; `t` formats the level on nameplates. */
  constructor(
    private readonly scene: Scene,
    private readonly colorOf: (classId: string) => string,
    private readonly t: Translate,
    options: PlayerFiguresOptions = {},
  ) {
    this.catalog = options.catalog === undefined ? renderCatalog() : options.catalog;
    this.itemCatalog = options.itemCatalog === undefined ? bakedItemCatalog() : options.itemCatalog;
    this.registry = options.registry ?? sharedAssetRegistry();
    this.models = options.models ?? true;
  }

  get count(): number {
    return this.figures.size;
  }

  /** M6.5: figures without a body on screen yet (their models load); the photo mode waits for them. */
  get waiting(): number {
    let count = 0;
    for (const figure of this.figures.values()) if (!figure.character.bodyShown) count += 1;
    return count;
  }

  /** Latest server snapshot of a figure, if it is in view. */
  snapshot(id: number): PlayerSnapshot | null {
    return this.figures.get(id)?.last ?? null;
  }

  /** Adds a figure or records a new server state (stamped with the receipt time `nowMs`). */
  upsert(player: PlayerSnapshot, nowMs: number): void {
    let figure = this.figures.get(player.id);
    if (!figure) {
      figure = this.add(player);
      this.fadeIns.begin(player.id, nowMs); // M6.2 fade-in
    }
    const previous = figure.last;
    figure.last = { ...player };
    figure.buffer.push({
      tMs: nowMs,
      x: player.x,
      z: player.z,
      heading: player.heading,
      moving: player.moving,
    });
    if (figure.nameText.textContent !== player.name) {
      figure.nameText.textContent = player.name;
      figure.plate.sizeKey++;
    }
    if (previous.level !== player.level) this.writeLevel(figure);
    if (
      previous.appearance !== player.appearance ||
      previous.classId !== player.classId ||
      // M5: the equipped weapon / off-hand item is drawn in the hands.
      previous.weapon !== player.weapon ||
      previous.offhand !== player.offhand ||
      // M6.5: so are the clothes.
      previous.worn !== player.worn
    ) {
      figure.character.setLook(this.lookOf(player));
    }
    figure.character.setDead(player.dead, nowMs);
    // M4.8: seated players (own and others) blend into the seated pose.
    // P1: one a current carries sits on its plank with the legs ahead.
    if (player.ride === true) figure.character.setSitting(true, 'stretched');
    else figure.character.setSitting(player.sitting);
    if ((player.ride === true) !== (figure.plank !== null)) this.setRide(figure);
    if (previous.buckles !== player.buckles) {
      figure.buckles = GlowingBuckles.of(player.buckles, figure.character);
    }
    this.writeStatus(figure, player.id === this.selfId);
  }

  /** The figure attacked (combat event `src`): attack/cast clip or the procedural lunge. */
  attack(id: number, nowMs: number): boolean {
    const figure = this.figures.get(id);
    figure?.character.attack(nowMs);
    return figure !== undefined;
  }

  /** The figure was hit (combat event `dst`, not a miss): flash and hit clip. */
  hit(id: number, nowMs: number, landsMs = nowMs): boolean {
    const figure = this.figures.get(id);
    figure?.character.hit(nowMs, landsMs);
    return figure !== undefined;
  }

  /** Drawn ground position of a figure (floating numbers, selection ring). */
  position(id: number): { x: number; y: number; z: number; top: number; radius: number } | null {
    const f = this.figures.get(id);
    if (!f) return null;
    return { x: f.x, y: f.y, z: f.z, top: f.character.height + PICK_HEAD_MARGIN, radius: 0.6 };
  }

  /** M6: a conversation is on screen: no nameplates, a faint own ring. */
  setQuiet(on: boolean): void {
    if (on === this.quiet) return;
    this.quiet = on;
    ringMaterial.opacity = on ? RING_QUIET_OPACITY : RING_OPACITY;
    this.showPlates();
  }

  /** M6.1: a banner stands over the own character: its name goes, everybody else keeps theirs. */
  setOwnPlateHidden(on: boolean): void {
    this.ownPlateHidden = on;
    this.showPlates();
  }

  /** M6.5 (`interface.hideHead`): the own helmet goes at once; the server says it to the others (`set_look`). */
  setOwnHeadHidden(on: boolean): void {
    if (on === this.ownHeadHidden) return;
    this.ownHeadHidden = on;
    this.dressAnew(this.selfId);
  }

  /** Draws a figure's helmet again or takes it off (`lookOf`); null = nobody knows the own one yet: all of them. */
  private dressAnew(id: number | null): void {
    for (const figureId of id === null ? this.figures.keys() : [id]) {
      const figure = this.figures.get(figureId);
      if (figure && figure.last.worn !== undefined) {
        figure.character.setLook(this.lookOf(figure.last));
      }
    }
  }

  /** D1: their names have the colour of their frame and never give way in a crowd. */
  setFriends(friends: ReadonlyMap<number, string>): void {
    this.friends = friends;
    for (const figure of this.figures.values()) this.writeFriend(figure);
  }

  /** D1: whom the friends in sight have for a target. */
  huntedByFriends(): ReadonlySet<number> {
    const hunted = new Set<number>();
    for (const id of this.friends.keys()) {
      const last = this.figures.get(id)?.last;
      if (last && !last.dead && last.targetId !== 0) hunted.add(last.targetId);
    }
    return hunted;
  }

  private writeFriend({ last, nameplate, plate }: Figure): void {
    const color = this.friends.get(last.id);
    if (nameplate.classList.contains('nameplate--friend') !== (color !== undefined)) {
      nameplate.classList.toggle('nameplate--friend', color !== undefined);
      plate.sizeKey++;
      if (color !== undefined) delete plate.crowd;
      else plate.crowd = last.bot ? 'bot' : 'player';
    }
    if (color !== undefined) nameplate.style.setProperty('--seat', color);
  }

  private showPlates(): void {
    for (const [id, { label }] of this.figures) label.visible = this.plateShown(id);
  }

  private plateShown(id: number): boolean {
    return !this.quiet && !(this.ownPlateHidden && id === this.selfId);
  }

  /** Its class fights with spells (`attack_anim: cast`). */
  shoots(id: number): boolean {
    const classId = this.figures.get(id)?.last.classId;
    const classes = this.catalog?.classes ?? {};
    return (
      classId !== undefined &&
      Object.hasOwn(classes, classId) &&
      classes[classId]!.attack_anim === 'cast'
    );
  }

  /** The living figure nearest to a point, within `radiusM`. */
  nearest(x: number, z: number, radiusM: number): ReturnType<PlayerFigures['position']> {
    let best: number | null = null;
    let bestM = radiusM;
    for (const [id, f] of this.figures) {
      const metres = Math.hypot(f.x - x, f.z - z);
      if (f.last.dead || metres > bestM) continue;
      best = id;
      bestM = metres;
    }
    return best === null ? null : this.position(best);
  }

  /** Every figure except the own one (it cannot be selected by clicking). */
  *pickCandidates(who: 'players' | 'bots' = 'players'): Iterable<PickCandidate> {
    for (const [id, f] of this.figures) {
      const isBot = f.last.bot === true;
      if (id === this.selfId || isBot !== (who === 'bots')) continue;
      yield {
        id,
        x: f.x,
        y: f.y,
        z: f.z,
        radius: PICK_RADIUS,
        height: f.character.height + PICK_HEAD_MARGIN,
        ...(isBot ? { reachM: BOT_PICK_REACH_M } : {}),
      };
    }
  }

  /** Appends every nameplate to `out` (screen-space declutter, `NameplateDeclutter`). */
  collectNameplates(out: NameplateRef[]): void {
    for (const figure of this.figures.values()) out.push(figure.plate);
  }

  /** Level-of-detail candidates relative to `(x, z)` (the camera target). */
  *lodCandidates(x: number, z: number): Iterable<LodCandidate> {
    for (const figure of this.figures.values()) {
      if (!figure.character.animated) {
        figure.fullRate = true;
        continue;
      }
      const dx = figure.x - x;
      const dz = figure.z - z;
      yield {
        distanceSq: dx * dx + dz * dz,
        x: figure.x,
        y: figure.y,
        z: figure.z,
        setFullRate: (full) => {
          figure.fullRate = full;
        },
        setCastShadow: (cast) => {
          figure.character.setCastShadow(cast);
        },
      };
    }
  }

  /** Debug stats: figures, figures with a running mixer, GLB figures. */
  stats(): { figures: number; animated: number; models: number } {
    let animated = 0;
    let models = 0;
    for (const figure of this.figures.values()) {
      if (figure.character.modelShown) models += 1;
      if (figure.character.animated && figure.fullRate) animated += 1;
    }
    return { figures: this.figures.size, animated, models };
  }

  remove(id: number): void {
    const figure = this.figures.get(id);
    if (!figure) return;
    // A CSS2DObject removes its element from the DOM only when it is removed itself (the event
    // does not propagate from the parent), so detach the label first.
    figure.label.removeFromParent();
    this.scene.remove(figure.root);
    this.fadeIns.forget(id);
    figure.character.dispose();
    this.figures.delete(id);
  }

  setSelf(id: number | null): void {
    const before = this.selfId;
    this.selfId = id;
    for (const [figureId, figure] of this.figures) this.markSelf(figure, figureId === id);
    if (!this.ownHeadHidden || before === id) return;
    this.dressAnew(before);
    this.dressAnew(id);
  }

  /** `RenderQuality.models` changed: figures swap between GLB and procedural. */
  setModels(enabled: boolean): void {
    if (enabled === this.models) return;
    this.models = enabled;
    this.glow?.setModels(enabled);
    for (const figure of this.figures.values()) figure.character.setModels(enabled);
  }

  /** M4.15: the own figure is in the scene with its final body (or the fallback of a failed load). */
  selfBodyShown(): boolean {
    const figure = this.selfId === null ? undefined : this.figures.get(this.selfId);
    return figure?.character.bodyShown === true;
  }

  /** Writes the own figure's drawn position into `out`; false when it is not (yet) known. */
  selfPosition(out: Vector3): boolean {
    const figure = this.selfId === null ? undefined : this.figures.get(this.selfId);
    if (!figure) return false;
    out.set(figure.x, figure.root.position.y, figure.z);
    return true;
  }

  /**
   * Moves every figure for the frame: others from their interpolation buffers at `nowMs`, the own
   * one to `selfPose` (when known). `heightAt` gives the ground height under a figure.
   */
  update(
    dtS: number,
    nowMs: number,
    selfPose: Pose | null,
    heightAt: (x: number, z: number) => number,
  ): void {
    const turn = smoothingFactor(dtS, TURN_RATE);
    for (const [id, figure] of this.figures) {
      const pose = id === this.selfId && selfPose ? selfPose : figure.buffer.sample(nowMs);
      let walked = 0;
      let moving = false;
      if (pose) {
        const dx = pose.x - figure.x;
        const dz = pose.z - figure.z;
        walked = Math.sqrt(dx * dx + dz * dz);
        moving = pose.moving;
        figure.x = pose.x;
        figure.z = pose.z;
        figure.heading = lerpAngle(figure.heading, pose.heading, turn);
      }
      figure.y = heightAt(figure.x, figure.z);
      const { plank } = figure;
      // On a plank it stays under the water as it was: over it, it would be a hoop around the plank.
      if (id === this.selfId)
        figure.ring.renderOrder = plank
          ? RING_ORDER
          : markOrderAt(this.scene, figure, figure.y, RING_ORDER);
      if (plank)
        figure.y = PLANK_M + (floatAt(this.scene, figure.x, figure.z, figure.y) ?? figure.y);
      // V1: on a crust one stands on the slab, not in it.
      else figure.y += raisedAt(this.scene, figure.x, figure.z);
      figure.root.position.set(figure.x, figure.y, figure.z);
      this.fadeIns.apply(id, figure.root, figure.nameplate, nowMs); // M6.2 fade-in
      figure.root.rotation.y = figure.heading;
      if (plank) {
        const { pitch, roll } = rockOf(nowMs);
        figure.root.rotation.x = pitch;
        figure.root.rotation.z = roll;
      }
      figure.character.update(dtS, nowMs, {
        walkedM: plank ? 0 : walked,
        moving: moving && !plank,
        full: figure.fullRate || id === this.selfId,
        // The seat on a plank is the plank, not the bed under the water.
        slope: !plank && figure.character.seatedWeight > 0 ? slopeUnder(figure, heightAt) : null,
      });
      figure.label.position.y = figure.character.height + NAMEPLATE_GAP;
    }
    this.drawBuckles(nowMs);
  }

  private drawBuckles(nowMs: number): void {
    let wearers: GlowingBuckles[] | null = null;
    for (const { buckles, character, root } of this.figures.values())
      if (buckles && character.bodyShown && root.visible) (wearers ??= []).push(buckles);
    if (!wearers && !this.glow) return;
    this.glow ??= new BuckleGlow(this.scene, this.models);
    this.glow.draw(wearers ?? [], nowMs);
  }

  clear(): void {
    for (const id of [...this.figures.keys()]) this.remove(id);
    this.selfId = null;
    this.friends = new Map();
    this.glow?.dispose();
    this.glow = null;
  }

  private lookOf(player: PlayerSnapshot) {
    // The state comes before `self`: until then any figure may be the own one, whose helmet must not flash up or load.
    const headHidden = this.ownHeadHidden && (this.selfId === null || player.id === this.selfId);
    return resolveLook(
      this.catalog,
      player.classId,
      this.colorOf(player.classId),
      player.appearance,
      equippedGearOf(player.weapon, player.offhand, this.itemCatalog),
      piecesOfWorn(
        headHidden ? withoutHead(player.worn) : player.worn,
        player.classId,
        this.catalog?.visuals.wardrobe,
        this.itemCatalog,
      ),
    );
  }

  private add(player: PlayerSnapshot): Figure {
    const root = new Group();
    root.name = `player:${player.id}`;
    const character = new CharacterFigure(this.lookOf(player), {
      registry: this.registry,
      catalog: this.catalog,
      models: this.models,
      shadows: true,
    });

    const ring = new Mesh(ringGeometry, ringMaterial);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = GROUND_DECAL_Y;
    ring.renderOrder = RING_ORDER;

    const statusText = document.createElement('span');
    statusText.className = 'nameplate__status';
    statusText.hidden = true;
    const nameText = document.createElement('span');
    nameText.className = 'nameplate__name';
    nameText.textContent = player.name;
    const levelText = document.createElement('span');
    levelText.className = 'nameplate__level';
    const nameplate = document.createElement('div');
    nameplate.className = 'nameplate nameplate--player';
    nameplate.append(statusText, nameText, levelText);
    if (player.bot) {
      // M4.19: an honest sign, a bot of the server never looks like a player.
      nameplate.classList.add('nameplate--bot');
      nameplate.append(botSign(this.t));
    }
    const label = new WorldLabel(nameplate);
    label.position.y = character.height + NAMEPLATE_GAP;
    label.center.set(0.5, 1);
    label.visible = this.plateShown(player.id);

    root.add(character.root, ring, label);
    root.position.set(player.x, 0, player.z);
    root.rotation.y = player.heading;
    this.scene.add(root);

    const figure: Figure = {
      root,
      character,
      label,
      nameplate,
      nameText,
      levelText,
      statusText,
      statusKey: null,
      plate: {
        id: player.id,
        object: label,
        element: nameplate,
        extraLeftPx: 0,
        sizeKey: 0,
        bodyRadiusM: PLATE_CLEAR_RADIUS_M,
        crowd: player.bot ? 'bot' : 'player',
      },
      ring,
      buffer: new InterpolationBuffer(),
      last: { ...player },
      x: player.x,
      z: player.z,
      heading: player.heading,
      y: 0,
      fullRate: true,
      plank: null,
      buckles: GlowingBuckles.of(player.buckles, character),
    };
    this.writeLevel(figure);
    this.markSelf(figure, player.id === this.selfId);
    this.figures.set(player.id, figure);
    if (this.friends.size > 0) this.writeFriend(figure);
    return figure;
  }

  private setRide(figure: Figure): void {
    if (figure.last.ride === true) {
      figure.root.add((figure.plank = createRidePlank()));
      // It rocks along and across its own way.
      figure.root.rotation.order = 'YXZ';
      return;
    }
    figure.plank?.removeFromParent();
    figure.plank = null;
    figure.root.rotation.x = figure.root.rotation.z = 0;
  }

  private writeLevel(figure: Figure): void {
    const level = figure.last.level;
    figure.levelText.hidden = !(level > 0);
    figure.levelText.textContent = level > 0 ? this.t('ui.combat.nameplate_level', { level }) : '';
    figure.plate.sizeKey++;
  }

  private markSelf(figure: Figure, self: boolean): void {
    figure.ring.visible = self;
    figure.nameplate.classList.toggle('nameplate--self', self);
    figure.plate.sizeKey++;
    this.writeStatus(figure, self);
  }

  /** M4.9: the seated label ("Odpočíváš" / "Odpočívá"); rewrites only on a change. */
  private writeStatus(figure: Figure, self: boolean): void {
    const key = sittingLabelKey(figure.last.sitting, figure.last.dead, self);
    if (key === figure.statusKey) return;
    figure.statusKey = key;
    figure.statusText.textContent = key === null ? '' : this.t(key);
    figure.statusText.hidden = key === null;
    figure.nameplate.classList.toggle('nameplate--resting', key !== null);
    figure.plate.sizeKey++;
  }
}
