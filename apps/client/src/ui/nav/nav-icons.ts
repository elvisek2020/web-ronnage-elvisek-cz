/**
 * Line icons of the minimap buttons (24×24, `currentColor`, decorative – the button's
 * `aria-label` carries the meaning). `createElementNS`, no innerHTML (CSP).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

const NAV_ICONS = {
  plus: ['M12 5.5v13M5.5 12h13'],
  minus: ['M5.5 12h13'],
  // Compass needle in a ring: "the map turns with the camera".
  rotate: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 6.5l2.5 5.5-2.5 5.5-2.5-5.5z'],
  map: ['M3.5 6.5l5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2z', 'M9 4.5v13M15 6.5v13'],
} as const;

export type NavIconName = keyof typeof NAV_ICONS;

export function navIcon(name: NavIconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `icon nav-icon nav-icon--${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const d of NAV_ICONS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
