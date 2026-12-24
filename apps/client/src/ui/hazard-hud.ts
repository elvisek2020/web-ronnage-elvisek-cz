/**
 * M4.18 (docs/milestones/M4.18.md §2.6): what the own character on ground that hurts sees in the HUD: a square
 * chip with a flame first in the row of own effects, an orange edge of the screen that flares with every
 * burn, and one sentence for screen readers per contact. The server decides everything
 * (`hazard_state`, `combat_events` with `hazard`).
 */
import type { WorldGuide } from '@ronnage/content-schema';
import type { Translate } from '../i18n/translator';
import { el } from './dom';
import { icon } from './icons';
import './styles/hazard.css';

/** One flare of the edge (ms). */
export const EDGE_FLARE_MS = 250;

export interface HazardHud {
  /** `hazard_state`: null = the ground is harmless again. */
  set(hazard: string | null): void;
  /** The own character was burnt just now. */
  burned(): void;
  /** Every frame: the row of effects is rebuilt with every new effect, the chip stays first in it. */
  update(): void;
  destroy(): void;
}

/** Share of the maximum health per second, null for a ground this build does not know. */
export const burnShare = (guide: WorldGuide | null, hazard: string): number | null =>
  guide?.hazards?.[hazard]?.hpPctPerS ?? null;

export function createHazardHud(options: {
  t: Translate;
  /** The world screen. */
  host: HTMLElement;
  guide: WorldGuide | null;
}): HazardHud {
  const { t, host, guide } = options;
  const edge = el('div', { className: 'hazard-edge', attrs: { 'aria-hidden': 'true' } });
  const spoken = el('p', { className: 'hazard-spoken', attrs: { role: 'status' } });
  host.prepend(edge);
  host.append(spoken);
  const chip = el(
    'span',
    {
      className: 'effect-icon effect-icon--harmful effect-icon--hazard',
      attrs: { role: 'listitem', 'data-testid': 'hazard-chip' },
    },
    icon('flame'),
  );
  const row = host.querySelector('.effect-row--self');
  let current: string | null = null;

  const update = () => {
    if (current !== null && row && row.firstElementChild !== chip) row.prepend(chip);
  };

  return {
    set(hazard) {
      if (hazard === current) return;
      current = hazard;
      edge.classList.toggle('is-on', hazard !== null);
      spoken.textContent = hazard === null ? '' : t('ui.hazard.alert');
      if (hazard === null) {
        chip.remove();
        return;
      }
      const name = t(`hazard.${hazard}.name`);
      const share = burnShare(guide, hazard);
      const title = share === null ? name : t('ui.hazard.hint', { name, percent: share });
      chip.title = title;
      chip.setAttribute('aria-label', title);
      update();
    },
    burned() {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      edge.animate([{ opacity: 1 }, { opacity: current === null ? 0 : 0.45 }], {
        duration: EDGE_FLARE_MS,
        easing: 'ease-out',
      });
    },
    update,
    destroy() {
      chip.remove();
      edge.remove();
      spoken.remove();
    },
  };
}
