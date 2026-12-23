/**
 * M4.16 (docs/milestones/M4.16.md §8): the switch „Celá obrazovka“ of the tab Grafika. It is no setting: it
 * shows what the screen does (also after `Esc` or `F11`) and says how to leave it.
 */
import type { Translate } from '../../i18n/translator';
import { el } from '../dom';
import type { Fullscreen } from '../fullscreen';

export interface FullscreenRow {
  readonly nodes: readonly HTMLElement[];
  destroy(): void;
}

/** The usual line under the switch. Pure. */
export function fullscreenHintKey(fullscreen: Omit<Fullscreen, 'set' | 'onChange'>): string {
  if (!fullscreen.supported) return 'ui.fullscreen.unavailable';
  if (fullscreen.fills === 'window') {
    return fullscreen.shell ? 'ui.fullscreen.hint_window_app' : 'ui.fullscreen.hint_window';
  }
  return fullscreen.keepsEscape ? 'ui.fullscreen.hint_locked' : 'ui.fullscreen.hint';
}

export function createFullscreenRow(
  t: Translate,
  fullscreen: Fullscreen,
  id: string,
): FullscreenRow {
  const input = el('input', {
    className: 'settings__checkbox',
    attrs: { type: 'checkbox', 'aria-describedby': id, 'data-testid': 'setting-fullscreen' },
  });
  const hint = el('p', {
    className: 'settings__hint settings__hint--toggle',
    attrs: { id, role: 'status' },
  });
  /** Why the last click did nothing. */
  let problem: string | null = null;
  const render = () => {
    input.checked = fullscreen.on;
    input.disabled = !fullscreen.supported;
    hint.textContent = t(problem ?? fullscreenHintKey(fullscreen), { key: fullscreen.windowKey });
  };
  input.addEventListener('change', () => {
    void fullscreen.set(input.checked).then((result) => {
      problem = result === 'failed' ? 'ui.fullscreen.failed' : null;
      render();
    });
  });
  const off = fullscreen.onChange(() => {
    problem = null;
    render();
  });
  render();
  return {
    nodes: [
      el(
        'label',
        { className: 'settings__toggle' },
        input,
        el('span', { className: 'settings__toggle-text', text: t('ui.fullscreen.setting') }),
      ),
      hint,
    ],
    destroy: off,
  };
}
