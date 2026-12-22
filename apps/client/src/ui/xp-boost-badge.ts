/**
 * M5.1 `XP ×N` badge (docs/milestones/M5.1.md §8.1): a small pill inside the XP bar while an XP
 * boost (weekend window or a manual GM/CLI boost) is active, with a tooltip saying until when or
 * that the game staff switched it on. Thin DOM; the view comes from `xpBoostBadgeView`.
 */
import type { EventEntry } from '../events/event-store';
import type { Translate } from '../i18n/translator';
import { el } from './dom';
import { xpBoostBadgeView } from './event-banner-model';

export interface XpBoostBadge {
  readonly element: HTMLElement;
  /** The active XP boost (null = none). */
  update(boost: EventEntry | null): void;
}

export function createXpBoostBadge(t: Translate): XpBoostBadge {
  const element = el('span', { className: 'xpbar__boost', attrs: { role: 'img' } });
  element.hidden = true;
  return {
    element,
    update(boost) {
      const view = xpBoostBadgeView(boost);
      element.hidden = view === null;
      if (!view) return;
      element.textContent = t(view.text.key, view.text.params);
      const title = view.title.map((line) => t(line.key, line.params)).join('\n');
      element.title = title;
      element.setAttribute('aria-label', title.replaceAll('\n', '. '));
    },
  };
}
