/**
 * M4.18 (docs/milestones/M4.18.md §7): where the own character stands as two numbers („412-188“), for staff who asked
 * for it in „Správa hry“. At the bottom left beside the run pill; a click copies the code for a report.
 */
import type { Translate } from '../i18n/translator';
import { locationCode } from '../util/location-code';
import { el } from './dom';
import { copyText } from './perf-monitor/copy-text';

export interface LocationPill {
  readonly element: HTMLElement;
  /** Null hides it. */
  update(at: { x: number; z: number } | null): void;
}

export function createLocationPill(options: {
  t: Translate;
  copied: (code: string) => void;
  /** Tests: a fake clipboard. */
  copy?: (text: string) => Promise<boolean>;
}): LocationPill {
  const { t, copied, copy = copyText } = options;
  const element = el('button', {
    className: 'hud__location',
    attrs: { type: 'button', 'data-testid': 'location-code' },
  });
  element.hidden = true;
  let code = '';
  // The focus stays where it was: `Enter` goes on opening the chat.
  element.addEventListener('mousedown', (event) => event.preventDefault());
  element.addEventListener('click', () => {
    const text = code;
    void copy(text).then((done) => {
      if (done) copied(text);
    });
  });
  return {
    element,
    update(at) {
      if (element.hidden !== (at === null)) element.hidden = at === null;
      const next = at === null ? code : locationCode(at);
      if (next === code) return;
      code = next;
      element.textContent = code;
      const title = t('ui.location.title', { code });
      element.title = title;
      element.setAttribute('aria-label', title);
    },
  };
}
