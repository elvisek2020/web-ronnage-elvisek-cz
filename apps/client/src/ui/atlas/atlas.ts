/**
 * M6.2 world atlas, DOM and canvas glue (docs/milestones/M6.2.md §12.1, docs/modules/
 * client-world-map.md). Paints the zone once (`atlas-paint.ts`, sliced over frames so the world
 * keeps running, the picture "inks in" row by row) plus the vector props, then shows it in a
 * pannable, zoomable viewport with:
 *
 * - the explored-area fog as unpainted paper (soft edges), or nothing in photo mode;
 * - DOM labels: regions in Cinzel with level ranges in their difficulty colour, towns (a flame
 *   for respawn towns), landmarks, vistas and discovered hidden places (by zoom, only explored);
 * - a live canvas: waystones (known ones glow and pulse, unknown ones grey), the pin, AOI dots and
 *   the own marker with a halo; a compass rose and a scale bar;
 * - travel: standing at a known stone (`setNearWaystone`) every other known stone becomes a
 *   button (map click or the side list) → `onTravel(id)`; the server decides.
 *
 * Interaction: drag = pan, wheel / buttons / +− = zoom at the cursor, click = walk there (M4.15),
 * right click = put the pin there or, on the pin, remove it, Home = centre on the character. Every
 * opening starts centred on the character (M4.15, H1). Nothing here is unit-tested (DOM, canvas, rAF);
 * the maths lives in `atlas-model.ts`, the painting in `atlas-paint.ts`.
 */
import {
  CON_BANDS,
  type ConBandRules,
  type NpcGuideEntry,
  type QuestHint,
} from '@ronnage/content-schema';
import type { QuestMarkKind, QuestNpcMark } from '@ronnage/shared';
import { occludeWorld } from '../../render/world-occlusion';
import type { QuestTarget } from '../../quests/contracts';
import { distanceText, metresTo } from '../../quests/quest-target';
import { button, el } from '../dom';
import { questMark, scrollFade } from '../ledger';
import { drawMapText, drawMark, drawSelfArrow, devicePixelRatioCapped } from '../nav/draw';
import { isRevealed, type FogGrid } from '../nav/fog';
import { distance, headingOnScreen } from '../nav/geometry';
import { hitsPin, personStyle, spreadPeople, type MarkStyle } from '../nav/marks';
import { drawQuestArea } from '../nav/quest-draw';
import type { QuestPlace, TrackedQuest } from '../nav/quest-map';
import { CON_COLORS, DESTINATION_COLOR, PERSON_COLOR, PIN_COLOR } from '../nav/palette';
import { roleIcon } from '../nav/role-icons';
import {
  atlasClickAction,
  atlasLabels,
  clampToViewport,
  clampView,
  clearLabelShift,
  exploredShare,
  localPointOf,
  maxZoomFor,
  leadingPlaces,
  metresToHint,
  openingView,
  PERSON_MIN_ZOOM,
  commonRoles,
  peopleAt,
  personShown,
  placeView,
  panBy,
  rangeBand,
  scaleBarMetres,
  screenToWorld,
  unlockedRespawnPoints,
  viewScale,
  waystoneMarks,
  worldToScreen,
  zoomAt,
  type AtlasLabel,
  type AtlasView,
  type AtlasViewport,
  type LabelBox,
  type LabelObstacle,
  type WaystoneMark,
} from './atlas-model';
import { createAtlasPainter, type AtlasPainter } from './atlas-paint';
import {
  ATLAS_FOG_COLOR,
  ATLAS_UNPAINTED,
  ATLAS_UNPAINTED_CLEAR,
  PAPER,
  RESPAWN_COLOR,
  WAYSTONE_CORE,
  WAYSTONE_GLOW,
  WAYSTONE_UNKNOWN,
} from './atlas-palette';
import { atlasPropOps, type AtlasPropOp } from './atlas-props';
import type { AtlasDot, WorldAtlas, WorldAtlasOptions } from './types';
import './atlas.css';

/** Painting budget per slice (ms). */
const PAINT_BUDGET_MS = 7;
/**
 * M6.1: on top of the timer (a browser slows it down in a window it takes for hidden): per frame of the
 * open atlas, which hides the world, and whenever somebody asks for the picture (ms).
 */
const PAINT_ASKED_MS = 12;
/** M6.1: while the picture is being painted it fades out over so many px, never at a line. */
const PAINT_EDGE_PX = 90;
/** M6.1: free place around the own arrow and around the number of a quest (px). */
const SELF_CLEAR_PX = 15;
const NUMBER_PX = 9.5;
/** M6.1: … and around the quest mark of a person (px). */
const PERSON_CLEAR_PX = 9;
/** M6.1: names move up to this far out of the way (px); regions, which name a wide land, farther. */
const LABEL_SHIFT_PX = 40;
const REGION_SHIFT_PX = 110;
/** M6.1: the ring around the place the player asked for (px). */
const SHOWN_RING_PX = 26;
/** M6.1: distances in the side panel (ms). */
const QUEST_LIST_MS = 400;
/** Hit radius of a waystone marker (CSS px). */
const STONE_HIT_PX = 16;
/** M6: marks of people shown in the legend. */
const LEGEND_ROLES = 4;
/** Drag threshold (CSS px) between a click and a pan. */
const DRAG_PX = 4;
/** M6: hit radius of a person's mark (CSS px). */
const PERSON_HIT_PX = 11;
/** M6: middle of a person's mark from the own arrow, from a stone and from another person (px). */
const PERSON_SELF_PX = 19;
const PERSON_STONE_PX = 17;
const PERSON_GAP_PX = 21;
/** M6: a town's name stands this far above the town, and never closer to the edge of the map (px). */
const TOWN_NAME_PX = 8;
const TOWN_NAME_EDGE_PX = 22;
/** M6: the flame of a respawn point this close to the own arrow is not drawn over it (px). */
const FLAME_SELF_PX = 14;
/** M6.1: words of a mark in the tooltip of a person. */
const MARK_WORDS: Partial<Record<QuestMarkKind, string>> = {
  main: 'ui.quests.tag.new',
  side: 'ui.quests.tag.new',
  daily: 'ui.quests.tag.daily',
  ready: 'ui.quests.tag.ready',
  active: 'ui.quests.tag.active',
};
/** M6.1: how near the pointer must be to the point of a quest (px). */
const PLACE_HIT_PX = 12;
/** Zoom step of the buttons and keys. */
const ZOOM_STEP = 1.6;
/** M4.15: a destination outside the view stands this far inside its edge (px). */
const FLAG_INSET_PX = 30;
/** M4.15: how long a message inside the map stays (ms). */
const NOTICE_MS = 3_500;

function now(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
  ...children: SVGElement[]
): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  for (const child of children) node.append(child);
  return node;
}

function drawProp(ctx: CanvasRenderingContext2D, op: AtlasPropOp): void {
  if (op.kind === 'crown') {
    // Soft cast shadow, then a crown lit from the north west.
    ctx.fillStyle = 'rgba(30, 28, 20, 0.28)';
    ctx.beginPath();
    ctx.arc(op.cx + op.r * 0.35, op.cy + op.r * 0.35, op.r, 0, Math.PI * 2);
    ctx.fill();
    const gradient = ctx.createRadialGradient(
      op.cx - op.r * 0.35,
      op.cy - op.r * 0.35,
      op.r * 0.1,
      op.cx,
      op.cy,
      op.r,
    );
    gradient.addColorStop(0, 'rgba(255, 255, 220, 0.35)');
    gradient.addColorStop(0.55, 'rgba(255, 255, 220, 0)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0.25)');
    ctx.fillStyle = op.color;
    ctx.beginPath();
    ctx.arc(op.cx, op.cy, op.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = gradient;
    ctx.fill();
    return;
  }
  ctx.save();
  ctx.translate(op.cx, op.cy);
  ctx.rotate(op.angle);
  const shape = () => {
    ctx.beginPath();
    if (op.round) ctx.ellipse(0, 0, op.w / 2, op.h / 2, 0, 0, Math.PI * 2);
    else ctx.rect(-op.w / 2, -op.h / 2, op.w, op.h);
  };
  if (op.shadow > 0) {
    ctx.save();
    ctx.rotate(-op.angle);
    ctx.translate(op.shadow, op.shadow);
    ctx.rotate(op.angle);
    ctx.fillStyle = 'rgba(25, 20, 12, 0.35)';
    shape();
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = op.fill;
  shape();
  ctx.fill();
  ctx.lineWidth = Math.max(0.6, Math.min(op.w, op.h) * 0.08);
  ctx.strokeStyle = 'rgba(30, 22, 14, 0.75)';
  ctx.stroke();
  if (op.ridge) {
    const long = op.w >= op.h;
    ctx.strokeStyle = 'rgba(255, 230, 200, 0.45)';
    ctx.lineWidth = Math.max(0.6, Math.min(op.w, op.h) * 0.1);
    ctx.beginPath();
    if (long) {
      ctx.moveTo(-op.w / 2 + 1, 0);
      ctx.lineTo(op.w / 2 - 1, 0);
    } else {
      ctx.moveTo(0, -op.h / 2 + 1);
      ctx.lineTo(0, op.h / 2 - 1);
    }
    ctx.stroke();
    // The shaded half of the roof (light from the north west).
    ctx.fillStyle = 'rgba(20, 12, 8, 0.22)';
    if (long) ctx.fillRect(-op.w / 2, 0, op.w, op.h / 2);
    else ctx.fillRect(0, -op.h / 2, op.w / 2, op.h);
  }
  ctx.restore();
}

/** Deterministic 0–1 hash of two integers (glyph jitter). */
function glyphHash(a: number, b: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4_294_967_296;
}

/** Spacing of the ring glyphs (px at every zoom) and the rows over which they grow and fade. */
const RING_GLYPH_PX = 46;
const RING_GLYPH_ROWS = 8;

/** One column or row of ring glyphs: its place on the screen and its number, counted from the sheet. */
interface RingLine {
  at: number;
  index: number;
  /** Lines away from the sheet; 0 = along it. */
  away: number;
}

/**
 * Lines of glyphs over `size` px of the screen for a sheet from `from` to `to`. They are anchored to
 * the sheet's edges, so panning moves them with the map and zooming never swaps them.
 */
function ringLines(size: number, from: number, to: number): RingLine[] {
  const lines: RingLine[] = [];
  const step = RING_GLYPH_PX;
  const seen = (at: number) => at > -step * 2 && at < size + step * 2;
  for (let k = 1; from - k * step > -step * 2; k++) {
    const at = from - k * step;
    if (seen(at)) lines.push({ at, index: -k, away: k });
  }
  for (let k = Math.max(0, Math.floor(-from / step) - 2); from + k * step < to; k++) {
    const at = from + k * step;
    if (at >= size + step * 2) break;
    if (seen(at)) lines.push({ at, index: k, away: 0 });
  }
  for (let k = Math.max(0, Math.floor(-to / step) - 2); to + k * step < size + step * 2; k++) {
    const at = to + k * step;
    if (seen(at)) lines.push({ at, index: 10_000 + k, away: k + 1 });
  }
  return lines;
}

/**
 * Round 2: hatched mountain glyphs around the zone (the mountain ring of the 3D world): peaks
 * with an ink outline, a shaded flank in hatching and snow caps on the tall ones, taller to the
 * north and west (like the ring). Drawn on the parchment outside the map sheet only. M4.15: always
 * as large as in the whole view (the map opens close up at the edge of the zone, where they grew
 * into giant triangles), paler with the distance from the sheet.
 */
function drawRingGlyphs(
  ctx: CanvasRenderingContext2D,
  vp: { readonly width: number; readonly height: number },
  sheet: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
): void {
  const step = RING_GLYPH_PX;
  const columns = ringLines(vp.width, sheet.x, sheet.x + sheet.w);
  ctx.save();
  ctx.lineJoin = 'round';
  for (const row of ringLines(vp.height, sheet.y, sheet.y + sheet.h)) {
    for (const column of columns) {
      if (row.away === 0 && column.away === 0) continue; // under the sheet
      const ix = column.index;
      const iz = row.index;
      const far = Math.min(1, Math.max(row.away, column.away) / (RING_GLYPH_ROWS * 1.6));
      if (glyphHash(ix + 17, iz - 5) < 0.3 + 0.2 * far) continue;
      const sx = column.at + ((glyphHash(ix, iz) - 0.5) * 1.1 + (Math.abs(iz) % 2) * 0.5) * step;
      const sy = row.at + (glyphHash(iz, ix + 7) - 0.5) * step * 0.8;
      const north = iz < 0 ? Math.min(1, row.away / RING_GLYPH_ROWS) : 0;
      const west = ix < 0 ? Math.min(1, column.away / RING_GLYPH_ROWS) : 0;
      const tall = Math.min(
        1,
        0.35 + 0.65 * Math.max(north, west * 0.9) + 0.3 * glyphHash(ix + 3, iz),
      );
      const size = step * (0.55 + 0.5 * tall);
      ctx.globalAlpha = 1 - 0.62 * far;
      const half = size * (0.62 + 0.2 * glyphHash(ix, iz + 11));
      const peak = { x: sx + (glyphHash(ix + 5, iz) - 0.5) * half * 0.4, y: sy - size * 0.9 };
      // Shaded east flank (light from the north-west), hatched.
      ctx.beginPath();
      ctx.moveTo(peak.x, peak.y);
      ctx.lineTo(sx + half, sy);
      ctx.lineTo(peak.x + half * 0.12, sy);
      ctx.closePath();
      ctx.fillStyle = 'rgba(92, 70, 40, 0.28)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(58, 42, 22, 0.5)';
      ctx.lineWidth = Math.max(0.6, size * 0.025);
      const hatches = Math.max(2, Math.round(size / 6));
      for (let k = 1; k < hatches; k++) {
        const t = k / hatches;
        ctx.beginPath();
        ctx.moveTo(peak.x + (sx + half - peak.x) * t, peak.y + (sy - peak.y) * t);
        ctx.lineTo(peak.x + half * 0.12 + (sx + half - peak.x - half * 0.12) * t * 0.35, sy);
        ctx.stroke();
      }
      // Snow cap on the tall peaks.
      if (tall > 0.72) {
        ctx.beginPath();
        ctx.moveTo(peak.x, peak.y);
        ctx.lineTo(peak.x - half * 0.3, peak.y + size * 0.3);
        ctx.lineTo(peak.x - half * 0.05, peak.y + size * 0.24);
        ctx.lineTo(peak.x + half * 0.12, peak.y + size * 0.33);
        ctx.lineTo(peak.x + half * 0.32, peak.y + size * 0.3);
        ctx.closePath();
        ctx.fillStyle = 'rgba(250, 246, 236, 0.85)';
        ctx.fill();
      }
      // Ink outline of the peak.
      ctx.beginPath();
      ctx.moveTo(sx - half, sy);
      ctx.lineTo(peak.x, peak.y);
      ctx.lineTo(sx + half, sy);
      ctx.strokeStyle = 'rgba(48, 34, 16, 0.78)';
      ctx.lineWidth = Math.max(0.8, size * 0.035);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Middle of a hint. */
const middleOf = (hint: QuestHint): { x: number; z: number } =>
  hint.shape === 'rect' ? { x: hint.x + hint.width / 2, z: hint.z + hint.depth / 2 } : hint;

/** Radius of the circle around the area of a target (m). */
function radiusOf({ area }: Pick<QuestTarget, 'area'>): number {
  if (!area) return 0;
  return area.shape === 'circle' ? area.radius : Math.hypot(area.width, area.depth) / 2;
}

export function createWorldAtlasView(options: WorldAtlasOptions): WorldAtlas {
  const { t, scene, guide } = options;
  const zoneWidth = scene.width_m;
  const zoneDepth = scene.depth_m;
  const stones = guide.waystones ?? [];
  const respawnPoints = guide.respawnPoints ?? [];
  const people = options.people ?? [];
  let fog: FogGrid | null = options.fog;
  let conBands: ConBandRules | null = options.conBands ?? null;

  // --- base painting ------------------------------------------------------------------------

  // Released after the last row (the painter holds ~30 MB of buffers for a 1 km zone).
  let painter: AtlasPainter | null = createAtlasPainter(scene);
  const { width: baseW, height: baseH, pxPerM } = painter.raster;
  let paintedAll = false;
  const base = document.createElement('canvas');
  base.width = baseW;
  base.height = baseH;
  const baseCtx = base.getContext('2d');
  if (baseCtx) {
    baseCtx.fillStyle = `rgb(${PAPER[0]} ${PAPER[1]} ${PAPER[2]})`;
    baseCtx.fillRect(0, 0, baseW, baseH);
  }
  const propOps = atlasPropOps(scene, pxPerM);
  let baseVersion = 0;
  let disposed = false;
  let resolveReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  let paintedRows = 0;
  let paintTimer: ReturnType<typeof setTimeout> | null = null;

  const flushRows = () => {
    if (!painter) return;
    const rows = painter.rowsDone;
    if (!baseCtx || rows <= paintedRows) return;
    const image = new ImageData(
      painter.raster.data as Uint8ClampedArray<ArrayBuffer>,
      baseW,
      baseH,
    );
    baseCtx.putImageData(image, 0, 0, 0, paintedRows, baseW, rows - paintedRows);
    paintedRows = rows;
    baseVersion++;
  };

  const finishPainting = () => {
    flushRows();
    painter = null;
    paintedAll = true;
    if (baseCtx) for (const op of propOps) drawProp(baseCtx, op);
    baseVersion++;
    resolveReady();
    requestRender();
  };

  const paintSome = (budgetMs: number) => {
    if (disposed || !painter) return;
    const start = now();
    let done = painter.done;
    while (!done && now() - start < budgetMs) done = painter.step(8);
    flushRows();
    requestRender();
    if (done) finishPainting();
  };
  const paintSlice = () => {
    paintTimer = null;
    paintSome(PAINT_BUDGET_MS);
    if (painter && !disposed) paintTimer = setTimeout(paintSlice, 0);
  };

  // --- DOM ----------------------------------------------------------------------------------

  const mapCanvas = el('canvas', { className: 'world-atlas__map' });
  const liveCanvas = el('canvas', { className: 'world-atlas__live' });
  const labelLayer = el('div', {
    className: 'world-atlas__labels',
    attrs: { 'aria-hidden': 'true' },
  });
  // M6.1: above the names: numbers of the quests, the place asked for, the own arrow.
  const topCanvas = el('canvas', { className: 'world-atlas__live' });
  const shownLabel = el('div', { className: 'world-atlas__shown', attrs: { role: 'status' } });
  shownLabel.hidden = true;
  const tooltip = el('div', { className: 'world-atlas__tooltip', attrs: { role: 'status' } });
  tooltip.hidden = true;
  const notice = el('p', { className: 'world-atlas__notice', attrs: { role: 'status' } });
  const scaleBar = el('div', { className: 'world-atlas__scale' });
  const scaleLine = el('span', { className: 'world-atlas__scale-line' });
  const scaleText = el('span', { className: 'world-atlas__scale-text' });
  scaleBar.append(scaleLine, scaleText);
  const north = t('ui.nav.dir_n');
  const rose = svg(
    'svg',
    { class: 'world-atlas__rose', viewBox: '-50 -50 100 100', 'aria-hidden': 'true' },
    svg('circle', { r: '30', class: 'world-atlas__rose-ring' }),
    svg('circle', { r: '22', class: 'world-atlas__rose-ring world-atlas__rose-ring--inner' }),
    svg('path', { d: 'M0,-44 L7,0 L0,6 L-7,0 Z', class: 'world-atlas__rose-north' }),
    svg('path', { d: 'M0,44 L7,0 L0,-6 L-7,0 Z', class: 'world-atlas__rose-south' }),
    svg('path', {
      d: 'M-40,0 L0,-5 L6,0 L0,5 Z M40,0 L0,-5 L-6,0 L0,5 Z',
      class: 'world-atlas__rose-ew',
    }),
  );
  const roseLabel = svg('text', { x: '0', y: '-46', class: 'world-atlas__rose-n' });
  roseLabel.textContent = north;
  rose.append(roseLabel);

  const viewport = el(
    'div',
    {
      className: 'world-atlas__viewport',
      attrs: { tabindex: '0', role: 'application', 'aria-label': t('ui.atlas.title') },
    },
    mapCanvas,
    liveCanvas,
    labelLayer,
    topCanvas,
    shownLabel,
    rose,
    scaleBar,
    tooltip,
    notice,
  );
  viewport.classList.toggle('world-atlas__viewport--walk', options.onWalk !== undefined);

  const zoneName = options.zoneNameKey ? t(options.zoneNameKey) : '';
  const explored = el('span', { className: 'world-atlas__explored' });
  const zoomIn = button('+', () => zoomBy(ZOOM_STEP), 'button button--small world-atlas__icon');
  zoomIn.setAttribute('aria-label', t('ui.atlas.zoom_in'));
  zoomIn.title = t('ui.atlas.zoom_in');
  const zoomOut = button(
    '−',
    () => zoomBy(1 / ZOOM_STEP),
    'button button--small world-atlas__icon',
  );
  zoomOut.setAttribute('aria-label', t('ui.atlas.zoom_out'));
  zoomOut.title = t('ui.atlas.zoom_out');
  const centre = button(t('ui.atlas.center_self'), () => focusSelf(), 'button button--small');
  const close = button(t('ui.atlas.close'), () => options.onClose?.(), 'button button--small');
  close.setAttribute('data-autofocus', '');
  const header = el(
    'header',
    { className: 'world-atlas__header' },
    el(
      'div',
      { className: 'world-atlas__heading' },
      el('h2', { className: 'world-atlas__title', text: t('ui.atlas.title') }),
      zoneName ? el('span', { className: 'world-atlas__zone', text: zoneName }) : null,
      explored,
    ),
    el(
      'div',
      { className: 'world-atlas__tools' },
      zoomOut,
      zoomIn,
      centre,
      options.onClose ? close : null,
    ),
  );

  // Side panel: legend, the known stones (travel buttons when standing at one), pin actions.
  const legendItem = (shape: string, text: string) =>
    el(
      'li',
      { className: 'world-atlas__legend-item' },
      el('span', {
        className: `world-atlas__swatch world-atlas__swatch--${shape}`,
        attrs: { 'aria-hidden': 'true' },
      }),
      el('span', { text }),
    );
  const conChip = (band: (typeof CON_BANDS)[number]) =>
    el(
      'li',
      { className: `world-atlas__con world-atlas__con--${band}` },
      el('span', { text: t(`ui.target.con.${band}`) }),
    );
  // M6.1: only with quests; the easy ones behind a switch.
  const easySwitch = el('input', { attrs: { type: 'checkbox' } });
  const questLegend = el(
    'li',
    { className: 'world-atlas__legend-item world-atlas__legend-item--quests' },
    el('span', { className: 'world-atlas__swatch world-atlas__swatch--quest' }, questMark('main')),
    el('span', { text: t('ui.quests.legend') }),
    el(
      'label',
      { className: 'world-atlas__easy' },
      easySwitch,
      el('span', { text: t('ui.quests.legend_easy') }),
    ),
  );
  questLegend.hidden = true;
  easySwitch.addEventListener('change', () => requestRender());
  const legend = el(
    'ul',
    { className: 'world-atlas__legend' },
    legendItem('waystone', t('ui.atlas.legend_waystone')),
    legendItem('waystone-unknown', t('ui.atlas.legend_waystone_unknown')),
    legendItem('town', t('ui.atlas.legend_town')),
    legendItem('respawn', t('ui.atlas.legend_respawn')),
    people.length > 0
      ? el(
          'li',
          { className: 'world-atlas__legend-item world-atlas__legend-item--people' },
          ...commonRoles(people, LEGEND_ROLES).map((role) =>
            el(
              'span',
              { className: 'world-atlas__swatch world-atlas__swatch--person' },
              roleIcon(role),
            ),
          ),
          el('span', { text: t('ui.npc.legend') }),
        )
      : null,
    questLegend,
    legendItem('landmark', t('ui.atlas.legend_landmark')),
    legendItem('vista', t('ui.atlas.legend_vista')),
    legendItem('hidden', t('ui.atlas.legend_hidden')),
    legendItem('self', t('ui.atlas.legend_you')),
    legendItem('pin', t('ui.atlas.legend_pin')),
    options.onWalk ? legendItem('route', t('ui.route.marker')) : null,
    fog ? legendItem('unexplored', t('ui.nav.map_unexplored')) : null,
  );
  const cons = el(
    'div',
    { className: 'world-atlas__cons' },
    el('p', { className: 'world-atlas__cons-title', text: t('ui.atlas.region_levels_title') }),
    el('ul', {}, ...CON_BANDS.map(conChip)),
  );
  // M6.1: which quest each number on the map is.
  const questTitle = el('h3', {
    className: 'world-atlas__side-title',
    text: t('ui.quests.tracked_title'),
  });
  const questList = el('ul', { className: 'world-atlas__quests' });
  questTitle.hidden = true;
  const stoneList = el('ul', { className: 'world-atlas__stones' });
  const stoneHint = el('p', { className: 'world-atlas__stone-hint' });
  const actions = el('div', { className: 'world-atlas__actions' });
  let clearPinButton: HTMLButtonElement | null = null;
  if (options.onClearPin) {
    clearPinButton = button(
      t('ui.nav.map_pin_clear'),
      () => options.onClearPin?.(),
      'button button--small',
    );
    actions.append(clearPinButton);
  }
  const hint =
    options.mapKey === undefined
      ? null
      : el('p', { className: 'world-atlas__hint', text: t('ui.atlas.walk.hint') });
  const setMapKey = (key: string) => {
    // The key stands on the button itself: always in sight, whatever the side panel's height.
    close.textContent = key ? t('ui.nav.map_close_key', { key }) : t('ui.atlas.close');
  };
  if (options.mapKey !== undefined) setMapKey(options.mapKey);
  const sideScroll = el(
    'div',
    { className: 'world-atlas__side-scroll' },
    questTitle,
    questList,
    el('h3', { className: 'world-atlas__side-title', text: t('ui.atlas.stones_title') }),
    stoneList,
    stoneHint,
    el('h3', { className: 'world-atlas__side-title', text: t('ui.atlas.legend_title') }),
    legend,
    cons,
  );
  // M6.1: soft edges while there is more: a row never ends at a line.
  const sideFade = scrollFade(sideScroll);
  const side = el(
    'aside',
    { className: 'world-atlas__side' },
    sideScroll,
    // M4.14: never scrolled away.
    el('div', { className: 'world-atlas__side-foot' }, actions, hint),
  );
  const element = el(
    'div',
    { className: 'world-atlas' },
    header,
    el('div', { className: 'world-atlas__body' }, viewport, side),
  );
  element.hidden = true;

  // --- state --------------------------------------------------------------------------------

  let open = false;
  let releaseWorld: (() => void) | null = null;
  let view: AtlasView = { cx: zoneWidth / 2, cz: zoneDepth / 2, zoom: 1 };
  let viewInitialised = false;
  let vp: AtlasViewport = { width: 0, height: 0, zoneWidth, zoneDepth };
  let self: { x: number; z: number; heading: number } | null = null;
  let selfLevel = 1;
  let dots: readonly AtlasDot[] = [];
  let pin: { x: number; z: number } | null = null;
  let destination: { x: number; z: number } | null = null;
  /** M4.15: this opening is not centred on the character yet (no size or no position so far). */
  let centrePending = false;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let waystonesKnown: ReadonlySet<string> = new Set();
  let landmarksKnown: ReadonlySet<string> = new Set();
  let nearId: string | null = null;
  let marks: WaystoneMark[] = waystoneMarks(stones, waystonesKnown, nearId);
  let hoverStone: string | null = null;
  let hoverPerson: string | null = null;
  // M6.1: marks of people, areas of the tracked quests, the place „Ukázat na mapě“ asked for.
  let questMarks: ReadonlyMap<string, QuestNpcMark> = new Map();
  let places: readonly QuestPlace[] = [];
  let tracked: readonly TrackedQuest[] = [];
  /** Places with a number; the other points of a quest are drawn small. */
  let leading: ReadonlySet<QuestPlace> = new Set();
  let questRows: { quest: TrackedQuest; node: HTMLElement; goal: HTMLElement; far: HTMLElement }[] =
    [];
  let questListAt = Number.NEGATIVE_INFINITY;
  /** Quest under the pointer in the side panel. */
  let hoverQuest: string | null = null;
  let placedKey = '';
  let placesVersion = 0;
  const labelSizes = new Map<string, { w: number; h: number }>();
  const calm =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let shownPlace: QuestTarget | null = null;
  let placePending = false;
  let renderQueued = false;
  let rafId: number | null = null;
  let drawnBaseVersion = -1;
  let drawnView = '';
  let fogCanvas: HTMLCanvasElement | null = null;
  let fogDirty = true;

  // Labels (rebuilt when discoveries change).
  let labels: Array<{ label: AtlasLabel; node: HTMLElement; levels: HTMLElement | null }> = [];
  const buildLabels = () => {
    labelLayer.replaceChildren();
    labels = atlasLabels(guide, landmarksKnown).map((label) => {
      const levels =
        label.levelRange &&
        (label.kind === 'region' || label.kind === 'landmark' || label.kind === 'area')
          ? el('span', {
              className: 'world-atlas__label-levels',
              text:
                label.levelRange.min === label.levelRange.max
                  ? t('ui.atlas.region_level', { level: label.levelRange.min })
                  : t('ui.atlas.region_levels', {
                      min: label.levelRange.min,
                      max: label.levelRange.max,
                    }),
            })
          : null;
      const node = el(
        'span',
        {
          className: `world-atlas__label world-atlas__label--${label.kind}${label.respawn ? ' world-atlas__label--respawn' : ''}`,
        },
        label.kind === 'region'
          ? null
          : el('span', { className: 'world-atlas__label-icon', attrs: { 'aria-hidden': 'true' } }),
        el('span', { className: 'world-atlas__label-name', text: t(label.nameKey) }),
        levels,
      );
      labelLayer.append(node);
      return { label, node, levels };
    });
    colourLevels();
    placeLabels();
  };
  const colourLevels = () => {
    for (const { label, levels } of labels) {
      if (!levels) continue;
      const band = rangeBand(label.levelRange, selfLevel, conBands);
      levels.style.color = band ? CON_COLORS[band] : '';
    }
  };
  const revealedAt = (x: number, z: number) => {
    if (!fog) return true;
    return isRevealed(fog, Math.floor(x / fog.cellM), Math.floor(z / fog.cellM));
  };
  /** M6.1: numbers of the quests on the map: one per area, of many points the one to go to. */
  const numbers = (): { questId: string; number: number; sx: number; sy: number }[] => {
    const out: { questId: string; number: number; sx: number; sy: number }[] = [];
    const areas: typeof out = [];
    for (const place of places) {
      const { questId, number, hint } = place;
      if (!leading.has(place)) continue;
      const { x, z } = middleOf(hint);
      const { sx, sy } = worldToScreen(view, vp, x, z);
      const own = self && worldToScreen(view, vp, self.x, self.z);
      if (hint.shape === 'point') {
        // Over the point, or on the ring around it when it is the place asked for.
        const asked = shownPlace?.questId === questId;
        const dx = asked ? 21 : 0;
        // On the side of the ring where its words are not.
        const dy = !asked ? -18 : shownAbove() ? 21 : -21;
        out.push({ questId, number, sx: sx + dx, sy: sy + dy });
        continue;
      }
      // In the middle of the area; on its upper edge while the own arrow stands there.
      const up =
        own && Math.hypot(own.sx - sx, own.sy - sy) < SELF_CLEAR_PX + NUMBER_PX + 4
          ? (hint.shape === 'circle' ? hint.radius : hint.depth / 2) * viewScale(view, vp)
          : 0;
      areas.push({ questId, number, sx, sy: sy - up });
    }
    // What can be handed in: over the head of the person.
    for (const quest of tracked) {
      const { questId, number } = quest;
      const at = quest.kind === 'ready' && self ? quest.target(self) : null;
      if (!at) continue;
      const { sx, sy } = worldToScreen(view, vp, at.x, at.z);
      // Outside the ring when that person is the place asked for.
      const away = shownPlace?.questId === questId ? 1.9 : 1;
      out.push({ questId, number, sx: sx + 13 * away, sy: sy - 15 * away });
    }
    // The number of an area gives way: it belongs to its whole land, the others to one point.
    const clear = NUMBER_PX * 2 + 3;
    spreadPeople(
      areas,
      out.map(({ sx, sy }) => ({ sx, sy, clear })),
      clear,
    );
    out.push(...areas);
    return out;
  };
  /** M6.1: areas of the quests as circles on the screen (px). */
  const areaCircles = (): LabelObstacle[] =>
    places.flatMap(({ hint }) => {
      if (hint.shape !== 'circle') return [];
      return [{ ...worldToScreen(view, vp, hint.x, hint.z), r: hint.radius * viewScale(view, vp) }];
    });
  /** The words of the place asked for go to the side where the own arrow is not. */
  const shownAbove = (): boolean => {
    if (!self || !shownPlace) return false;
    const at = worldToScreen(view, vp, shownPlace.x, shownPlace.z);
    const own = worldToScreen(view, vp, self.x, self.z);
    const dy = own.sy - at.sy;
    return dy > 0 && dy < 90 && Math.abs(own.sx - at.sx) < 120;
  };
  const sizeOf = (id: string, node: HTMLElement) => {
    const key = `${id}:${labelLayer.dataset.zoom}:${vp.width}`;
    let size = labelSizes.get(key);
    if (!size) labelSizes.set(key, (size = { w: node.offsetWidth, h: node.offsetHeight }));
    return size;
  };
  /** Small names first; the wide names of regions take what is left. */
  const labelOrder = (kind: AtlasLabel['kind']) =>
    kind === 'town' ? 0 : kind === 'region' ? 2 : 1;
  const placeLabels = () => {
    if (vp.width <= 0) return;
    labelLayer.dataset.zoom = view.zoom >= 3 ? 'near' : view.zoom >= 1.6 ? 'mid' : 'far';
    const shown: { label: AtlasLabel; node: HTMLElement; sx: number; y: number; above: boolean }[] =
      [];
    for (const { label, node } of labels) {
      const visible =
        view.zoom >= label.minZoom && (label.kind === 'region' || revealedAt(label.x, label.z));
      node.hidden = !visible;
      if (!visible) continue;
      const { sx, sy } = worldToScreen(view, vp, label.x, label.z);
      // M6: among the drawings of its people the name of a town would be one more thing to untangle.
      const above = label.kind === 'town' && view.zoom >= PERSON_MIN_ZOOM;
      node.classList.toggle('world-atlas__label--above', above);
      const top = worldToScreen(view, vp, label.x, label.topZ).sy - TOWN_NAME_PX;
      const y = above ? Math.min(sy, Math.max(top, TOWN_NAME_EDGE_PX)) : sy;
      shown.push({ label, node, sx, y, above });
    }
    // M6.1: no name under the own arrow, a number or another name.
    const obstacles: LabelObstacle[] = numbers().map(({ sx, sy }) => ({
      sx,
      sy,
      r: NUMBER_PX + 3,
    }));
    if (self) obstacles.push({ ...worldToScreen(view, vp, self.x, self.z), r: SELF_CLEAR_PX });
    for (const { person, sx, sy } of shownPeople()) {
      if (markOf(person.id)) obstacles.push({ sx, sy, r: PERSON_CLEAR_PX });
    }
    if (shownPlace) {
      const at = worldToScreen(view, vp, shownPlace.x, shownPlace.z);
      obstacles.push({ ...at, r: SHOWN_RING_PX });
      const side = shownAbove() ? -1 : 1;
      for (let i = -2; i <= 2; i += 1) {
        obstacles.push({ sx: at.sx + i * 24, sy: at.sy + side * (SHOWN_RING_PX + 24), r: 16 });
      }
    }
    const areas = areaCircles();
    const placed: LabelBox[] = [];
    shown.sort((a, b) => labelOrder(a.label.kind) - labelOrder(b.label.kind));
    for (const { label, node, sx, y, above } of shown) {
      const { w, h } = sizeOf(label.id, node);
      const box = { cx: sx, cy: above ? y - h / 2 : y, w, h };
      const region = label.kind === 'region';
      // The name of a region goes around the areas, too, when it can.
      const dy =
        (region ? clearLabelShift(box, [...obstacles, ...areas], placed, REGION_SHIFT_PX) : null) ??
        clearLabelShift(box, obstacles, placed, region ? REGION_SHIFT_PX : LABEL_SHIFT_PX);
      node.hidden = dy === null;
      if (dy === null) continue;
      placed.push({ ...box, cy: box.cy + dy });
      node.style.transform = `translate(${sx.toFixed(1)}px, ${(y + dy).toFixed(1)}px) translate(-50%, ${above ? '-100%' : '-50%'})`;
    }
  };

  /** M6.1: „Sledované úkoly“: number, mark, name, the goal of now and how far it is. */
  const renderQuests = () => {
    questTitle.hidden = tracked.length === 0;
    questRows = tracked.map((quest) => {
      const goal = el('small', {});
      const far = el('span', { className: 'world-atlas__quest-far' });
      const go = el(
        'button',
        { className: 'world-atlas__quest', attrs: { type: 'button', 'data-quest': quest.questId } },
        el('span', { className: 'world-atlas__quest-number', text: String(quest.number) }),
        questMark(quest.kind, true),
        el('b', { text: t(quest.nameKey) }),
        far,
        goal,
      );
      const over = (on: boolean) => {
        hoverQuest = on ? quest.questId : hoverQuest === quest.questId ? null : hoverQuest;
        requestRender();
      };
      go.addEventListener('pointerenter', () => over(true));
      go.addEventListener('pointerleave', () => over(false));
      go.addEventListener('focus', () => over(true));
      go.addEventListener('blur', () => over(false));
      go.addEventListener('click', () => {
        const target = quest.target(self ?? { x: 0, z: 0 });
        if (target) atlas.focusPlace(target);
      });
      return { quest, node: el('li', {}, go), goal, far };
    });
    questList.replaceChildren(...questRows.map(({ node }) => node));
    questListAt = Number.NEGATIVE_INFINITY;
    updateQuests();
  };
  const updateQuests = () => {
    if (!self || now() - questListAt < QUEST_LIST_MS) return;
    questListAt = now();
    const aims = new Map<string, { x: number; z: number }>();
    for (const { quest, goal, far } of questRows) {
      const target = quest.target(self);
      // The place asked for keeps the number while the character walks there.
      const aim = shownPlace?.questId === quest.questId ? shownPlace : target;
      if (aim) aims.set(quest.questId, aim);
      goal.textContent = target?.goal ?? '';
      far.textContent = target ? distanceText(metresTo(target, self), t) : '';
    }
    leading = leadingPlaces(places, aims);
  };

  // Side list of stones.
  const renderStoneList = () => {
    stoneList.replaceChildren();
    // Known stones first (the one the character stands at on top), unknown ones dimmed below.
    const order = { here: 0, travel: 1, known: 1, unknown: 2 } as const;
    const sorted = marks
      .map((mark, index) => ({ mark, index }))
      .sort((a, b) => order[a.mark.state] - order[b.mark.state] || a.index - b.index)
      .map(({ mark }) => mark);
    for (const mark of sorted) {
      const name = t(mark.stone.nameKey);
      const item = el('li', { className: `world-atlas__stone world-atlas__stone--${mark.state}` });
      if (mark.state === 'travel' && options.onTravel) {
        const go = button(
          t('ui.travel.travel_to', { name }),
          () => options.onTravel?.(mark.stone.id),
          'button button--small world-atlas__travel',
        );
        item.append(go);
      } else {
        item.append(
          el('span', { className: 'world-atlas__stone-name', text: name }),
          el('span', {
            className: 'world-atlas__stone-state',
            text:
              mark.state === 'here'
                ? t('ui.travel.here')
                : mark.state === 'unknown'
                  ? t('ui.travel.undiscovered')
                  : '',
          }),
        );
      }
      stoneList.append(item);
    }
    stoneHint.textContent = nearId ? t('ui.atlas.travel_hint') : t('ui.travel.stand_near');
  };

  const updateExplored = () => {
    explored.textContent = fog ? t('ui.atlas.explored', { percent: exploredShare(fog) }) : '';
  };

  // --- drawing ------------------------------------------------------------------------------

  const fogLayer = (): HTMLCanvasElement | null => {
    if (!fog) return null;
    if (fogCanvas && !fogDirty) return fogCanvas;
    fogCanvas ??= document.createElement('canvas');
    fogCanvas.width = fog.cols;
    fogCanvas.height = fog.rows;
    const ctx = fogCanvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, fog.cols, fog.rows);
    ctx.fillStyle = ATLAS_FOG_COLOR;
    for (let row = 0; row < fog.rows; row++) {
      for (let col = 0; col < fog.cols; col++) {
        if (!isRevealed(fog, col, row)) ctx.fillRect(col, row, 1, 1);
      }
    }
    fogDirty = false;
    return fogCanvas;
  };

  const sizeCanvas = (canvas: HTMLCanvasElement): CanvasRenderingContext2D | null => {
    const dpr = devicePixelRatioCapped();
    const w = Math.max(1, Math.round(vp.width * dpr));
    const h = Math.max(1, Math.round(vp.height * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  };

  const drawMap = () => {
    const key = `${view.cx.toFixed(2)}:${view.cz.toFixed(2)}:${view.zoom.toFixed(3)}:${vp.width}x${vp.height}`;
    if (key === drawnView && drawnBaseVersion === baseVersion && !fogDirty) return;
    drawnView = key;
    drawnBaseVersion = baseVersion;
    const ctx = sizeCanvas(mapCanvas);
    if (!ctx) return;
    ctx.fillStyle = '#cdb98f';
    ctx.fillRect(0, 0, vp.width, vp.height);
    const scale = viewScale(view, vp);
    const origin = worldToScreen(view, vp, 0, 0);
    const sheetW = zoneWidth * scale;
    const sheetH = zoneDepth * scale;
    // Round 2: the mountain ring around the valley as hatched ink glyphs on the parchment margins.
    drawRingGlyphs(ctx, vp, { x: origin.sx, y: origin.sy, w: sheetW, h: sheetH });
    // The map sheet: a soft shadow under it, the painting, an ink border.
    ctx.save();
    ctx.shadowColor = 'rgba(40, 26, 8, 0.45)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#efe3c6';
    ctx.fillRect(origin.sx, origin.sy, sheetW, sheetH);
    ctx.restore();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(base, origin.sx, origin.sy, sheetW, sheetH);
    if (!paintedAll) {
      // M6.1: what is not painted yet looks like land nobody has seen: soft, without a line.
      const edge = origin.sy + (paintedRows / baseH) * sheetH;
      const veil = ctx.createLinearGradient(0, edge - PAINT_EDGE_PX, 0, edge);
      veil.addColorStop(0, ATLAS_UNPAINTED_CLEAR);
      veil.addColorStop(1, ATLAS_UNPAINTED);
      ctx.save();
      ctx.beginPath();
      ctx.rect(origin.sx, origin.sy, sheetW, sheetH);
      ctx.clip();
      ctx.fillStyle = veil;
      ctx.fillRect(origin.sx, edge - PAINT_EDGE_PX, sheetW, sheetH + PAINT_EDGE_PX);
      ctx.restore();
    }
    const layer = fogLayer();
    if (layer && fog) {
      const blur = Math.max(1, Math.min(14, fog.cellM * scale * 0.45));
      ctx.save();
      if ('filter' in ctx) ctx.filter = `blur(${blur.toFixed(1)}px)`;
      ctx.drawImage(
        layer,
        origin.sx,
        origin.sy,
        fog.cols * fog.cellM * scale,
        fog.rows * fog.cellM * scale,
      );
      ctx.restore();
    }
    ctx.strokeStyle = 'rgba(43, 30, 14, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(origin.sx - 0.5, origin.sy - 0.5, sheetW + 1, sheetH + 1);
    ctx.strokeStyle = 'rgba(43, 30, 14, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(origin.sx - 5, origin.sy - 5, sheetW + 10, sheetH + 10);
    // Paper edge: a soft dark vignette inside the frame.
    const gradient = ctx.createRadialGradient(
      vp.width / 2,
      vp.height / 2,
      Math.min(vp.width, vp.height) * 0.45,
      vp.width / 2,
      vp.height / 2,
      Math.max(vp.width, vp.height) * 0.75,
    );
    gradient.addColorStop(0, 'rgba(40, 28, 10, 0)');
    gradient.addColorStop(1, 'rgba(40, 28, 10, 0.32)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, vp.width, vp.height);
    placeLabels();
    const metres = scaleBarMetres(scale);
    scaleLine.style.width = `${Math.round(metres * scale)}px`;
    scaleText.textContent = t('ui.nav.distance', { meters: metres });
  };

  const drawStone = (ctx: CanvasRenderingContext2D, mark: WaystoneMark, time: number) => {
    const { sx, sy } = worldToScreen(view, vp, mark.stone.x, mark.stone.z);
    if (sx < -30 || sy < -30 || sx > vp.width + 30 || sy > vp.height + 30) return;
    const hovered = hoverStone === mark.stone.id;
    const size = 7 + Math.min(3, view.zoom * 0.5) + (hovered ? 2 : 0);
    if (mark.state === 'unknown') {
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = WAYSTONE_UNKNOWN;
      ctx.strokeStyle = 'rgba(20, 18, 14, 0.85)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(sx, sy - size * 1.25);
      ctx.lineTo(sx + size * 0.6, sy + size * 0.7);
      ctx.lineTo(sx - size * 0.6, sy + size * 0.7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      return;
    }
    const pulse = 0.5 + 0.5 * Math.sin(time / 520 + mark.stone.x * 0.03);
    const travel = mark.state === 'travel';
    const here = mark.state === 'here';
    ctx.save();
    // Glow.
    const glowR = size * (2.4 + pulse * (travel ? 1.2 : 0.6));
    const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, glowR);
    glow.addColorStop(0, 'rgba(79, 227, 210, 0.75)');
    glow.addColorStop(0.45, 'rgba(79, 227, 210, 0.22)');
    glow.addColorStop(1, 'rgba(79, 227, 210, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(sx, sy, glowR, 0, Math.PI * 2);
    ctx.fill();
    // Rune ring (turning slowly), then the stone.
    ctx.strokeStyle = here ? '#fff6c8' : WAYSTONE_GLOW;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([3, 3]);
    ctx.lineDashOffset = -time / 120;
    ctx.beginPath();
    ctx.arc(sx, sy, size * 1.55, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = WAYSTONE_CORE;
    ctx.strokeStyle = 'rgba(8, 40, 44, 0.95)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(sx, sy - size * 1.3);
    ctx.lineTo(sx + size * 0.62, sy + size * 0.72);
    ctx.lineTo(sx - size * 0.62, sy + size * 0.72);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = WAYSTONE_GLOW;
    ctx.beginPath();
    ctx.arc(sx, sy - size * 0.1, size * 0.22, 0, Math.PI * 2);
    ctx.fill();
    if (travel && hovered) {
      ctx.strokeStyle = '#fff6c8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, size * 2.1, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  };

  /** M6: people in explored places, once the map is close enough to tell them apart. */
  const markOf = (npcId: string): QuestMarkKind | undefined => {
    const mark = questMarks.get(npcId);
    // As on the minimap: „later“ leaves the drawing of the trade alone.
    return mark && mark.kind !== 'soon' && (!mark.trivial || easySwitch.checked)
      ? mark.kind
      : undefined;
  };
  const shownPeople = (): { person: NpcGuideEntry; sx: number; sy: number }[] => {
    const placed = people
      .filter(({ id, x, z }) => personShown(view.zoom, markOf(id)) && revealedAt(x, z))
      .map((person) => ({ person, ...worldToScreen(view, vp, person.x, person.z) }));
    spreadPeople(
      placed,
      [
        ...(self ? [{ ...worldToScreen(view, vp, self.x, self.z), clear: PERSON_SELF_PX }] : []),
        ...stones.map(({ x, z }) => ({
          ...worldToScreen(view, vp, x, z),
          clear: PERSON_STONE_PX,
        })),
      ],
      PERSON_GAP_PX,
    );
    return placed;
  };
  const personSize = () => 3.5 + Math.min(2, view.zoom * 0.35);

  /** M6.1: the quest the player looks at now (asked for, or under the pointer in the side panel). */
  const lit = () => hoverQuest ?? shownPlace?.questId ?? null;
  const placeAlpha = (questId: string) => (lit() === null || lit() === questId ? 1 : 0.35);
  /** M6.1: the areas of the tracked quests under everything else, their points over the creatures. */
  const drawPlaces = (ctx: CanvasRenderingContext2D, points: boolean) => {
    const scale = viewScale(view, vp);
    const project = (x: number, z: number) => worldToScreen(view, vp, x, z);
    for (const place of places) {
      const { questId, hint } = place;
      if ((hint.shape === 'point') !== points) continue;
      ctx.save();
      ctx.globalAlpha = placeAlpha(questId);
      const weight = !leading.has(place) ? 'quiet' : lit() === questId ? 'strong' : 'normal';
      drawQuestArea(ctx, hint, project, scale, weight);
      ctx.restore();
    }
  };

  /** M6.1: above the names: the numbers, the place „Ukázat na mapě“ asked for, the own arrow. */
  const drawTop = (time: number) => {
    const ctx = sizeCanvas(topCanvas);
    if (!ctx) return;
    ctx.clearRect(0, 0, vp.width, vp.height);
    shownLabel.hidden = shownPlace === null;
    if (shownPlace) {
      const { sx, sy } = worldToScreen(view, vp, shownPlace.x, shownPlace.z);
      const beat = calm ? 0.5 : 0.5 + 0.5 * Math.sin(time / 260);
      const ring = (radius: number, color: string, width: number) => {
        ctx.beginPath();
        ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
      };
      ctx.save();
      const radius = SHOWN_RING_PX - 3 + beat * 5;
      ctx.shadowColor = 'rgba(255, 206, 90, 0.95)';
      ctx.shadowBlur = 14;
      ring(radius, '#2a1a04', 8);
      ctx.shadowBlur = 0;
      ring(radius, '#ffd978', 5);
      if (!calm) {
        const away = (time / 1500) % 1;
        ring(radius + 26 * away, `rgba(255, 217, 120, ${(0.7 * (1 - away)).toFixed(3)})`, 3);
      }
      ctx.restore();
      const above = shownAbove();
      const y = sy + (above ? -1 : 1) * (SHOWN_RING_PX + 12);
      shownLabel.style.transform = `translate(${sx.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, ${above ? '-100%' : '0'})`;
    }
    for (const { questId, number, sx, sy } of numbers()) {
      const strong = lit() === questId;
      const radius = strong ? NUMBER_PX + 2 : NUMBER_PX;
      ctx.save();
      ctx.globalAlpha = placeAlpha(questId);
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fillStyle = strong ? '#f6dd9a' : 'rgba(20, 16, 10, 0.92)';
      ctx.fill();
      ctx.strokeStyle = strong ? '#3a2408' : '#e6c46f';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.font = `700 ${strong ? 14 : 12}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = strong ? '#2a1a04' : '#ffe9b8';
      ctx.fillText(String(number), sx, sy + 0.5);
      ctx.restore();
    }
    if (!self) return;
    const { sx, sy } = worldToScreen(view, vp, self.x, self.z);
    const pulse = 0.5 + 0.5 * Math.sin(time / 380);
    ctx.save();
    ctx.strokeStyle = `rgba(255, 236, 170, ${(0.35 + pulse * 0.4).toFixed(3)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    // The ring grows out to the marks of people, never over them.
    ctx.arc(sx, sy, 10 + pulse * (view.zoom < PERSON_MIN_ZOOM ? 9 : 2), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    drawSelfArrow(ctx, sx, sy, headingOnScreen(self.heading, 0), 7);
  };

  const drawLive = (time: number) => {
    const ctx = sizeCanvas(liveCanvas);
    if (!ctx) return;
    ctx.clearRect(0, 0, vp.width, vp.height);
    drawPlaces(ctx, false);
    // Creatures lie under everything a quest marks, faint inside its area.
    const areas = areaCircles();
    for (const dot of dots) {
      const { sx, sy } = worldToScreen(view, vp, dot.x, dot.z);
      if (sx < -10 || sy < -10 || sx > vp.width + 10 || sy > vp.height + 10) continue;
      const inside = areas.some((area) => Math.hypot(area.sx - sx, area.sy - sy) < area.r);
      ctx.globalAlpha = inside && !dot.ring ? 0.45 : 1;
      drawMark(ctx, sx, sy, dot, (inside ? 3 : 3.5) + Math.min(2, view.zoom * 0.3));
    }
    ctx.globalAlpha = 1;
    drawPlaces(ctx, true);
    // Respawn flames of unlocked respawn points.
    for (const point of unlockedRespawnPoints(respawnPoints, stones, waystonesKnown)) {
      const { sx, sy } = worldToScreen(view, vp, point.x, point.z);
      const own = self && worldToScreen(view, vp, self.x, self.z);
      if (own && Math.hypot(own.sx - sx, own.sy - sy) < FLAME_SELF_PX) continue;
      ctx.save();
      ctx.fillStyle = RESPAWN_COLOR;
      ctx.strokeStyle = 'rgba(40, 20, 4, 0.9)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(sx, sy - 9);
      ctx.quadraticCurveTo(sx + 6, sy - 2, sx + 3, sy + 4);
      ctx.quadraticCurveTo(sx, sy + 6, sx - 3, sy + 4);
      ctx.quadraticCurveTo(sx - 6, sy - 2, sx, sy - 9);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    // M4.15: the running walk as the crow flies, under everything that can be clicked.
    if (destination && self) {
      const from = worldToScreen(view, vp, self.x, self.z);
      const to = worldToScreen(view, vp, destination.x, destination.z);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.setLineDash([7, 7]);
      ctx.beginPath();
      ctx.moveTo(from.sx, from.sy);
      ctx.lineTo(to.sx, to.sy);
      ctx.strokeStyle = 'rgba(40, 26, 8, 0.8)';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = DESTINATION_COLOR;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
    for (const mark of marks) drawStone(ctx, mark, time);
    for (const { person, sx, sy } of shownPeople()) {
      const style: MarkStyle = {
        ...personStyle(person.role, markOf(person.id)),
        color: PERSON_COLOR,
        faded: false,
        ring: person.id === hoverPerson,
      };
      drawMark(ctx, sx, sy, style, personSize());
    }
    if (pin) {
      const { sx, sy } = worldToScreen(view, vp, pin.x, pin.z);
      const style: MarkStyle = { shape: 'pin', color: PIN_COLOR, faded: false, ring: false };
      drawMark(ctx, sx, sy, style, 6);
    }
    if (destination) {
      const at = worldToScreen(view, vp, destination.x, destination.z);
      const { sx, sy } = clampToViewport(at.sx, at.sy, vp, FLAG_INSET_PX);
      const style: MarkStyle = {
        shape: 'flag',
        color: DESTINATION_COLOR,
        faded: false,
        ring: false,
      };
      drawMark(ctx, sx, sy, style, 7);
      if (self) {
        const meters = Math.round(distance(self.x, self.z, destination.x, destination.z));
        const text = t('ui.route.distance', { meters });
        drawMapText(ctx, text, sx, sy + 12, DESTINATION_COLOR, 12);
      }
    }
  };

  const render = (time: number) => {
    rafId = null;
    renderQueued = false;
    if (!open || disposed) return;
    measure();
    paintSome(PAINT_ASKED_MS);
    if (vp.width > 0 && vp.height > 0) {
      centreOpening();
      sideFade();
      drawMap();
      drawLive(time);
      drawTop(time);
      // The own arrow moved, or other quests: the names make room again.
      const at = self && worldToScreen(view, vp, self.x, self.z);
      const key = `${at ? `${Math.round(at.sx / 5)}:${Math.round(at.sy / 5)}` : ''}|${placesVersion}|${shownPlace?.questId ?? ''}`;
      if (key !== placedKey) {
        placedKey = key;
        placeLabels();
      }
    }
    // Keep animating while open (stone pulse, own halo); cheap: a few dozen shapes.
    schedule();
  };

  const schedule = () => {
    if (rafId !== null || !open || disposed) return;
    if (typeof requestAnimationFrame !== 'function') return;
    rafId = requestAnimationFrame(render);
  };

  function requestRender() {
    // Closed: nothing to draw; `open()` requests a frame itself.
    if (!open || disposed || renderQueued) return;
    renderQueued = true;
    schedule();
  }

  const measure = () => {
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    if (width === vp.width && height === vp.height) return;
    vp = { width, height, zoneWidth, zoneDepth };
    vp.maxZoom = maxZoomFor(vp, pxPerM);
    if (width > 0 && height > 0) {
      if (!viewInitialised) {
        viewInitialised = true;
        view = clampView({ cx: zoneWidth / 2, cz: zoneDepth / 2, zoom: 1 }, vp);
      } else view = clampView(view, vp);
      drawnView = '';
    }
  };

  /** M4.15 (H1): the first frame of an opening, or the first one that knows the character. */
  const centreOpening = () => {
    // M6.1: „Ukázat na mapě“ wins over the own marker.
    if (placePending && shownPlace) {
      placePending = false;
      centrePending = false;
      view = placeView({ x: shownPlace.x, z: shownPlace.z, radiusM: radiusOf(shownPlace) }, vp);
      drawnView = '';
      return;
    }
    if (!centrePending || !self) return;
    centrePending = false;
    view = openingView(view, self, vp);
    drawnView = '';
  };

  const setView = (next: AtlasView) => {
    // The player moved the map: it stays where they put it until it closes.
    centrePending = false;
    view = clampView(next, vp);
    drawnView = '';
    requestRender();
  };

  function zoomBy(factor: number) {
    measure();
    setView(zoomAt(view, vp, factor, vp.width / 2, vp.height / 2));
  }

  function focusSelf() {
    measure();
    if (self) setView(openingView(view, self, vp));
  }

  // --- input --------------------------------------------------------------------------------

  const localPoint = (event: MouseEvent | PointerEvent | WheelEvent) => {
    const { offsetWidth, clientLeft, clientTop } = viewport;
    const rect = viewport.getBoundingClientRect();
    return localPointOf({ rect, offsetWidth, clientLeft, clientTop }, event.clientX, event.clientY);
  };

  const stoneAt = (sx: number, sy: number): WaystoneMark | null => {
    let best: WaystoneMark | null = null;
    let bestD = STONE_HIT_PX * STONE_HIT_PX;
    for (const mark of marks) {
      const p = worldToScreen(view, vp, mark.stone.x, mark.stone.z);
      const d = (p.sx - sx) ** 2 + (p.sy - sy) ** 2;
      if (d < bestD) {
        best = mark;
        bestD = d;
      }
    }
    return best;
  };

  const personAt = (sx: number, sy: number): NpcGuideEntry | null => {
    let best: NpcGuideEntry | null = null;
    let bestD = PERSON_HIT_PX * PERSON_HIT_PX;
    for (const { person, ...at } of shownPeople()) {
      const d = (at.sx - sx) ** 2 + (at.sy - sy) ** 2;
      if (d < bestD) {
        best = person;
        bestD = d;
      }
    }
    return best;
  };

  const markWords = (npcId: string) => {
    const kind = markOf(npcId);
    const key = kind && MARK_WORDS[kind];
    return kind && key
      ? el(
          'span',
          { className: 'world-atlas__tooltip-quest' },
          questMark(kind),
          el('span', { text: t(key) }),
        )
      : null;
  };

  /** M6.1: names of the tracked quests under a point of the map. */
  const questsAt = (sx: number, sy: number): string[] => {
    const { x, z } = screenToWorld(view, vp, sx, sy);
    const reach = PLACE_HIT_PX / viewScale(view, vp);
    const names = places
      .filter(({ hint }) => metresToHint(hint, x, z) <= (hint.shape === 'point' ? reach : 0))
      .map(({ nameKey }) => t(nameKey));
    return [...new Set(names)];
  };

  const personLine = (person: NpcGuideEntry) =>
    el(
      'span',
      { className: 'world-atlas__tooltip-person' },
      roleIcon(person.role),
      el('b', { text: t(person.nameKey) }),
      el('span', { text: t(person.roleKey) }),
      markWords(person.id),
    );

  const placeTooltip = (sx: number, sy: number) => {
    tooltip.hidden = false;
    tooltip.style.transform = `translate(${Math.round(sx + 14)}px, ${Math.round(sy - 10)}px)`;
  };

  const showTooltip = (mark: WaystoneMark | null, sx: number, sy: number) => {
    hoverStone = mark?.stone.id ?? null;
    // A stone wins over the people around it: its tooltip names them all.
    const person = mark || open === false ? null : personAt(sx, sy);
    hoverPerson = person?.id ?? null;
    if (!mark) {
      viewport.classList.remove('world-atlas__viewport--stone');
      if (person) {
        tooltip.replaceChildren(personLine(person));
        placeTooltip(sx, sy);
        return;
      }
      const names = open ? questsAt(sx, sy) : [];
      tooltip.hidden = names.length === 0;
      if (names.length === 0) return;
      tooltip.replaceChildren(...names.map((name) => el('b', { text: name })));
      placeTooltip(sx, sy);
      return;
    }
    const name = t(mark.stone.nameKey);
    let text: string;
    switch (mark.state) {
      case 'unknown':
        text = t('ui.atlas.waystone_unknown_tooltip');
        break;
      case 'here':
        text = `${t('ui.atlas.waystone_tooltip', { name })} · ${t('ui.travel.here')}`;
        break;
      case 'travel':
        text = t('ui.atlas.waystone_travel_tooltip', { name });
        break;
      default:
        text = t('ui.atlas.waystone_tooltip', { name });
    }
    // M4.15: a stone without travel is a place to walk to.
    if (options.onWalk && (mark.state === 'known' || mark.state === 'unknown')) {
      text = `${text} · ${t('ui.atlas.walk.title')}`;
    }
    const around =
      mark.state === 'unknown'
        ? []
        : peopleAt(people, mark.stone).filter(({ x, z }) => revealedAt(x, z));
    tooltip.replaceChildren(el('span', { text }), ...around.map(personLine));
    placeTooltip(sx, sy);
    viewport.classList.toggle('world-atlas__viewport--stone', mark.state === 'travel');
  };

  /** M4.15 (D8): the click mapping of `atlasClickAction`; `sx`/`sy` in viewport px. */
  const click = (which: 'left' | 'right', sx: number, sy: number) => {
    const at = pin ? worldToScreen(view, vp, pin.x, pin.z) : null;
    const action = atlasClickAction(
      {
        button: which,
        point: screenToWorld(view, vp, sx, sy),
        stone: stoneAt(sx, sy),
        onPin: at !== null && hitsPin(sx - at.sx, sy - at.sy),
      },
      { width: zoneWidth, depth: zoneDepth },
    );
    switch (action?.kind) {
      case 'travel':
        options.onTravel?.(action.waystoneId);
        break;
      case 'walk':
        options.onWalk?.(action.x, action.z);
        break;
      case 'set_pin':
        options.onSetPin?.(action.x, action.z);
        break;
      case 'clear_pin':
        options.onClearPin?.();
        break;
      default:
        break;
    }
  };

  /** `sx`/`sy`: start of the drag in viewport px (`localPoint`). */
  let drag: { id: number; sx: number; sy: number; moved: boolean; view: AtlasView } | null = null;

  const onPointerDown = (event: PointerEvent) => {
    // Ctrl + click is the right click of a Mac (`contextmenu` follows).
    if (event.button !== 0 || event.ctrlKey) return;
    measure();
    drag = { id: event.pointerId, ...localPoint(event), moved: false, view };
    viewport.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent) => {
    const { sx, sy } = localPoint(event);
    if (drag && drag.id === event.pointerId) {
      const dx = sx - drag.sx;
      const dy = sy - drag.sy;
      if (!drag.moved && dx * dx + dy * dy > DRAG_PX * DRAG_PX) {
        drag.moved = true;
        viewport.classList.add('world-atlas__viewport--drag');
        showTooltip(null, 0, 0);
      }
      if (drag.moved) setView(panBy(drag.view, vp, dx, dy));
      return;
    }
    showTooltip(stoneAt(sx, sy), sx, sy);
    requestRender();
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!drag || drag.id !== event.pointerId) return;
    const wasDrag = drag.moved || event.type === 'pointercancel';
    drag = null;
    viewport.classList.remove('world-atlas__viewport--drag');
    viewport.releasePointerCapture?.(event.pointerId);
    if (wasDrag) return;
    const { sx, sy } = localPoint(event);
    click('left', sx, sy);
  };
  const onPointerLeave = () => {
    if (!drag) showTooltip(null, 0, 0);
  };
  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault();
    measure();
    const { sx, sy } = localPoint(event);
    click('right', sx, sy);
  };
  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    measure();
    const { sx, sy } = localPoint(event);
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    setView(zoomAt(view, vp, Math.exp(-delta * 0.0018), sx, sy));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // M4.14: a key bound to the map closes it (`WorldKeys` on the window), whatever it does here.
    if (options.isMapKey?.(event.code)) return;
    const step = 80;
    switch (event.key) {
      case '+':
      case '=':
        zoomBy(ZOOM_STEP);
        break;
      case '-':
        zoomBy(1 / ZOOM_STEP);
        break;
      case 'ArrowLeft':
        setView(panBy(view, vp, step, 0));
        break;
      case 'ArrowRight':
        setView(panBy(view, vp, -step, 0));
        break;
      case 'ArrowUp':
        setView(panBy(view, vp, 0, step));
        break;
      case 'ArrowDown':
        setView(panBy(view, vp, 0, -step));
        break;
      case 'Home':
        focusSelf();
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  viewport.addEventListener('pointerdown', onPointerDown);
  viewport.addEventListener('pointermove', onPointerMove);
  viewport.addEventListener('pointerup', onPointerUp);
  viewport.addEventListener('pointercancel', onPointerUp);
  viewport.addEventListener('pointerleave', onPointerLeave);
  viewport.addEventListener('contextmenu', onContextMenu);
  viewport.addEventListener('wheel', onWheel, { passive: false });
  viewport.addEventListener('keydown', onKeyDown);
  const resizeObserver =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          drawnView = '';
          requestRender();
        })
      : null;
  resizeObserver?.observe(viewport);

  buildLabels();
  renderStoneList();
  updateExplored();

  // Start painting only now: `finishPainting` renders, which reads the view state declared above
  // (a synchronous paint before it hit the temporal dead zone of `open`).
  // Photo mode (no fog = everything revealed) paints at once unless told otherwise.
  if (options.paintSync ?? options.fog === null) {
    painter?.step(Number.POSITIVE_INFINITY);
    finishPainting();
  } else {
    paintTimer = setTimeout(paintSlice, 0);
  }

  // --- facade -------------------------------------------------------------------------------

  const atlas: WorldAtlas = {
    element,
    ready,
    open() {
      if (disposed) return;
      if (!open) centrePending = true;
      open = true;
      element.hidden = false;
      // Round 1: the opaque atlas hides the world; the renderer throttles it meanwhile.
      releaseWorld ??= occludeWorld();
      updateExplored();
      questListAt = Number.NEGATIVE_INFINITY;
      updateQuests();
      drawnView = '';
      placedKey = '';
      requestRender();
    },
    close() {
      open = false;
      element.hidden = true;
      shownPlace = null;
      hoverQuest = null;
      placePending = false;
      releaseWorld?.();
      releaseWorld = null;
      showTooltip(null, 0, 0);
      if (noticeTimer) clearTimeout(noticeTimer);
      noticeTimer = null;
      notice.textContent = '';
      if (rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      rafId = null;
      renderQueued = false;
    },
    isOpen: () => open,
    setSelf(x, z, heading) {
      self = { x, z, heading };
      if (!open) return;
      updateQuests();
      requestRender();
    },
    setDiscoveries(waystones, landmarks) {
      const landmarksChanged =
        landmarks.size !== landmarksKnown.size ||
        [...landmarks].some((id) => !landmarksKnown.has(id));
      waystonesKnown = new Set(waystones);
      landmarksKnown = new Set(landmarks);
      marks = waystoneMarks(stones, waystonesKnown, nearId);
      renderStoneList();
      if (landmarksChanged) buildLabels();
      requestRender();
    },
    setNearWaystone(id) {
      if (id === nearId) return;
      nearId = id;
      marks = waystoneMarks(stones, waystonesKnown, nearId);
      renderStoneList();
      requestRender();
    },
    refreshFog() {
      fogDirty = true;
      updateExplored();
      if (open) {
        placeLabels();
        requestRender();
      }
    },
    setFog(next) {
      fog = next;
      fogDirty = true;
      updateExplored();
      requestRender();
    },
    setDots(next) {
      dots = next;
      if (open) requestRender();
    },
    setPin(next) {
      pin = next;
      if (clearPinButton) clearPinButton.disabled = next === null;
      if (open) requestRender();
    },
    setDestination(point) {
      destination = point;
      if (open) requestRender();
    },
    showNotice(text) {
      if (!open) return;
      notice.textContent = text;
      if (noticeTimer) clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        noticeTimer = null;
        notice.textContent = '';
      }, NOTICE_MS);
    },
    setSelfLevel(level, bands) {
      if (bands !== undefined) conBands = bands;
      if (level === selfLevel && bands === undefined) return;
      selfLevel = level;
      colourLevels();
    },
    setMapKey,
    setQuests(next) {
      questMarks = new Map(next.people);
      places = next.places;
      leading = leadingPlaces(places, new Map());
      placesVersion += 1;
      tracked = next.tracked;
      renderQuests();
      questLegend.hidden = false;
      if (open) requestRender();
    },
    focusPlace(target) {
      shownPlace = target;
      shownLabel.replaceChildren(el('b', { text: target.goal || target.label }));
      placePending = true;
      questListAt = Number.NEGATIVE_INFINITY;
      updateQuests();
      if (open) requestRender();
    },
    focusSelf,
    baseCanvas: () => base,
    get baseVersion() {
      return baseVersion;
    },
    paintMore: () => paintSome(PAINT_ASKED_MS),
    get painted() {
      return paintedAll;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      atlas.close();
      if (paintTimer) clearTimeout(paintTimer);
      paintTimer = null;
      painter = null;
      resizeObserver?.disconnect();
      viewport.removeEventListener('pointerdown', onPointerDown);
      viewport.removeEventListener('pointermove', onPointerMove);
      viewport.removeEventListener('pointerup', onPointerUp);
      viewport.removeEventListener('pointercancel', onPointerUp);
      viewport.removeEventListener('pointerleave', onPointerLeave);
      viewport.removeEventListener('contextmenu', onContextMenu);
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('keydown', onKeyDown);
      element.remove();
      resolveReady();
    },
  };
  return atlas;
}
