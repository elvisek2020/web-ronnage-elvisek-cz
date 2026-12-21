/**
 * Inline line icons for the shell menus (M4.4 §3.2): 24×24 viewBox, stroked with `currentColor`,
 * decorative (`aria-hidden`; the button label carries the meaning). Built with
 * `createElementNS` (no innerHTML, CSP-safe).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Path data per icon (each string is one `<path d>`); drawn with round 1.75 px strokes. */
const ICONS = {
  play: ['M8 5.5v13l10.5-6.5z'],
  gear: [
    'M12 15.25a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5z',
    'M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.55-2-3.45-2.4.95a7.5 7.5 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.45a7.5 7.5 0 0 0-2.6 1.5l-2.4-.95-2 3.45 2 1.55a7.6 7.6 0 0 0 0 3l-2 1.55 2 3.45 2.4-.95a7.5 7.5 0 0 0 2.6 1.5l.4 2.45h4l.4-2.45a7.5 7.5 0 0 0 2.6-1.5l2.4.95 2-3.45z',
  ],
  keyboard: [
    'M3.5 6.5h17a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z',
    'M6.5 10h1M10 10h1M13.5 10h1M17 10h1M6.5 13.5h1M17 13.5h1M10 13.5h4',
  ],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5.5M12 7.75v.01'],
  logout: ['M14 4.5H6.5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1H14', 'M10.5 12h10M17 8.5l3.5 3.5-3.5 3.5'],
  door: ['M6 20.5V4.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v16', 'M3.5 20.5h17', 'M14.5 12.5v.01'],
  speaker: ['M4 9.5h3.5L12 5.5v13l-4.5-4H4z', 'M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11'],
  speaker_off: ['M4 9.5h3.5L12 5.5v13l-4.5-4H4z', 'M16 9.5l5 5M21 9.5l-5 5'],
  sparkle: [
    'M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z',
    'M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z',
  ],
  back: ['M19.5 12h-15M10 6.5L4.5 12l5.5 5.5'],
  menu: ['M4.5 7h15M4.5 12h15M4.5 17h15'],
  close: ['M6 6l12 12M18 6L6 18'],
} as const;

export type IconName = keyof typeof ICONS;

/** A decorative `<svg class="icon icon--<name>">`. */
export function icon(name: IconName, className = 'icon'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `${className} icon--${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const d of ICONS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
