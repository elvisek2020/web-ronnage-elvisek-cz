/** Line icons of the touch buttons (24 × 24, `currentColor`, the family of `ui/icons.ts`); the words beside them say what they are. */
const SVG_NS = 'http://www.w3.org/2000/svg';

const TOUCH_ICONS = {
  // The next target: a sight.
  sight: [
    'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14z',
    'M12 2v5.5M12 16.5V22M2 12h5.5M16.5 12H22',
    'M12 12h.01',
  ],
  // Stand still.
  halt: [
    'M7.5 6h9A1.5 1.5 0 0 1 18 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 16.5v-9A1.5 1.5 0 0 1 7.5 6z',
  ],
  take: [
    'M18 11V6.25a1.75 1.75 0 0 0-3.5 0V11',
    'M14.5 10.5V4.25a1.75 1.75 0 0 0-3.5 0v6.25',
    'M11 10.5V6.25a1.75 1.75 0 0 0-3.5 0V14',
    'M18 8.25a1.75 1.75 0 0 1 3.5 0V14a7.5 7.5 0 0 1-7.5 7.5h-1.6a7.5 7.5 0 0 1-5.4-2.3l-3.4-3.55a1.75 1.75 0 0 1 2.45-2.5L7.5 14.5',
  ],
  talk: ['M4 5.5h16V16h-9l-4.5 3.5V16H4z', 'M8 9.5h8M8 12.5h5'],
  // A thing that answers to a touch.
  use: [
    'M10.5 13V7.75a1.75 1.75 0 0 1 3.5 0V12l4.2.95a2 2 0 0 1 1.55 2.2l-.55 4.1a2 2 0 0 1-2 1.75h-4.4a2 2 0 0 1-1.6-.8L7.4 15.1a1.6 1.6 0 0 1 2.35-2.15z',
    'M7.6 9.2a5 5 0 1 1 9.3 0',
  ],
  read: [
    'M12 6.75C10 5.25 7.25 4.75 3.75 5v13.25c3.5-.25 6.25.25 8.25 1.75 2-1.5 4.75-2 8.25-1.75V5c-3.5-.25-6.25.25-8.25 1.75z',
    'M12 6.75V20',
  ],
  run: [
    'M15 2.75a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8z',
    'M6 9.75l3.25-2.5 4.25 1.5-2.75 5.25 3.5 2.75-1.25 4.75',
    'M10.75 14l-1.5 3.25H4.75',
    'M13.5 8.75l2 3h3.75',
  ],
  walk: [
    'M12.75 2.5a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8z',
    'M8 12.5l1.25-3.75L12 8l.25 6 2.5 3 .75 4.5',
    'M11.25 13.5l-.75 3.75-2.25 4.25',
    'M12 8.5l2 2.75 2.5.75',
  ],
  close: ['M6 6l12 12M18 6L6 18'],
  more: ['M5.5 12h.01M12 12h.01M18.5 12h.01'],
} as const;

export type TouchIconName = keyof typeof TOUCH_ICONS;

export function touchIcon(name: TouchIconName, className = 'icon'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  const attributes = {
    viewBox: '0 0 24 24',
    class: `${className} touch-icon--${name}`,
    'aria-hidden': 'true',
    focusable: 'false',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  };
  for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, value);
  for (const d of TOUCH_ICONS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
