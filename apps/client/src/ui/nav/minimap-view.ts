/**
 * Round minimap DOM + canvas (docs/milestones/M4.5.md §7.3). Draws the zone raster around the own
 * character (rotated with the camera or north up), the marks from `circleMarks` and the self
 * arrow; below it the area label and the zoom / rotate buttons. A left click inside the circle opens
 * the world map (M4.17; it walked there before).
 */
import type { QuestHint } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import { isPhoneMode } from '../../input/phone-mode';
import { el } from '../dom';
import { drawMapText, drawMark, drawSelfArrow, prepareCanvas } from './draw';
import { drawEventArea } from './event-draw';
import type { EventPlace } from './event-places';
import { headingOnScreen, projectToCircle, type CircleView } from './geometry';
import type { CircleMark } from './marks';
import { navIcon } from './nav-icons';
import { drawQuestArea } from './quest-draw';
import type { WorldAtlas } from '../atlas/types';
import { NORTH_COLOR, OUTSIDE_COLOR, RIM_COLOR } from './palette';

export interface MinimapViewOptions {
  t: Translate;
  onZoom: (steps: number) => void;
  onToggleRotate: () => void;
  /** Left click inside the circle. */
  onClick: () => void;
}

export interface MinimapFrame {
  /** Centre (own position), rotation and radius in metres; `radiusPx` is filled in by the view. */
  view: Omit<CircleView, 'radiusPx'>;
  heading: number;
  marks: (radiusPx: number) => CircleMark[];
  raster: HTMLCanvasElement | null;
  /** Metres → raster pixels. */
  rasterPxPerM: number;
  /** What lies beyond the edge of the raster (`WorldAtlas.drawBeyond`); absent = the plain dark. */
  beyond?: WorldAtlas['drawBeyond'] | undefined;
  /** M6.1: areas of the tracked quest, under the marks. */
  areas?: readonly QuestHint[];
  /** R2.3: the step of an event that runs, under the marks. */
  events?: readonly EventPlace[];
  /** Rotating mode: draw the north marker on the rim. */
  showNorth: boolean;
}

/** What the sea does now, already in words. */
export interface TideLine {
  readonly text: string;
  readonly hint: string;
}

export interface MinimapView {
  readonly element: HTMLElement;
  /** False hides the map and its buttons (the area label stays). */
  setMapVisible(visible: boolean): void;
  setAreaLabel(text: string): void;
  /** P1: one line under the name, null = none. `hint` = what a pointer over it and a long press say. */
  setTide(line: TideLine | null): void;
  setZoomState(zoom: number, maxZoom: number, rotate: boolean): void;
  /** Redraws; false when nothing was drawn (hidden or not laid out). */
  draw(frame: MinimapFrame | null): boolean;
  destroy(): void;
}

const MARK_SIZE = 4;
/** Names of places longer than this are set one step smaller. */
const LONG_NAME = 20;
/** Small enough that the drawings of people around it stay readable (M6). */
const SELF_SIZE = 4.5;
/** M4.15: the distance text stands this far inside of a flag on the rim (px). */
const DISTANCE_INSET_PX = 24;

export function createMinimapView(options: MinimapViewOptions): MinimapView {
  const { t } = options;
  const canvas = el('canvas', {
    className: 'nav-minimap__canvas',
    attrs: {
      role: 'img',
      'aria-label': t('ui.nav.minimap_label'),
      title: t('ui.nav.minimap_hint'),
    },
  });
  const iconButton = (icon: 'plus' | 'minus' | 'rotate', label: string, onClick: () => void) => {
    const button = el(
      'button',
      {
        className: 'nav-minimap__button',
        attrs: { type: 'button', 'aria-label': label, title: label },
      },
      navIcon(icon),
    );
    button.addEventListener('click', onClick);
    return button;
  };
  const zoomOut = iconButton('minus', t('ui.nav.minimap_zoom_out'), () => options.onZoom(-1));
  const zoomIn = iconButton('plus', t('ui.nav.minimap_zoom_in'), () => options.onZoom(1));
  const rotate = iconButton('rotate', t('ui.nav.minimap_rotate_on'), options.onToggleRotate);
  const area = el('p', { className: 'nav-minimap__area' });
  const controls = el('div', { className: 'nav-minimap__controls' }, zoomOut, rotate, zoomIn);
  const frameEl = el('div', { className: 'nav-minimap__frame' }, canvas);
  // M4.11 polish: the area name and the buttons sit on one bronze plinth under the map ring.
  const plinth = el('div', { className: 'nav-minimap__plinth' }, area, controls);
  const element = el('div', { className: 'nav-minimap' }, frameEl, plinth);

  const onPointer = (event: MouseEvent) => {
    if (event.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    const radius = rect.width / 2;
    const px = event.clientX - (rect.left + radius);
    const py = event.clientY - (rect.top + rect.height / 2);
    if (px * px + py * py > radius * radius) return;
    event.preventDefault();
    options.onClick();
  };
  const onContextMenu = (event: MouseEvent) => event.preventDefault();
  canvas.addEventListener('click', onPointer);
  canvas.addEventListener('contextmenu', onContextMenu);

  let areaText = '';
  /** Made with the first tide: a zone without one keeps the page of before. */
  let tide: HTMLElement | null = null;
  let mapVisible = true;
  let drawn = false;

  return {
    element,
    setMapVisible(visible) {
      mapVisible = visible;
      frameEl.hidden = !visible;
      controls.hidden = !visible;
      element.classList.toggle('nav-minimap--label-only', !visible);
    },
    setAreaLabel(text) {
      if (text === areaText) return;
      areaText = text;
      area.textContent = text;
      area.classList.toggle('nav-minimap__area--long', text.length > LONG_NAME);
    },
    setTide(line) {
      if (line && !tide) {
        tide = el('p', { className: 'nav-minimap__tide' });
        area.after(tide);
      }
      if (!tide) return;
      if (tide.hidden !== (line === null)) tide.hidden = line === null;
      if (!line) return;
      if (tide.textContent !== line.text) tide.textContent = line.text;
      if (tide.title !== line.hint) tide.title = line.hint;
    },
    setZoomState(zoom, maxZoom, rotateOn) {
      zoomIn.disabled = zoom <= 0;
      zoomOut.disabled = zoom >= maxZoom;
      rotate.setAttribute('aria-pressed', String(rotateOn));
      const label = t(rotateOn ? 'ui.nav.minimap_rotate_on' : 'ui.nav.minimap_rotate_off');
      rotate.setAttribute('aria-label', label);
      rotate.title = label;
    },
    draw(frame) {
      if (!mapVisible) return false;
      // M4.15: the position is unknown for a moment (reconnection): the last picture stays.
      if (!frame && drawn) return false;
      const prepared = prepareCanvas(canvas);
      if (!prepared) return false;
      const { ctx, width, height } = prepared;
      const radiusPx = Math.min(width, height) / 2;
      const cx = width / 2;
      const cy = height / 2;

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radiusPx, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = OUTSIDE_COLOR;
      ctx.fillRect(0, 0, width, height);
      if (frame) {
        const { view } = frame;
        if (frame.raster && view.radiusM > 0) {
          // Screen = R(bearing) · (world − centre) · k: canvas rotate(−bearing) (geometry.ts).
          const k = radiusPx / view.radiusM;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(-view.bearing);
          ctx.scale(k, k);
          ctx.translate(-view.centerX, -view.centerZ);
          ctx.imageSmoothingEnabled = true;
          const [r, x, z] = [view.radiusM, view.centerX, view.centerZ];
          const box = { x0: x - r, z0: z - r, x1: x + r, z1: z + r };
          frame.beyond?.(ctx, box, (canvas.width / width) * k);
          const raster = frame.raster;
          ctx.drawImage(
            raster,
            0,
            0,
            raster.width / frame.rasterPxPerM,
            raster.height / frame.rasterPxPerM,
          );
          ctx.restore();
        }
        const project = (x: number, z: number) => {
          const at = projectToCircle({ ...view, radiusPx }, x, z);
          return { sx: cx + at.sx, sy: cy + at.sy };
        };
        const scale = radiusPx / Math.max(1, view.radiusM);
        for (const area of frame.areas ?? []) drawQuestArea(ctx, area, project, scale);
        for (const place of frame.events ?? []) drawEventArea(ctx, place, project, scale);
        for (const mark of frame.marks(radiusPx)) {
          const size = mark.shape === 'flag' ? 5 : MARK_SIZE;
          drawMark(ctx, cx + mark.sx, cy + mark.sy, mark, size);
          // On the small map of a phone the number would lie over the own arrow; the line of the quest says it there.
          if (mark.clamped && mark.distanceM !== undefined && !isPhoneMode()) {
            const length = Math.hypot(mark.sx, mark.sy) || 1;
            const k = Math.max(0, length - DISTANCE_INSET_PX) / length;
            const text = t('ui.route.distance', { meters: mark.distanceM });
            drawMapText(ctx, text, cx + mark.sx * k, cy + mark.sy * k, mark.color);
          }
        }
        drawSelfArrow(ctx, cx, cy, headingOnScreen(frame.heading, view.bearing), SELF_SIZE);
        if (frame.showNorth) {
          // North (−z) on the rim: offset (−sin b, −cos b).
          const nx = cx - Math.sin(view.bearing) * (radiusPx - 9);
          const ny = cy - Math.cos(view.bearing) * (radiusPx - 9);
          ctx.font = '700 11px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(8, 10, 12, 0.9)';
          ctx.strokeText(t('ui.nav.dir_n'), nx, ny);
          ctx.fillStyle = NORTH_COLOR;
          ctx.fillText(t('ui.nav.dir_n'), nx, ny);
        }
      }
      ctx.restore();
      ctx.beginPath();
      ctx.arc(cx, cy, radiusPx - 1, 0, Math.PI * 2);
      ctx.strokeStyle = RIM_COLOR;
      ctx.lineWidth = 2;
      ctx.stroke();
      if (frame) drawn = true;
      return true;
    },
    destroy() {
      canvas.removeEventListener('click', onPointer);
      canvas.removeEventListener('contextmenu', onContextMenu);
    },
  };
}
