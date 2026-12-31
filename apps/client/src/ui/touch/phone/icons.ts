/** Line icons only a phone has (24 × 24, the family of `ui/touch/icons.ts`). */
const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  grid: 'M4.5 4.5h5.5v5.5H4.5zM14 4.5h5.5v5.5H14zM4.5 14h5.5v5.5H4.5zM14 14h5.5v5.5H14z',
  menu: 'M4 6.5h16M4 12h16M4 17.5h16',
  turn: 'M7 3.5h6a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5zM9 17.75h2M17.5 7.5c2 1 3 2.7 3 5M18.5 11l2 1.7 1.8-1.900',
} as const;

export function phoneIcon(name: keyof typeof ICONS, className = 'phone-icon'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}
