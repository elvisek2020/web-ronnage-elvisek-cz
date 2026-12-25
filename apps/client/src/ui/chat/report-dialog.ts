/**
 * M4.7 "Nahlásit postavu" dialog (docs/milestones/M4.7.md §10.4, ADR 0023 §6): a category
 * (radios, required), an optional note (≤ 200 code points, counter) and the privacy hint (the
 * server attaches the character's recent chat lines, nothing else). Sends `report_player`; the
 * answer comes as `social_result` (chat notice + HUD toast). Centred overlay: Esc closes it.
 */
import { CHAT_LIMITS, REPORT_CATEGORIES, type ReportCategory } from '@ronnage/protocol';
import type { ChatController } from '../../chat/chat-controller';
import type { Translate } from '../../i18n/translator';
import { button, el } from '../dom';
import type { OverlayHandle, OverlayHost } from '../overlay';
import { fixedShellPanel } from '../shell-panel';

export interface ReportDialogOptions {
  t: Translate;
  overlays: OverlayHost;
  controller: ChatController;
  name: string;
}

let dialogCounter = 0;

/** Code points of the note and whether the dialog may be sent (pure, unit-tested). */
export function reportFormState(
  category: ReportCategory | null,
  note: string,
): { count: number; over: boolean; canSubmit: boolean } {
  const count = [...note.trim()].length;
  const over = count > CHAT_LIMITS.maxReportNoteCodePoints;
  return { count, over, canSubmit: category !== null && !over };
}

export function openReportDialog(options: ReportDialogOptions): OverlayHandle {
  const { t, controller, name } = options;
  const id = `chat-report-${++dialogCounter}`;
  let handle: OverlayHandle | null = null;
  let category: ReportCategory | null = null;

  const radios = REPORT_CATEGORIES.map((value) => {
    const radio = el('input', {
      className: 'chat-report__radio',
      attrs: { type: 'radio', name: `${id}-category`, value },
    });
    radio.addEventListener('change', () => {
      if (radio.checked) category = value;
      refresh();
    });
    return el(
      'label',
      { className: 'chat-report__choice' },
      radio,
      el('span', { text: t(`ui.moderation.category.${value}`) }),
    );
  });
  const categories = el(
    'fieldset',
    { className: 'chat-report__categories' },
    el('legend', { className: 'field__label', text: t('ui.moderation.report_category') }),
    ...radios,
  );

  const note = el('textarea', {
    className: 'field__input chat-report__note',
    attrs: {
      id: `${id}-note`,
      rows: '3',
      maxlength: String(CHAT_LIMITS.maxReportNoteCodePoints * 4),
      'aria-describedby': `${id}-hint ${id}-counter`,
    },
  });
  const counter = el('span', { className: 'chat-report__counter', attrs: { id: `${id}-counter` } });
  note.addEventListener('input', () => refresh());

  const submit = el('button', {
    className: 'button button--primary',
    text: t('ui.moderation.report_submit'),
    attrs: { type: 'submit' },
  });
  const cancel = button(
    t('ui.moderation.report_cancel'),
    () => handle?.close(),
    'button button--ghost',
  );

  function refresh(): void {
    const state = reportFormState(category, note.value);
    counter.textContent = t('ui.chat.settings_blocked_count', {
      count: state.count,
      max: CHAT_LIMITS.maxReportNoteCodePoints,
    });
    counter.classList.toggle('chat-report__counter--over', state.over);
    submit.disabled = !state.canSubmit;
  }
  refresh();

  const fields = el(
    'div',
    { className: 'form' },
    categories,
    el(
      'div',
      { className: 'field' },
      el('label', {
        className: 'field__label',
        text: t('ui.moderation.report_note'),
        attrs: { for: `${id}-note` },
      }),
      note,
      el('div', { className: 'chat-report__meta' }, counter),
    ),
    el('p', {
      className: 'panel__note',
      text: t('ui.moderation.report_note_hint'),
      attrs: { id: `${id}-hint` },
    }),
  );
  const form = el(
    'form',
    { className: 'form chat-report__form', attrs: { novalidate: '' } },
    fields,
    el('div', { className: 'shell-panel__actions' }, cancel, submit),
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const state = reportFormState(category, note.value);
    if (!state.canSubmit || category === null) return;
    controller.report(name, category, note.value);
    handle?.close();
  });

  const content = fixedShellPanel(
    'chat-report',
    fields,
    el('h2', {
      className: 'shell-panel__title',
      text: t('ui.moderation.report_title', { name }),
    }),
    form,
  );
  handle = options.overlays.open({
    content,
    label: t('ui.moderation.report_title', { name }),
    variant: 'center',
    // A stray click next to the dialog must not throw the note away.
    closeOnScrim: false,
  });
  return handle;
}
