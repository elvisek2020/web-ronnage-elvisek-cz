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
 */
import { CON_BANDS, type ConBandRules } from '@ronnage/content-schema';
import { conBand } from '@ronnage/shared';
import { Group, type Scene } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { MobSnapshot } from '../net';
import type { Translate } from '../i18n/translator';
import { safeColor } from '../util/color';
import { nameplateVisible, type PickCandidate, type TabCandidate } from '../util/targeting';
import { sharedAssetRegistry, type AssetRegistry } from './assets/asset-registry';
import { renderCatalog, type RenderCatalog } from './assets/catalog';
import { CreatureFigure } from './figures/creature-figure';
import { InterpolationBuffer } from './interpolation';
import type { NameplateRef, OwnedNameplateRef } from './nameplate-declutter';
import type { LodCandidate } from './players';
import { lerpAngle, smoothingFactor } from './smoothing';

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

interface MobFigure {
  root: Group;
  creature: CreatureFigure;
  label: CSS2DObject;
  nameplate: HTMLElement;
  hpFill: HTMLElement;
  hpBar: HTMLElement;
  /** M4.5: aggression marker (glyph from CSS), hidden for passive mobs. */
  aggro: HTMLElement;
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

export interface MobFiguresOptions {
  readonly registry?: AssetRegistry;
  readonly catalog?: RenderCatalog | null;
  readonly models?: boolean;
}

export class MobFigures {
  private readonly figures = new Map<number, MobFigure>();
  private selected: number | null = null;
  private readonly registry: AssetRegistry;
  private readonly catalog: RenderCatalog | null;
  private models: boolean;
  /** M4.5: own level and the difficulty bands (null = neutral `even` for everyone). */
  private viewerLevel = 1;
  private conBands: ConBandRules | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly t: Translate,
    options: MobFiguresOptions = {},
  ) {
    this.catalog = options.catalog === undefined ? renderCatalog() : options.catalog;
    this.registry = options.registry ?? sharedAssetRegistry();
    this.models = options.models ?? true;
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
    if (!figure) figure = this.add(mob);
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
    if (previous.level !== mob.level || previous.nameKey !== mob.nameKey) this.writeLabel(figure);
    if (previous.level !== mob.level || previous.aggressive !== mob.aggressive)
      this.writeCon(figure);
    this.writeHp(figure);
  }

  /** M4.5: the own level changed (progress, self): re-colour every nameplate. */
  setViewerLevel(level: number, bands: ConBandRules | null): void {
    if (level === this.viewerLevel && bands === this.conBands) return;
    this.viewerLevel = level;
    this.conBands = bands;
    for (const figure of this.figures.values()) this.writeCon(figure);
  }

  remove(id: number): void {
    const figure = this.figures.get(id);
    if (!figure) return;
    figure.label.removeFromParent();
    this.scene.remove(figure.root);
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
  hit(id: number, nowMs: number): boolean {
    const figure = this.figures.get(id);
    figure?.creature.hit(nowMs);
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

  *tabCandidates(): Iterable<TabCandidate> {
    for (const [id, f] of this.figures) yield { id, x: f.x, z: f.z, dead: f.last.dead };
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
    for (const figure of this.figures.values()) {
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
      figure.root.rotation.y = figure.heading;
      figure.creature.update(dtS, nowMs, walked, moving, figure.scale, figure.fullRate);
      figure.label.position.y = (figure.creature.height + NAMEPLATE_GAP) * figure.scale;
      figure.label.visible = focus
        ? nameplateVisible(Math.hypot(figure.x - focus.x, figure.z - focus.z))
        : true;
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
    nameplate.append(nameText, levelText, hpBar, aggro);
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
      plate: { id: mob.id, object: label, element: nameplate, extraLeftPx: 0, sizeKey: 0 },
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
    figure.plate.extraLeftPx = figure.aggro.hidden ? 0 : AGGRO_MARKER_PX;
    figure.plate.sizeKey++;
  }

  private writeLabel(figure: MobFigure): void {
    const [name, level] = figure.nameplate.children;
    if (name) name.textContent = this.t(figure.last.nameKey);
    if (level) {
      level.textContent = this.t('ui.combat.nameplate_level', { level: figure.last.level });
    }
    figure.plate.sizeKey++;
  }

  private writeHp(figure: MobFigure): void {
    const pct = Math.min(Math.max(figure.last.hpPct, 0), 100);
    figure.hpFill.style.width = `${pct}%`;
    figure.nameplate.classList.toggle('nameplate--dead', figure.last.dead);
  }
}
