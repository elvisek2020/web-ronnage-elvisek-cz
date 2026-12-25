/**
 * M6 (docs/milestones/M6-UI.md §3, §7): one drawing and one cloth colour per role of the people, for
 * the plate above the head, the minimap, the atlas and its legend (24 × 24 grid, 1.75 px strokes, the
 * line icon family of `ui/icons.ts`). The role is told by the shape, the colour only helps.
 */
import type { NpcRole } from '@ronnage/content-schema';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const ROLE_ICON_PATHS: Readonly<Record<NpcRole, readonly string[]>> = {
  // One sword with a broad blade: also in the 13 px disc of the minimap nothing but a weapon.
  weaponsmith: [
    'M20.5 3.5L16.2 4.6L8.25 12.5L11.5 15.75L19.4 7.8z',
    'M5.9 10.2L13.85 18.1',
    'M9.9 14.1L5.6 18.4',
    'M4.2 17.7L6.3 19.8',
  ],
  armourer: [
    'M12 3l7.5 3v5.25c0 4.6-3.1 8.1-7.5 9.75-4.4-1.65-7.5-5.15-7.5-9.75V6z',
    'M12 3v18M4.7 11h14.6',
  ],
  quartermaster: ['M4 4l12 12M20 4L8 16', 'M14 18l4-4M10 18l-4-4', 'M17 17l3 3M7 17l-3 3'],
  alchemist: [
    'M9.5 3.5h5M10.5 3.5v5.5l-5 8.5c-1 1.8 0 3 1.5 3h10c1.5 0 2.5-1.2 1.5-3l-5-8.5V3.5',
    'M7.8 14.5h8.4',
  ],
  innkeeper: [
    'M5 8h11v11.5H5z',
    'M16 10.5h2.5a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5H16',
    'M5 8c0-2 1.5-3 3-3 .8-1.5 3.7-1.5 4.5 0 2-.3 3.5 1 3.5 3',
    'M8.5 11.5v5M12.5 11.5v5',
  ],
  trader: [
    'M12 4v16M8 20.5h8',
    'M5 7.5l7-1.5 7 1.5',
    'M5 7.5L2.5 14a2.9 2.9 0 0 0 5 0zM19 7.5L16.5 14a2.9 2.9 0 0 0 5 0z',
  ],
  keeper: [
    'M12 2.5v2M8.5 7.5h7l1.5 9.5h-10z',
    'M9 4.5h6l.5 3h-7zM7 20h10v-3H7z',
    'M12 10.5c1.5 1.5 1.5 3 0 4-1.5-1-1.5-2.5 0-4z',
  ],
  // M6.5: a round shield with its boss before a spear.
  guard: [
    'M12 1.8l1.9 3.2-1.9 2.5-1.9-2.5z',
    'M17.7 13a5.7 5.7 0 1 1-11.4 0 5.7 5.7 0 0 1 11.4 0z',
    'M12 11.2v3.6M10.2 13h3.6M12 18.7V22',
  ],
  // M6.5: a bundle on a stick.
  traveller: [
    'M4.5 21.5L15.4 9.6',
    'M15.4 9.6c-2.2-2.3-1.4-6.3 1.8-6.9 2.9-.5 5 2.3 3.9 4.9-.9 2.1-3.6 2.9-5.7 2z',
    'M15.4 9.6l-3-.7M15.4 9.6l.5 3',
  ],
};

/** Cloth of the role (pennant, plate, map marks). */
export const ROLE_COLORS: Readonly<Record<NpcRole, string>> = {
  weaponsmith: '#8a2f33',
  armourer: '#41668f',
  quartermaster: '#6a7079',
  alchemist: '#527233',
  innkeeper: '#a35a2c',
  trader: '#7a5a80',
  keeper: '#876a20',
  guard: '#34506b',
  traveller: '#6d5436',
};

export function roleIcon(role: NpcRole, className = 'role-icon'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const d of ROLE_ICON_PATHS[role]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

const drawings = new Map<NpcRole, Path2D>();

/** The role in a dark disc centred at (x, y), `radius` of the disc in CSS px (minimap, atlas). */
export function drawRoleMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  role: NpcRole,
  radius: number,
  rim: string,
  lit = false,
): void {
  let path = drawings.get(role);
  if (!path) {
    path = new Path2D();
    for (const d of ROLE_ICON_PATHS[role]) path.addPath(new Path2D(d));
    drawings.set(role, path);
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(14, 13, 12, 0.92)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = lit ? '#ffe9ac' : rim;
  ctx.stroke();
  const scale = (radius * 1.5) / 24;
  ctx.translate(x - 12 * scale, y - 12 * scale);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // At least 1.1 px on the screen: the thin strokes of the 24 px grid would vanish.
  ctx.lineWidth = Math.max(1.75, 1.1 / scale);
  ctx.strokeStyle = '#fff1cc';
  ctx.stroke(path);
  ctx.restore();
}
