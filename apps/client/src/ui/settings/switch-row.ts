/**
 * A row of the settings with a switch. Only the switch itself reacts: the text beside it is read, and a click on it must
 * not change anything (owner, 25 December 2026), so the row is no `label`; the switch still has the text as its name.
 */
import { el } from '../dom';

let rowCounter = 0;

export interface SwitchRow {
  readonly element: HTMLElement;
  readonly input: HTMLInputElement;
}

export function createSwitchRow(text: string, className = '', textId?: string): SwitchRow {
  return rowOf('settings__checkbox', { type: 'checkbox' }, text, className, textId);
}

/** One of several (`name`) under each other, by the same rule: only the round button reacts. */
export function createRadioRow(text: string, name: string, value: string): SwitchRow {
  return rowOf('settings__radio', { type: 'radio', name, value }, text);
}

function rowOf(
  inputClass: string,
  attrs: Record<string, string>,
  text: string,
  className = '',
  textId?: string,
): SwitchRow {
  const id = textId ?? `switch-row-${++rowCounter}`;
  const input = el('input', { className: inputClass, attrs: { ...attrs, 'aria-labelledby': id } });
  const element = el(
    'div',
    { className: `settings__toggle ${className}`.trim() },
    input,
    el('span', { className: 'settings__toggle-text', text, attrs: { id } }),
  );
  return { element, input };
}
