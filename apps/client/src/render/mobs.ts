/**
 * Mob figures (M3): one creature per `state.mobs` entry (only mobs in the area of interest are in
 * the state), drawn from an interpolation buffer like other players, with a DOM nameplate (name +
 * level, HP bar while selected), hit flash, and a fall/death clip + fade when the mob dies (the
 * server removes the corpse after `corpse_s`).
 *
 * M4.3: each mob is a `CreatureFigure` – a GLB model with clips where content maps one (wolf;
 * loaded lazily on the first such mob in the area of interest), else the procedural creature
 * (walk bob, leg swing, attack lunge, fall), which is also the fallback while loading, on load
 * errors and on the `low` preset.
 *
 * M4.5: the nameplate shows the difficulty band for the viewer's level (`nameplate--con-<band>`,
 * colour + glyph in controls.css) and an aggression marker for mobs that attack on sight.
 *
 * M5: named rare mobs (`MobSnapshot.rare`) get a star before the name and the name in
 * `balance.ui.rare_mob_color` (item catalog `rareMobColor`, `.nameplate--rare` in inventory.css).
 *
 * M5.1: town invasion mobs (`MobSnapshot.eventMob`) get a crossed-swords marker before the name and
 * the name in `balance.ui.event_mob_color` (item catalog `eventMobColor`, `.nameplate--event` in
 * styles/events.css); it overrides the rare look.
 *
 * R2.2: a mob with `appearance.model: person` is a dressed character (`figures/person-mob-figure.ts`). Whoever of them runs off when
 * beaten is drawn away from its place in the state; there stays what it left, and the loot.
 *
 * R2.1: whoever casts within `signs.cast_plate_m` has the bar of the cast under the name (`cast-plate.ts`).
 */
import {
  CON_BANDS,
  type ConBandRules,
  type ItemCatalog,
  type SkillCatalog,
} from '@ronnage/content-schema';
import { conBand, roofOf } from '@ronnage/shared';
import { Group, type Scene } from 'three';
import type { MobSnapshot } from '../net';
import type { Translate } from '../i18n/translator';
import { bakedItemCatalog } from '../inventory/item-catalog';
import { trialBodyOf } from '../encounters/trial-mobs';
import { conLevel } from '../party/own-body';
import { bakedSkillCatalog, skillOf } from '../skills/catalog';
import { safeColor } from '../util/color';
import type { TabCandidate } from '../util/tab-target';
import { nameplateVisible, type PickCandidate } from '../util/targeting';
import { CastPlate } from './cast-plate';
import { sharedAssetRegistry, type AssetRegistry } from './assets/asset-registry';
import { renderCatalog, type RenderCatalog } from './assets/catalog';
import { CreatureFigure } from './figures/creature-figure';
import { DreamFigure } from './figures/dream-figure';
import { emberOf } from './figures/ember-state';
import { beatenBy, forgetBeaten, setRunningAt } from './figures/free-ground';
import type { MobBody } from './figures/mob-body';
import { dreamOf } from './figures/mob-dream';
import { mobPersonOf } from './figures/mob-person';
import { mobTenantOf } from './figures/mob-tenant';
import { STONE_MODEL, StoneBody } from './figures/stone-body';
import { StoneStag } from './figures/stone-stag';
import { TenantFigure } from './figures/tenant-figure';
import { PersonMobFigure } from './figures/person-mob-figure';
import type { Body } from './fx/fx-stage';
import { raisedAt } from './ground-marks/raised';
import { InterpolationBuffer } from './interpolation';
import { WorldLabel } from './label-layer';
import type { NameplateRef, OwnedNameplateRef } from './nameplate-declutter';
import type { LodCandidate } from './players';
import { FadeIns } from './fade-in';
import { lerpAngle, smoothingFactor } from './smoothing';
import '../ui/styles/quest-marks.css'; // M6.1

const TURN_RATE = 14;
/** Gap between the creature's top and its nameplate (m, at scale 1). */
const NAMEPLATE_GAP = 0.35;
/** Scale bounds (content is validated, this only guards against a broken state). */
const MIN_SCALE = 0.2;
const MAX_SCALE = 5;
/**
 * Room the aggression marker takes left of the nameplate (px): `.nameplate__aggro` in CSS is a
 * 12 px square at `left: -16px` rotated by 45°, so its diagonal (≈ 17 px) reaches ≈ 18.5 px.
 */
export const AGGRO_MARKER_PX = 19;
/** M6.1: room of the lozenge of a wanted creature left of that (px, `.nameplate__wanted`). */
export const WANTED_MARKER_PX = 18;

/** M6.1: at most this many wanted creatures carry the lozenge, chosen this often (s). */
export const WANTED_SHOWN = 12;
const WANTED_INTERVAL_S = 0.25;

/** Ids of the `WANTED_SHOWN` nearest living creatures of the wanted templates. Pure. */
export function nearestWanted(
  mobs: Iterable<{ id: number; templateId: string; dead: boolean; x: number; z: number }>,
  wanted: ReadonlySet<string>,
  focus: { x: number; z: number },
): Set<number> {
  return new Set(
    [...mobs]
      .filter((mob) => !mob.dead && wanted.has(mob.templateId))
      .map((mob) => ({ id: mob.id, d: Math.hypot(mob.x - focus.x, mob.z - focus.z) }))
      .sort((a, b) => a.d - b.d || a.id - b.id)
      .slice(0, WANTED_SHOWN)
      .map(({ id }) => id),
  );
}

interface MobFigure {
  root: Group;
  /** The body at the scale of the mob; whoever runs off takes it along. */
  scaled: Group;
  creature: MobBody;
  label: WorldLabel;
  nameplate: HTMLElement;
  hpFill: HTMLElement;
  hpBar: HTMLElement;
  /** M4.5: aggression marker (glyph from CSS), hidden for passive mobs. */
  aggro: HTMLElement;
  /** M5: star before the name of a rare mob (hidden otherwise). */
  rareMark: HTMLElement;
  /** M5.1: marker before the name of an invasion mob (hidden otherwise). */
  eventMark: HTMLElement;
  /** M6.1: lozenge of a creature a tracked quest wants (hidden otherwise). */
  wantedMark: HTMLElement;
  /** R2.1: made with the first cast; most creatures never have one. */
  cast: CastPlate | null;
  /** Layout ref of the nameplate (declutter); `sizeKey` bumps on every content change. */
  plate: OwnedNameplateRef;
  buffer: InterpolationBuffer;
  last: MobSnapshot;
  scale: number;
  x: number;
  z: number;
  y: number;
  heading: number;
  /** R2.2: it ran off, and how far (m). */
  fled: boolean;
  ranM: number;
  fullRate: boolean;
}

export function clampScale(scale: number): number {
  return Number.isFinite(scale) ? Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE) : 1;
}

/** Feet of a mob the trees must not hide (`collectFoes`). */
export interface Foe {
  id: number;
  x: number;
  y: number;
  z: number;
}

export interface MobFiguresOptions {
  readonly registry?: AssetRegistry;
  readonly catalog?: RenderCatalog | null;
  readonly models?: boolean;
  /** M5: name colour of rare mobs; defaults to the baked item catalog's `rareMobColor`. */
  readonly rareColor?: string | null;
  /** M5.1: name colour of invasion mobs; defaults to the baked item catalog's `eventMobColor`. */
  readonly eventColor?: string | null;
  /** R2.1: which casts can be broken; defaults to the baked catalog. */
  readonly skills?: SkillCatalog | null;
  /** R2.2: what people wear; defaults to the baked catalog. */
  readonly items?: ItemCatalog | null;
}

const HEX = /^#[0-9a-f]{6}$/i;

export class MobFigures {
  private readonly figures = new Map<number, MobFigure>();
  /** P3: gone for the server, still sinking into the sand. */
  private readonly leaving: MobFigure[] = [];
  /** M6.2: figures entering the AOI emerge instead of popping in. */
  private readonly fadeIns = new FadeIns();
  private selected: number | null = null;
  private readonly registry: AssetRegistry;
  private readonly catalog: RenderCatalog | null;
  private models: boolean;
  private readonly rareColor: string | null;
  private readonly eventColor: string | null;
  private readonly skills: SkillCatalog | null;
  private readonly items: ItemCatalog | null;
  /** Who casts nearer than this has a bar under the name (m), 0 = nobody. */
  private readonly castPlateM: number;
  /** M4.5: own level and the difficulty bands (null = neutral `even` for everyone). */
  private viewerLevel = 1;
  private conBands: ConBandRules | null = null;
  /** D1: the level the colours were written for (`conLevel`). */
  private conShown = 1;
  /** M6.1: templates the tracked quests want. */
  private wanted: ReadonlySet<string> = new Set();
  private wantedInS = 0;

  constructor(
    private readonly scene: Scene,
    private readonly t: Translate,
    options: MobFiguresOptions = {},
  ) {
    this.catalog = options.catalog === undefined ? renderCatalog() : options.catalog;
    this.registry = options.registry ?? sharedAssetRegistry();
    this.models = options.models ?? true;
    const rare =
      options.rareColor === undefined ? bakedItemCatalog()?.rareMobColor : options.rareColor;
    this.rareColor = rare && HEX.test(rare) ? rare : null;
    const event =
      options.eventColor === undefined ? bakedItemCatalog()?.eventMobColor : options.eventColor;
    this.eventColor = event && HEX.test(event) ? event : null;
    this.skills = options.skills === undefined ? bakedSkillCatalog() : options.skills;
    this.items = options.items === undefined ? bakedItemCatalog() : options.items;
    this.castPlateM = this.catalog?.visuals.effects?.signs?.cast_plate_m ?? 0;
  }

  get count(): number {
    return this.figures.size;
  }

  /** Bodies whose models still load (photo mode). */
  get waiting(): number {
    let count = 0;
    for (const { creature } of this.figures.values()) if (!creature.bodyShown) count += 1;
    return count;
  }

  snapshot(id: number): MobSnapshot | null {
    return this.figures.get(id)?.last ?? null;
  }

  has(id: number): boolean {
    return this.figures.has(id);
  }

  upsert(mob: MobSnapshot, nowMs: number): void {
    let figure = this.figures.get(mob.id);
    if (!figure) {
      figure = this.add(mob);
      this.fadeIns.begin(mob.id, nowMs); // M6.2 fade-in
    }
    const previous = figure.last;
    figure.last = { ...mob };
    figure.buffer.push({
      tMs: nowMs,
      x: mob.x,
      z: mob.z,
      heading: mob.heading,
      moving: mob.moving && !mob.dead,
    });
    figure.creature.setDead(mob.dead, nowMs);
    figure.creature.cast?.(mob.dead ? '' : mob.casting, nowMs);
    if (mob.dead && figure.creature.flee) {
      const { heading, x, z } = figure;
      const enemy = beatenBy(mob.id);
      figure.creature.flee({ x, z, heading, enemy }, mob.id % 2 === 0 ? 1 : -1, nowMs);
    }
    if (
      previous.level !== mob.level ||
      previous.nameKey !== mob.nameKey ||
      previous.rare !== mob.rare ||
      previous.eventMob !== mob.eventMob
    ) {
      this.writeLabel(figure);
    }
    if (previous.level !== mob.level || previous.aggressive !== mob.aggressive)
      this.writeCon(figure);
    this.writeHp(figure);
    if (mob.casting !== '' && this.castPlateM > 0) figure.cast ??= new CastPlate(figure.nameplate);
    figure.cast?.set(mob, skillOf(this.skills, mob.casting)?.interruptible === true, nowMs);
  }

  /** M4.5: the own level changed (progress, self): re-colour every nameplate. */
  setViewerLevel(level: number, bands: ConBandRules | null): void {
    if (level === this.viewerLevel && bands === this.conBands) return;
    this.viewerLevel = level;
    this.conShown = conLevel(level);
    this.conBands = bands;
    for (const figure of this.figures.values()) this.writeCon(figure);
  }

  /**
   * M6.3: the feet of the target and of the living mobs that fight `selfId`, into `out` (reused, at
   * most `max`): the trees in front of them give way (`world/see-through.ts`).
   */
  collectFoes(selfId: number | null, targetId: number | null, max: number, out: Foe[]): number {
    let count = 0;
    const add = (id: number, figure: MobFigure) => {
      const foe = (out[count] ??= { id: 0, x: 0, y: 0, z: 0 });
      foe.id = id;
      foe.x = figure.x;
      foe.y = figure.y;
      foe.z = figure.z;
      count++;
    };
    const target = targetId === null ? undefined : this.figures.get(targetId);
    if (target && targetId !== null) add(targetId, target);
    if (selfId !== null) {
      for (const [id, figure] of this.figures) {
        if (count >= max) break;
        if (id !== targetId && figure.last.targetId === selfId && !figure.last.dead)
          add(id, figure);
      }
    }
    out.length = count;
    return count;
  }

  remove(id: number): void {
    const figure = this.figures.get(id);
    if (!figure) return;
    figure.label.removeFromParent();
    this.fadeIns.forget(id);
    this.figures.delete(id);
    if (this.selected === id) this.selected = null;
    // P3: a house as big as a hut does not just vanish. For the game it is gone.
    if (figure.creature.leave?.(performance.now())) this.leaving.push(figure);
    else this.drop(figure);
  }

  private drop({ creature, root }: MobFigure): void {
    this.scene.remove(root);
    creature.dispose();
  }

  clear(): void {
    for (const id of [...this.figures.keys()]) this.remove(id);
    for (const figure of this.leaving.splice(0)) this.drop(figure);
  }

  /** `RenderQuality.models` changed: GLB creatures swap with the procedural ones. */
  setModels(enabled: boolean): void {
    if (enabled === this.models) return;
    this.models = enabled;
    for (const figure of this.figures.values()) figure.creature.setModels(enabled);
  }

  /** M6.1: creatures of these templates get the turquoise lozenge before the name (the nearest ones). */
  setWanted(templates: ReadonlySet<string>): void {
    this.wanted = templates;
    this.wantedInS = 0;
  }

  private markWanted(focus: { x: number; z: number }): void {
    const near =
      this.wanted.size === 0
        ? new Set<number>()
        : nearestWanted(
            [...this.figures.values()].map(({ last, x, z }) => ({ ...last, x, z })),
            this.wanted,
            focus,
          );
    for (const [id, figure] of this.figures) {
      const hidden = !near.has(id);
      if (figure.wantedMark.hidden === hidden) continue;
      figure.wantedMark.hidden = hidden;
      this.writeLeft(figure);
    }
  }

  /** Shows the HP bar on the nameplate of the selected mob. */
  setSelected(id: number | null): void {
    const previous = this.selected === null ? undefined : this.figures.get(this.selected);
    if (previous) {
      previous.hpBar.hidden = true;
      previous.plate.sizeKey++;
    }
    this.selected = id;
    const figure = id === null ? undefined : this.figures.get(id);
    if (figure) {
      figure.hpBar.hidden = false;
      figure.plate.sizeKey++;
      this.writeHp(figure);
    }
  }

  /** The mob attacked (combat event `src`). */
  attack(id: number, nowMs: number): boolean {
    const figure = this.figures.get(id);
    figure?.creature.attack(nowMs);
    return figure !== undefined;
  }

  /** The mob was hit (combat event `dst`, not a miss). */
  hit(id: number, nowMs: number, landsMs = nowMs): boolean {
    const figure = this.figures.get(id);
    figure?.creature.hit(nowMs, landsMs);
    return figure !== undefined;
  }

  /** Drawn ground position of a mob (for floating numbers and the selection ring). */
  position(id: number): Body | null {
    const f = this.figures.get(id);
    if (!f) return null;
    const { fightsWith, height, radius, smoke } = f.creature;
    return {
      x: f.x,
      y: f.y,
      z: f.z,
      top: height * f.scale,
      radius: radius * f.scale,
      ...(fightsWith ? { fightsWith } : {}),
      ...(smoke ? { smoke } : {}),
      ...(f.fled ? { fled: true } : {}),
    };
  }

  *pickCandidates(): Iterable<PickCandidate> {
    for (const [id, f] of this.figures) {
      // Whoever ran off is not there to be clicked: the ground and the loot are.
      if (f.fled) continue;
      yield {
        id,
        x: f.x,
        y: f.y,
        z: f.z,
        radius: f.creature.radius * f.scale,
        height: f.creature.height * f.scale,
      };
    }
  }

  /** M4.16: for Tab; `inView` = the middle of a body is in the picture and under no HUD window. */
  *tabCandidates(
    selfId: number | null,
    inView: (x: number, y: number, z: number) => boolean,
    hunted: ReadonlySet<number>,
  ): Iterable<TabCandidate> {
    for (const [id, f] of this.figures) {
      yield {
        id,
        x: f.x,
        z: f.z,
        dead: f.last.dead,
        attacksMe: selfId !== null && f.last.targetId === selfId,
        hunted: hunted.has(id),
        visible: inView(f.x, f.y + (f.creature.height * f.scale) / 2, f.z),
      };
    }
  }

  /** Appends the shown nameplates to `out` (declutter); hidden ones (distance) are left out. */
  collectNameplates(out: NameplateRef[]): void {
    for (const figure of this.figures.values()) {
      if (figure.label.visible) out.push(figure.plate);
    }
  }

  /** Level-of-detail candidates relative to `(x, z)` (the camera target). */
  *lodCandidates(x: number, z: number): Iterable<LodCandidate> {
    for (const figure of this.figures.values()) {
      if (!figure.creature.animated) {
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
          figure.creature.setCastShadow(cast);
        },
      };
    }
  }

  /** Debug stats: figures, figures with a full-rate mixer, GLB figures. */
  stats(): { figures: number; animated: number; models: number } {
    let animated = 0;
    let models = 0;
    for (const figure of this.figures.values()) {
      if (figure.creature.modelShown) models += 1;
      if (figure.creature.animated && figure.fullRate) animated += 1;
    }
    return { figures: this.figures.size, animated, models };
  }

  /** Moves every mob for the frame; `focus` is the own character (nameplate distance). */
  update(
    dtS: number,
    nowMs: number,
    heightAt: (x: number, z: number) => number,
    focus: { x: number; z: number } | null,
  ): void {
    const turn = smoothingFactor(dtS, TURN_RATE);
    if (conLevel(this.viewerLevel) !== this.conShown) {
      this.conShown = conLevel(this.viewerLevel);
      for (const figure of this.figures.values()) this.writeCon(figure);
    }
    this.wantedInS -= dtS;
    if (focus && this.wantedInS <= 0) {
      this.wantedInS = WANTED_INTERVAL_S;
      this.markWanted(focus);
    }
    for (const [id, figure] of this.figures) {
      const pose = figure.buffer.sample(nowMs);
      let walked = 0;
      let moving = false;
      if (pose) {
        walked = Math.hypot(pose.x - figure.x, pose.z - figure.z);
        figure.x = pose.x;
        figure.z = pose.z;
        moving = pose.moving && !figure.last.dead;
        figure.heading = lerpAngle(figure.heading, pose.heading, turn);
      }
      figure.y = heightAt(figure.x, figure.z) + raisedAt(this.scene, figure.x, figure.z);
      figure.root.position.set(figure.x, figure.y, figure.z);
      this.fadeIns.apply(id, figure.root, figure.nameplate, nowMs); // M6.2 fade-in
      figure.root.rotation.y = figure.heading;
      const ran = this.runOff(figure, nowMs, heightAt);
      figure.creature.update(dtS, nowMs, walked + ran, moving, figure.scale, figure.fullRate);
      figure.label.position.y = (figure.creature.height + NAMEPLATE_GAP) * figure.scale;
      const metres = focus ? Math.hypot(figure.x - focus.x, figure.z - focus.z) : 0;
      figure.label.visible = nameplateVisible(metres) && !figure.fled;
      figure.cast?.update(nowMs, metres <= this.castPlateM);
    }
    for (let i = this.leaving.length - 1; i >= 0; i -= 1) {
      const figure = this.leaving[i]!;
      figure.creature.update(dtS, nowMs, 0, false, figure.scale, true);
      if (figure.creature.left?.(nowMs) === false) continue;
      this.leaving.splice(i, 1);
      this.drop(figure);
    }
  }

  /** R2.2: puts the body of whoever runs off where it is by now; answers the metres of this frame. */
  private runOff(
    figure: MobFigure,
    nowMs: number,
    heightAt: (x: number, z: number) => number,
  ): number {
    const { creature, scaled } = figure;
    const fled = creature.fled?.(nowMs) ?? null;
    if (!fled) {
      if (figure.fled && creature.out !== true) {
        scaled.position.set(0, 0, 0);
        scaled.rotation.y = 0;
        forgetBeaten(figure.last.id);
      }
      // Whoever went out left nothing to click on, either.
      figure.fled = creature.out === true;
      figure.ranM = 0;
      return 0;
    }
    const { heading, metres, way } = fled.pose;
    const [dx, dz] = [Math.sin(way) * metres, Math.cos(way) * metres];
    // The root keeps the place and the heading of the state.
    const [sin, cos] = [Math.sin(figure.heading), Math.cos(figure.heading)];
    const y = heightAt(figure.x + dx, figure.z + dz) - figure.y;
    scaled.position.set(dx * cos - dz * sin, y, dx * sin + dz * cos);
    scaled.rotation.y = heading - figure.heading;
    const step = metres - figure.ranM;
    figure.fled = true;
    figure.ranM = metres;
    setRunningAt(figure.last.id, figure.x + dx, figure.z + dz);
    return step;
  }

  private bodyOf({ color, id, model, scale, templateId }: MobSnapshot): MobBody {
    const { catalog, models, registry } = this;
    const person = this.personOf(templateId, color, id);
    if (person) return person;
    // P4: the stone stands there anyway.
    if (model === STONE_MODEL) return new StoneBody();
    const options = { registry, catalog, models };
    // PV1: a statue that walks.
    if (trialBodyOf(templateId) === 'stag')
      return new StoneStag(model, safeColor(color), { ...options, id });
    // V1: cinder with the glow in its seams.
    const dream = dreamOf(templateId);
    if (dream) return new DreamFigure(model, safeColor(color), { ...options, look: dream, id });
    const tenant = mobTenantOf(catalog, templateId);
    if (!tenant?.roof) return new CreatureFigure(model, safeColor(color), options);
    return new TenantFigure(model, safeColor(color), {
      ...{ ...options, tenant, scale: clampScale(scale) },
      roof: roofOf(tenant.roof, id),
      risesAtMs: () => emberOf(id).risesAtMs,
    });
  }

  /** One that waits out of sight until the state has it (`expected-bodies.ts`): a person or (V1) a dream, null = nobody has to wait for this one. */
  expectedOf(templateId: string): MobBody | null {
    const look = dreamOf(templateId);
    if (!look) return this.personOf(templateId);
    if (!look.body) return null;
    const { catalog, models, registry } = this;
    return new DreamFigure(look.body.model, look.body.color, { registry, catalog, models, look });
  }

  /** The body of a creature that is a person, null = this one is none; without `id` one that waits out of sight (`expected-bodies.ts`). */
  personOf(templateId: string, color = '', id?: number): MobBody | null {
    const { catalog, items, models, registry } = this;
    const person = mobPersonOf(catalog, templateId);
    if (!catalog || !person) return null;
    const own = id === undefined ? {} : { id };
    const options = { registry, catalog, items, models, templateId, ...own };
    return new PersonMobFigure(person, safeColor(color), options);
  }

  private add(mob: MobSnapshot): MobFigure {
    const creature = this.bodyOf(mob);
    const scale = clampScale(mob.scale);
    const root = new Group();
    root.name = `mob:${mob.id}`;
    const scaled = new Group();
    scaled.scale.setScalar(scale);
    scaled.add(creature.root);

    const nameText = document.createElement('span');
    nameText.className = 'nameplate__name';
    const rareMark = document.createElement('span');
    rareMark.className = 'nameplate__rare';
    rareMark.setAttribute('role', 'img');
    rareMark.setAttribute('aria-label', this.t('ui.loot.rare_mob'));
    rareMark.title = this.t('ui.loot.rare_mob');
    rareMark.hidden = true;
    const eventMark = document.createElement('span');
    eventMark.className = 'nameplate__event';
    eventMark.setAttribute('role', 'img');
    eventMark.setAttribute('aria-label', this.t('ui.events.event_mob'));
    eventMark.title = this.t('ui.events.event_mob');
    eventMark.hidden = true;
    const wantedMark = document.createElement('span');
    wantedMark.className = 'nameplate__wanted';
    wantedMark.setAttribute('aria-hidden', 'true');
    wantedMark.hidden = true;
    const levelText = document.createElement('span');
    levelText.className = 'nameplate__level';
    const hpFill = document.createElement('div');
    hpFill.className = 'nameplate__hp-fill';
    const hpBar = document.createElement('div');
    hpBar.className = 'nameplate__hp';
    hpBar.append(hpFill);
    hpBar.hidden = true;
    const aggro = document.createElement('span');
    aggro.className = 'nameplate__aggro';
    aggro.setAttribute('role', 'img');
    aggro.setAttribute('aria-label', this.t('ui.target.aggressive'));
    aggro.title = this.t('ui.target.aggressive');
    aggro.hidden = true;
    const nameplate = document.createElement('div');
    nameplate.className = 'nameplate nameplate--mob';
    if (this.rareColor) nameplate.style.setProperty('--rare-mob-color', this.rareColor);
    if (this.eventColor) nameplate.style.setProperty('--event-mob-color', this.eventColor);
    nameplate.append(nameText, levelText, hpBar, aggro);
    nameplate.prepend(rareMark, eventMark);
    nameplate.append(wantedMark);
    const label = new WorldLabel(nameplate);
    label.position.y = (creature.height + NAMEPLATE_GAP) * scale;
    label.center.set(0.5, 1);

    root.add(scaled, label);
    if (creature.ground) root.add(creature.ground);
    root.position.set(mob.x, 0, mob.z);
    root.rotation.y = mob.heading;
    this.scene.add(root);

    const figure: MobFigure = {
      root,
      scaled,
      creature,
      label,
      nameplate,
      hpFill,
      hpBar,
      aggro,
      rareMark,
      eventMark,
      wantedMark,
      cast: null,
      plate: {
        id: mob.id,
        object: label,
        element: nameplate,
        extraLeftPx: 0,
        sizeKey: 0,
        bodyRadiusM: Math.max(creature.radius * scale * 1.15, 0.6),
      },
      buffer: new InterpolationBuffer(),
      last: { ...mob },
      scale,
      x: mob.x,
      z: mob.z,
      y: 0,
      heading: mob.heading,
      fled: false,
      ranM: 0,
      fullRate: true,
    };
    this.figures.set(mob.id, figure);
    this.writeLabel(figure);
    this.writeCon(figure);
    if (mob.id === this.selected) {
      hpBar.hidden = false;
      figure.plate.sizeKey++;
    }
    return figure;
  }

  private writeCon(figure: MobFigure): void {
    const band = this.conBands
      ? conBand(conLevel(this.viewerLevel), figure.last.level, this.conBands)
      : 'even';
    for (const id of CON_BANDS) {
      figure.nameplate.classList.toggle(`nameplate--con-${id}`, id === band);
    }
    figure.aggro.hidden = !figure.last.aggressive;
    this.writeLeft(figure);
  }

  /** Room of the marks left of the plate. */
  private writeLeft({ plate, aggro, wantedMark }: MobFigure): void {
    plate.extraLeftPx =
      (aggro.hidden ? 0 : AGGRO_MARKER_PX) + (wantedMark.hidden ? 0 : WANTED_MARKER_PX);
    plate.sizeKey++;
  }

  private writeLabel(figure: MobFigure): void {
    const name = figure.nameplate.querySelector('.nameplate__name');
    const level = figure.nameplate.querySelector('.nameplate__level');
    if (name) name.textContent = this.t(figure.last.nameKey);
    if (level) {
      level.textContent = this.t('ui.combat.nameplate_level', { level: figure.last.level });
    }
    // M5.1: the invasion look wins over the rare one.
    const event = figure.last.eventMob;
    const rare = figure.last.rare && !event;
    figure.rareMark.hidden = !rare;
    figure.nameplate.classList.toggle('nameplate--rare', rare);
    figure.eventMark.hidden = !event;
    figure.nameplate.classList.toggle('nameplate--event', event);
    figure.nameplate.title = event ? this.t('ui.events.event_mob') : '';
    figure.plate.sizeKey++;
  }

  private writeHp(figure: MobFigure): void {
    const pct = Math.min(Math.max(figure.last.hpPct, 0), 100);
    figure.hpFill.style.width = `${pct}%`;
    figure.nameplate.classList.toggle('nameplate--dead', figure.last.dead);
  }
}
