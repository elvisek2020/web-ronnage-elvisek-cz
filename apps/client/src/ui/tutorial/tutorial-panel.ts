/**
 * M4.6 first-steps guide panel (docs/milestones/M4.6.md §7.9): a small HUD card on the left below
 * the info panel. `tutorialPanelContent` (pure, tested) turns a session view into texts; the DOM
 * part only writes them with `textContent` (never innerHTML, CSP-safe; no inline styles).
 *
 *   ┌ První kroky ············ Krok 1 z 6  ✕ ┐
 *   │ Pohyb                                   │
 *   │ Choď klávesami W A S D, nebo klikni …   │
 *   └─────────────────────────────────────────┘
 */
import type { Tutorial, TutorialSettingParam, TutorialStep } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import { primaryKeyText, type KeyBindings } from '../../input/keymap';
import { pageKeyName } from '../../input/page-key';
import type { ClickAttackMode } from '../../settings/settings-schema';
import { secondPageNeeded } from '../../skills/bar-pages';
import { el } from '../dom';
import { icon } from '../icons';
import { stepNumber, type TutorialProgress } from './tutorial-model';
import type { TutorialView } from './tutorial-session';

export interface TutorialPanelContent {
  /** `ui.tutorial.title`. */
  title: string;
  /** Step title, or `ui.tutorial.done_title`. */
  heading: string;
  /** Step text with the current key labels, or `ui.tutorial.done_text`. */
  text: string;
  /** `ui.tutorial.progress {step, total}`; null for the done message. */
  progress: string | null;
  /** Label of the dismiss button (`ui.tutorial.dismiss`); null for the done message. */
  dismiss: string | null;
  /** Done message (styling hook). */
  done: boolean;
}

/** ICU params of a step text: every `keys` param → the action's primary key label. */
export function stepKeyParams(
  keys: Readonly<Record<string, string>> | undefined,
  bindings: KeyBindings,
  t: Translate,
): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [param, action] of Object.entries(keys ?? {})) {
    if (!Object.hasOwn(bindings, action)) continue;
    params[param] = primaryKeyText(bindings, action as keyof KeyBindings, t);
  }
  return params;
}

/**
 * M4.8: ICU params every step text and title gets from the settings (`TUTORIAL_SETTING_PARAMS`):
 * `click_attack` = `controls.clickAttack`, so the attack step matches the left-click mode; M4.16:
 * `always_run` = `controls.alwaysRun`, so the run step says what R really does.
 */
export function stepSettingParams(
  clickAttack: ClickAttackMode,
  alwaysRun: boolean,
): Record<TutorialSettingParam, string> {
  return { click_attack: clickAttack, always_run: alwaysRun ? 'yes' : 'no' };
}

/** R2.1: the step at the buttons beside the bar, for a character with more skills than one page of it holds. */
const tellsOfPages = ({ trigger }: TutorialStep) =>
  secondPageNeeded() && trigger.type === 'open_panel' && trigger.panel === 'character';

function secondPageText(bindings: KeyBindings, t: Translate): string {
  const key = pageKeyName(bindings, t);
  return t('ui.skillbar.guide', { how: key === null ? 'switch' : 'key', page_key: key ?? '' });
}

/** Texts of the panel for a view; null when the panel is hidden. */
export function tutorialPanelContent(
  tutorial: Tutorial | null,
  view: TutorialView,
  progress: TutorialProgress | null,
  t: Translate,
  bindings: KeyBindings,
  clickAttack: ClickAttackMode = 'instant',
  alwaysRun = true,
): TutorialPanelContent | null {
  if (!tutorial || view.kind === 'hidden') return null;
  const title = t('ui.tutorial.title');
  if (view.kind === 'done') {
    return {
      title,
      heading: t('ui.tutorial.done_title'),
      text: t('ui.tutorial.done_text'),
      progress: null,
      dismiss: null,
      done: true,
    };
  }
  const step = tutorial.steps[view.stepIndex];
  if (!step) return null;
  const number = progress
    ? stepNumber(tutorial, progress)
    : { step: view.stepIndex + 1, total: tutorial.steps.length };
  const text = t(step.text_key, {
    ...stepSettingParams(clickAttack, alwaysRun),
    ...stepKeyParams(step.keys, bindings, t),
  });
  return {
    title,
    heading: t(step.title_key),
    text: tellsOfPages(step) ? `${text} ${secondPageText(bindings, t)}` : text,
    progress: t('ui.tutorial.progress', number),
    dismiss: t('ui.tutorial.dismiss'),
    done: false,
  };
}

export interface TutorialPanel {
  readonly element: HTMLElement;
  /** Renders the content (null = hide). */
  render(content: TutorialPanelContent | null): void;
}

/** The DOM card; `onDismiss` runs on the close button. */
export function createTutorialPanel(onDismiss: () => void): TutorialPanel {
  const title = el('span', { className: 'tutorial-panel__title' });
  const progress = el('span', { className: 'tutorial-panel__progress' });
  const dismiss = el('button', {
    className: 'tutorial-panel__dismiss',
    attrs: { type: 'button' },
  });
  dismiss.append(icon('close'));
  dismiss.addEventListener('click', (event) => {
    event.stopPropagation();
    onDismiss();
  });
  const heading = el('h3', { className: 'tutorial-panel__heading' });
  const text = el('p', { className: 'tutorial-panel__text' });
  const element = el(
    'section',
    { className: 'hud__panel tutorial-panel', attrs: { 'aria-live': 'polite' } },
    el('header', { className: 'tutorial-panel__head' }, title, progress, dismiss),
    heading,
    text,
  );
  element.hidden = true;

  return {
    element,
    render(content) {
      element.hidden = content === null;
      if (!content) return;
      element.classList.toggle('tutorial-panel--done', content.done);
      title.textContent = content.title;
      element.setAttribute('aria-label', content.title);
      progress.textContent = content.progress ?? '';
      progress.hidden = content.progress === null;
      dismiss.hidden = content.dismiss === null;
      if (content.dismiss !== null) {
        dismiss.setAttribute('aria-label', content.dismiss);
        dismiss.title = content.dismiss;
      }
      heading.textContent = content.heading;
      text.textContent = content.text;
    },
  };
}
