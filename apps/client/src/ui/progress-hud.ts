/**
 * Progression part of the world HUD (M4 §7): the XP bar at the bottom of the screen and the level
 * beside the name in the status box, both fed by the `progress` owner message; all texts via i18n
 * keys. The stats panel of M4 is a part of the character window since M4.14 (`ui/character-window`).
 */
import type { ProgressMessage } from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';
import { el } from './dom';
import { xpBarModel } from './progress-model';

export interface ProgressHud {
  readonly elements: HTMLElement[];
  /** Level of the own character for the status box; hidden until the first `progress`. */
  readonly level: HTMLElement;
  setProgress(progress: ProgressMessage): void;
  /** M5.1: places the `XP ×N` badge inside the XP bar, after its label (ui/xp-boost-badge.ts). */
  mountBoostBadge(element: HTMLElement): void;
}

export function createProgressHud(t: Translate): ProgressHud {
  const fill = el('div', { className: 'xpbar__fill' });
  const label = el('span', { className: 'xpbar__label' });
  const xpBar = el(
    'div',
    {
      className: 'xpbar',
      attrs: { role: 'progressbar', 'aria-label': t('ui.progress.xp_label') },
    },
    fill,
    label,
  );
  // Hidden until the first `progress` arrives.
  xpBar.hidden = true;
  const level = el('span', { className: 'hud__level' });
  level.hidden = true;

  return {
    elements: [xpBar],
    level,
    setProgress(next) {
      const model = xpBarModel(next);
      xpBar.hidden = false;
      xpBar.dataset.cap = String(model.atCap);
      fill.style.width = `${model.fillPct}%`;
      label.textContent = t(model.labelKey, model.labelParams);
      xpBar.setAttribute('aria-valuenow', String(Math.round(model.fillPct)));
      level.hidden = false;
      level.textContent = t('ui.status_box.level', { level: next.level });
    },
    mountBoostBadge(badge) {
      label.after(badge);
    },
  };
}
