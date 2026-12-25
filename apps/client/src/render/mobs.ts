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
 * R2.1: whoever casts within `signs.cast_plate_m` has the bar of the cast under the name (`cast-plate.ts`).
 */
import { CON_BANDS, type ConBandRules, type SkillCatalog } from '@ronnage/content-schema';
import { conBand } from '@ronnage/shared';
import { Group, type Scene } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { MobSnapshot } from '../net';
import type { Translate } from '../i18n/translator';
import { bakedItemCatalog } from '../inventory/item-catalog';
import { bakedSkillCatalog, skillOf } from '../skills/catalog';
import { safeColor } from '../util/color';
import type { TabCandidate } from '../util/tab-target';
import { nameplateVisible, type PickCandidate } from '../util/targeting';
import { CastPlate } from './cast-plate';
import { sharedAssetRegistry, type AssetRegistry } from './assets/asset-registry';
import { renderCatalog, type RenderCatalog } from './assets/catalog';
import { CreatureFigure } from './figures/creature-figure';
import { InterpolationBuffer } from './interpolation';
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
  creature: CreatureFigure;
  label: CSS2DObject;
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
}

const HEX = /^#[0-9a-f]{6}$/i;

export class MobFigures {
  private readonly figures = new Map<number, MobFigure>();
  /** M6.2: figures entering the AOI emerge instead of popping in. */
  private readonly fadeIns = new FadeIns();
  private selected: number | null = null;
  private readonly registry: AssetRegistry;
  private readonly catalog: RenderCatalog | null;
  private models: boolean;
  private readonly rareColor: string | null;
  private readonly eventColor: string | null;
  private readonly skills: SkillCatalog | null;
  /** Who casts nearer than this has a bar under the name (m), 0 = nobody. */
  private readonly castPlateM: number;
  /** M4.5: own level and the difficulty bands (null = neutral `even` for everyone). */
  private viewerLevel = 1;
  private conBands: ConBandRules | null = null;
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
    this.castPlateM = this.catalog?.visuals.effects?.signs?.cast_plate_m ?? 0;
  }

  get count(): number {
    return this.figures.size;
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
    this.scene.remove(figure.root);
    this.fadeIns.forget(id);
    figure.creature.dispose();
    this.figures.delete(id);
    if (this.selected === id) this.selected = null;
  }

  clear(): void {
    for (const id of [...this.figures.keys()]) this.remove(id);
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
  position(id: number): { x: number; y: number; z: number; top: number; radius: number } | null {
    const f = this.figures.get(id);
    if (!f) return null;
    return {
      x: f.x,
      y: f.y,
      z: f.z,
      top: f.creature.height * f.scale,
      radius: f.creature.radius * f.scale,
    };
  }

  *pickCandidates(): Iterable<PickCandidate> {
    for (const [id, f] of this.figures) {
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
  ): Iterable<TabCandidate> {
    for (const [id, f] of this.figures) {
      yield {
        id,
        x: f.x,
        z: f.z,
        dead: f.last.dead,
        attacksMe: selfId !== null && f.last.targetId === selfId,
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
      figure.y = heightAt(figure.x, figure.z);
      figure.root.position.set(figure.x, figure.y, figure.z);
      this.fadeIns.apply(id, figure.root, figure.nameplate, nowMs); // M6.2 fade-in
      figure.root.rotation.y = figure.heading;
      figure.creature.update(dtS, nowMs, walked, moving, figure.scale, figure.fullRate);
      figure.label.position.y = (figure.creature.height + NAMEPLATE_GAP) * figure.scale;
      const metres = focus ? Math.hypot(figure.x - focus.x, figure.z - focus.z) : 0;
      figure.label.visible = nameplateVisible(metres);
      figure.cast?.update(nowMs, metres <= this.castPlateM);
    }
  }

  private add(mob: MobSnapshot): MobFigure {
    const creature = new CreatureFigure(mob.model, safeColor(mob.color), {
      registry: this.registry,
      catalog: this.catalog,
      models: this.models,
    });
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
    const label = new CSS2DObject(nameplate);
    label.position.y = (creature.height + NAMEPLATE_GAP) * scale;
    label.center.set(0.5, 1);

    root.add(scaled, label);
    root.position.set(mob.x, 0, mob.z);
    root.rotation.y = mob.heading;
    this.scene.add(root);

    const figure: MobFigure = {
      root,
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
      ? conBand(this.viewerLevel, figure.last.level, this.conBands)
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
