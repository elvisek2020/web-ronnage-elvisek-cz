/**
 * A question over a screen of the shell, for a step nobody should take by a stray click. The focus starts on the way out, which Esc and
 * a click beside the dialog mean as well (`overlay.ts`).
 */
import { button, el } from './dom';
import type { OverlayHandle, OverlayHost } from './overlay';

export interface QuestionOptions {
  readonly overlays: OverlayHost;
  /** Texts, not keys. */
  readonly title: string;
  readonly text: string;
  readonly no: string;
  readonly yes: string;
  /** `<id>-cancel` and `<id>-confirm`. */
  readonly testId: string;
  /** The yes takes something away for good. */
  readonly danger?: boolean;
  /** Yes, once the dialog is gone. */
  readonly confirm: () => void;
  /** The dialog is gone, also without an answer; comes before `confirm`. */
  readonly onClosed?: () => void;
}

export function openQuestionDialog(options: QuestionOptions): OverlayHandle {
  const { testId } = options;
  const cancel = button(options.no, () => handle.close(), 'button button--ghost');
  cancel.setAttribute('data-autofocus', '');
  cancel.setAttribute('data-testid', `${testId}-cancel`);
  const confirm = button(
    options.yes,
    () => {
      handle.close();
      options.confirm();
    },
    options.danger === true ? 'button delete-dialog__confirm' : 'button button--primary',
  );
  confirm.setAttribute('data-testid', `${testId}-confirm`);
  const handle: OverlayHandle = options.overlays.open({
    content: el(
      'section',
      { className: 'shell-panel logout-dialog' },
      el('h2', { className: 'shell-panel__title', text: options.title }),
      el('p', { className: 'logout-dialog__text', text: options.text }),
      el('div', { className: 'shell-panel__actions' }, cancel, confirm),
    ),
    label: options.title,
    variant: 'center',
    ...(options.onClosed ? { onClose: options.onClosed } : {}),
  });
  return handle;
}

/** The same question for somebody who waits for the answer: every other way out means no. */
export function askQuestion(
  options: Omit<QuestionOptions, 'confirm' | 'onClosed'>,
): Promise<boolean> {
  return new Promise((answer) => {
    openQuestionDialog({
      ...options,
      confirm: () => answer(true),
      onClosed: () => queueMicrotask(() => answer(false)),
    });
  });
}
