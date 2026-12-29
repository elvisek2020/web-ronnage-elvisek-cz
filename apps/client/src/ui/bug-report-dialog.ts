/**
 * „Zpětná vazba“ dialog (P1, faults as well as ideas, ADR 0019, docs/milestones/P1.md §8), opened from the Esc game menu
 * as a centred overlay (focus trap, Esc closes). The player writes what happened and may pick a
 * category; the technical context (version, zone, position, window size, recent client errors)
 * is attached as the privacy note says. The logic lives in `bug-report-model.ts`.
 */
import {
  BUG_REPORT_CATEGORIES,
  BUG_REPORT_LIMITS,
  bugReportReference,
  type BugReportRequest,
  type BugReportResponse,
  type BugReportView,
  type ClientErrorEntry,
} from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';
import {
  buildBugReport,
  bugReportFailure,
  categoryFromValue,
  descriptionCounter,
  validateDescription,
} from './bug-report-model';
import { button, el, errorBox, showError } from './dom';
import type { OverlayHandle, OverlayHost } from './overlay';
import { fixedShellPanel } from './shell-panel';

/** Where the player was when the dialog opened (nulls outside the world). */
export interface BugReportWorldContext {
  characterId: string | null;
  zoneId: string | null;
  position: { x: number; z: number } | null;
  /** What the player sees, null without a picture of the world. */
  view: BugReportView | null;
}

export interface BugReportDialogOptions {
  t: Translate;
  overlays: OverlayHost;
  /** `__APP_VERSION__`. */
  clientVersion: string;
  /** Captured when the dialog opens (the bug is usually where the player stands now). */
  context: BugReportWorldContext;
  /** Recent client errors, read when the report is sent. */
  errors: () => readonly ClientErrorEntry[];
  /** M4.16: text of „Monitor výkonu“, null while it is off. */
  performance?: string | null;
  /** CSS pixel size of the window, read when the report is sent. */
  viewport?: () => { width: number; height: number } | null;
  /** `POST /api/bug-report` (through `session.withAccessToken`); rejects with an `ApiError`. */
  submit: (body: BugReportRequest) => Promise<BugReportResponse>;
  /** After the dialog closed (any way). */
  onClosed?: () => void;
}

let dialogCounter = 0;

function browserViewport(): { width: number; height: number } | null {
  if (typeof window === 'undefined') return null;
  return { width: window.innerWidth, height: window.innerHeight };
}

export function openBugReportDialog(options: BugReportDialogOptions): OverlayHandle {
  const { t } = options;
  const id = `bug-report-${++dialogCounter}`;
  let handle: OverlayHandle | null = null;
  const close = () => handle?.close();

  const description = el('textarea', {
    className: 'field__input bug-report__text',
    attrs: {
      id: `${id}-text`,
      name: 'description',
      rows: '6',
      // The wire cap of the raw text; the code point limit is shown by the counter and checked
      // before sending (a hard maxlength would silently cut pasted text).
      maxlength: String(BUG_REPORT_LIMITS.descriptionMaxLength * 2),
      'aria-describedby': `${id}-hint ${id}-counter`,
      'data-autofocus': '',
    },
  });
  const hint = el('span', {
    className: 'field__hint',
    text: t('ui.bug_report.description_hint', {
      min: BUG_REPORT_LIMITS.descriptionMinLength,
      max: BUG_REPORT_LIMITS.descriptionMaxLength,
    }),
    attrs: { id: `${id}-hint` },
  });
  const counter = el('span', {
    className: 'bug-report__counter',
    attrs: { id: `${id}-counter` },
  });
  const updateCounter = () => {
    const value = descriptionCounter(description.value);
    counter.textContent = t(value.i18nKey, value.params);
    counter.classList.toggle('bug-report__counter--over', value.over);
  };
  description.addEventListener('input', updateCounter);
  updateCounter();

  const category = el('select', {
    className: 'field__input bug-report__category',
    attrs: { id: `${id}-category`, name: 'category' },
  });
  category.append(el('option', { text: t('ui.bug_report.category_none'), attrs: { value: '' } }));
  for (const value of BUG_REPORT_CATEGORIES) {
    category.append(el('option', { text: t(`ui.bug_report.category.${value}`), attrs: { value } }));
  }

  const error = errorBox();
  const submit = el('button', {
    className: 'button button--primary',
    text: t('ui.bug_report.submit'),
    attrs: { type: 'submit' },
  });
  const cancel = button(t('ui.bug_report.cancel'), close, 'button button--ghost');

  const fields = el(
    'div',
    { className: 'form' },
    el('p', { className: 'bug-report__intro', text: t('ui.bug_report.intro') }),
    el(
      'div',
      { className: 'field' },
      el('label', {
        className: 'field__label',
        text: t('ui.bug_report.description'),
        attrs: { for: `${id}-text` },
      }),
      description,
      el('div', { className: 'bug-report__meta' }, hint, counter),
    ),
    el(
      'div',
      { className: 'field' },
      el('label', {
        className: 'field__label',
        text: t('ui.bug_report.category_label'),
        attrs: { for: `${id}-category` },
      }),
      category,
    ),
    options.context.view
      ? el('p', { className: 'panel__note', text: t('ui.bug_report.view') })
      : null,
    el('p', { className: 'panel__note', text: t('ui.bug_report.privacy') }),
    options.performance
      ? el('p', { className: 'panel__note', text: t('ui.monitor.attached') })
      : null,
  );
  const form = el(
    'form',
    { className: 'form bug-report__form', attrs: { novalidate: '' } },
    fields,
    error,
    el('div', { className: 'shell-panel__actions bug-report__actions' }, cancel, submit),
  );

  let sending = false;
  const setSending = (next: boolean) => {
    sending = next;
    submit.disabled = next;
    cancel.disabled = next;
    description.readOnly = next;
    category.disabled = next;
    submit.textContent = t(next ? 'ui.bug_report.sending' : 'ui.bug_report.submit');
    form.setAttribute('aria-busy', String(next));
  };

  const body = el('div', { className: 'bug-report__body' }, form);

  const showSent = (response: BugReportResponse) => {
    const closeButton = button(t('ui.bug_report.close'), close, 'button button--primary');
    body.replaceChildren(
      el('p', {
        className: 'panel__message bug-report__sent',
        text: t('ui.bug_report.sent', { ref: bugReportReference(response.id) }),
        attrs: { role: 'status' },
      }),
      el('div', { className: 'shell-panel__actions' }, closeButton),
    );
    closeButton.focus();
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (sending) return;
    const problem = validateDescription(description.value);
    if (problem) {
      showError(error, t, problem);
      description.setAttribute('aria-invalid', 'true');
      description.focus();
      return;
    }
    description.removeAttribute('aria-invalid');
    showError(error, t, null);
    const request = buildBugReport({
      description: description.value,
      category: categoryFromValue(category.value),
      clientVersion: options.clientVersion,
      ...options.context,
      viewport: (options.viewport ?? browserViewport)(),
      errors: options.errors(),
      performance: options.performance ?? null,
    });
    setSending(true);
    options.submit(request).then(
      (response) => {
        if (handle?.closed) return;
        showSent(response);
      },
      (failure: unknown) => {
        if (handle?.closed) return;
        setSending(false);
        showError(error, t, bugReportFailure(failure));
      },
    );
  });

  const element = fixedShellPanel(
    'bug-report',
    fields,
    el('h2', { className: 'shell-panel__title', text: t('ui.bug_report.title') }),
    body,
  );

  handle = options.overlays.open({
    content: element,
    label: t('ui.bug_report.title'),
    variant: 'center',
    // A stray click next to the dialog must not throw the written text away.
    closeOnScrim: false,
    onClose: () => options.onClosed?.(),
  });
  return handle;
}
