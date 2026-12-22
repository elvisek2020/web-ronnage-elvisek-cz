/**
 * Progression part of the world HUD (M4 §7): the XP bar at the bottom of the screen and the
 * character stats panel (hotkey C). Fed by the `progress` and `stats` owner messages; all texts
 * via i18n keys.
 */
import type { ProgressMessage, StatsMessage } from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';
import { el } from './dom';
import { statsPanelModel, xpBarModel, type StatValue } from './progress-model';

export interface ProgressHud {
  readonly elements: HTMLElement[];
  setProgress(progress: ProgressMessage): void;
  setStats(stats: StatsMessage): void;
  /** Opens or closes the stats panel; returns whether it is open now. */
  toggleStats(): boolean;
  readonly statsShown: boolean;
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

  const body = el('div', { className: 'stats__body' });
  const panel = el(
    'div',
    {
      className: 'hud__panel hud__stats',
      attrs: { role: 'dialog', 'aria-label': t('ui.stats.title') },
    },
    el('h2', { className: 'stats__title', text: t('ui.stats.title') }),
    body,
    el('p', { className: 'stats__hint', text: t('ui.stats.hint') }),
  );
  panel.hidden = true;

  let progress: ProgressMessage | null = null;
  let stats: StatsMessage | null = null;

  const valueText = (value: StatValue) =>
    typeof value === 'number' ? String(value) : t(value.key, value.params);

  const renderPanel = () => {
    if (panel.hidden) return;
    const sections = statsPanelModel(stats, progress).map((section) => {
      const list = el('dl', { className: 'stats__list' });
      for (const row of section.rows) {
        const term = el('dt', { className: 'stats__label', text: t(row.labelKey) });
        if (row.shortKey) {
          term.prepend(el('abbr', { className: 'stats__short', text: t(row.shortKey) }));
        }
        list.append(term, el('dd', { className: 'stats__value', text: valueText(row.value) }));
      }
      return el(
        'section',
        { className: 'stats__section' },
        section.titleKey
          ? el('h3', { className: 'stats__heading', text: t(section.titleKey) })
          : null,
        list,
      );
    });
    body.replaceChildren(...sections);
  };

  return {
    elements: [xpBar, panel],
    setProgress(next) {
      progress = next;
      const model = xpBarModel(next);
      xpBar.hidden = false;
      xpBar.dataset.cap = String(model.atCap);
      fill.style.width = `${model.fillPct}%`;
      label.textContent = t(model.labelKey, model.labelParams);
      xpBar.setAttribute('aria-valuenow', String(Math.round(model.fillPct)));
      renderPanel();
    },
    setStats(next) {
      stats = next;
      renderPanel();
    },
    toggleStats() {
      panel.hidden = !panel.hidden;
      renderPanel();
      return !panel.hidden;
    },
    get statsShown() {
      return !panel.hidden;
    },
    mountBoostBadge(badge) {
      label.after(badge);
    },
  };
}
