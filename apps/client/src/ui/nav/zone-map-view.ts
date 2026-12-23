/**
 * Zone map overlay content (docs/milestones/M4.5.md §7.4): the zone raster scaled to fit, the
 * explored-area fog, area labels with level ranges, the town, the pin, visible dots and the self
 * arrow, a legend and the pin / close buttons. Mounted by the facade into a `fullscreen`
 * overlay (the host handles Esc, focus and `inert`). Like the atlas: right click sets the pin or, on the
 * pin, removes it; left click walks there only in the staff test mode (M4.17, `setWalk`).
 */
import { CON_BANDS, type ConBand, type WorldGuideArea } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import { button, el } from '../dom';
import { areaSubtitle } from './area-tracker';
import { drawMark, drawSelfArrow, prepareCanvas } from './draw';
import { isRevealed, type FogGrid } from './fog';
import { headingOnScreen } from './geometry';
import type { MarkStyle } from './marks';
import { hitsPin } from './marks';
import { DESTINATION_COLOR, FOG_COLOR, PIN_COLOR, TOWN_COLOR } from './palette';

export interface ZoneMapViewOptions {
  t: Translate;
  title: string;
  /** Text of the current `map` key (the hint names it, so it follows a rebinding). */
  mapKey: string;
  zoneWidth: number;
  zoneDepth: number;
  areas: readonly WorldGuideArea[];
  /** M4.15: left click while `setWalk(true)`. */
  onWalk: (x: number, z: number) => void;
  onSetPin: (x: number, z: number) => void;
  onClearPin: () => void;
  onClose: () => void;
}

/** A positioned entity dot of the map. */
export interface ZoneMapDot extends MarkStyle {
  x: number;
  z: number;
}

export interface ZoneMapFrame {
  raster: HTMLCanvasElement | null;
  fog: FogGrid | null;
  fogVersion: number;
  self: { x: number; z: number; heading: number } | null;
  dots: ZoneMapDot[];
  pin: { x: number; z: number } | null;
  town: { x: number; z: number } | null;
  /** M4.15: where the character is walking to. */
  destination: { x: number; z: number } | null;
}

export interface ZoneMapView {
  readonly element: HTMLElement;
  draw(frame: ZoneMapFrame): void;
  setPinPresent(present: boolean): void;
  /** M4.17: whether a left click walks there now (default no). */
  setWalk(walk: boolean): void;
  /** M4.15: a refused click, under the map (the HUD notices lie below the overlay). */
  showNotice(text: string): void;
  destroy(): void;
}

type LegendShape = 'self' | 'player' | 'mob' | 'aggressive' | 'pin' | 'town' | 'unexplored';

/** M4.15: how long the answer to a refused map click stays (ms), like the HUD notices. */
export const MAP_NOTICE_MS = 3_500;

/** Tall narrow areas (a strip along the zone edge) get a vertical label. */
const VERTICAL_LABEL_RATIO = 3;

/**
 * Label of one area: wild areas at the rect centre with their recommended levels, landmarks
 * (small, inside bigger areas) just below their rect so they do not cover the big label, tall
 * strips turned vertical. Positions in percent of the zone (the frame keeps its aspect ratio).
 */
function areaLabel(t: Translate, area: WorldGuideArea, zoneWidth: number, zoneDepth: number) {
  const { rect } = area;
  const sub = area.kind === 'wild' ? areaSubtitle(area) : null;
  const vertical = rect.depth / rect.width >= VERTICAL_LABEL_RATIO;
  const label = el(
    'span',
    {
      className: `nav-map__label nav-map__label--${area.kind}${vertical ? ' nav-map__label--vertical' : ''}`,
    },
    el('span', { className: 'nav-map__label-name', text: t(area.nameKey) }),
    sub ? el('span', { className: 'nav-map__label-levels', text: t(sub.key, sub.params) }) : null,
  );
  const x = rect.x + rect.width / 2;
  const z = area.kind === 'landmark' ? rect.z + rect.depth : rect.z + rect.depth / 2;
  label.style.left = `${(x / zoneWidth) * 100}%`;
  label.style.top = `${(z / zoneDepth) * 100}%`;
  return label;
}

export function createZoneMapView(options: ZoneMapViewOptions): ZoneMapView {
  const { t, zoneWidth, zoneDepth } = options;
  const canvas = el('canvas', { className: 'nav-map__canvas' });
  const labels = el('div', { className: 'nav-map__labels', attrs: { 'aria-hidden': 'true' } });
  for (const area of options.areas) {
    labels.append(areaLabel(t, area, zoneWidth, zoneDepth));
  }
  const frame = el('div', { className: 'nav-map__frame' }, canvas, labels);
  frame.style.aspectRatio = `${zoneWidth} / ${zoneDepth}`;

  const legendItem = (shape: LegendShape, text: string) =>
    el(
      'li',
      { className: 'nav-map__legend-item' },
      el('span', {
        className: `nav-map__swatch nav-map__swatch--${shape}`,
        attrs: { 'aria-hidden': 'true' },
      }),
      el('span', { text }),
    );
  const conChip = (band: ConBand) =>
    el(
      'li',
      { className: 'nav-map__con' },
      el('span', {
        className: `nav-map__swatch nav-map__swatch--mob nav-map__swatch--con-${band}`,
        attrs: { 'aria-hidden': 'true' },
      }),
      el('span', { text: t(`ui.target.con.${band}`) }),
    );
  const legend = el(
    'ul',
    { className: 'nav-map__legend' },
    legendItem('self', t('ui.nav.map_legend_self')),
    legendItem('player', t('ui.nav.map_legend_player')),
    legendItem('mob', t('ui.nav.map_legend_mob')),
    el('li', { className: 'nav-map__cons' }, el('ul', {}, ...CON_BANDS.map(conChip))),
    legendItem('aggressive', t('ui.target.aggressive')),
    legendItem('pin', t('ui.nav.map_legend_pin')),
    legendItem('town', t('ui.nav.map_legend_town')),
    legendItem('unexplored', t('ui.nav.map_unexplored')),
  );
  const clearPin = button(t('ui.nav.map_pin_clear'), options.onClearPin, 'button button--small');
  const close = button(
    options.mapKey ? t('ui.nav.map_close_key', { key: options.mapKey }) : t('ui.nav.map_close'),
    options.onClose,
    'button button--small',
  );
  close.setAttribute('data-autofocus', '');
  const notice = el('p', { className: 'nav-map__notice', attrs: { role: 'status' } });
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let pin: { x: number; z: number } | null = null;
  const hint = el('p', { className: 'nav-map__hint', text: t('ui.atlas.hint') });
  let walk = false;
  const side = el(
    'div',
    { className: 'nav-map__side' },
    legend,
    el('div', { className: 'nav-map__actions' }, clearPin, close),
    hint,
    notice,
  );
  const element = el(
    'div',
    { className: 'nav-map' },
    el('h2', { className: 'shell-panel__title nav-map__title', text: options.title }),
    el('div', { className: 'nav-map__body' }, frame, side),
  );

  const worldAt = (event: MouseEvent): { x: number; z: number } | null => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const fx = (event.clientX - rect.left) / rect.width;
    const fz = (event.clientY - rect.top) / rect.height;
    if (fx < 0 || fz < 0 || fx > 1 || fz > 1) return null;
    return { x: fx * zoneWidth, z: fz * zoneDepth };
  };
  const onClick = (event: MouseEvent) => {
    if (!walk || event.button !== 0 || event.ctrlKey) return;
    const point = worldAt(event);
    if (point) options.onWalk(point.x, point.z);
  };
  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault();
    const point = worldAt(event);
    if (!point) return;
    const rect = canvas.getBoundingClientRect();
    const kx = rect.width / zoneWidth;
    const kz = rect.height / zoneDepth;
    if (pin && hitsPin((point.x - pin.x) * kx, (point.z - pin.z) * kz)) options.onClearPin();
    else options.onSetPin(point.x, point.z);
  };
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('contextmenu', onContextMenu);

  // Fog layer: one pixel per fog cell, drawn scaled with smoothing (soft edges).
  let fogCanvas: HTMLCanvasElement | null = null;
  let fogDrawnVersion = -1;
  const fogLayer = (fog: FogGrid, version: number): HTMLCanvasElement | null => {
    if (fogCanvas && fogDrawnVersion === version) return fogCanvas;
    fogCanvas ??= document.createElement('canvas');
    fogCanvas.width = fog.cols;
    fogCanvas.height = fog.rows;
    const ctx = fogCanvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, fog.cols, fog.rows);
    ctx.fillStyle = FOG_COLOR;
    for (let row = 0; row < fog.rows; row++) {
      for (let col = 0; col < fog.cols; col++) {
        if (!isRevealed(fog, col, row)) ctx.fillRect(col, row, 1, 1);
      }
    }
    fogDrawnVersion = version;
    return fogCanvas;
  };

  return {
    element,
    draw(state) {
      const prepared = prepareCanvas(canvas);
      if (!prepared) return;
      const { ctx, width, height } = prepared;
      const kx = width / zoneWidth;
      const kz = height / zoneDepth;
      ctx.imageSmoothingEnabled = true;
      if (state.raster) ctx.drawImage(state.raster, 0, 0, width, height);
      if (state.fog) {
        const layer = fogLayer(state.fog, state.fogVersion);
        // A fog grid covers whole cells (may reach past the zone edge): scale by cells.
        if (layer) {
          const cellW = state.fog.cellM * kx;
          const cellH = state.fog.cellM * kz;
          ctx.drawImage(layer, 0, 0, state.fog.cols * cellW, state.fog.rows * cellH);
        }
      }
      const fixed = (
        point: { x: number; z: number },
        shape: 'pin' | 'town' | 'flag',
        color: string,
      ) =>
        drawMark(ctx, point.x * kx, point.z * kz, { shape, color, faded: false, ring: false }, 6);
      if (state.town) fixed(state.town, 'town', TOWN_COLOR);
      for (const dot of state.dots) drawMark(ctx, dot.x * kx, dot.z * kz, dot, 4);
      pin = state.pin;
      if (state.pin) fixed(state.pin, 'pin', PIN_COLOR);
      if (state.destination) fixed(state.destination, 'flag', DESTINATION_COLOR);
      if (state.self) {
        drawSelfArrow(
          ctx,
          state.self.x * kx,
          state.self.z * kz,
          headingOnScreen(state.self.heading, 0),
          8,
        );
      }
    },
    setPinPresent(present) {
      clearPin.disabled = !present;
    },
    setWalk(next) {
      walk = next;
      canvas.classList.toggle('nav-map__canvas--walk', next);
      hint.textContent = t(next ? 'ui.atlas.walk.hint' : 'ui.atlas.hint');
    },
    showNotice(text) {
      notice.textContent = text;
      if (noticeTimer) clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        notice.textContent = '';
      }, MAP_NOTICE_MS);
    },
    destroy() {
      if (noticeTimer) clearTimeout(noticeTimer);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('contextmenu', onContextMenu);
      fogCanvas = null;
    },
  };
}
