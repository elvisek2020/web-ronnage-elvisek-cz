/**
 * M4.12 (docs/milestones/M4.12.md §7.2): DOM helpers of the admin menu „Správa hry“ – the one
 * self-contained button system (`.admin-btn` primary/secondary/danger, compact; never the shell
 * `.button*` classes), inputs of the same height, form rows (label above, `[control][actions]` on
 * one row) and preset chips (`aria-pressed`). Text only via `textContent` (`ui/dom.ts`).
 */
import type { Translate } from '../../i18n/translator';
import type { AdminText } from '../../admin/admin-model';
import { button, el } from '../dom';

/**
 * Round 3: severity is part of the system – `caution` (amber outline) for the reversible sanctions
 * (mute, kick) and their entry „Sankce…“, `danger` (red) only for a ban and destructive confirms.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'caution' | 'danger';

/** One button of the admin system (`.admin-btn`; never the shell `.button*` classes). */
export function adminButton(
  text: string,
  onClick: () => void,
  variant: ButtonVariant = 'secondary',
  compact = false,
): HTMLButtonElement {
  const classes = ['admin-btn'];
  if (variant !== 'secondary') classes.push(`admin-btn--${variant}`);
  if (compact) classes.push('admin-btn--compact');
  return button(text, onClick, classes.join(' '));
}

let fieldSeq = 0;

export function adminInput(attrs: Record<string, string>, narrow = false): HTMLInputElement {
  fieldSeq += 1;
  return el('input', {
    className: narrow ? 'admin-input admin-input--narrow' : 'admin-input',
    attrs: { id: `admin-field-${fieldSeq}`, ...attrs },
  });
}

export function adminSelect(attrs: Record<string, string> = {}, extra = ''): HTMLSelectElement {
  fieldSeq += 1;
  return el('select', {
    className: extra ? `admin-select ${extra}` : 'admin-select',
    attrs: { id: `admin-field-${fieldSeq}`, ...attrs },
  });
}

/**
 * Round 3: a select in the system's look – the native arrow is hidden (`appearance: none`) and the
 * wrapper draws a chevron in the shell colours. Returns the wrapper; the select stays the control.
 */
export function selectBox(select: HTMLSelectElement): HTMLSpanElement {
  return el('span', { className: 'admin-select-box' }, select);
}

/**
 * Round 3: a checkbox in the system's look (`appearance: none`, gold/red box with a check mark),
 * centred on its label's first line.
 */
export function adminCheck(
  label: string,
  testId: string,
): { element: HTMLLabelElement; box: HTMLInputElement } {
  const box = el('input', {
    className: 'admin-check__box',
    attrs: { type: 'checkbox', 'data-testid': testId },
  });
  const element = el(
    'label',
    { className: 'admin-check' },
    box,
    el('span', { className: 'admin-check__text', text: label }),
  );
  return { element, box };
}

/**
 * M4.15: an on/off switch with its label and hint (`role="switch"`). It never flips by itself: `set`
 * shows the state somebody else decided (the server); `locked` = a change is on its way
 * (`aria-disabled` instead of `disabled`, so the keyboard focus is not lost meanwhile).
 */
export function adminSwitch(
  label: string,
  hint: string,
  testId: string,
  onClick: () => void,
): { element: HTMLButtonElement; set(on: boolean, locked: boolean): void } {
  fieldSeq += 1;
  const labelId = `admin-field-${fieldSeq}-label`;
  const hintId = `admin-field-${fieldSeq}-hint`;
  const element = el(
    'button',
    {
      className: 'admin-switch',
      attrs: {
        type: 'button',
        role: 'switch',
        'aria-checked': 'false',
        'aria-labelledby': labelId,
        'aria-describedby': hintId,
        'data-testid': testId,
      },
    },
    el(
      'span',
      { className: 'admin-switch__track', attrs: { 'aria-hidden': 'true' } },
      el('span', { className: 'admin-switch__thumb' }),
    ),
    el(
      'span',
      { className: 'admin-switch__text' },
      el('span', { className: 'admin-switch__label', text: label, attrs: { id: labelId } }),
      el('span', { className: 'admin-switch__hint', text: hint, attrs: { id: hintId } }),
    ),
  );
  element.addEventListener('click', onClick);
  return {
    element,
    set(on, locked) {
      element.setAttribute('aria-checked', String(on));
      if (locked) element.setAttribute('aria-disabled', 'true');
      else element.removeAttribute('aria-disabled');
    },
  };
}

export function labelFor(text: string, control: HTMLElement): HTMLLabelElement {
  return el('label', { className: 'admin__label', text, attrs: { for: control.id } });
}

/**
 * A form field: label above its control (columns of `.admin-form--cols`, dialogs). `labelled` = the
 * element the label points to when `control` is a wrapper (an input with its unit).
 */
export function formField(
  label: string,
  control: HTMLElement,
  labelled: HTMLElement = control,
): HTMLDivElement {
  return el('div', { className: 'admin-form__field' }, labelFor(label, labelled), control);
}

/** A form row: label above, `[control][actions]` on one row, hint/error lines below. */
export function formRow(
  label: string | null,
  controls: HTMLElement[],
  below: HTMLElement[] = [],
  testId?: string,
): HTMLDivElement {
  const first = controls[0];
  const row = el(
    'div',
    { className: 'admin-form__row', attrs: testId ? { 'data-testid': testId } : {} },
    ...controls,
  );
  return el(
    'div',
    { className: 'admin-form' },
    label !== null && first ? labelFor(label, first) : null,
    row,
    ...below,
  );
}

/** Sets the tooltip, or removes it for an empty text (round 3: why a button is off). */
export function setTitle(node: HTMLElement, text: string): void {
  if (text) node.setAttribute('title', text);
  else node.removeAttribute('title');
}

export function muted(text: string): HTMLParagraphElement {
  return el('p', { className: 'admin__muted', text });
}

export function errorLine(): HTMLParagraphElement {
  const node = el('p', { className: 'admin__error', attrs: { role: 'alert' } });
  node.hidden = true;
  return node;
}

export function showError(node: HTMLElement, text: string | null): void {
  node.hidden = text === null;
  node.textContent = text ?? '';
}

/** Translates a pure model text. */
export function tx(t: Translate, text: AdminText): string {
  return t(text.key, text.params);
}

/** Preset chips (`aria-pressed`), one choice at a time. */
export function chipGroup<T>(
  label: string,
  entries: { text: string; value: T; testId?: string }[],
  same: (a: T, b: T) => boolean,
  onPick: (value: T) => void,
): { element: HTMLElement; set(value: T | null): void } {
  const nodes = entries.map((entry) => {
    const node = adminButton(entry.text, () => onPick(entry.value), 'secondary', true);
    node.setAttribute('aria-pressed', 'false');
    if (entry.testId) node.setAttribute('data-testid', entry.testId);
    return node;
  });
  const element = el(
    'div',
    { className: 'admin__chips', attrs: { role: 'group', 'aria-label': label } },
    ...nodes,
  );
  return {
    element,
    set(value) {
      entries.forEach((entry, index) => {
        const pressed = value !== null && same(entry.value, value);
        nodes[index]?.setAttribute('aria-pressed', String(pressed));
      });
    },
  };
}

/** A number input with its unit after it („min“), one control height (round 2). */
export function withUnit(control: HTMLInputElement, unit: string): HTMLSpanElement {
  return el(
    'span',
    { className: 'admin-unit' },
    control,
    el('span', { className: 'admin-unit__text', text: unit, attrs: { 'aria-hidden': 'true' } }),
  );
}

/**
 * A short value with a compact „Kopírovat“ button (round 2: the account reference is the only
 * cross-reference for CLI work). Without the Clipboard API the value stays selectable text only.
 */
export function copyableValue(
  value: string,
  labels: { copy: string; copied: string; title: string },
): HTMLSpanElement {
  const text = el('span', { className: 'admin__mono', text: value });
  const clipboard =
    typeof navigator !== 'undefined' && navigator.clipboard ? navigator.clipboard : null;
  if (!clipboard) return el('span', { className: 'admin__copy' }, text);
  // An inline text action (`.admin__link`), not a button of the system: it sits inside a line of
  // text and must not change the line height.
  const node = button(
    labels.copy,
    () => {
      void clipboard.writeText(value).then(
        () => {
          node.textContent = labels.copied;
          setTimeout(() => {
            node.textContent = labels.copy;
          }, COPY_FEEDBACK_MS);
        },
        () => undefined,
      );
    },
    'admin__link',
  );
  node.setAttribute('title', labels.title);
  node.setAttribute('data-testid', 'admin-copy');
  return el('span', { className: 'admin__copy' }, text, node);
}

/** How long „Zkopírováno“ stays on a copy button. */
const COPY_FEEDBACK_MS = 1_500;

/** The focused element when it lies strictly inside `container`, else null. */
function focusedIn(container: HTMLElement): HTMLElement | null {
  const doc = (globalThis as { document?: Document }).document;
  const active = doc?.activeElement;
  if (!active || active === container || !container.contains(active)) return null;
  return active as HTMLElement;
}

/** Attribute value inside a double-quoted CSS attribute selector. */
function cssString(value: string): string {
  return value.replace(/["\\]/gu, (char) => `\\${char}`);
}

/**
 * Round 4: rebuilds `container` (a render that replaces its children) and keeps the keyboard focus.
 * When the focused node was inside and got replaced, the new node with the same keys gets the focus:
 * `keyAttrs` are read from the focused node or its nearest ancestor below `container`, outermost
 * first (`['data-name', 'data-action']` = the same action in the same row). Nothing matching →
 * `fallback`. Without a focused node inside the container nothing moves, so a render never steals
 * the focus from elsewhere.
 */
export function keepFocus(
  container: HTMLElement,
  rebuild: () => void,
  keyAttrs: readonly string[],
  fallback?: () => HTMLElement | null,
): void {
  const active = focusedIn(container);
  let selector = '';
  if (active) {
    let previous: Element | null = null;
    for (const attr of keyAttrs) {
      let owner: Element | null = active;
      while (owner && owner !== container && !owner.hasAttribute(attr)) owner = owner.parentElement;
      if (!owner || owner === container) continue;
      const part = `[${attr}="${cssString(owner.getAttribute(attr) ?? '')}"]`;
      selector += previous === null || owner === previous ? part : ` ${part}`;
      previous = owner;
    }
  }
  rebuild();
  if (!active || container.contains(active)) return;
  const next =
    (selector ? container.querySelector<HTMLElement>(selector) : null) ?? fallback?.() ?? null;
  next?.focus();
}
