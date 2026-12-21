/**
 * Mob figures (M3): one procedural creature per `state.mobs` entry (only mobs in the area of
 * interest are in the state), drawn from an interpolation buffer like other players, with a DOM
 * nameplate (name + level, HP bar while selected), walk bob and leg swing, attack lunge, hit
 * flash, and a fall + fade when the mob dies (the server removes the corpse after `corpse_s`).
 */
import { Group, type Scene } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { MobSnapshot } from '../net';
import type { Translate } from '../i18n/translator';
import { safeColor } from '../util/color';
import { nameplateVisible, type PickCandidate, type TabCandidate } from '../util/targeting';
import { buildCreature, creatureModelOf, poseLegs, type Creature } from './creatures';
import { EntityFx } from './entity-fx';
import { InterpolationBuffer } from './interpolation';
import { lerpAngle, smoothingFactor } from './smoothing';
import { bobOffset, bobPhaseStep } from './walk-bob';

const BOB_FADE_RATE = 10;
const TURN_RATE = 14;
/** Gap between the creature's top and its nameplate (m, at scale 1). */
const NAMEPLATE_GAP = 0.35;
/** Scale bounds (content is validated, this only guards against a broken state). */
const MIN_SCALE = 0.2;
const MAX_SCALE = 5;

interface MobFigure {
  root: Group;
  creature: Creature;
  fx: EntityFx;
  label: CSS2DObject;
  nameplate: HTMLElement;
  hpFill: HTMLElement;
  hpBar: HTMLElement;
  buffer: InterpolationBuffer;
  last: MobSnapshot;
  scale: number;
  x: number;
  z: number;
  y: number;
  heading: number;
  bobPhase: number;
  bobAmount: number;
}

export function clampScale(scale: number): number {
  return Number.isFinite(scale) ? Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE) : 1;
}

export class MobFigures {
  private readonly figures = new Map<number, MobFigure>();
  private selected: number | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly t: Translate,
  ) {}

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
    figure.fx.setDead(mob.dead, nowMs);
    if (previous.level !== mob.level || previous.nameKey !== mob.nameKey) this.writeLabel(figure);
    this.writeHp(figure);
  }

  remove(id: number): void {
    const figure = this.figures.get(id);
    if (!figure) return;
    figure.label.removeFromParent();
    this.scene.remove(figure.root);
    for (const material of figure.creature.materials) material.dispose();
    this.figures.delete(id);
    if (this.selected === id) this.selected = null;
  }

  clear(): void {
    for (const id of [...this.figures.keys()]) this.remove(id);
  }

  /** Shows the HP bar on the nameplate of the selected mob. */
  setSelected(id: number | null): void {
    const previous = this.selected === null ? undefined : this.figures.get(this.selected);
    if (previous) previous.hpBar.hidden = true;
    this.selected = id;
    const figure = id === null ? undefined : this.figures.get(id);
    if (figure) {
      figure.hpBar.hidden = false;
      this.writeHp(figure);
    }
  }

  lunge(id: number, nowMs: number): boolean {
    const figure = this.figures.get(id);
    figure?.fx.lunge(nowMs);
    return figure !== undefined;
  }

  flash(id: number, nowMs: number): boolean {
    const figure = this.figures.get(id);
    figure?.fx.flash(nowMs);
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

  /** Moves every mob for the frame; `focus` is the own character (nameplate distance). */
  update(
    dtS: number,
    nowMs: number,
    heightAt: (x: number, z: number) => number,
    focus: { x: number; z: number } | null,
  ): void {
    const fade = smoothingFactor(dtS, BOB_FADE_RATE);
    const turn = smoothingFactor(dtS, TURN_RATE);
    for (const figure of this.figures.values()) {
      const pose = figure.buffer.sample(nowMs);
      if (pose) {
        const walked = Math.hypot(pose.x - figure.x, pose.z - figure.z);
        figure.x = pose.x;
        figure.z = pose.z;
        if (walked < 2) {
          figure.bobPhase = (figure.bobPhase + bobPhaseStep(walked / figure.scale)) % (Math.PI * 2);
        }
        const moving = pose.moving && !figure.last.dead;
        figure.bobAmount += ((moving ? 1 : 0) - figure.bobAmount) * fade;
        figure.heading = lerpAngle(figure.heading, pose.heading, turn);
      }
      figure.y = heightAt(figure.x, figure.z);
      figure.root.position.set(figure.x, figure.y, figure.z);
      figure.root.rotation.y = figure.heading;
      figure.creature.body.position.y = bobOffset(figure.bobPhase, figure.bobAmount) * 0.6;
      poseLegs(figure.creature.legs, figure.bobPhase, figure.bobAmount);
      figure.fx.apply(nowMs);
      figure.label.visible = focus
        ? nameplateVisible(Math.hypot(figure.x - focus.x, figure.z - focus.z))
        : true;
    }
  }

  private add(mob: MobSnapshot): MobFigure {
    const creature = buildCreature(creatureModelOf(mob.model), safeColor(mob.color));
    const scale = clampScale(mob.scale);
    const root = new Group();
    root.name = `mob:${mob.id}`;
    const scaled = new Group();
    scaled.scale.setScalar(scale);
    scaled.add(creature.body);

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
    const nameplate = document.createElement('div');
    nameplate.className = 'nameplate nameplate--mob';
    nameplate.append(nameText, levelText, hpBar);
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
      fx: new EntityFx(creature.body, creature.materials, true),
      label,
      nameplate,
      hpFill,
      hpBar,
      buffer: new InterpolationBuffer(),
      last: { ...mob },
      scale,
      x: mob.x,
      z: mob.z,
      y: 0,
      heading: mob.heading,
      bobPhase: 0,
      bobAmount: 0,
    };
    this.figures.set(mob.id, figure);
    this.writeLabel(figure);
    if (mob.id === this.selected) hpBar.hidden = false;
    return figure;
  }

  private writeLabel(figure: MobFigure): void {
    const [name, level] = figure.nameplate.children;
    if (name) name.textContent = this.t(figure.last.nameKey);
    if (level) {
      level.textContent = this.t('ui.combat.nameplate_level', { level: figure.last.level });
    }
  }

  private writeHp(figure: MobFigure): void {
    const pct = Math.min(Math.max(figure.last.hpPct, 0), 100);
    figure.hpFill.style.width = `${pct}%`;
    figure.nameplate.classList.toggle('nameplate--dead', figure.last.dead);
  }
}
