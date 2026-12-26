/**
 * M7 (docs/milestones/M7.md §9.6–§9.7): cast bars and effect icon rows of the world HUD.
 * - Own cast bar above the action bar (from `cast` + a local timer; "Přerušeno" after an
 *   interrupted `cast_end`), the target frame's cast bar (from the target's `casting`/`castMs`).
 * - Effect rows: the own character's above the HP gauge (M4.9; the HP orb before), the target's
 *   inside the target frame. Icon from the skill catalog, remaining time, buff / debuff border
 *   colour plus shape (round = helpful, square = harmful) for colour-blind players, tooltip with
 *   name, kind and time.
 * R2.1 (styles/fights.css): the bar of the target says whether an interrupt breaks the cast: gold with a notch in the middle,
 * or grey with a lock. Shape first, then colour. A gold one that was broken falls apart at its notch.
 * The models are pure (`skills/skill-state.ts`); this module only renders them.
 */
import type { SkillCatalog } from '@ronnage/content-schema';
import type { Translate } from '../i18n/translator';
import { skillOf } from '../skills/catalog';
import type { EffectIconModel } from '../skills/skill-state';
import { skillArt } from './art-icon';
import { el } from './dom';
import { icon } from './icons';

/** What a cast bar shows (null hides it). */
export interface CastBarView {
  skillId: string;
  fraction: number;
  remainingMs: number;
  interrupted: boolean;
  /** M6.1: own words instead of a skill (channel at a quest object). */
  label?: string;
  /** M4.16: the character still walks into range for this skill; the bar becomes the cast bar then. */
  walking?: true;
  /** R2.1, target only: a skill with `interrupt` breaks it. */
  interruptible?: boolean;
  /** R2.1, target only: an own interrupt has just done nothing to it. */
  held?: boolean;
}

export interface CastBar {
  readonly element: HTMLElement;
  set(view: CastBarView | null, catalog: SkillCatalog | null): void;
}

/** `own`: "Sesíláš: Jiskrová runa" + seconds; `target`: the skill name + seconds. */
export function createCastBar(t: Translate, variant: 'own' | 'target'): CastBar {
  const fill = el('span', { className: 'cast-bar__fill' });
  const art = el('span', { className: 'cast-bar__art', attrs: { 'aria-hidden': 'true' } });
  const label = el('span', { className: 'cast-bar__label' });
  const time = el('span', { className: 'cast-bar__time' });
  // R2.1: the body of the bar with its notch, apart from the picture, which stands out of it.
  const track = el('span', { className: 'cast-bar__track' }, fill);
  const lock = el('span', { className: 'cast-bar__lock', attrs: { 'aria-hidden': 'true' } });
  lock.append(icon('lock'));
  const element = el(
    'div',
    {
      className: `cast-bar cast-bar--${variant}`,
      attrs: { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' },
    },
    ...(variant === 'target' ? [track, art, label, time, lock] : [fill, art, label, time]),
  );
  element.hidden = true;
  let lastKey = '';
  return {
    element,
    set(view, catalog) {
      if (element.hidden !== (view === null)) element.hidden = view === null;
      if (!view) {
        lastKey = '';
        return;
      }
      const entry = skillOf(catalog, view.skillId);
      const name = entry ? t(entry.nameKey) : '';
      const own = view.label ?? '';
      const walking = view.walking === true;
      const { interruptible } = view;
      const held = view.held === true;
      const key = `${view.skillId}|${view.interrupted}|${walking}|${own}|${interruptible}|${held}`;
      if (key !== lastKey) {
        lastKey = key;
        label.textContent = view.interrupted
          ? t('ui.cast.interrupted')
          : held
            ? t('ui.fights.cannot_break')
            : own !== ''
              ? own
              : walking
                ? t('ui.skill_approach.bar', { name })
                : t(variant === 'own' ? 'ui.cast.casting' : 'ui.cast.target_casting', { name });
        const breaks =
          interruptible === undefined || view.interrupted || held
            ? ''
            : ` · ${t(interruptible ? 'ui.fights.can_break' : 'ui.fights.cannot_break')}`;
        element.setAttribute('aria-label', label.textContent + breaks);
        element.classList.toggle('cast-bar--gold', interruptible === true);
        element.classList.toggle('cast-bar--grey', interruptible === false);
        element.classList.toggle('cast-bar--interrupted', view.interrupted);
        element.classList.toggle('cast-bar--held', held);
        element.classList.toggle('cast-bar--quest', own !== '');
        element.classList.toggle('cast-bar--walking', walking);
        art.replaceChildren(...(entry ? [skillArt(view.skillId, entry.icon)] : []));
      }
      element.style.setProperty('--cast', view.fraction.toFixed(3));
      if (view.walking) element.removeAttribute('aria-valuenow');
      else element.setAttribute('aria-valuenow', String(Math.round(view.fraction * 100)));
      const seconds = Math.max(view.remainingMs / 1000, 0);
      const text =
        view.interrupted || view.walking
          ? ''
          : t('ui.cast.remaining', { seconds: Math.round(seconds * 10) / 10 });
      if (time.textContent !== text) time.textContent = text;
    },
  };
}

export interface EffectRow {
  readonly element: HTMLElement;
  set(icons: readonly EffectIconModel[], catalog: SkillCatalog | null): void;
}

const KIND_KEYS: Record<EffectIconModel['kind'], string> = {
  buff: 'ui.buffs.kind_buff',
  debuff: 'ui.buffs.kind_debuff',
  dot: 'ui.buffs.kind_dot',
  hot: 'ui.buffs.kind_hot',
};

interface IconView {
  element: HTMLElement;
  time: HTMLElement;
  skillId: string;
}

/** A row of effect icons (`self` above the HP gauge, `target` in the target frame). */
export function createEffectRow(t: Translate, variant: 'self' | 'target'): EffectRow {
  const element = el('div', {
    className: `effect-row effect-row--${variant}`,
    attrs: {
      role: 'list',
      'aria-label': t(variant === 'self' ? 'ui.buffs.label_self' : 'ui.buffs.label_target'),
      'data-testid': `effects-${variant}`,
    },
  });
  element.hidden = true;
  let views: IconView[] = [];
  return {
    element,
    set(icons, catalog) {
      if (element.hidden !== (icons.length === 0)) element.hidden = icons.length === 0;
      // Rebuild only when the set of skills changed; times update in place.
      const same =
        views.length === icons.length && views.every((v, i) => v.skillId === icons[i]?.skillId);
      if (!same) {
        views = icons.map((model) => {
          const entry = skillOf(catalog, model.skillId);
          const time = el('span', { className: 'effect-icon__time' });
          const item = el('span', {
            className: `effect-icon effect-icon--${model.harmful ? 'harmful' : 'helpful'} effect-icon--${model.kind}`,
            attrs: { role: 'listitem', 'data-skill': model.skillId },
          });
          if (entry) {
            item.append(skillArt(model.skillId, entry.icon, 'effect-icon__icon'));
          }
          item.append(el('span', { className: 'effect-icon__drain' }), time);
          return { element: item, time, skillId: model.skillId };
        });
        element.replaceChildren(...views.map((v) => v.element));
      }
      icons.forEach((model, i) => {
        const view = views[i];
        if (!view) return;
        const entry = skillOf(catalog, model.skillId);
        const remaining = t(model.remaining.key, model.remaining.params);
        if (view.time.textContent !== remaining) view.time.textContent = remaining;
        view.element.style.setProperty('--left', model.fraction.toFixed(3));
        view.element.classList.toggle('effect-icon--root', model.root);
        const lines = [
          entry ? t(entry.nameKey) : model.skillId,
          t(KIND_KEYS[model.kind]),
          ...(model.root ? [t('ui.buffs.rooted')] : []),
          ...(model.stagger ? [t('ui.fights.staggered')] : []),
          remaining,
        ];
        const title = lines.join('\n');
        if (view.element.title !== title) {
          view.element.title = title;
          view.element.setAttribute('aria-label', lines.join(', '));
        }
      });
    },
  };
}
