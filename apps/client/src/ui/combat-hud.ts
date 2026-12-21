/**
 * Combat part of the world HUD (M3 §7): own HP/MP bars, the target frame, the attack button and
 * the death overlay with the respawn button. All texts via i18n keys.
 */
import type { ConBand } from '@ronnage/content-schema';
import { CON_BANDS } from '@ronnage/content-schema';
import type { VitalsMessage } from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';
import { button, el } from './dom';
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
}

export interface CombatHud {
  readonly elements: HTMLElement[];
  setVitals(vitals: VitalsMessage): void;
  /** Level of the own character shown in the own frame (M4, from `progress`). */
  setLevel(level: number): void;
  setTarget(target: TargetInfo | null): void;
  setAutoAttacking(active: boolean): void;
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

  const hp = bar('bar--hp', t('ui.combat.hp'));
  const mp = bar('bar--mp', t('ui.combat.mp'));
  const attackButton = button(t('ui.combat.attack'), options.attack, 'button button--attack');
  attackButton.disabled = true;
  const ownLevel = el('span', { className: 'hud__own-level' });
  ownLevel.hidden = true;
  const own = el(
    'div',
    { className: 'hud__panel hud__vitals' },
    el('div', { className: 'hud__bars' }, ownLevel, hp.element, mp.element),
    attackButton,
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

  let hasTarget = false;
  let attackable = false;
  let dead = false;
  const updateAttackButton = () => {
    attackButton.disabled = !hasTarget || !attackable || dead;
  };

  return {
    elements: [own, target, death],
    setVitals(vitals) {
      hp.fill.style.width = `${barPercent(vitals.hp, vitals.maxHp)}%`;
      hp.value.textContent = t('ui.combat.bar_value', { value: vitals.hp, max: vitals.maxHp });
      mp.fill.style.width = `${barPercent(vitals.mp, vitals.maxMp)}%`;
      mp.value.textContent = t('ui.combat.bar_value', { value: vitals.mp, max: vitals.maxMp });
    },
    setLevel(level) {
      ownLevel.hidden = false;
      ownLevel.textContent = t('ui.progress.level', { level });
    },
    setTarget(info) {
      hasTarget = info !== null;
      attackable = info !== null && info.kind === 'mob' && !info.dead;
      updateAttackButton();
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
      attackButton.classList.toggle('button--active', active);
    },
    showDeath(killedBy) {
      dead = true;
      updateAttackButton();
      deathText.textContent =
        killedBy === null ? t('ui.death.killed') : t('ui.death.killed_by', { name: killedBy });
      if (death.hidden) {
        death.hidden = false;
        respawnButton.focus();
      }
    },
    hideDeath() {
      dead = false;
      updateAttackButton();
      death.hidden = true;
    },
    get deathShown() {
      return !death.hidden;
    },
  };
}
