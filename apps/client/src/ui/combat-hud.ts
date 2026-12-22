/**
 * Combat part of the world HUD (M3 §7): own vitals, the target frame, the attack control and the
 * death overlay with the respawn button. All texts via i18n keys.
 * M4.8 (ADR 0025): sit / stand and the "Odpočíváš (regenerace ×N)" indicator, both driven by
 * `sit_state` (`rest-model.ts`).
 * M4.8.1: the bottom vitals panel became a red HP orb (left), the action bar (attack, sit,
 * three empty skill slots; `action-bar.ts`) and a blue MP orb (right, `orbs.ts`), with the level
 * badge and the rest chip above the bar centre (styles/orbs.css).
 * M7 (docs/milestones/M7.md §9.4–§9.7): the configurable action bar (hotbar entries, skill slots
 * with cooldown sweep, GCD shading, no-mana tint, level lock), the own cast bar above the bar,
 * the own effect icons above the HP orb and the target's cast bar and effect icons in the target
 * frame. Time-dependent parts are read from a `SkillHudSource` on every animation frame (cast
 * bars) and ten times a second (bar, effect rows).
 */
import type { ConBand } from '@ronnage/content-schema';
import { CON_BANDS } from '@ronnage/content-schema';
import type { SitStateMessage, VitalsMessage } from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';
import {
  boundKeyText,
  createActionBar,
  initialActionBarState,
  type ActionBarState,
  type AttackStyle,
} from './action-bar';
import { button, el } from './dom';
import type { HotbarDragPayload } from './hotbar-drag';
import { createOrb } from './orbs';
import { createCastBar, createEffectRow, type CastBarView } from './skill-hud';
import type { EffectIconModel, Timer } from '../skills/skill-state';
import { restIndicatorModel } from './rest-model';
import './styles/orbs.css';
import './styles/skills.css';
import { targetOfLine, type TargetOf } from './target-model';

/** What the target frame shows. */
export interface TargetInfo {
  /** Display name (already translated for mobs). */
  name: string;
  level: number;
  hpPct: number;
  dead: boolean;
  kind: 'mob' | 'player';
  /** M4.5: difficulty band for the own level (mobs; null = none shown). */
  con: ConBand | null;
  /** M4.5: the mob attacks on sight. */
  aggressive: boolean;
  /** M4.5: who the mob attacks (null = nobody or not a mob). */
  targetOf: TargetOf | null;
}

export interface CombatHudOptions {
  t: Translate;
  /** Attack button: auto-attack the current target. */
  attack: () => void;
  /** Death overlay button: return to town. */
  respawn: () => void;
  /** M4.8: the sit / stand button (the server decides, `sit_state` answers). */
  toggleSit: () => void;
  /** M4.8.1: icon of the attack slot (sword / staff); default melee. */
  attackStyle?: AttackStyle;
  /**
   * M7: a slot (0-based) was activated by a click; absent = attack / sit slots call `attack` /
   * `toggleSit` (the M4.8.1 behaviour).
   */
  activateSlot?: (slot: number) => void;
  /** M7: right click on a slot (clear it). */
  clearSlot?: (slot: number) => void;
  /** M7: something dropped onto a slot (skill book row or another slot). */
  dropOnSlot?: (slot: number, payload: HotbarDragPayload) => void;
  /** M7: number of bar slots (`balance.skills.hotbar_slots`, default 5). */
  slots?: number;
}

/** M7: the slow-changing skill context of the action bar. */
export type SkillBarContext = Partial<
  Pick<ActionBarState, 'entries' | 'slotKeys' | 'skillBookKey' | 'catalog' | 'known' | 'level'>
>;

/** M7: time-dependent skill state, read by the HUD while it animates. */
export interface SkillHudSource {
  /** Running cooldowns, the GCD and the own cast's skill at `nowMs`. */
  timers(nowMs: number): {
    cooldowns: Readonly<Record<string, Timer>>;
    gcd: Timer | null;
    casting: string | null;
  };
  ownCast(nowMs: number): CastBarView | null;
  selfEffects(nowMs: number): EffectIconModel[];
  targetEffects(nowMs: number): EffectIconModel[];
  targetCast(nowMs: number): CastBarView | null;
}

export interface CombatHud {
  readonly elements: HTMLElement[];
  setVitals(vitals: VitalsMessage): void;
  /** Level of the own character shown in the own frame (M4, from `progress`). */
  setLevel(level: number): void;
  setTarget(target: TargetInfo | null): void;
  setAutoAttacking(active: boolean): void;
  /** M4.8: the last `sit_state` (null = none yet in this room). */
  setSitState(state: SitStateMessage | null): void;
  /**
   * M4.8: display text of the `sit` key (`primaryKeyText`) for the slot hint and tooltip; the
   * "unbound" text or null hides the hint.
   */
  setSitKey(keyText: string | null): void;
  /** M4.8.1: display text of the `attack` key, same rules as `setSitKey`. */
  setAttackKey(keyText: string | null): void;
  /** M7: hotbar entries, slot keys, catalog, known skills, level (re-renders the bar). */
  setSkillContext(context: SkillBarContext): void;
  /** M7: where cooldowns, casts and effects are read from (null = none: static bar). */
  setSkillSource(source: SkillHudSource | null): void;
  /** M7: the current bar entries (what a slot key activates). */
  readonly entries: ActionBarState['entries'];
  /** Shows the death overlay; `killedBy` is the killer's display name if known. */
  showDeath(killedBy: string | null): void;
  hideDeath(): void;
  readonly deathShown: boolean;
}

/** Fill of a bar in percent (0..100), 0 for a non-positive maximum. */
export function barPercent(value: number, max: number): number {
  if (!(max > 0) || !Number.isFinite(value)) return 0;
  return Math.min(Math.max((value / max) * 100, 0), 100);
}

function bar(className: string, label: string) {
  const fill = el('div', { className: 'bar__fill' });
  const value = el('span', { className: 'bar__value' });
  const element = el(
    'div',
    { className: `bar ${className}` },
    fill,
    el('span', { className: 'bar__label', text: label }),
    value,
  );
  return { element, fill, value };
}

export function createCombatHud(options: CombatHudOptions): CombatHud {
  const { t } = options;

  const hp = createOrb('hp', t);
  const mp = createOrb('mp', t);
  const slots: ActionBarState = initialActionBarState(options.attackStyle ?? 'melee');
  const activate = (slot: number) => {
    if (options.activateSlot) {
      options.activateSlot(slot);
      return;
    }
    const entry = slots.entries[slot];
    if (entry?.type === 'action') (entry.id === 'attack' ? options.attack : options.toggleSit)();
  };
  const actionBar = createActionBar({
    t,
    activate,
    ...(options.clearSlot ? { clear: options.clearSlot } : {}),
    ...(options.dropOnSlot ? { drop: options.dropOnSlot } : {}),
    ...(options.slots ? { slots: options.slots } : {}),
  });
  // M7: own cast bar (above the bar), own effects (above the HP orb), target cast + effects.
  const ownCast = createCastBar(t, 'own');
  const selfEffects = createEffectRow(t, 'self');
  const targetCast = createCastBar(t, 'target');
  const targetEffects = createEffectRow(t, 'target');
  const ownLevel = el('span', { className: 'action-bar__level', attrs: { role: 'img' } });
  ownLevel.hidden = true;
  // M4.8 rest indicator: a chip above the bar centre (same text, role and test id as before).
  const restIndicator = el('span', {
    className: 'hud__rest',
    attrs: { role: 'status', 'data-testid': 'rest-indicator' },
  });
  restIndicator.hidden = true;
  const own = el(
    'div',
    { className: 'combat-hud', attrs: { 'data-testid': 'combat-hud' } },
    hp.element,
    el(
      'div',
      { className: 'combat-hud__center' },
      ownCast.element,
      el('div', { className: 'action-bar__top' }, restIndicator, ownLevel),
      actionBar.element,
    ),
    mp.element,
    hp.note,
    selfEffects.element,
  );

  const targetName = el('strong', { className: 'target__name' });
  const targetLevel = el('span', { className: 'target__level' });
  const targetBar = bar('bar--target', '');
  const targetDead = el('span', { className: 'target__dead', text: t('ui.combat.target_dead') });
  // M4.5: aggression marker (glyph from controls.css), target of target.
  const targetAggro = el('span', {
    className: 'target__aggro',
    attrs: {
      role: 'img',
      'aria-label': t('ui.target.aggressive'),
      title: t('ui.target.aggressive'),
    },
  });
  targetAggro.hidden = true;
  const targetOf = el('span', { className: 'target__of' });
  targetOf.hidden = true;
  const target = el(
    'div',
    { className: 'hud__panel hud__target', attrs: { 'aria-live': 'polite' } },
    el('div', { className: 'target__head' }, targetAggro, targetName, targetLevel),
    targetBar.element,
    targetDead,
    targetOf,
    targetCast.element,
    targetEffects.element,
  );
  target.hidden = true;

  const deathText = el('p', { className: 'death__text' });
  const respawnButton = button(
    t('ui.death.respawn'),
    options.respawn,
    'button button--primary death__respawn',
  );
  const death = el(
    'div',
    { className: 'hud__panel hud__death', attrs: { role: 'alertdialog' } },
    el('h2', { className: 'death__title', text: t('ui.death.title') }),
    deathText,
    el('p', { className: 'death__hint', text: t('ui.death.hint') }),
    respawnButton,
  );
  death.hidden = true;

  const unbound = t('ui.keybind.unbound');
  if (options.slots && options.slots !== slots.entries.length) {
    slots.entries = Array.from({ length: options.slots }, (_, i) => slots.entries[i] ?? null);
    slots.slotKeys = Array.from({ length: options.slots }, () => null);
  }
  let source: SkillHudSource | null = null;
  const render = () => {
    if (source) Object.assign(slots, source.timers(performance.now()));
    actionBar.render(slots);
    own.classList.toggle('combat-hud--attacking', slots.autoAttacking && !slots.dead);
    own.classList.toggle('combat-hud--sitting', slots.sitState?.sitting === true && !slots.dead);
    own.classList.toggle('combat-hud--dead', slots.dead);
    const indicator = slots.dead ? null : restIndicatorModel(slots.sitState);
    restIndicator.hidden = indicator === null;
    restIndicator.textContent = indicator ? t(indicator.key, indicator.params) : '';
  };
  render();

  // M7: the animation loop (cast bars every frame, bar and effect rows ten times a second). It
  // runs while the HUD is in the document and stops for good once it was removed.
  const SLOW_MS = 100;
  let lastSlow = Number.NEGATIVE_INFINITY;
  let mounted = false;
  let wasActive = false;
  const frame = () => {
    if (own.isConnected) mounted = true;
    else if (mounted) return;
    const now = performance.now();
    if (source) {
      ownCast.set(source.ownCast(now), slots.catalog);
      targetCast.set(target.hidden ? null : source.targetCast(now), slots.catalog);
      if (now - lastSlow >= SLOW_MS) {
        lastSlow = now;
        const timers = source.timers(now);
        const active =
          timers.gcd !== null ||
          timers.casting !== null ||
          Object.keys(timers.cooldowns).length > 0;
        // Re-render while timers run and once more when they stopped (clears the sweep).
        if (active || wasActive) render();
        wasActive = active;
        selfEffects.set(source.selfEffects(now), slots.catalog);
        targetEffects.set(target.hidden ? [] : source.targetEffects(now), slots.catalog);
      }
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(frame);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(frame);

  return {
    elements: [own, target, death],
    setVitals(vitals) {
      hp.set(vitals.hp, vitals.maxHp);
      mp.set(vitals.mp, vitals.maxMp);
      slots.mp = vitals.mp;
      render();
      own.classList.toggle('combat-hud--low-hp', hp.model?.low === true);
    },
    setLevel(level) {
      ownLevel.hidden = false;
      ownLevel.textContent = t('ui.progress.level', { level });
      ownLevel.title = t('ui.action_bar.level_label', { level });
      ownLevel.setAttribute('aria-label', ownLevel.title);
    },
    setTarget(info) {
      slots.hasTarget = info !== null;
      slots.attackable = info !== null && info.kind === 'mob' && !info.dead;
      slots.targetDead = info?.dead === true;
      render();
      target.hidden = info === null;
      if (!info) return;
      target.dataset.kind = info.kind;
      targetName.textContent = info.name;
      targetLevel.textContent = t('ui.combat.nameplate_level', { level: info.level });
      for (const band of CON_BANDS) {
        targetLevel.classList.toggle(`target__level--con-${band}`, info.con === band);
      }
      if (info.con) {
        const label = t('ui.target.con_label', { band: t(`ui.target.con.${info.con}`) });
        targetLevel.title = label;
        targetLevel.setAttribute('aria-label', `${targetLevel.textContent}, ${label}`);
      } else {
        targetLevel.removeAttribute('title');
        targetLevel.removeAttribute('aria-label');
      }
      targetAggro.hidden = !info.aggressive;
      const ofLine = info.dead ? null : targetOfLine(info.targetOf);
      targetOf.hidden = ofLine === null;
      targetOf.textContent = ofLine ? t(ofLine.key, ofLine.params) : '';
      targetOf.classList.toggle('target__of--self', info.targetOf?.kind === 'self');
      targetBar.fill.style.width = `${barPercent(info.hpPct, 100)}%`;
      targetBar.value.textContent = t('ui.combat.bar_value', {
        value: Math.round(info.hpPct),
        max: 100,
      });
      targetDead.hidden = !info.dead;
      targetBar.element.hidden = info.dead;
    },
    setAutoAttacking(active) {
      slots.autoAttacking = active;
      render();
    },
    setSitState(state) {
      slots.sitState = state;
      render();
    },
    setSitKey(keyText) {
      slots.sitKey = boundKeyText(keyText, unbound);
      render();
    },
    setAttackKey(keyText) {
      slots.attackKey = boundKeyText(keyText, unbound);
      render();
    },
    setSkillContext(context) {
      if (context.entries) slots.entries = context.entries;
      if (context.slotKeys) {
        slots.slotKeys = context.slotKeys.map((key) => boundKeyText(key, unbound));
      }
      if (context.skillBookKey !== undefined) {
        slots.skillBookKey = boundKeyText(context.skillBookKey, unbound);
      }
      if (context.catalog !== undefined) slots.catalog = context.catalog;
      if (context.known !== undefined) slots.known = context.known;
      if (context.level !== undefined) slots.level = context.level;
      render();
    },
    setSkillSource(next) {
      source = next;
      if (!next) {
        slots.cooldowns = {};
        slots.gcd = null;
        slots.casting = null;
        ownCast.set(null, slots.catalog);
        targetCast.set(null, slots.catalog);
        selfEffects.set([], slots.catalog);
        targetEffects.set([], slots.catalog);
      }
      render();
    },
    get entries() {
      return slots.entries;
    },
    showDeath(killedBy) {
      slots.dead = true;
      render();
      deathText.textContent =
        killedBy === null ? t('ui.death.killed') : t('ui.death.killed_by', { name: killedBy });
      if (death.hidden) {
        death.hidden = false;
        respawnButton.focus();
      }
    },
    hideDeath() {
      slots.dead = false;
      render();
      death.hidden = true;
    },
    get deathShown() {
      return !death.hidden;
    },
  };
}
