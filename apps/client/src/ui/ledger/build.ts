/**
 * M6 (docs/modules/client-ledger.md): node builder of the „Runová kniha“ windows on top of
 * `ui/dom.ts`. CSP: no `innerHTML`, no `style` attributes; numbers reach the sheets as custom
 * properties (`setVars`). ARIA states are always written as `true` / `false`, never left empty.
 */
export type Kid = Node | string | null | undefined | false | readonly Kid[];
export type Attrs = Readonly<Record<string, string | number | boolean | null | undefined>>;

function flatten(kids: readonly Kid[]): (Node | string)[] {
  return kids.flatMap((kid) => {
    if (kid === null || kid === undefined || kid === false || kid === '') return [];
    return Array.isArray(kid) ? flatten(kid as readonly Kid[]) : [kid as Node | string];
  });
}

function setAttrs(element: Element, attrs: Attrs): void {
  for (const [name, value] of Object.entries(attrs)) {
    if (value === null || value === undefined) continue;
    if (name.startsWith('aria-')) element.setAttribute(name, String(value));
    else if (value !== false) element.setAttribute(name, value === true ? '' : String(value));
  }
}

/** `h('button', 'rl-tab', { type: 'button' }, 'Zboží')`. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  attrs: Attrs = {},
  ...kids: Kid[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className !== '') element.className = className;
  setAttrs(element, attrs);
  element.append(...flatten(kids));
  return element;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function s<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...kids: Node[]
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  setAttrs(element, attrs);
  element.append(...kids);
  return element;
}

export const path = (d: string, attrs: Attrs = {}): SVGPathElement => s('path', { d, ...attrs });

export function setVars(
  element: HTMLElement,
  vars: Readonly<Record<string, string | number>>,
): void {
  for (const [name, value] of Object.entries(vars)) element.style.setProperty(name, String(value));
}

/** Writes a text only when it changed (live regions speak on every write). */
export function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** Replaces the children (nulls are left out). */
export function setKids(element: Element, ...kids: Kid[]): void {
  element.replaceChildren(...flatten(kids));
}

/** Focus without scrolling; `ring` false = after a mouse press (browsers that know the option). */
export function focusOn(element: HTMLElement | null | undefined, ring = true): void {
  const options: FocusOptions & { focusVisible?: boolean } = { preventScroll: true };
  if (!ring) options.focusVisible = false;
  element?.focus(options);
}
