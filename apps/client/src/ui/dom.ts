/**
 * Tiny DOM builder for the overlay UI. Text always goes through `textContent` (never innerHTML)
 * and no inline `style` attributes are written: the CSP allows only stylesheet rules (setting
 * `element.style.*` from script is fine).
 */
import type { Translate } from '../i18n/translator';
import type { FormError } from './forms';

export interface ElementProps {
  className?: string;
  text?: string;
  attrs?: Record<string, string>;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElementProps = {},
  ...children: Array<Node | null | undefined>
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props.className) element.className = props.className;
  if (props.text !== undefined) element.textContent = props.text;
  for (const [name, value] of Object.entries(props.attrs ?? {})) element.setAttribute(name, value);
  for (const child of children) if (child) element.append(child);
  return element;
}

/** A screen mounted into the HUD's screen slot. */
export interface Screen {
  readonly element: HTMLElement;
  destroy?(): void;
}

/** Shows a translated error in an alert element, or hides it for `null`. */
export function showError(target: HTMLElement, t: Translate, error: FormError | null): void {
  target.hidden = error === null;
  target.textContent = error ? t(error.i18nKey, error.params) : '';
}

/** Alert paragraph for form errors (hidden until used). */
export function errorBox(className = 'form__error'): HTMLParagraphElement {
  const box = el('p', { className, attrs: { role: 'alert' } });
  box.hidden = true;
  return box;
}

/** Labelled input; returns the wrapper and the input. */
export function field(
  label: string,
  attrs: Record<string, string>,
): { wrapper: HTMLLabelElement; input: HTMLInputElement } {
  const input = el('input', { className: 'field__input', attrs });
  const wrapper = el(
    'label',
    { className: 'field' },
    el('span', { className: 'field__label', text: label }),
    input,
  );
  return { wrapper, input };
}

export function button(
  text: string,
  onClick: () => void,
  className = 'button',
  type: 'button' | 'submit' = 'button',
): HTMLButtonElement {
  const element = el('button', { className, text, attrs: { type } });
  if (type === 'button') element.addEventListener('click', onClick);
  return element;
}

/** Left edge of an element in local px, inside the zoom of the HUD; null = it is not on screen. */
export function leftInHud(element: HTMLElement | null | undefined): number | null {
  if (!element) return null;
  const { left, width } = element.getBoundingClientRect();
  return width > 0 ? Math.round((left * element.offsetWidth) / width) : null;
}
