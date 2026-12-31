/**
 * M6.2 world atlas, DOM and canvas glue (docs/milestones/M6.2.md §12.1, docs/modules/
 * client-world-map.md). Paints the zone once (`atlas-paint.ts`, sliced over frames so the world
 * keeps running, the picture "inks in" row by row) plus the vector props, then shows it in a
 * pannable, zoomable viewport with:
 *
 * - the explored-area fog as unpainted paper (soft edges), or nothing in photo mode;
 * - DOM labels: regions in Cinzel with level ranges in their difficulty colour, towns (a flame
 *   for respawn towns), landmarks, vistas and discovered hidden places (by zoom, only explored);
 * - a live canvas: waystones (known ones glow and pulse; unknown ones grey, for staff only), AOI dots and
 *   the own marker with a halo; a compass rose and a scale bar;
 * - travel: standing at a known stone (`setNearWaystone`) every other known stone becomes a
 *   button (map click or the side list) → `onTravel(id)`; the server decides.
 *
 * Interaction: drag = pan, wheel / buttons / +− = zoom at the cursor, click on a stone = travel or select
 * it, Home = centre on the character. Only
 * with `MapRights` (M4.17, `setRights`): click on the ground = walk there, on any stone = jump. Every
 * opening starts centred on the character (M4.15, H1). Nothing here is unit-tested (DOM, canvas, rAF);
 * the maths lives in `atlas-model.ts`, the painting in `atlas-paint.ts`.
 */
import { CON_BANDS, type ConBandRules, type QuestHint } from '@ronnage/content-schema';
import type { QuestMarkKind, QuestNpcMark } from '@ronnage/shared';
import type { PersonNow } from '../../npc/npc-guide';
import { occludeWorld } from '../../render/world-occlusion';
import { totemsOf, type FameTotem } from '../../fame/totems';
import type { QuestHuntView, QuestTarget } from '../../quests/contracts';
import { distanceText, metresTo } from '../../quests/quest-target';
import { isFrameDue } from '../../util/frame-pace';
import { isPhoneMode } from '../../input/phone-mode';
import { button, el } from '../dom';
import { icon } from '../icons';
import { questMark, scrollFade } from '../ledger';
import { drawMapText, drawMark, drawSelfArrow, devicePixelRatioCapped } from '../nav/draw';
import { isRevealed, type FogGrid } from '../nav/fog';
import { paperOf, type ShownFog } from '../nav/known-regions';
import { distance, headingOnScreen } from '../nav/geometry';
import { drawChestSign } from '../nav/chest-mark';
import { personStyle, spreadPeople, type MarkStyle } from '../nav/marks';
import { EVENT_CHAIN_KEYS } from '../event-banner-model';
import { drawEventArea } from '../nav/event-draw';
import { metresToEvent, type EventPlace } from '../nav/event-places';
import { FIND_COLOR, type FindPlace } from '../nav/find-draw';
import type { FriendPlace } from '../nav/friend-draw';
import { drawBoatMark, PORTAL_COLOR, type PortalPlace } from '../nav/portal-draw';
import { drawQuestArea } from '../nav/quest-draw';
import type { QuestPlace, TrackedQuest } from '../nav/quest-map';
import {
  CON_COLORS,
  DESTINATION_COLOR,
  EVENT_COLOR,
  PERSON_COLOR,
  RARE_COLOR,
} from '../nav/palette';
import { roleIcon } from '../nav/role-icons';
import { totemIcon } from '../nav/totem-mark';
import {
  mapDrawer,
  PHONE_MAP_MAX_ZOOM,
  PHONE_MAP_PEOPLE_PX_PER_M,
  PHONE_MAP_PLACE_ZOOM,
  PHONE_MAP_PX_PER_M,
} from '../touch/phone/map-drawer';
import {
  ATLAS_MAX_ZOOM,
  ATLAS_MIN_ZOOM,
  atlasClickAction,
  atlasLabels,
  clampToViewport,
  clampView,
  clearLabelPlace,
  exploredShare,
  fitScale,
  localPointOf,
  maxZoomFor,
  leadingPlaces,
  metresToHint,
  openingView,
  PERSON_MIN_ZOOM,
  commonRoles,
  peopleAt,
  personShown,
  pinchView,
  placeView,
  panBy,
  rangeBand,
  scaleBarMetres,
  screenToWorld,
  unlockedRespawnPoints,
  viewScale,
  shownWaystones,
  waystoneMarks,
  worldToScreen,
  zoomAt,
  type AtlasLabel,
  type AtlasView,
  type AtlasViewport,
  type FingerPair,
  type LabelBox as ScreenLabel,
  type LabelObstacle,
  type WaystoneMark,
} from './atlas-model';
import { closedLandOf, insideSheet, peakFits } from './atlas-closed';
import { createAtlasSea, type WorldBox } from './atlas-sea-draw';
import { createAtlasPainter, type AtlasPainter } from './atlas-paint';
import {
  ATLAS_FOG,
  ATLAS_UNPAINTED,
  ATLAS_UNPAINTED_CLEAR,
  PAPER,
  RESPAWN_COLOR,
  WAYSTONE_CORE,
  WAYSTONE_GLOW,
  WAYSTONE_UNKNOWN,
} from './atlas-palette';
import { AtlasCharacters } from './atlas-characters';
import { drawFriends } from './atlas-friends';
import { atlasPropOps, type AtlasPropOp } from './atlas-props';
import {
  atlasNameScale,
  besideBox,
  clearBox,
  freeBox,
  type LabelBox,
  type LabelSide,
} from './atlas-label-layout';
import { boatWays, drawBoatWay, drawGullyArrows, gullyArrows } from './atlas-tide';
import { atlasDrawings, atlasTownOps, drawAtlasTown } from './atlas-town';
import { CASTLE_SIGN, castleBoxes, drawCastle } from './castle-paint';
import {
  NO_MAP_RIGHTS,
  type AtlasDot,
  type MapRights,
  type WorldAtlas,
  type WorldAtlasOptions,
} from './types';
import './atlas.css';

/**
 * Painting budget per slice, and the pause after it (ms): the picture is painted in the first moments of the visit, while the player runs
 * already, so it takes one slice a frame and leaves the rest of the frame to the world.
 */
const PAINT_BUDGET_MS = 4;
const PAINT_PAUSE_MS = 12;
/**
 * M6.1: on top of the timer (a browser slows it down in a window it takes for hidden): per frame of the
 * open atlas, which hides the world, and whenever somebody asks for the picture (ms).
 */
const PAINT_ASKED_MS = 12;
/** M6.1: while the picture is being painted it fades out over so many px, never at a line. */
const PAINT_EDGE_PX = 90;
/** M6.1: free place around the own arrow and around the number of a quest (px). */
const SELF_CLEAR_PX = 15;
/** … and what the name of another player leaves free of it (px). */
const SELF_NAME_PX = 11;
const NUMBER_PX = 9.5;
/** M6.1: … and around the quest mark of a person (px). */
const PERSON_CLEAR_PX = 9;
/** M6.1: names move up to this far out of the way (px); regions, which name a wide land, farther. */
const LABEL_SHIFT_PX = 40;
const REGION_SHIFT_PX = 110;
const REGION_ASIDE_PX = 90;
/** M6.4: free width left and right of the name of a region (px). */
const REGION_AIR_PX = 14;
/** M6.1: the ring around the place the player asked for (px). */
const SHOWN_RING_PX = 26;
/** M6.1: distances in the side panel (ms). */
const QUEST_LIST_MS = 400;
/** Hit radius of a waystone marker (CSS px). */
const STONE_HIT_PX = 16;
/** Drag threshold (CSS px) between a click and a pan. */
const DRAG_PX = 4;
/** M6: hit radius of a person's mark (CSS px). */
const PERSON_HIT_PX = 11;
/** M4.18: hit radius of a rare creature (CSS px). */
const RARE_HIT_PX = 14;
/** R2.3: from this scale on (px per metre) the fires of a step stand apart and are drawn instead of its sign. */
const EVENT_FIRES_FROM = 1.2;
/** M6: middle of a person's mark from the own arrow, from a stone and from another person (px). */
const PERSON_SELF_PX = 19;
const PERSON_STONE_PX = 17;
const PERSON_GAP_PX = 21;
/** M6: a town's name stands this far above the town, and never closer to the edge of the map (px). */
const TOWN_NAME_PX = 8;
const TOWN_NAME_EDGE_PX = 22;
/** M6.3: the sides on which the name of a drawing may stand, best first. */
const TOWN_SIDES: readonly LabelSide[] = ['above', 'below'];
const SIGN_SIDES: readonly LabelSide[] = ['right', 'left', 'above', 'below'];
/** M6.3: half the size of a waystone's mark that a name should leave free (px). */
const STONE_CLEAR_PX = 11;
/** M6.3: air around the drawing of a place that another name should leave free (px). */
const SIGN_CLEAR_PX = 3;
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
/** M4.17: a newly known region uncovers in this time (ms), from the character outwards. */
const UNFOLD_MS = 1_200;
/** M4.17: share of `UNFOLD_MS` that one cell takes; the rest is the way of the wave. */
const UNFOLD_CELL_SHARE = 0.45;
/** M4.17: props this close to a place nobody has found yet belong to it (m). */
const HIDDEN_PROPS_M = 6;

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
/** Strength of the peaks of the margin: they are paper, the land is the picture. */
const RING_INK = 0.32;
/** Rows and columns beyond the far edge of the sheet count from here. */
const RING_FAR_INDEX = 10_000;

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
    if (seen(at)) lines.push({ at, index: RING_FAR_INDEX + k, away: k + 1 });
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
  /** M6.3: is a point of the screen water: no peaks out there. */
  isSea: (sx: number, sy: number) => boolean,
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
      // Dense behind the land, single ones towards the frame.
      if (glyphHash(ix + 17, iz - 5) < 0.34 + 0.62 * far) continue;
      const sx = column.at + ((glyphHash(ix, iz) - 0.5) * 1.1 + (Math.abs(iz) % 2) * 0.5) * step;
      const sy = row.at + (glyphHash(iz, ix + 7) - 0.5) * step * 0.8;
      if (isSea(sx - step / 2, sy) || isSea(sx, sy) || isSea(sx + step / 2, sy)) continue;
      const north = iz < 0 ? Math.min(1, row.away / RING_GLYPH_ROWS) : 0;
      const west = ix < 0 ? Math.min(1, column.away / RING_GLYPH_ROWS) : 0;
      const tall = Math.min(
        1,
        0.35 + 0.65 * Math.max(north, west * 0.9) + 0.3 * glyphHash(ix + 3, iz),
      );
      const size = step * (0.42 + 0.42 * tall + 0.34 * glyphHash(iz + 9, ix - 4) ** 2);
      // M6.3: a peak stands on the parchment as a whole or not at all: never cut by the sheet, and none
      // in a strip too narrow for one.
      if (!peakFits(sx, sy, size, sheet, vp)) continue;
      ctx.globalAlpha = RING_INK * (1 - 0.55 * far);
      drawPeak(ctx, ix, iz, sx, sy, size, tall);
    }
  }
  ctx.restore();
}

/** The fog goes on around the sheet by this many cells, so its blur does not thin it at the edges of the sea. */
const FOG_PAD = 2;
/** The land runs out into the parchment over this width (px). */
const SHEET_FADE_PX = 56;
/** … along the southern edge beside the bay (px). */
const SHEET_FOOT_PX = 26;

type Sheet = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/**
 * M6.3: takes the hard edges off a drawn sheet: a map that ends in ink lines looked like a card on a wallpaper. Where
 * the sea leaves it nothing is taken: the water goes on beyond (`atlas-sea-draw.ts`). `coast` = its shore on the screen.
 */
function fadeSheet(
  ctx: CanvasRenderingContext2D,
  sheet: Sheet,
  sea: { readonly from: number; readonly to: number; coastAt(sx: number): number } | null,
): void {
  const [x1, y1] = [sheet.x + sheet.w, sheet.y + sheet.h];
  const erase = (
    gradient: CanvasGradient,
    box: readonly [x: number, y: number, w: number, h: number],
  ) => {
    // Smooth at both ends: no bright seam where the fade begins.
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      gradient.addColorStop(t, `rgba(0, 0, 0, ${(1 - t * t * (3 - 2 * t)).toFixed(3)})`);
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(...box);
  };
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  const side = Math.min(SHEET_FADE_PX, sheet.w / 4);
  for (const [edge, inwards, wet] of [
    [sheet.x, 1, sea !== null && sea.from <= sheet.x],
    [x1, -1, sea !== null && sea.to >= x1],
  ] as const) {
    const left = inwards > 0 ? edge - 1 : edge - side;
    ctx.save();
    if (sea && wet) {
      // Only the land above the shore runs out.
      ctx.beginPath();
      ctx.moveTo(left, sheet.y - 1);
      for (let px = 0; px <= side + 1; px += 2) ctx.lineTo(left + px, sea.coastAt(left + px));
      ctx.lineTo(left + side + 1, sheet.y - 1);
      ctx.closePath();
      ctx.clip();
    }
    erase(ctx.createLinearGradient(edge, 0, edge + inwards * side, 0), [
      left,
      sheet.y - 1,
      side + 1,
      sheet.h + 2,
    ]);
    ctx.restore();
  }
  // Up to the frame the northern edge needs none.
  if (sheet.y > 2)
    erase(ctx.createLinearGradient(0, sheet.y, 0, sheet.y + side), [
      sheet.x,
      sheet.y - 1,
      sheet.w,
      side + 1,
    ]);
  const feet: readonly (readonly [number, number])[] = sea
    ? [
        [sheet.x, sea.from],
        [sea.to, x1],
      ]
    : [[sheet.x, x1]];
  for (const [from, to] of feet) {
    if (to > from)
      erase(ctx.createLinearGradient(0, y1, 0, y1 - SHEET_FOOT_PX), [
        from,
        y1 - SHEET_FOOT_PX,
        to - from,
        SHEET_FOOT_PX + 1,
      ]);
  }
  ctx.restore();
}

/** Air between a name and the edge of the land (px). */
const NAME_INSET_PX = 14;

/** Spacing of the peaks on closed land inside the sheet (m). */
const CLOSED_GLYPH_M = 50;

/**
 * M6.3: the same peaks inside the sheet, on the land beside the coast that nobody can reach (`closedAt`
 * = its share of parchment). They belong to the painting, so they grow with the zoom like the map.
 */
function drawClosedPeaks(
  ctx: CanvasRenderingContext2D,
  toScreen: (x: number, z: number) => { sx: number; sy: number },
  vp: { readonly width: number; readonly height: number },
  scale: number,
  zoneWidth: number,
  zoneDepth: number,
  closedAt: (x: number, z: number) => number,
): void {
  const step = CLOSED_GLYPH_M;
  if (scale * step < 6) return;
  ctx.save();
  ctx.lineJoin = 'round';
  for (let z = 0; z < zoneDepth; z += step) {
    for (let x = 0; x < zoneWidth; x += step) {
      const ix = Math.round(x / step);
      const iz = Math.round(z / step);
      const gx = x + (glyphHash(ix, iz) - 0.5) * step * 1.1 + (iz % 2) * step * 0.5;
      const gz = z + (glyphHash(iz, ix + 7) - 0.5) * step * 0.8;
      if (Math.max(-gx, gx - zoneWidth, -gz, gz - zoneDepth) > -8 || closedAt(gx, gz) < 0.75)
        continue;
      if (glyphHash(ix + 17, iz - 5) < 0.22) continue;
      const tall = 0.35 + 0.3 * glyphHash(ix + 3, iz);
      const size = step * (0.55 + 0.5 * tall) * scale;
      const { sx, sy } = toScreen(gx, gz);
      if (sx < -size || sy < -size || sx > vp.width + size || sy > vp.height + size) continue;
      drawPeak(ctx, ix, iz, sx, sy, size, tall);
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

/** One hatched peak standing on (`sx`, `sy`), `size` px high. */
function drawPeak(
  ctx: CanvasRenderingContext2D,
  ix: number,
  iz: number,
  sx: number,
  sy: number,
  size: number,
  tall: number,
): void {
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

export function createWorldAtlasView(options: WorldAtlasOptions): WorldAtlas {
  const { t, scene, guide } = options;
  const zoneWidth = scene.width_m;
  const zoneDepth = scene.depth_m;
  const stones = guide.waystones ?? [];
  const respawnPoints = guide.respawnPoints ?? [];
  /** M6.5: those who walk are somewhere else every time (`setPeople`). */
  let people = options.people ?? [];
  const totems = totemsOf(scene.props);
  let fog: FogGrid | ShownFog | null = options.fog;
  let rights: MapRights = NO_MAP_RIGHTS;
  let conBands: ConBandRules | null = options.conBands ?? null;

  // ADR 0062: everybody in the zone, for staff only.
  const characters = new AtlasCharacters(t, options.botsSwitch, (x, z) =>
    worldToScreen(view, vp, x, z),
  );

  // --- base painting ------------------------------------------------------------------------

  // Released after the last row (the painter holds ~30 MB of buffers for a 1 km zone).
  let painter: AtlasPainter | null = createAtlasPainter(scene);
  const closedAt = closedLandOf(scene);
  /** The water beyond the edge of the zone, null when no sea leaves it. */
  const outerSea = createAtlasSea(scene);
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
  // M4.17: a region is uncovered as a whole, so the painting keeps quiet about places nobody has found:
  // what stands there is drawn once the server says it is discovered.
  const secrets = guide.areas
    .filter((area) => area.discover)
    .map(({ id, rect }) => {
      const near = (x: number, z: number) =>
        x > rect.x - HIDDEN_PROPS_M &&
        x < rect.x + rect.width + HIDDEN_PROPS_M &&
        z > rect.z - HIDDEN_PROPS_M &&
        z < rect.z + rect.depth + HIDDEN_PROPS_M;
      return { id, near, drawn: false };
    });
  // H1: its walls are no props of the map; they, too, wait until somebody has been there.
  const castle = castleBoxes(scene);
  const castleSecret = secrets.find(({ near }) => near(CASTLE_SIGN.x, CASTLE_SIGN.z));
  const propsWhere = (wanted: (x: number, z: number) => boolean) =>
    atlasPropOps({ ...scene, props: scene.props.filter(({ x, z }) => wanted(x, z)) }, pxPerM);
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

  /** The places found by now, over the finished painting. */
  const drawSecrets = () => {
    if (!baseCtx || !paintedAll) return;
    for (const secret of secrets) {
      if (secret.drawn || !landmarksKnown.has(secret.id)) continue;
      secret.drawn = true;
      for (const op of propsWhere(secret.near)) drawProp(baseCtx, op);
      if (secret === castleSecret) drawCastle(baseCtx, castle, pxPerM);
      baseVersion++;
    }
  };

  const finishPainting = () => {
    flushRows();
    painter = null;
    paintedAll = true;
    if (baseCtx) {
      if (options.gullies?.length) drawGullyArrows(baseCtx, gullyArrows(options.gullies), pxPerM);
      for (const op of propsWhere((x, z) => !secrets.some(({ near }) => near(x, z))))
        drawProp(baseCtx, op);
      drawSecrets();
      drawAtlasTown(baseCtx, atlasTownOps(scene), pxPerM);
      if (!castleSecret) drawCastle(baseCtx, castle, pxPerM);
    }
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
    // The sea around it last: whoever opens the map this early sees the land first.
    while (done && outerSea && !outerSea.painted && now() - start < budgetMs) outerSea.step(4);
    requestRender();
    if (done && (!outerSea || outerSea.painted)) finishPainting();
  };
  const paintSlice = () => {
    paintTimer = null;
    paintSome(PAINT_BUDGET_MS);
    if (painter && !disposed) paintTimer = setTimeout(paintSlice, PAINT_PAUSE_MS);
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

  // Side panel: legend, the known stones (travel buttons when standing at one).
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
  // M6.1: only with quests; the easy ones behind a switch.
  const easySwitch = el('input', { attrs: { type: 'checkbox' } });
  const questLegend = el(
    'li',
    { className: 'world-atlas__legend-item' },
    el('span', { className: 'world-atlas__swatch world-atlas__swatch--quest' }, questMark('main')),
    el('span', { text: t('ui.quests.legend') }),
  );
  const easyLegend = el(
    'li',
    { className: 'world-atlas__legend-item world-atlas__legend-item--wide' },
    el(
      'label',
      { className: 'world-atlas__easy' },
      easySwitch,
      el('span', { text: t('ui.quests.legend_easy') }),
    ),
  );
  const questItems = [
    questLegend,
    legendItem('quest-place', t('ui.atlas.legend_quest_place')),
    legendItem('rare', t('ui.rare_hunt.marker')),
    easyLegend,
  ];
  const eventLegend = legendItem('event', t(EVENT_CHAIN_KEYS.legend));
  eventLegend.hidden = true;
  // R2.4: only once an arch is open.
  const portalLegend = legendItem('portal', t('ui.portal.legend'));
  portalLegend.hidden = true;
  const boatLegend = legendItem('boat', t('ui.portal.boat.legend'));
  boatLegend.hidden = true;
  const findLegend = legendItem('find', t('ui.finds.marker')); // P1
  findLegend.hidden = true;
  const friendLegend = legendItem('friend', t('ui.party.title')); // D1
  friendLegend.hidden = true;
  const showQuestLegend = (shown: boolean) => {
    for (const item of questItems) item.hidden = !shown;
  };
  showQuestLegend(false);
  easySwitch.addEventListener('change', () => requestRender());
  const [commonRole] = commonRoles(people, 1);
  // M4.17: only the staff test mode walks by the map.
  const routeLegend = legendItem('route', t('ui.route.marker'));
  routeLegend.hidden = true;
  // Only staff see the stones their character has not found (`shownWaystones`).
  const unknownLegend = legendItem('waystone-unknown', t('ui.atlas.legend_waystone_unknown'));
  unknownLegend.hidden = true;
  // M4.18 (docs/milestones/M4.18.md §9): three groups of two even columns.
  const legendGroup = (name: string, ...items: (HTMLElement | null)[]) =>
    el(
      'section',
      { className: 'world-atlas__group' },
      el('h4', { className: 'world-atlas__group-title', text: t(`ui.atlas.group.${name}`) }),
      el('ul', { className: 'world-atlas__legend' }, ...items),
    );
  const legend = el(
    'div',
    { className: 'world-atlas__groups' },
    legendGroup(
      'places',
      legendItem('town', t('ui.atlas.legend_town')),
      legendItem('landmark', t('ui.atlas.legend_landmark')),
      legendItem('vista', t('ui.atlas.legend_vista')),
      legendItem('hidden', t('ui.atlas.legend_hidden')),
      totems.length > 0
        ? el(
            'li',
            { className: 'world-atlas__legend-item' },
            el(
              'span',
              { className: 'world-atlas__swatch world-atlas__swatch--person' },
              totemIcon(),
            ),
            el('span', { text: t('ui.fame.legend') }),
          )
        : null,
      fog ? legendItem('unexplored', t('ui.atlas.legend_unexplored')) : null,
    ),
    legendGroup(
      'travel',
      legendItem('waystone', t('ui.atlas.legend_waystone')),
      unknownLegend,
      portalLegend,
      boatLegend,
      findLegend,
      friendLegend,
      legendItem('respawn', t('ui.atlas.legend_respawn')),
      legendItem('self', t('ui.atlas.legend_you')),
      routeLegend,
    ),
    legendGroup(
      'people',
      commonRole
        ? el(
            'li',
            { className: 'world-atlas__legend-item' },
            el(
              'span',
              { className: 'world-atlas__swatch world-atlas__swatch--person' },
              roleIcon(commonRole),
            ),
            el('span', { text: t('ui.npc.legend') }),
          )
        : null,
      // M6.5: only while somebody keeps chests.
      people.some(({ chest }) => chest)
        ? el(
            'li',
            { className: 'world-atlas__legend-item' },
            el(
              'span',
              { className: 'world-atlas__swatch world-atlas__swatch--person' },
              icon('chest'),
            ),
            el('span', { text: t('ui.chest.legend') }),
          )
        : null,
      ...questItems,
      eventLegend,
      ...characters.legend,
    ),
  );
  // M4.18: the colours of the level ranges as one strip; every band has its sign of the name plates, too.
  const conSegment = (band: (typeof CON_BANDS)[number]) => {
    const name = t(`ui.target.con.${band}`);
    return el('li', {
      className: `world-atlas__con world-atlas__con--${band}`,
      attrs: { title: name, 'aria-label': name },
    });
  };
  const cons = el(
    'div',
    { className: 'world-atlas__cons' },
    el('h4', { className: 'world-atlas__group-title', text: t('ui.atlas.levels.title') }),
    el('ul', {}, ...CON_BANDS.map(conSegment)),
    el(
      'p',
      { className: 'world-atlas__cons-ends', attrs: { 'aria-hidden': 'true' } },
      el('span', { text: t('ui.atlas.levels.easiest') }),
      el('span', { text: t('ui.atlas.levels.hardest') }),
    ),
  );
  // M6.1: which quest each number on the map is.
  const questTitle = el('h3', {
    className: 'world-atlas__side-title',
    text: t('ui.quests.tracked_title'),
  });
  const questList = el('ul', { className: 'world-atlas__quests' });
  questTitle.hidden = true;
  const stoneList = el('ul', { className: 'world-atlas__stones' });
  /** How many stones the character has not found, never where they are nor what they are called. */
  const stonesLeft = el('p', { className: 'world-atlas__stones-left' });
  const stoneHint = el('p', { className: 'world-atlas__stone-hint' });
  const hint =
    options.mapKey === undefined
      ? null
      : el('p', { className: 'world-atlas__hint', text: t('ui.atlas.hint') });
  const setMapKey = (key: string) => {
    // The key stands on the button itself: always in sight, whatever the side panel's height.
    close.textContent = key ? t('ui.nav.map_close_key', { key }) : t('ui.atlas.close');
  };
  if (options.mapKey !== undefined) setMapKey(options.mapKey);
  const legendTitle = el('h3', {
    className: 'world-atlas__side-title',
    text: t('ui.atlas.legend_title'),
  });
  const stonePart = [
    el('h3', { className: 'world-atlas__side-title', text: t('ui.atlas.stones_title') }),
    stoneList,
    stonesLeft,
    stoneHint,
  ];
  // A phone: the stones first, what the signs mean only when somebody asks (docs/modules/client-phone.md).
  const folded = isPhoneMode()
    ? el('details', { className: 'phone-legend' }, el('summary', {}, legendTitle), legend, cons)
    : null;
  const sideScroll = el(
    'div',
    { className: 'world-atlas__side-scroll' },
    ...(folded
      ? [...stonePart, questTitle, questList, folded]
      : [questTitle, questList, ...stonePart, legendTitle, legend, cons]),
  );
  // M6.1: soft edges while there is more: a row never ends at a line.
  const sideFade = scrollFade(sideScroll);
  const side = el(
    'aside',
    { className: 'world-atlas__side' },
    sideScroll,
    // M4.14: never scrolled away.
    el('div', { className: 'world-atlas__side-foot' }, hint),
  );
  const drawer = isPhoneMode() ? mapDrawer(t, side) : null;
  if (drawer) centre.after(drawer.button);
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
  /** People are drawn from this zoom on. */
  let peopleZoom = PERSON_MIN_ZOOM;
  const leastPxPerM = isPhoneMode() ? PHONE_MAP_PX_PER_M : 0;
  let viewInitialised = false;
  let vp: AtlasViewport = { width: 0, height: 0, zoneWidth, zoneDepth };
  let self: { x: number; z: number; heading: number } | null = null;
  let selfLevel = 1;
  let dots: readonly AtlasDot[] = [];
  let destination: { x: number; z: number } | null = null;
  /** M4.15: this opening is not centred on the character yet (no size or no position so far). */
  let centrePending = false;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let waystonesKnown: ReadonlySet<string> = new Set();
  let landmarksKnown: ReadonlySet<string> = new Set();
  let nearId: string | null = null;
  /** The stones recharge (`setTravelRest`). */
  let rest: { readonly seconds: number; readonly share: number } | null = null;
  const readMarks = (): WaystoneMark[] =>
    waystoneMarks(shownWaystones(guide, waystonesKnown, rights.jump), waystonesKnown, nearId);
  let marks: WaystoneMark[] = readMarks();
  let hoverStone: string | null = null;
  /** M4.17: the stone the player clicked: its bubble and its row stay marked. */
  let selectedStone: string | null = null;
  /** What `showSelected` drew last ('' = the bubble shows something else). */
  let selectedKey = '';
  let hoverPerson: string | null = null;
  /** M6.5: that person and where it was going. */
  let hoverPersonKey = '';

  let hoverTotem: number | null = null;
  /** Where the pointer rests over the map, and the characters its bubble names. */
  let pointer: { sx: number; sy: number } | null = null;
  let hoverCharacters = '';
  /** What `placeLabels` put on the map: names of places, stones and the marks of quests. */
  let placeBoxes: readonly LabelBox[] = [];
  /** The bubble belongs to what lies under the pointer. */
  let hoverAny = false;
  // M6.1: marks of people, areas of the tracked quests, the place „Ukázat na mapě“ asked for.
  let questMarks: ReadonlyMap<string, QuestNpcMark> = new Map();
  let places: readonly QuestPlace[] = [];
  let tracked: readonly TrackedQuest[] = [];
  let rares: readonly QuestHuntView[] = [];
  let events: readonly EventPlace[] = [];
  let portals: readonly PortalPlace[] = [];
  let find: FindPlace | null = null;
  let friends: readonly FriendPlace[] = [];
  let friendTarget: number | null = null;
  /** Places with a number; the other points of a quest are drawn small. */
  let leading: ReadonlySet<QuestPlace> = new Set();
  let questRows: { quest: TrackedQuest; node: HTMLElement; goal: HTMLElement; far: HTMLElement }[] =
    [];
  let questListAt = Number.NEGATIVE_INFINITY;
  /** Quest under the pointer in the side panel. */
  let hoverQuest: string | null = null;
  let placedKey = '';
  let placesVersion = 0;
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
  /** M4.17: the picture before a region was uncovered; `since` = first frame that shows it. */
  let unfold: { readonly from: Uint8Array; since: number | null } | null = null;
  /** The map sheet before its edges are taken off (`drawMap`). */
  let sheetCanvas: HTMLCanvasElement | null = null;
  /** Counts the pictures of the fog (`AtlasSea.veil`). */
  let fogVersion = 0;

  // Labels (rebuilt when discoveries change).
  const drawings = atlasDrawings(scene, guide.areas);
  let labels: Array<{ label: AtlasLabel; node: HTMLElement; levels: HTMLElement | null }> = [];
  /** M6.3: half sizes of the names (px), measured once per font size. */
  let labelSizes = new Map<HTMLElement, { hw: number; hh: number }>();
  let labelSizesKey = '';
  const buildLabels = () => {
    labelLayer.replaceChildren();
    labelSizesKey = '';
    labels = atlasLabels(guide, landmarksKnown, drawings).map((label) => {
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
          className: [
            `world-atlas__label world-atlas__label--${label.kind}`,
            label.respawn ? 'world-atlas__label--respawn' : '',
            label.drawing ? 'world-atlas__label--beside' : '',
          ]
            .filter(Boolean)
            .join(' '),
        },
        label.kind === 'region' || label.drawing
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
      if (!leading.has(place) || number === 0) continue;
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
  /** M4.17: regions first, their names are always there; the names of settlements and places give way. */
  const labelOrder = (kind: AtlasLabel['kind']) =>
    kind === 'region' ? 0 : kind === 'town' ? 1 : 2;
  const sizeOfLabel = (node: HTMLElement) => {
    let size = labelSizes.get(node);
    if (!size) {
      size = { hw: node.offsetWidth / 2, hh: node.offsetHeight / 2 };
      // Not laid out yet (closed): measured again at the next opening.
      if (size.hw > 0) labelSizes.set(node, size);
    }
    return size;
  };
  const placeLabels = () => {
    if (vp.width <= 0) return;
    const zoomClass = view.zoom >= 3 ? 'near' : view.zoom >= 1.6 ? 'mid' : 'far';
    labelLayer.dataset.zoom = zoomClass;
    // M6.4: at a glance on the whole map the names are as large as the sheet allows.
    const sheet = (zoneWidth * viewScale(view, vp)) / view.zoom;
    labelLayer.style.setProperty(
      '--atlas-name-scale',
      zoomClass === 'far' ? atlasNameScale(sheet).toFixed(3) : '1',
    );
    const sizesKey = `${zoomClass}:${vp.width}:${vp.height}`;
    if (sizesKey !== labelSizesKey) {
      labelSizesKey = sizesKey;
      labelSizes = new Map();
    }
    const scale = viewScale(view, vp);
    const land = { x: worldToScreen(view, vp, 0, 0).sx, w: zoneWidth * scale };
    // M6.3: the names of drawings give way to the others and to the stones.
    const taken: LabelBox[] = marks.map(({ stone }) => {
      const { sx, sy } = worldToScreen(view, vp, stone.x, stone.z);
      return { x: sx, y: sy, hw: STONE_CLEAR_PX, hh: STONE_CLEAR_PX };
    });
    const beside: { label: AtlasLabel; node: HTMLElement }[] = [];
    const shown: { label: AtlasLabel; node: HTMLElement; sx: number; y: number; above: boolean }[] =
      [];
    for (const { label, node } of labels) {
      const visible =
        view.zoom >= label.minZoom &&
        (label.kind === 'region' || label.seenAt.some(({ x, z }) => revealedAt(x, z)));
      node.hidden = !visible;
      if (!visible) continue;
      if (label.drawing) {
        beside.push({ label, node });
        const people = label.kind === 'town' && view.zoom >= peopleZoom;
        node.classList.toggle('world-atlas__label--above', people);
        continue;
      }
      const { sx: at, sy } = worldToScreen(view, vp, label.x, label.z);
      // M6.3: a name stays on the land, not half on the parchment beside it.
      const sx = insideSheet(at, sizeOfLabel(node).hw, land, NAME_INSET_PX);
      // M6: among the drawings of its people the name of a town would be one more thing to untangle.
      const above = label.kind === 'town' && view.zoom >= peopleZoom;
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
    // M4.17: the stones, too: a name or its levels on the sign of a stone hid both.
    for (const { x, y } of taken) obstacles.push({ sx: x, sy: y, r: STONE_CLEAR_PX });
    const areas = areaCircles();
    const placed: ScreenLabel[] = [];
    shown.sort((a, b) => labelOrder(a.label.kind) - labelOrder(b.label.kind));
    for (const { label, node, sx, y, above } of shown) {
      const { hw, hh } = sizeOfLabel(node);
      const region = label.kind === 'region';
      // M6.4: air on both sides of the name of a region, or two on one line read as one.
      const [w, h] = [(hw + (region ? REGION_AIR_PX : 0)) * 2, hh * 2];
      const box = { cx: sx, cy: above ? y - h / 2 : y, w, h };
      // The name of a region goes around the areas, too, when it can.
      const shift = region
        ? (clearLabelPlace(
            box,
            [...obstacles, ...areas],
            placed,
            REGION_ASIDE_PX,
            REGION_SHIFT_PX,
          ) ??
          clearLabelPlace(box, obstacles, placed, REGION_ASIDE_PX, REGION_SHIFT_PX) ?? {
            dx: 0,
            dy: 0,
          })
        : clearLabelPlace(box, obstacles, placed, LABEL_SHIFT_PX, LABEL_SHIFT_PX);
      node.hidden = shift === null;
      if (shift === null) continue;
      const { dx, dy } = shift;
      placed.push({ ...box, cx: box.cx + dx, cy: box.cy + dy });
      taken.push({ x: sx + dx, y: box.cy + dy, hw, hh });
      node.style.transform = `translate(${(sx + dx).toFixed(1)}px, ${(y + dy).toFixed(1)}px) translate(-50%, ${above ? '-100%' : '-50%'})`;
    }
    // M6.3: the names beside a drawing come last, around all of it.
    taken.push(...obstacles.map(({ sx, sy, r }) => ({ x: sx, y: sy, hw: r, hh: r })));
    const signOf = (label: AtlasLabel, clear = 0): LabelBox => {
      const { sx, sy } = worldToScreen(view, vp, label.x, label.z);
      const { halfX, halfZ } = label.drawing ?? { halfX: 0, halfZ: 0 };
      return { x: sx, y: sy, hw: halfX * scale + clear, hh: halfZ * scale + clear };
    };
    // The small drawings first (mill, lighthouse, suburb): no name covers them, not even the town's.
    for (const { label } of beside) {
      if (label.kind !== 'town') taken.push(signOf(label, SIGN_CLEAR_PX));
    }
    // M6.4: nor does theirs lie on the roofs of a town.
    const roofs = beside.flatMap(({ label }) => (label.kind === 'town' ? [signOf(label)] : []));
    for (const { label, node } of beside) {
      const size = sizeOfLabel(node);
      const sign = signOf(label);
      const town = label.kind === 'town';
      const boxes = (town ? TOWN_SIDES : SIGN_SIDES).map((side) => {
        const free = besideBox(sign, size, side);
        const box = { ...free, x: insideSheet(free.x, size.hw, land, NAME_INSET_PX) };
        // Close up the walls of a town leave the view: its name stays at the edge, over its roofs.
        return town && side === 'above'
          ? { ...box, y: Math.min(sign.y, Math.max(box.y, TOWN_NAME_EDGE_PX - size.hh)) }
          : box;
      });
      // M6.4: without room the name of a small drawing waits for a closer look, that of a town stays.
      const box = town ? freeBox(boxes, taken) : clearBox(boxes, [...taken, ...roofs]);
      node.hidden = box === null;
      if (box === null) continue;
      taken.push(box);
      node.style.transform = `translate(${(box.x - box.hw).toFixed(1)}px, ${(box.y - box.hh).toFixed(1)}px)`;
    }
    placeBoxes = taken;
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

  const showNotice = (text: string) => {
    if (!open) return;
    notice.textContent = text;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeTimer = null;
      notice.textContent = '';
    }, NOTICE_MS);
  };

  // Side list of stones.
  const trips: { go: HTMLButtonElement; wait: HTMLElement; bar: HTMLElement }[] = [];
  /** The trips of the list wait with the stones: the seconds, a thin bar and the reason. */
  const drawRest = () => {
    const seconds = rest ? t('ui.travel.seconds', { seconds: rest.seconds }) : '';
    for (const { go, wait, bar } of trips) {
      go.disabled = rest !== null;
      if (wait.textContent !== seconds) wait.textContent = seconds;
      bar.style.transform = `scaleX(${(rest?.share ?? 0).toFixed(3)})`;
    }
    const hint = rights.jump
      ? t('ui.atlas.jump.hint')
      : !nearId
        ? t('ui.travel.stand_near')
        : rest
          ? t('ui.travel.cooldown', { seconds: rest.seconds })
          : t(trips.length > 0 ? 'ui.atlas.travel_hint' : 'ui.travel.find_first');
    if (stoneHint.textContent !== hint) stoneHint.textContent = hint;
  };
  const travel = (id: string) => {
    if (rest) showNotice(t('ui.travel.cooldown', { seconds: rest.seconds }));
    else options.onTravel?.(id);
  };
  const renderStoneList = () => {
    stoneList.replaceChildren();
    trips.length = 0;
    // Known stones first (the one the character stands at on top), for staff the unknown ones dimmed below.
    const order = { here: 0, travel: 1, known: 1, unknown: 2 } as const;
    const sorted = marks
      .map((mark, index) => ({ mark, index }))
      .sort((a, b) => order[a.mark.state] - order[b.mark.state] || a.index - b.index)
      .map(({ mark }) => mark);
    for (const mark of sorted) {
      const name = t(mark.stone.nameKey);
      const item = el('li', {
        className: `world-atlas__stone world-atlas__stone--${mark.state}`,
        attrs: { 'data-stone': mark.stone.id },
      });
      const state =
        mark.state === 'here'
          ? t('ui.travel.here')
          : mark.state === 'unknown'
            ? t('ui.travel.undiscovered')
            : '';
      if (rights.jump && options.onJump) {
        // M4.17: staff go to any of them at once.
        item.classList.add('world-atlas__stone--jump');
        const go = button(
          '',
          () => options.onJump?.(mark.stone.id),
          'button button--small world-atlas__travel',
        );
        go.title = t('ui.atlas.jump.title');
        go.append(
          el('span', { className: 'world-atlas__stone-name', text: name }),
          el('span', { className: 'world-atlas__stone-state', text: state }),
        );
        item.append(go);
      } else if (mark.state === 'travel' && options.onTravel) {
        const go = button(
          '',
          () => travel(mark.stone.id),
          'button button--small world-atlas__travel',
        );
        const wait = el('span', { className: 'world-atlas__rest' });
        const bar = el('span', {
          className: 'world-atlas__charge',
          attrs: { 'aria-hidden': 'true' },
        });
        // M4.18: two in a row, so the name alone; the hint below says what a click does.
        go.setAttribute('aria-label', t('ui.travel.travel_to', { name }));
        go.title = t('ui.travel.travel_to', { name });
        go.append(el('span', { className: 'world-atlas__stone-name', text: name }), wait, bar);
        trips.push({ go, wait, bar });
        item.append(go);
      } else {
        item.append(
          el('span', { className: 'world-atlas__stone-name', text: name }),
          el('span', { className: 'world-atlas__stone-state', text: state }),
        );
      }
      stoneList.append(item);
    }
    const left = stones.length - marks.length;
    stonesLeft.hidden = left === 0;
    stonesLeft.textContent = left === 0 ? '' : t('ui.travel.undiscovered_count', { count: left });
    markSelected();
    drawRest();
  };
  /** M4.17: the row of the selected stone. */
  const markSelected = () => {
    for (const row of stoneList.children) {
      const on = selectedStone !== null && row.getAttribute('data-stone') === selectedStone;
      row.classList.toggle('world-atlas__stone--selected', on);
      if (on) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    }
  };
  const selectStone = (id: string | null) => {
    if (id === selectedStone) return;
    selectedStone = id;
    markSelected();
    if (id !== null) {
      stoneList
        .querySelector('.world-atlas__stone--selected')
        ?.scrollIntoView({ block: 'nearest' });
    } else if (!hoverAny) {
      // Nothing under the pointer keeps the bubble of the stone that was selected.
      tooltip.hidden = true;
      selectedKey = '';
    }
    requestRender();
  };

  const updateExplored = () => {
    explored.textContent = fog ? t('ui.atlas.explored', { percent: exploredShare(fog) }) : '';
  };

  // --- drawing ------------------------------------------------------------------------------

  const fogLayer = (): HTMLCanvasElement | null => {
    if (!fog) return null;
    if (fogCanvas && !fogDirty) return fogCanvas;
    fogCanvas ??= document.createElement('canvas');
    fogCanvas.width = fog.cols + 2 * FOG_PAD;
    fogCanvas.height = fog.rows + 2 * FOG_PAD;
    const ctx = fogCanvas.getContext('2d');
    if (!ctx) return null;
    const paper = paperNow(fog);
    const image = ctx.createImageData(fogCanvas.width, fogCanvas.height);
    const [r, g, b, alpha] = ATLAS_FOG;
    for (let row = 0; row < fogCanvas.height; row++) {
      const r0 = Math.min(Math.max(row - FOG_PAD, 0), fog.rows - 1);
      for (let col = 0; col < fogCanvas.width; col++) {
        const c0 = Math.min(Math.max(col - FOG_PAD, 0), fog.cols - 1);
        const share = paper[r0 * fog.cols + c0] as number;
        const at = (row * fogCanvas.width + col) * 4;
        image.data[at] = r;
        image.data[at + 1] = g;
        image.data[at + 2] = b;
        image.data[at + 3] = share * alpha;
      }
    }
    ctx.putImageData(image, 0, 0);
    fogVersion += 1;
    // A region that still uncovers is drawn again in the next frame.
    fogDirty = unfold !== null;
    return fogCanvas;
  };
  /** M4.17: the paper of this frame: a new region uncovers from the character outwards. */
  const paperNow = (grid: FogGrid | ShownFog): Uint8Array => {
    const to = paperOf(grid);
    if (!unfold) return to;
    unfold.since ??= now();
    const t01 = (now() - unfold.since) / UNFOLD_MS;
    const { from } = unfold;
    if (t01 >= 1 || from.length !== to.length) {
      unfold = null;
      return to;
    }
    const centre = self ?? { x: zoneWidth / 2, z: zoneDepth / 2 };
    const reach = Math.hypot(zoneWidth, zoneDepth) / 2;
    const out = new Uint8Array(to.length);
    for (let i = 0; i < out.length; i++) {
      const [a, b] = [from[i] as number, to[i] as number];
      if (a === b) {
        out[i] = b;
        continue;
      }
      const x = ((i % grid.cols) + 0.5) * grid.cellM - centre.x;
      const z = (Math.floor(i / grid.cols) + 0.5) * grid.cellM - centre.z;
      const start = Math.min(1, Math.hypot(x, z) / reach) * (1 - UNFOLD_CELL_SHARE);
      const k = Math.min(1, Math.max(0, (t01 - start) / UNFOLD_CELL_SHARE));
      out[i] = a + (b - a) * k * k * (3 - 2 * k);
    }
    return out;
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
    const box: WorldBox = {
      x0: -origin.sx / scale,
      z0: -origin.sy / scale,
      x1: (vp.width - origin.sx) / scale,
      z1: (vp.height - origin.sy) / scale,
    };
    const sheet = { x: origin.sx, y: origin.sy, w: sheetW, h: sheetH };
    const shore = outerSea?.shore ?? null;
    const isSea = (sx: number, sy: number) =>
      shore !== null && (sy - origin.sy) / scale > shore.coastAt((sx - origin.sx) / scale);
    drawRingGlyphs(ctx, vp, sheet, isSea);
    // The map sheet on a layer of its own, so its edges can run out into the parchment.
    const dpr = mapCanvas.width / Math.max(vp.width, 1);
    sheetCanvas ??= document.createElement('canvas');
    if (sheetCanvas.width !== mapCanvas.width) sheetCanvas.width = mapCanvas.width;
    if (sheetCanvas.height !== mapCanvas.height) sheetCanvas.height = mapCanvas.height;
    const on = sheetCanvas.getContext('2d');
    if (!on) return;
    on.setTransform(dpr, 0, 0, dpr, 0, 0);
    on.clearRect(0, 0, vp.width, vp.height);
    if (!paintedAll) {
      // Never under the finished painting: it would shine through as a line where the sea goes on.
      on.fillStyle = '#efe3c6';
      on.fillRect(origin.sx, origin.sy, sheetW, sheetH);
    }
    on.imageSmoothingEnabled = true;
    on.imageSmoothingQuality = 'high';
    on.drawImage(base, origin.sx, origin.sy, sheetW, sheetH);
    if (!paintedAll) {
      // M6.1: what is not painted yet looks like land nobody has seen: soft, without a line.
      const edge = origin.sy + (paintedRows / baseH) * sheetH;
      const veil = on.createLinearGradient(0, edge - PAINT_EDGE_PX, 0, edge);
      veil.addColorStop(0, ATLAS_UNPAINTED_CLEAR);
      veil.addColorStop(1, ATLAS_UNPAINTED);
      on.save();
      on.beginPath();
      on.rect(origin.sx, origin.sy, sheetW, sheetH);
      on.clip();
      on.fillStyle = veil;
      on.fillRect(origin.sx, edge - PAINT_EDGE_PX, sheetW, sheetH + PAINT_EDGE_PX);
      on.restore();
    }
    if (closedAt) {
      const toScreen = (x: number, z: number) => worldToScreen(view, vp, x, z);
      // No tip of a peak beyond the sheet: the fade ends there.
      on.save();
      on.beginPath();
      on.rect(origin.sx, origin.sy, sheetW, sheetH);
      on.clip();
      drawClosedPeaks(on, toScreen, vp, scale, zoneWidth, zoneDepth, closedAt);
      on.restore();
    }
    const layer = fogLayer();
    const paper = fog && paperNow(fog);
    const seen = (x: number, z: number) => {
      if (!fog || !paper) return true;
      const cell = Math.floor(z / fog.cellM) * fog.cols + Math.floor(x / fog.cellM);
      return paper[cell] === 0;
    };
    outerSea?.waves(on, box, origin, scale, true, seen);
    if (layer && fog) {
      const blur = Math.max(1, Math.min(14, fog.cellM * scale * 0.45));
      on.save();
      // Onto the sheet as it is drawn: a clipped edge would leave half a pixel of bare sea as a line.
      on.globalCompositeOperation = 'source-atop';
      if ('filter' in on) on.filter = `blur(${blur.toFixed(1)}px)`;
      on.drawImage(
        layer,
        origin.sx - FOG_PAD * fog.cellM * scale,
        origin.sy - FOG_PAD * fog.cellM * scale,
        layer.width * fog.cellM * scale,
        layer.height * fog.cellM * scale,
      );
      on.restore();
    }
    const sea = outerSea?.painted === true && shore !== null;
    fadeSheet(
      on,
      sheet,
      sea
        ? {
            from: origin.sx + shore.from * scale,
            to: origin.sx + shore.to * scale,
            coastAt: (sx) => origin.sy + shore.coastAt((sx - origin.sx) / scale) * scale,
          }
        : null,
    );
    if (sea) {
      const inMetres = (draw: () => void) => {
        ctx.save();
        ctx.translate(origin.sx, origin.sy);
        ctx.scale(scale, scale);
        draw();
        ctx.restore();
      };
      inMetres(() => outerSea.draw(ctx, box, scale * dpr));
      outerSea.waves(ctx, box, origin, scale, false, () => true);
      if (fog) {
        const grid = fog;
        inMetres(() => outerSea.veil(ctx, box, grid, fogVersion));
      }
    }
    ctx.drawImage(sheetCanvas, 0, 0, vp.width, vp.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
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
  type Placed<Thing> = Thing & { sx: number; sy: number };
  /** ADR 0065: the totems with them, from the same zoom on; all of them keep out of each other's way. */
  const placedMarks = (): {
    persons: Placed<{ person: PersonNow }>[];
    posts: Placed<{ totem: FameTotem }>[];
  } => {
    const persons = people
      .filter(
        ({ id, x, z }) =>
          personShown(view.zoom >= peopleZoom ? PERSON_MIN_ZOOM : ATLAS_MIN_ZOOM, markOf(id)) &&
          revealedAt(x, z),
      )
      .map((person) => ({ person, ...worldToScreen(view, vp, person.x, person.z) }));
    const posts = totems
      .filter(({ x, z }) => view.zoom >= peopleZoom && revealedAt(x, z))
      .map((totem) => ({ totem, ...worldToScreen(view, vp, totem.x, totem.z) }));
    spreadPeople(
      [...persons, ...posts],
      [
        ...(self ? [{ ...worldToScreen(view, vp, self.x, self.z), clear: PERSON_SELF_PX }] : []),
        ...marks.map(({ stone }) => ({
          ...worldToScreen(view, vp, stone.x, stone.z),
          clear: PERSON_STONE_PX,
        })),
      ],
      PERSON_GAP_PX,
    );
    return { persons, posts };
  };
  const shownPeople = () => placedMarks().persons;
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
    const own = self && worldToScreen(view, vp, self.x, self.z);
    characters.draw(ctx, view.zoom, vp, {
      taken: own ? [{ x: own.sx, y: own.sy, hw: SELF_NAME_PX, hh: SELF_NAME_PX }] : [],
      avoid: placeBoxes,
    });
    drawFriends(ctx, friends, (x, z) => worldToScreen(view, vp, x, z), vp, friendTarget);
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
    for (const place of events)
      drawEventArea(ctx, place, (x, z) => worldToScreen(view, vp, x, z), viewScale(view, vp));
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
    characters.draw(ctx, view.zoom, vp);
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
    for (const { from, to } of boatWays(portals))
      drawBoatWay(
        ctx,
        worldToScreen(view, vp, from.x, from.z),
        worldToScreen(view, vp, to.x, to.z),
      );
    for (const { boatTo, x, z } of portals) {
      const { sx, sy } = worldToScreen(view, vp, x, z);
      if (boatTo) {
        drawBoatMark(ctx, sx, sy, personSize() * 1.45);
        continue;
      }
      const style: MarkStyle = {
        shape: 'portal',
        color: PORTAL_COLOR,
        faded: false,
        ring: false,
      };
      drawMark(ctx, sx, sy, style, personSize() * 0.8);
    }
    if (find) {
      const { sx, sy } = worldToScreen(view, vp, find.x, find.z);
      drawMark(ctx, sx, sy, { shape: 'find', color: FIND_COLOR, faded: false, ring: false }, 6);
    }
    for (const mark of marks) drawStone(ctx, mark, time);
    const { persons, posts } = placedMarks();
    for (const { totem, sx, sy } of posts) {
      const ring = totem.index === hoverTotem;
      const style: MarkStyle = { shape: 'totem', color: PERSON_COLOR, faded: false, ring };
      drawMark(ctx, sx, sy, style, personSize());
    }
    for (const { person, sx, sy } of persons) {
      const style: MarkStyle = {
        ...personStyle(person.role, markOf(person.id)),
        color: PERSON_COLOR,
        faded: false,
        ring: person.id === hoverPerson,
      };
      drawMark(ctx, sx, sy, style, personSize());
      if (person.chest) drawChestSign(ctx, sx, sy, personSize());
    }
    for (const { at } of rares) {
      if (!at) continue;
      const { sx, sy } = worldToScreen(view, vp, at.x, at.z);
      drawMark(ctx, sx, sy, { shape: 'rare', color: RARE_COLOR, faded: false, ring: false }, 6);
    }
    for (const { dark, kind, x, z } of events) {
      const { sx, sy } = worldToScreen(view, vp, x, z);
      const shape = kind === 'fire' ? (dark ? 'dark_lamp' : 'fire') : 'event';
      // From near the fires say where it is, the sign of the step would lie over them.
      const apart = events.length > 1 && viewScale(view, vp) > EVENT_FIRES_FROM;
      if (apart !== (kind === 'fire')) continue;
      drawMark(ctx, sx, sy, { shape, color: EVENT_COLOR, faded: false, ring: false }, 6);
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
    if (!isFrameDue(time)) return schedule();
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
    // M4.17: the bubble of the selected stone stays at it while the map moves.
    if (selectedStone !== null && !hoverAny) showSelected();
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
    vp.maxZoom = maxZoomFor(
      vp,
      pxPerM,
      undefined,
      isPhoneMode() ? PHONE_MAP_MAX_ZOOM : ATLAS_MAX_ZOOM,
    );
    if (isPhoneMode()) peopleZoom = PHONE_MAP_PEOPLE_PX_PER_M / fitScale(vp);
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
      view = placeView(
        { x: shownPlace.x, z: shownPlace.z, radiusM: radiusOf(shownPlace) },
        vp,
        isPhoneMode() ? PHONE_MAP_PLACE_ZOOM : undefined,
      );
      drawnView = '';
      return;
    }
    if (!centrePending || !self) return;
    centrePending = false;
    view = openingView(view, self, vp, leastPxPerM);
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
    if (self) setView(openingView(view, self, vp, leastPxPerM));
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

  const personAt = (sx: number, sy: number): PersonNow | null => {
    let best: PersonNow | null = null;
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

  /** ADR 0065: people win over a totem beside them. */
  const totemAt = (sx: number, sy: number): FameTotem | null =>
    placedMarks().posts.find((at) => Math.hypot(at.sx - sx, at.sy - sy) < PERSON_HIT_PX)?.totem ??
    null;

  const totemLine = () =>
    el(
      'span',
      { className: 'world-atlas__tooltip-person' },
      totemIcon(),
      el(
        'span',
        { className: 'world-atlas__tooltip-who' },
        el('b', { text: t('ui.fame.title') }),
        el('span', { className: 'world-atlas__tooltip-role', text: t('ui.fame.totem') }),
      ),
    );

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
    const here = rares.flatMap(({ name, at }) => {
      const on = at && worldToScreen(view, vp, at.x, at.z);
      return on && Math.hypot(on.sx - sx, on.sy - sy) <= RARE_HIT_PX
        ? [`${name} · ${t('ui.rare_hunt.marker')}`]
        : [];
    });
    if (here.length > 0) return here;
    const gates = [...portals, ...(find ? [find] : [])].filter(
      (gate) => Math.hypot(gate.x - x, gate.z - z) <= reach,
    );
    // A fire says more than the ground around it.
    const fires = events.filter(
      (place) => place.kind === 'fire' && metresToEvent(place, { x, z }) <= reach,
    );
    const near =
      fires.length > 0 ? fires : events.filter((place) => metresToEvent(place, { x, z }) === 0);
    const names = places
      .filter(({ hint }) => metresToHint(hint, x, z) <= (hint.shape === 'point' ? reach : 0))
      .map(({ nameKey }) => t(nameKey));
    return [...new Set([...gates, ...near].map(({ label }) => label).concat(names))];
  };

  /** M6.5: „na cestě do: Smolná huť“, null = it stands. */
  const wayOf = ({ walk, to }: PersonNow): string | null => {
    const nameKey = to ? walk?.stopKeys[to] : undefined;
    return nameKey === undefined ? null : t('ui.walkers.on_the_way', { place: t(nameKey) });
  };

  const personKey = (person: PersonNow | null): string =>
    person ? `${person.id} ${person.to ?? ''}` : '';

  const personLine = (person: PersonNow) => {
    const way = wayOf(person);
    return el(
      'span',
      { className: 'world-atlas__tooltip-person' },
      roleIcon(person.role),
      el(
        'span',
        { className: 'world-atlas__tooltip-who' },
        el('b', { text: t(person.nameKey) }),
        el('span', { className: 'world-atlas__tooltip-role', text: t(person.roleKey) }),
        person.chest
          ? el('span', { className: 'world-atlas__tooltip-role', text: t('ui.chest.legend') })
          : null,
        way === null ? null : el('span', { className: 'world-atlas__tooltip-role', text: way }),
        markWords(person.id),
      ),
    );
  };

  const placeTooltip = (sx: number, sy: number) => {
    tooltip.hidden = false;
    // Beside the pointer; at the right and the lower edge on its other side, never cut by the frame.
    const { offsetWidth: width, offsetHeight: height } = tooltip;
    const left = sx + 14 + width > vp.width ? Math.max(sx - 14 - width, 0) : sx + 14;
    const top = Math.max(Math.min(sy - 10, vp.height - height), 0);
    tooltip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };

  /** M4.17: the bubble of the selected stone, while the pointer is over nothing else. */
  const showSelected = () => {
    const mark = marks.find(({ stone }) => stone.id === selectedStone);
    if (!mark || drag?.moved) return;
    const { sx, sy } = worldToScreen(view, vp, mark.stone.x, mark.stone.z);
    const key = `${mark.stone.id}:${mark.state}:${Math.round(sx)}:${Math.round(sy)}`;
    if (key === selectedKey) return;
    if (sx < 0 || sy < 0 || sx > vp.width || sy > vp.height) tooltip.hidden = true;
    else stoneTooltip(mark, sx, sy);
    selectedKey = key;
  };

  /** `at` false = the pointer has left the map. */
  const showTooltip = (mark: WaystoneMark | null, sx: number, sy: number, at = true) => {
    hoverStone = mark?.stone.id ?? null;
    hoverAny = true;
    selectedKey = '';
    // A stone wins over the people around it: its tooltip names them all.
    const person = mark || !open || !at ? null : personAt(sx, sy);
    hoverPerson = person?.id ?? null;
    hoverPersonKey = personKey(person);
    const totem = mark || person || !open || !at ? null : totemAt(sx, sy);
    hoverTotem = totem?.index ?? null;
    if (!mark) {
      viewport.classList.remove('world-atlas__viewport--stone');
      if (person || totem) {
        tooltip.replaceChildren(person ? personLine(person) : totemLine());
        placeTooltip(sx, sy);
        return;
      }
      const names = open && at ? questsAt(sx, sy) : [];
      const here = open && at ? characters.at(sx, sy) : [];
      const nothing = names.length + here.length === 0;
      tooltip.hidden = nothing;
      hoverAny = !nothing;
      if (nothing) return;
      tooltip.replaceChildren(
        ...characters.lines(here),
        ...names.map((name) => el('b', { text: name })),
      );
      placeTooltip(sx, sy);
      return;
    }
    stoneTooltip(mark, sx, sy);
    viewport.classList.add('world-atlas__viewport--stone');
  };

  const stoneTooltip = (mark: WaystoneMark, sx: number, sy: number) => {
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
        text = rest
          ? `${t('ui.atlas.waystone_tooltip', { name })} · ${t('ui.travel.cooldown', { seconds: rest.seconds })}`
          : t('ui.atlas.waystone_travel_tooltip', { name });
        break;
      default:
        text = t('ui.atlas.waystone_tooltip', { name });
    }
    // M4.17: staff see the name of every stone and go there with a click.
    if (rights.jump) text = `${name} · ${t('ui.atlas.jump.title')}`;
    const around =
      mark.state === 'unknown'
        ? []
        : peopleAt(people, mark.stone).filter(({ x, z }) => revealedAt(x, z));
    tooltip.replaceChildren(el('span', { text }), ...around.map(personLine));
    placeTooltip(sx, sy);
  };

  /** ADR 0062: characters are for looking, also with the right to walk; what else is marked there wins. */
  const isOnCharacter = (sx: number, sy: number) => {
    if (characters.at(sx, sy).length === 0 || personAt(sx, sy)) return false;
    const { x, z } = screenToWorld(view, vp, sx, sy);
    const reach = PLACE_HIT_PX / viewScale(view, vp);
    return !places.some(({ hint }) => hint.shape === 'point' && metresToHint(hint, x, z) <= reach);
  };

  const charactersKey = () =>
    pointer
      ? characters
          .at(pointer.sx, pointer.sy)
          .map(({ id }) => id)
          .join()
      : '';

  /** M4.15 (D8): the click mapping of `atlasClickAction`; `sx`/`sy` in viewport px. */
  const click = (sx: number, sy: number) => {
    const action = atlasClickAction(
      {
        point: screenToWorld(view, vp, sx, sy),
        stone: stoneAt(sx, sy),
      },
      { width: zoneWidth, depth: zoneDepth },
      rights,
    );
    selectStone(action?.kind === 'select' ? action.waystoneId : null);
    switch (action?.kind) {
      case 'travel':
        travel(action.waystoneId);
        break;
      case 'jump':
        options.onJump?.(action.waystoneId);
        break;
      case 'walk':
        if (isOnCharacter(sx, sy)) break;
        options.onWalk?.(action.x, action.z);
        break;
      default:
        break;
    }
  };

  /** A phone: the fingers on the map, and where the first two of them went down. */
  const fingers = new Map<number, { sx: number; sy: number }>();
  let pinch: { readonly view: AtlasView; readonly at: FingerPair } | null = null;
  const pairOf = (): FingerPair | null => {
    const [a, b] = [...fingers.values()];
    return a && b ? [a, b] : null;
  };
  /** True = two fingers have the map, one alone waits until they are gone. */
  const byTwoFingers = (event: PointerEvent): boolean => {
    if (!isPhoneMode() || event.pointerType !== 'touch') return false;
    if (event.type === 'pointerdown' || fingers.has(event.pointerId)) {
      fingers.set(event.pointerId, localPoint(event));
    }
    if (event.type === 'pointerup' || event.type === 'pointercancel') {
      fingers.delete(event.pointerId);
    }
    const pair = pairOf();
    if (event.type === 'pointerdown' && pair) {
      drag = null;
      pinch = { view, at: pair };
      showTooltip(null, 0, 0, false);
    }
    if (!pinch) return false;
    if (pair && event.type === 'pointermove') setView(pinchView(pinch.view, vp, pinch.at, pair));
    if (fingers.size === 0) pinch = null;
    return true;
  };

  /** `sx`/`sy`: start of the drag in viewport px (`localPoint`). */
  let drag: { id: number; sx: number; sy: number; moved: boolean; view: AtlasView } | null = null;

  const onPointerDown = (event: PointerEvent) => {
    // Ctrl + click is the right click of a Mac (`contextmenu` follows).
    if (event.button !== 0 || event.ctrlKey) return;
    measure();
    viewport.setPointerCapture?.(event.pointerId);
    if (byTwoFingers(event)) return;
    drag = { id: event.pointerId, ...localPoint(event), moved: false, view };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (byTwoFingers(event)) return;
    const { sx, sy } = localPoint(event);
    if (drag && drag.id === event.pointerId) {
      const dx = sx - drag.sx;
      const dy = sy - drag.sy;
      if (!drag.moved && dx * dx + dy * dy > DRAG_PX * DRAG_PX) {
        drag.moved = true;
        pointer = null;
        viewport.classList.add('world-atlas__viewport--drag');
        showTooltip(null, 0, 0, false);
      }
      if (drag.moved) setView(panBy(drag.view, vp, dx, dy));
      return;
    }
    pointer = { sx, sy };
    hoverCharacters = charactersKey();
    showTooltip(stoneAt(sx, sy), sx, sy);
    requestRender();
  };
  const onPointerUp = (event: PointerEvent) => {
    if (byTwoFingers(event)) return;
    if (!drag || drag.id !== event.pointerId) return;
    const wasDrag = drag.moved || event.type === 'pointercancel';
    drag = null;
    viewport.classList.remove('world-atlas__viewport--drag');
    viewport.releasePointerCapture?.(event.pointerId);
    if (wasDrag) return;
    const { sx, sy } = localPoint(event);
    click(sx, sy);
  };
  const onPointerLeave = () => {
    pointer = null;
    if (!drag) showTooltip(null, 0, 0, false);
  };
  // M4.18: the right button does nothing here, not even the menu of the browser.
  const onContextMenu = (event: MouseEvent) => event.preventDefault();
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
  const sideObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(sideFade) : null;
  sideObserver?.observe(sideScroll);
  sideObserver?.observe(stoneList);
  if (folded) sideObserver?.observe(folded);

  buildLabels();
  renderStoneList();
  updateExplored();

  // Start painting only now: `finishPainting` renders, which reads the view state declared above
  // (a synchronous paint before it hit the temporal dead zone of `open`).
  // Photo mode (no fog = everything revealed) paints at once unless told otherwise.
  if (options.paintSync ?? options.fog === null) {
    painter?.step(Number.POSITIVE_INFINITY);
    outerSea?.step(Number.POSITIVE_INFINITY);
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
      // At a stone one opens the map for its list.
      if (!open) drawer?.show(nearId !== null);
      labelSizesKey = '';
      open = true;
      element.hidden = false;
      drawRest();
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
      pointer = null;
      selectStone(null);
      placePending = false;
      releaseWorld?.();
      releaseWorld = null;
      showTooltip(null, 0, 0, false);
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
      marks = readMarks();
      renderStoneList();
      if (landmarksChanged) {
        buildLabels();
        drawSecrets();
      }
      requestRender();
    },
    setNearWaystone(id) {
      if (id === nearId) return;
      nearId = id;
      marks = readMarks();
      renderStoneList();
      requestRender();
    },
    setTravelRest(next) {
      if (next?.seconds === rest?.seconds && next?.share === rest?.share) return;
      rest = next;
      if (open) drawRest();
    },
    refreshFog() {
      fogDirty = true;
      updateExplored();
      if (open) {
        placeLabels();
        requestRender();
      }
    },
    setFog(next, unfolds = false) {
      if (unfolds && !calm && fog && next) unfold = { from: paperOf(fog), since: null };
      fog = next;
      atlas.refreshFog();
    },
    setRights(next) {
      const { walk, jump } = rights;
      characters.setShown(next.characters);
      const isSame = next.walk === walk && next.jump === jump;
      rights = next;
      if (isSame) return;
      viewport.classList.toggle('world-atlas__viewport--walk', next.walk);
      routeLegend.hidden = !next.walk;
      unknownLegend.hidden = !next.jump;
      if (hint) hint.textContent = t(next.walk ? 'ui.atlas.walk.hint' : 'ui.atlas.hint');
      marks = readMarks();
      renderStoneList();
      requestRender();
    },
    setDots(next) {
      dots = next;
      if (open) requestRender();
    },
    setCharacters(next) {
      characters.set(next);
      if (!open) return;
      // Somebody walked under the resting pointer, or away from it.
      const key = drag ? hoverCharacters : charactersKey();
      if (pointer && key !== hoverCharacters) {
        hoverCharacters = key;
        showTooltip(stoneAt(pointer.sx, pointer.sy), pointer.sx, pointer.sy);
      }
      requestRender();
    },
    setDestination(point) {
      destination = point;
      if (open) requestRender();
    },
    showNotice,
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
      showQuestLegend(true);
      if (open) requestRender();
    },
    setPeople(next) {
      people = next;
      if (shownPlace?.npc !== undefined) {
        const { npc } = shownPlace;
        const at = people.find(({ id }) => id === npc);
        if (at) shownPlace = { ...shownPlace, x: at.x, z: at.z };
      }
      if (!open) return;
      // Like `setCharacters`: somebody walked under the resting pointer, away from it, or set off there.
      if (pointer && !drag && !stoneAt(pointer.sx, pointer.sy)) {
        const key = personKey(personAt(pointer.sx, pointer.sy));
        if (key !== hoverPersonKey) showTooltip(null, pointer.sx, pointer.sy);
      }
      requestRender();
    },
    setRares(next) {
      rares = next;
      if (open) requestRender();
    },
    setEvents(next) {
      events = next;
      eventLegend.hidden = next.length === 0;
      if (open) requestRender();
    },
    setPortals(next) {
      portals = next;
      portalLegend.hidden = next.every(({ boatTo }) => boatTo);
      boatLegend.hidden = !next.some(({ boatTo }) => boatTo);
      if (open) requestRender();
    },
    setFind(next) {
      find = next;
      findLegend.hidden = next === null;
      if (open) requestRender();
    },
    setFriends(next, targetId) {
      if (next.length === 0 && friends.length === 0) return;
      friends = next;
      friendTarget = targetId;
      friendLegend.hidden = next.length === 0;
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
    drawBeyond: (ctx, box, scale) => outerSea?.draw(ctx, box, scale),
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
      outerSea?.dispose();
      resizeObserver?.disconnect();
      sideObserver?.disconnect();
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
