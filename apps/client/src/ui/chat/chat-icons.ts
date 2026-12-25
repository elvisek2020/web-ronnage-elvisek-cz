/**
 * Own inline icons of the chat collapse (header button and the collapsed tab): 24×24 viewBox,
 * stroked with `currentColor`, decorative (`aria-hidden`; the button label carries the meaning).
 * Same drawing rules as `ui/icons.ts`, built with `createElementNS` (no innerHTML, CSP-safe).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

const CHAT_ICONS = {
  /** Chevron down to a bar: hide the panel. */
  collapse: ['M6.5 9.5l5.5 5.5 5.5-5.5', 'M5.5 19.5h13'],
  /** The same the other way (M6.7, the folded line under fingers). */
  expand: ['M6.5 14.5l5.5-5.5 5.5 5.5', 'M5.5 4.5h13'],
  /** Speech bubble: the collapsed tab. */
  bubble: [
    'M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-7.5L7 20v-3.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5z',
    'M8 10h8M8 13h5',
  ],
} as const;

export type ChatIconName = keyof typeof CHAT_ICONS;

/** A decorative `<svg class="icon icon--chat-<name>">`. */
export function chatIcon(name: ChatIconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `icon icon--chat-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const d of CHAT_ICONS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
