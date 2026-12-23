/**
 * Progression part of the world HUD (M4 §7): the XP bar at the bottom of the screen, fed by the
 * `progress` owner message; all texts via i18n keys. The stats panel of M4 is a part of the
 * character window since M4.14 (`ui/character-window`).
 */
import type { ProgressMessage } from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';
import { el } from './dom';
import { xpBarModel } from './progress-model';

export interface ProgressHud {
  readonly elements: HTMLElement[];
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

  return {
    elements: [xpBar],
    setProgress(next) {
      const model = xpBarModel(next);
      xpBar.hidden = false;
      xpBar.dataset.cap = String(model.atCap);
      fill.style.width = `${model.fillPct}%`;
      label.textContent = t(model.labelKey, model.labelParams);
      xpBar.setAttribute('aria-valuenow', String(Math.round(model.fillPct)));
    },
    mountBoostBadge(badge) {
      label.after(badge);
    },
  };
}
