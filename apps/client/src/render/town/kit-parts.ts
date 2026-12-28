/**
 * M6.3 town kit (docs/milestones/M6.3.md §6.1, ADR 0053): the reusable pieces of the buildings.
 * Every piece is drawn into a `KitWriter` in the frame of a wall: x along it, y up, z out of it
 * (wall plane z = 0); roofs use the frame of their ridge (x along the ridge, y = 0 on the ground).
 * `far` = the cheap version for sectors beyond the detail distance and for `low`. Pure geometry.
 */
import type { KitWriter, Paint, TownLayerName, TownSurfaceKind, V2, V3 } from './kit-writer';
import { drawGuildEmblem, guildEmblemOf } from './guild-emblems';
import type { Side, TownBuildingPlan } from './town-plan';
import {
  BRICK_TINTS,
  GOLD,
  IRON,
  TRIM_STONE,
  WOOD,
  WOOD_DARK,
  WOOD_GREY,
  type RoofLook,
} from './town-palette';

export const paint = (
  layer: TownLayerName,
  tint: number,
  kind?: TownSurfaceKind,
  param?: number,
): Paint => ({
  layer,
  tint,
  ...(kind ? { kind } : {}),
  ...(param !== undefined ? { param } : {}),
});

/** Plastered wall: unlike trim (plain `plaster`) it may lose patches of its lime (`param` 1). */
export const limewash = (tint: number): Paint => paint('plaster', tint, 'solid', 1);

/** Brightness of an sRGB colour (1 = unchanged). */
export function shade(tint: number, factor: number): number {
  const c = (shift: number) => Math.min(255, Math.round(((tint >> shift) & 255) * factor));
  return (c(16) << 16) | (c(8) << 8) | c(0);
}

export type Hash = (salt: number) => number;

/** What every builder gets. `moving` is null in the far version (nothing moves out there). */
export interface KitContext {
  readonly plan: TownBuildingPlan;
  readonly w: KitWriter;
  readonly moving: KitWriter | null;
  readonly far: boolean;
  /** Depth (m, ≥ 0) of the lowest ground around the building below its ground line. */
  readonly foundation: number;
  /** How far the water lies below the ground line (m); quay and bridge. */
  readonly waterDrop: number;
  /** Rise along local x, as `GroundLine.slope`. */
  readonly slope?: number;
  /** H1: whose gate it is; absent = the arms, colours and lanterns of Kotvín. */
  readonly arms?: GateArms;
}

/** What a gate wears (`townGate` in ./fortification). */
export interface GateArms {
  readonly sign: DrawSign;
  readonly shield: number;
  /** Western and eastern drum. */
  readonly banners: readonly [number, number];
  readonly flags: readonly [number, number];
  readonly roof: RoofLook;
  /** Lanterns on both sides of the passage and light in the windows over it. */
  readonly lamps: boolean;
}

/** Draws a sign flat in the plane z, facing +z, `size` metres large. */
export type DrawSign = (
  w: KitWriter,
  ...at: readonly [x: number, y: number, z: number, size: number, p: Paint]
) => void;

export interface GroundLine {
  /** World height of the building's local y = 0. */
  readonly y: number;
  readonly foundation: number;
  readonly waterDrop?: number;
  /** Rise of the ground along local x (m per m): walls climb with it. */
  readonly slope?: number;
}

/** Runs `draw` in the frame of side `side` of a `width` × `depth` body centred at the origin. */
export function onSide(
  w: KitWriter,
  side: Side,
  width: number,
  depth: number,
  draw: () => void,
): void {
  const out = side % 2 === 0 ? depth / 2 : width / 2;
  const yaw = (side * Math.PI) / 2;
  w.at(Math.sin(yaw) * out, 0, Math.cos(yaw) * out, yaw, draw);
}

/** Centres of `n` bays over `2 · hw`. */
export const bays = (hw: number, n: number): number[] =>
  Array.from({ length: n }, (_, i) => -hw + ((i + 0.5) / n) * 2 * hw);

/** Wall face (plane z, facing +z) with arched openings standing on `y0`; sorted by x. */
export function archedWall(
  w: KitWriter,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z: number,
  openings: readonly { readonly x: number; readonly outline: readonly V2[] }[],
  p: Paint,
  aoTop = 0.85,
): void {
  let at = x0;
  for (const { x, outline } of openings) {
    const hw = (outline.at(-1) as V2)[0];
    if (x - hw > at + 1e-3) w.panel(at, x - hw, y0, y1, z, p, 1, aoTop);
    for (let i = 0; i + 1 < outline.length; i++) {
      const [ax, ay] = outline[i] as V2;
      const [bx, by] = outline[i + 1] as V2;
      if (bx - ax < 1e-4) continue;
      w.quad([x + ax, y0 + ay, z], [x + bx, y0 + by, z], [x + bx, y1, z], [x + ax, y1, z], p, [
        0.8,
        0.8,
        aoTop,
        aoTop,
      ]);
    }
    at = x + hw;
  }
  if (x1 > at + 1e-3) w.panel(at, x1, y0, y1, z, p, 1, aoTop);
}

/** The inside of an arched passage between the depths z0 (back) and z1 (front). */
export function archTunnel(
  w: KitWriter,
  x: number,
  y: number,
  outline: readonly V2[],
  z0: number,
  z1: number,
  p: Paint,
  ao = 0.55,
): void {
  for (let i = 0; i + 1 < outline.length; i++) {
    const [ax, ay] = outline[i] as V2;
    const [bx, by] = outline[i + 1] as V2;
    w.quad(
      [x + ax, y + ay, z1],
      [x + ax, y + ay, z0],
      [x + bx, y + by, z0],
      [x + bx, y + by, z1],
      p,
      [ao * 1.4, ao, ao, ao * 1.4],
    );
  }
}

// --- windows and doors ----------------------------------------------------------------------------

export interface WindowLook {
  /** Frame and muntins. */
  readonly frame: number;
  /** 0–1: when its light goes out (`town-material.ts`); values above 0.72 stay dark all night. */
  readonly light: number;
  readonly shutters?: number;
  /** Flower box with blossoms of this colour. */
  readonly flowers?: number;
  /** Diamond panes instead of a cross. */
  readonly lattice?: boolean;
  /** Stone surround instead of a wooden one. */
  readonly stone?: boolean;
}

/** The pane layer doubles as the muntin pattern of the glass shader. */
const paneOf = (look: WindowLook): Paint =>
  paint(look.lattice ? 'slate' : 'beam', look.frame, 'glass', look.light);

/** A window centred at `x`, its opening from `y` up; ≤ 26 triangles without shutters and flowers. */
export function windowPart(
  w: KitWriter,
  x: number,
  y: number,
  width: number,
  height: number,
  look: WindowLook,
  far = false,
): void {
  w.detail(() => {
    const x0 = x - width / 2;
    const x1 = x + width / 2;
    const y1 = y + height;
    if (far) {
      w.decal(x0 - 0.06, x1 + 0.06, y - 0.06, y1 + 0.06, 0.06, paneOf(look));
      if (look.shutters !== undefined) {
        const p = paint('planks', look.shutters);
        w.panel(x0 - width * 0.56, x0 - 0.06, y, y1, 0.05, p);
        w.panel(x1 + 0.06, x1 + width * 0.56, y, y1, 0.05, p);
      }
      return;
    }
    const trim = look.stone ? paint('plaster', TRIM_STONE) : paint('beam', shade(look.frame, 0.92));
    const t = look.stone ? 0.13 : 0.09;
    w.decal(x0, x1, y, y1, 0.02, paneOf(look));
    w.box(x0 - t - 0.05, x1 + t + 0.05, y - 0.1, y, 0, 0.17, trim, 'rltf');
    w.box(x0 - t, x1 + t, y1, y1 + t + 0.02, 0, 0.12, trim, 'fb');
    w.box(x0 - t, x0, y, y1, 0, 0.09, trim, 'fr');
    w.box(x1, x1 + t, y, y1, 0, 0.09, trim, 'fl');
    if (look.shutters !== undefined) {
      const p = paint('planks', look.shutters);
      const s = width * 0.5;
      w.box(x0 - t - s, x0 - t, y + 0.02, y1 - 0.02, 0, 0.07, p, 'fl');
      w.box(x1 + t, x1 + t + s, y + 0.02, y1 - 0.02, 0, 0.07, p, 'fr');
    }
    if (look.flowers !== undefined) flowerBox(w, x, y - 0.1, width + 0.1, look.flowers);
  });
}

/** UVs of the blossoms of a flower box: full, only the outline frays. */
const UNIT: readonly V2[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
const BUSHY: readonly V2[] = UNIT.map(([u, v]): V2 => [0.25 + u * 0.5, v * 0.7]);

/** Planter under a window with overhanging blossoms. */
export function flowerBox(
  w: KitWriter,
  x: number,
  y: number,
  width: number,
  blossom: number,
): void {
  w.detail(() => {
    const x0 = x - width / 2;
    const x1 = x + width / 2;
    w.box(x0, x1, y - 0.2, y, 0.02, 0.3, paint('planks', WOOD), 'rlf');
    const leaves = paint('plaster', blossom, 'vine', 1);
    w.quad(
      [x0 - 0.05, y - 0.16, 0.36],
      [x1 + 0.05, y - 0.16, 0.36],
      [x1, y + 0.16, 0.24],
      [x0, y + 0.16, 0.24],
      leaves,
      1,
      BUSHY,
    );
    w.quad(
      [x0, y + 0.16, 0.24],
      [x1, y + 0.16, 0.24],
      [x1, y + 0.06, 0.02],
      [x0, y + 0.06, 0.02],
      leaves,
      1,
      BUSHY,
    );
  });
}

/** Points of an arched outline from the left foot over the top to the right foot. */
export function archPoints(
  width: number,
  spring: number,
  top: number,
  steps: number,
  pointed = false,
): V2[] {
  const h = width / 2;
  const points: V2[] = [[-h, 0]];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (pointed) {
      // Two arcs meeting in the crown.
      const side = t <= 0.5 ? -1 : 1;
      const k = t <= 0.5 ? t * 2 : 2 - t * 2;
      points.push([
        side * h * (1 - k ** 1.7),
        spring + (top - spring) * Math.sin((k * Math.PI) / 2) ** 0.9,
      ]);
    } else {
      const a = Math.PI * (1 - t);
      points.push([Math.cos(a) * h, spring + Math.sin(a) * (top - spring)]);
    }
  }
  points.push([h, 0]);
  return points;
}

/** Fills an arched outline (door leaf, arched pane) at depth z; `fit` = UVs 0–1 over the arch. */
export function archFill(
  w: KitWriter,
  x: number,
  y: number,
  z: number,
  outline: readonly V2[],
  p: Paint,
  fit = false,
  ao = 1,
): void {
  const width = (outline.at(-1) as V2)[0] * 2;
  const height = Math.max(...outline.map((q) => q[1]));
  // Counter-clockwise from the front: right foot, over the top, left foot.
  const ring = [...outline].reverse();
  w.poly(
    ring.map(([px, py]): V3 => [x + px, y + py, z]),
    p,
    ao,
    fit ? ring.map(([px, py]): V2 => [px / width + 0.5, py / height]) : undefined,
  );
}

/** Voussoirs around an arched outline: a band `t` wide standing `out` proud of the wall. */
export function archBand(
  w: KitWriter,
  x: number,
  y: number,
  outline: readonly V2[],
  t: number,
  out: number,
  p: Paint,
  soffit = 0,
): void {
  w.detail(() => {
    const top = Math.max(...outline.map((q) => q[1]));
    const outer = outline.map(([px, py]): V2 => {
      const cy = top * 0.55;
      if (py <= cy) return [px + Math.sign(px) * t, py];
      const dx = px;
      const dy = py - cy;
      const l = Math.hypot(dx, dy) || 1;
      return [px + (dx / l) * t, py + (dy / l) * t];
    });
    for (let i = 0; i + 1 < outline.length; i++) {
      const [ax, ay] = outline[i] as V2;
      const [bx, by] = outline[i + 1] as V2;
      const [cx, cy] = outer[i + 1] as V2;
      const [dx, dy] = outer[i] as V2;
      // Alternate the tone of the stones.
      const stone = { ...p, tint: shade(p.tint, i % 2 === 0 ? 1 : 0.9) };
      w.quad(
        [x + ax, y + ay, out],
        [x + bx, y + by, out],
        [x + cx, y + cy, out],
        [x + dx, y + dy, out],
        stone,
      );
      if (soffit > 0) {
        w.quad(
          [x + ax, y + ay, out - soffit],
          [x + bx, y + by, out - soffit],
          [x + bx, y + by, out],
          [x + ax, y + ay, out],
          p,
          0.6,
        );
      }
      w.quad(
        [x + dx, y + dy, out],
        [x + cx, y + cy, out],
        [x + cx, y + cy, 0],
        [x + dx, y + dy, 0],
        p,
      );
    }
  });
}

export interface DoorLook {
  readonly paint: number;
  readonly frame: number;
  readonly stone?: boolean;
  readonly arched?: boolean;
  /** Little tiled roof over the door. */
  readonly hood?: RoofLook;
  readonly steps?: number;
}

/** A door whose threshold lies at `y`, with steps down to the street. */
export function doorPart(
  w: KitWriter,
  x: number,
  y: number,
  width: number,
  height: number,
  look: DoorLook,
  far = false,
): void {
  w.detail(() => {
    const leaf = paint('planks', look.paint);
    if (far) {
      w.panel(x - width / 2, x + width / 2, y, y + height, 0.05, leaf, 0.8);
      return;
    }
    const trim = look.stone ? paint('plaster', TRIM_STONE) : paint('beam', look.frame);
    if (look.arched) {
      const outline = archPoints(width, height - width / 2, height, 6);
      archFill(w, x, y, 0.02, outline, leaf, false, 0.85);
      archBand(w, x, y, outline, 0.2, 0.12, trim);
    } else {
      w.panel(x - width / 2, x + width / 2, y, y + height, 0.02, leaf, 0.85, 0.7);
      // A small light over the leaf.
      w.decal(
        x - width / 2,
        x + width / 2,
        y + height - 0.45,
        y + height,
        0.03,
        paint('beam', look.frame, 'glass', 0.3),
      );
      w.box(x - width / 2 - 0.14, x - width / 2, y, y + height, 0, 0.12, trim, 'fr');
      w.box(x + width / 2, x + width / 2 + 0.14, y, y + height, 0, 0.12, trim, 'fl');
      w.box(
        x - width / 2 - 0.2,
        x + width / 2 + 0.2,
        y + height,
        y + height + 0.18,
        0,
        0.16,
        trim,
        'fbtrl',
      );
    }
    // Iron straps and the ring.
    w.panel(
      x - width / 2 + 0.05,
      x + width / 2 - 0.2,
      y + height * 0.25,
      y + height * 0.25 + 0.07,
      0.035,
      paint('plaster', IRON),
    );
    w.panel(
      x - width / 2 + 0.05,
      x + width / 2 - 0.2,
      y + height * 0.65,
      y + height * 0.65 + 0.07,
      0.035,
      paint('plaster', IRON),
    );
    // Steps go with the wall: in front of a dissolved house they led up onto it.
    w.fadesWhole(() => {
      const steps = look.steps ?? 1;
      for (let i = 0; i < steps; i++) {
        const h = y / Math.max(steps, 1);
        const out = 0.32 * (steps - i);
        w.box(
          x - width / 2 - 0.25,
          x + width / 2 + 0.25,
          h * i - 0.1,
          h * (i + 1),
          0,
          out,
          paint('stone', TRIM_STONE),
          'rltf',
        );
      }
    });
    if (look.hood) {
      const hy = y + height + 0.3;
      const hw = width / 2 + 0.4;
      const roof = paint(look.hood.layer, look.hood.tint);
      w.quad(
        [x - hw, hy, 0.85],
        [x + hw, hy, 0.85],
        [x + hw, hy + 0.55, 0],
        [x - hw, hy + 0.55, 0],
        roof,
      );
      w.quad(
        [x + hw, hy, 0.85],
        [x - hw, hy, 0.85],
        [x - hw, hy, 0],
        [x + hw, hy, 0],
        paint('planks', WOOD_DARK),
        0.5,
      );
      w.poly(
        [
          [x + hw, hy, 0.85],
          [x + hw, hy, 0],
          [x + hw, hy + 0.55, 0],
        ],
        paint('planks', WOOD),
      );
      w.poly(
        [
          [x - hw, hy, 0],
          [x - hw, hy, 0.85],
          [x - hw, hy + 0.55, 0],
        ],
        paint('planks', WOOD),
      );
      for (const s of [-1, 1]) {
        const bx = x + s * (hw - 0.12);
        w.quad(
          [bx, hy - 0.6, 0.02],
          [bx, hy - 0.02, 0.75],
          [bx, hy, 0.6],
          [bx, hy - 0.4, 0.02],
          paint('beam', WOOD_DARK),
        );
        w.quad(
          [bx, hy - 0.4, 0.02],
          [bx, hy, 0.6],
          [bx, hy - 0.02, 0.75],
          [bx, hy - 0.6, 0.02],
          paint('beam', WOOD_DARK),
        );
      }
    }
  });
}

// --- timber frame, stone trim ----------------------------------------------------------------------

export interface Opening {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
}

const BEAM_M = 0.2;
/** How far beams stand out of the plaster (m). */
export const BEAM_OUT_M = 0.045;

/**
 * The oak frame of one storey (y0–y1, half width `hw`): rails, posts beside every opening, crosses
 * under the windows and braces in the blind panels. `openings` sorted by x.
 */
export function timberStorey(
  w: KitWriter,
  hw: number,
  y0: number,
  y1: number,
  openings: readonly Opening[],
  beam: number,
  hash: Hash,
  far = false,
): void {
  w.detail(() => {
    const p = paint('beam', beam);
    const out = far ? 0.06 : BEAM_OUT_M;
    const edge = hw + (far ? 0 : BEAM_OUT_M) - BEAM_M / 2;
    const strut = (a: number, b: number, c: number, d: number, width = BEAM_M, sides = false) =>
      w.strut(a, b, c, d, width, 0, out, p, sides);
    strut(-hw, y0 + 0.1, hw, y0 + 0.1, 0.22, !far);
    strut(-hw, y1 - 0.09, hw, y1 - 0.09, 0.2, !far);
    const low = y0 + 0.2;
    const high = y1 - 0.18;
    const posts = [-edge];
    for (const o of openings) posts.push(o.x0 - 0.18, o.x1 + 0.18);
    posts.push(edge);
    posts.forEach((x) => strut(x, low, x, high));
    if (far) return;
    for (let i = 0; i + 1 < posts.length; i++) {
      const a = (posts[i] as number) + BEAM_M / 2;
      const b = (posts[i + 1] as number) - BEAM_M / 2;
      const span = b - a;
      const opening = i % 2 === 1 ? openings[(i - 1) / 2] : undefined;
      if (opening) {
        // Rail and a St Andrew's cross under the window.
        const sill = opening.y0 - 0.12;
        if (sill - low < 0.35) continue;
        strut(a, sill, b, sill, 0.12);
        if (hash(200 + i) < 0.6) {
          strut(a, low, b, sill, 0.11);
          strut(a, sill, b, low, 0.11);
        }
      } else if (span > 0.45) {
        const mid = (low + high) / 2;
        if (span > 1.5) {
          const m = (a + b) / 2;
          strut(m, low, m, high, 0.16);
          strut(a, low, m, high, 0.14);
          strut(b, low, m, high, 0.14);
        } else if (hash(220 + i) < 0.5) {
          const lean = i === 0 ? 1 : -1;
          strut(lean > 0 ? a : b, low, lean > 0 ? b : a, high, 0.14);
        } else {
          strut(a, mid, b, mid, 0.14);
          strut(a, low, b, mid, 0.12);
        }
      }
    }
  });
}

/**
 * Alternating corner stones up the left (`side` −1) or right edge of a wall: long and short ones with a
 * joint between them and a shaded lower edge, so they read as cut stone and not as patches of another
 * plaster. A stone ends before the shutters of a window (`openings`).
 */
export function quoins(
  w: KitWriter,
  hw: number,
  side: -1 | 1,
  y0: number,
  y1: number,
  tint = TRIM_STONE,
  openings: readonly Opening[] = [],
): void {
  w.detail(() => {
    // Bigger stones up a tower.
    const count = Math.max(2, Math.round((y1 - y0) / (y1 - y0 > 6 ? 0.8 : 0.46)));
    const h = (y1 - y0) / count;
    const joint = paint('plaster', shade(tint, 0.5));
    for (let i = 0; i < count; i++) {
      const [low, high] = [y0 + i * h + 0.025, y0 + (i + 1) * h - 0.015];
      const room = openings.reduce((free, o) => {
        if (o.y1 + 0.2 < low || o.y0 - 0.2 > high) return free;
        const reach = (o.x1 - o.x0) * 0.5 + 0.16;
        return Math.min(free, side < 0 ? o.x0 - reach + hw : hw - o.x1 - reach);
      }, Infinity);
      const length = Math.min(i % 2 === 0 ? 0.52 : 0.3, room);
      if (length < 0.14) continue;
      const p = paint('plaster', shade(tint, i % 3 === 0 ? 0.8 : i % 3 === 1 ? 0.93 : 0.87));
      const x0 = side < 0 ? -hw - 0.03 : hw + 0.03 - length;
      const inner = side < 0 ? 0.035 : -0.035;
      w.panel(x0 + inner, x0 + length + inner, low - 0.03, high - 0.02, 0.028, joint);
      w.panel(x0, x0 + length, low, high, 0.042, p, 0.92, 1);
    }
  });
}

/** Moulding across a wall. */
export function stringCourse(
  w: KitWriter,
  x0: number,
  x1: number,
  y: number,
  height: number,
  out: number,
  tint = TRIM_STONE,
): void {
  w.detail(() => {
    w.box(x0, x1, y, y + height, 0, out, paint('plaster', tint), 'ftbrl');
  });
}

/** Rounded joist ends under a jetty; the frame is the wall ABOVE the jetty. */
export function jetty(
  w: KitWriter,
  hw: number,
  y: number,
  depth: number,
  beam: number,
  far = false,
): void {
  const p = paint('beam', beam);
  w.quad(
    [-hw, y, -depth],
    [hw, y, -depth],
    [hw, y, 0],
    [-hw, y, 0],
    paint('planks', WOOD_DARK),
    0.35,
  );
  if (far) return;
  const count = Math.max(3, Math.round((hw * 2) / 0.95));
  for (let i = 0; i < count; i++) {
    const x = -hw + 0.12 + ((hw * 2 - 0.24) * i) / (count - 1);
    w.box(x - 0.08, x + 0.08, y - 0.17, y, -depth, 0.06, p, 'fb', 0.85);
  }
  // Knee braces from the wall below, one under every third joist.
  const braces = Math.max(2, Math.round((hw * 2) / 2.8));
  for (let i = 0; i < braces; i++) {
    const x = -hw + 0.14 + ((hw * 2 - 0.28) * i) / (braces - 1);
    const foot: V3 = [0, y - 0.17 - depth * 1.5, -depth];
    const tip: V3 = [0, y - 0.17, -0.02];
    const at = (q: V3, dx: number, dy: number): V3 => [x + dx, q[1] + dy, q[2]];
    const t = 0.17;
    for (const s of [-0.07, 0.07]) {
      const side: V3[] = [at(foot, s, -t), at(tip, s, -t), at(tip, s, 0), at(foot, s, t)];
      w.poly(s > 0 ? side.reverse() : side, p, 0.8);
    }
    w.quad(at(foot, -0.07, -t), at(foot, 0.07, -t), at(tip, 0.07, -t), at(tip, -0.07, -t), p, 0.7);
  }
}

// --- roofs -----------------------------------------------------------------------------------------

export interface RoofShape {
  /** Half length to the gable walls, half span to the eaves walls (m). */
  readonly half: number;
  readonly span: number;
  /** Height of the wall plate and of the ridge above it. */
  readonly y: number;
  readonly rise: number;
  readonly eave: number;
  /** Overhang over the gable walls at −x and +x (0 = flush with a neighbour). */
  readonly verge: readonly [number, number];
  /** Hipped share of the rise at −x and +x (0 = gable, 1 = full hip). */
  readonly hip: readonly [number, number];
  /** Sag of the ridge between the gables (m). */
  readonly sag: number;
  readonly look: RoofLook;
  /** Bargeboards and fascia. */
  readonly board: number;
  /** Straight slopes (towers, sheds) instead of flared eaves. */
  readonly plain?: boolean;
}

const BELL = 0.78;
const BELL_SLOPE = 0.62;

/** Height of the roof surface at the distance `c` from the ridge line. */
export function roofLine(shape: RoofShape, c: number): number {
  const k = shape.rise / shape.span;
  const bell = shape.span * BELL;
  if (shape.plain || c <= bell) return shape.y + shape.rise - k * c;
  return shape.y + shape.rise - k * bell - (c - bell) * k * BELL_SLOPE;
}

/** Height to which the eaves walls must reach. */
export const plateOf = (shape: RoofShape): number => roofLine(shape, shape.span) - 0.08;

const hipStart = (shape: RoofShape, end: 0 | 1): number =>
  shape.hip[end] >= 1 ? shape.span + shape.eave : shape.hip[end] * shape.span;

/** x of the roof's edge at the end `end` (0 = −x) at the distance `c` from the ridge. */
function edgeOf(shape: RoofShape, end: 0 | 1, c: number): number {
  const start = hipStart(shape, end);
  const inset = start > 0 && c < start ? (start - c) * 0.72 : 0;
  return (end === 0 ? -1 : 1) * (shape.half + shape.verge[end] - inset);
}

/** The tiled roof with flared eaves, sagging ridge, hips, boards and ridge tiles. */
export function gableRoof(w: KitWriter, shape: RoofShape, far = false): void {
  const { span, eave, look } = shape;
  const tiles = paint(look.layer, look.tint);
  const board = paint('beam', shape.board);
  const segments = far ? 1 : Math.max(2, Math.min(4, Math.round(shape.half / 1.6)));
  const eaves = span + eave;
  const rows = [
    eaves,
    ...(shape.plain || far ? [] : [span * BELL]),
    ...([0, 1] as const).map((end) => hipStart(shape, end)).filter((c) => c > 0 && c < eaves),
    0,
  ]
    .sort((a, b) => b - a)
    .filter((c, i, list) => i === 0 || (list[i - 1] as number) - c > 0.05);
  const repeat = look.layer === 'tiles' ? 1 / 1.7 : 1 / 1.5;
  const sagAt = (q: number, c: number) => shape.sag * 4 * q * (1 - q) * (1 - (0.7 * c) / eaves);
  // Distance down the slope from the ridge: the tile courses run on over the flare.
  const down = rows.map(() => 0);
  for (let i = rows.length - 2; i >= 0; i--) {
    const [c0, c1] = [rows[i] as number, rows[i + 1] as number];
    down[i] =
      (down[i + 1] as number) + Math.hypot(c0 - c1, roofLine(shape, c0) - roofLine(shape, c1));
  }
  const point = (q: number, c: number, side: number): V3 => {
    const a = edgeOf(shape, 0, c);
    const b = edgeOf(shape, 1, c);
    return [a + (b - a) * q, roofLine(shape, c) - sagAt(q, c), side * c];
  };
  for (const side of [1, -1]) {
    for (let r = 0; r + 1 < rows.length; r++) {
      const [c0, c1] = [rows[r] as number, rows[r + 1] as number];
      const v0 = -(down[r] as number) * repeat;
      const v1 = -(down[r + 1] as number) * repeat;
      for (let i = 0; i < segments; i++) {
        const [qa, qb] = side > 0 ? [i, i + 1] : [segments - i, segments - i - 1];
        const a = point(qa / segments, c0, side);
        const b = point(qb / segments, c0, side);
        const c = point(qb / segments, c1, side);
        const d = point(qa / segments, c1, side);
        const u = (p: V3) => p[0] * side * repeat;
        w.quad(a, b, c, d, tiles, r === 0 ? [0.9, 0.9, 1, 1] : 1, [
          [u(a), v0],
          [u(b), v0],
          [u(c), v1],
          [u(d), v1],
        ]);
      }
    }
    // Fascia and soffit.
    const y = roofLine(shape, eaves);
    const [x0, x1] = [edgeOf(shape, 0, eaves), edgeOf(shape, 1, eaves)];
    const z = side * eaves;
    const [l, r] = side > 0 ? [x0, x1] : [x1, x0];
    w.quad([l, y - 0.15, z], [r, y - 0.15, z], [r, y, z], [l, y, z], board, 0.8);
    const inner = side * (span - 0.1);
    w.quad(
      [l, y - 0.15, inner],
      [r, y - 0.15, inner],
      [r, y - 0.15, z],
      [l, y - 0.15, z],
      paint('planks', WOOD_DARK),
      0.45,
    );
  }
  for (const end of [0, 1] as const) {
    const out = end === 0 ? -1 : 1;
    const start = hipStart(shape, end);
    // Hip slope, from the outside: left foot, right foot, up.
    for (let r = 0; r + 1 < rows.length; r++) {
      const [c0, c1] = [rows[r] as number, rows[r + 1] as number];
      if (start <= 0 || c0 > start + 1e-6) continue;
      const at = (c: number, s: number): V3 => [
        edgeOf(shape, end, c),
        roofLine(shape, c),
        s * out * c,
      ];
      const points =
        c1 > 0 ? [at(c0, 1), at(c0, -1), at(c1, -1), at(c1, 1)] : [at(c0, 1), at(c0, -1), at(0, 1)];
      w.poly(points, tiles);
    }
    const verge = shape.verge[end];
    if (verge < 0.05) continue;
    const x = out * (shape.half + verge);
    const wall = out * shape.half;
    if (start > 0) {
      const [y, c] = [roofLine(shape, start), start];
      w.quad(
        [x, y - 0.14, out * c],
        [x, y - 0.14, -out * c],
        [x, y, -out * c],
        [x, y, out * c],
        board,
        0.85,
      );
      // Closed from below: the hip overhangs the wall as well.
      const under: V3[] = [
        [wall, y - 0.14, -c],
        [x, y - 0.14, -c],
        [x, y - 0.14, c],
        [wall, y - 0.14, c],
      ];
      w.poly(out > 0 ? under : under.reverse(), paint('planks', WOOD), 0.5);
      if (start >= eaves) continue;
    }
    const line = rows.filter((c) => c >= start - 1e-6);
    for (const side of [1, -1]) {
      for (let r = 0; r + 1 < line.length; r++) {
        const [c0, c1] = [line[r] as number, line[r + 1] as number];
        const [y0, y1] = [roofLine(shape, c0) + 0.03, roofLine(shape, c1) + 0.03];
        const [z0, z1] = [side * c0, side * c1];
        // Bargeboard: seen from the end the lower corner is left for one side, right for the other.
        const length = Math.hypot(c0 - c1, y1 - y0) / 1.8;
        const uv: V2[] = [
          [0, 0.1],
          [length, 0.1],
          [length, 0.35],
          [0, 0.35],
        ];
        const lower: V3 = [x, y0 - 0.24, z0];
        const upper: V3 = [x, y1 - 0.24, z1];
        const upperTop: V3 = [x, y1, z1];
        const lowerTop: V3 = [x, y0, z0];
        if (side === out) w.quad(lower, upper, upperTop, lowerTop, board, 1, uv);
        else w.quad(upper, lower, lowerTop, upperTop, board, 1, uv);
        // Soffit of the verge, also from afar and on `low`: it ties the trim to the wall.
        const s0: V3 = [wall, y0 - 0.14, z0];
        const s1: V3 = [wall, y1 - 0.14, z1];
        const e0: V3 = [x, y0 - 0.14, z0];
        const e1: V3 = [x, y1 - 0.14, z1];
        if (side === out) w.quad(s0, s1, e1, e0, paint('planks', WOOD), 0.5);
        else w.quad(s1, s0, e0, e1, paint('planks', WOOD), 0.5);
      }
    }
  }
  if (far) return;
  // Ridge tiles, a little lighter than the slopes.
  const ridge = paint(look.layer, shade(look.tint, 1.14));
  for (let i = 0; i < segments; i++) {
    const a = point(i / segments, 0, 1);
    const b = point((i + 1) / segments, 0, 1);
    const drop = (0.2 * shape.rise) / span;
    w.quad(
      [a[0], a[1] - drop + 0.06, 0.2],
      [b[0], b[1] - drop + 0.06, 0.2],
      [b[0], b[1] + 0.09, 0],
      [a[0], a[1] + 0.09, 0],
      ridge,
    );
    w.quad(
      [b[0], b[1] - drop + 0.06, -0.2],
      [a[0], a[1] - drop + 0.06, -0.2],
      [a[0], a[1] + 0.09, 0],
      [b[0], b[1] + 0.09, 0],
      ridge,
    );
  }
}

/** The gable wall above the wall plate at one end (frame of the roof). */
export function gableWall(w: KitWriter, shape: RoofShape, end: 0 | 1, p: Paint, far = false): void {
  const out = end === 0 ? -1 : 1;
  const x = out * shape.half;
  const start = Math.min(hipStart(shape, end), shape.span);
  if (start >= shape.span) return;
  const cs = [shape.span, ...(shape.plain || far ? [] : [shape.span * BELL]), start].filter(
    (c, i, list) => i === 0 || (list[i - 1] as number) - c > 0.02,
  );
  const right = cs.map((c): V3 => [x, roofLine(shape, c), -out * c]);
  const left = [...cs].reverse().map((c): V3 => [x, roofLine(shape, c), out * c]);
  const ring: V3[] = [
    [x, shape.y, -out * shape.span],
    ...right,
    ...(start > 0 ? left : left.slice(1)),
    [x, shape.y, out * shape.span],
  ];
  const foot: V3 = [x, shape.y, 0];
  for (let i = 0; i + 1 < ring.length; i++) {
    w.poly([foot, ring[i] as V3, ring[i + 1] as V3], p, [1, 0.8, 0.8]);
  }
}

/** Stepped brick gable standing proud of the roof (frame of the wall below: x along, z out). */
export function steppedGable(w: KitWriter, shape: RoofShape, p: Paint, far = false): void {
  const steps = Math.max(3, Math.round(shape.span / 0.95));
  const thick = 0.34;
  const cap = paint('plaster', TRIM_STONE);
  const halfOf = (i: number): number =>
    shape.span * (1 - i / steps) * (i === steps - 1 ? 0.8 : 1) + (i === 0 ? 0.06 : 0);
  for (let i = 0; i < steps; i++) {
    const half = halfOf(i);
    const y0 = i === 0 ? shape.y : roofLine(shape, shape.span * (1 - (i - 1) / steps)) + 0.42;
    const y1 = roofLine(shape, shape.span * (1 - i / steps)) + 0.42 + (i === steps - 1 ? 0.5 : 0);
    w.box(-half, half, y0, y1, -thick, 0.04, p, 'fkrl');
    // Coping only where the step is open to the rain, never across the windows.
    if (i === steps - 1) {
      w.box(-half - 0.06, half + 0.06, y1, y1 + 0.1, -thick - 0.05, 0.1, cap, far ? 'tf' : 'tfkrl');
      continue;
    }
    const next = halfOf(i + 1);
    w.box(next, half + 0.06, y1, y1 + 0.1, -thick - 0.05, 0.1, cap, far ? 'tf' : 'tfkr');
    w.box(-half - 0.06, -next, y1, y1 + 0.1, -thick - 0.05, 0.1, cap, far ? 'tf' : 'tfkl');
  }
}

/** A gabled dormer on the slope facing +z, centred at `x` (frame of the roof). */
export function dormer(
  w: KitWriter,
  shape: RoofShape,
  x: number,
  look: WindowLook,
  wall: Paint,
  far = false,
): void {
  const c0 = shape.span * 0.66;
  const hw = 0.72;
  const base = roofLine(shape, c0);
  const top = Math.min(base + 1.2, shape.y + shape.rise - 0.75);
  if (top - base < 0.75) return;
  const back = (y: number) => Math.max(((shape.y + shape.rise - y) / shape.rise) * shape.span, 0);
  const ct = back(top);
  w.panel(x - hw, x + hw, base - 0.1, top, c0, wall, 0.95, 0.75);
  const cheek = paint(shape.look.layer, shade(shape.look.tint, 0.85));
  w.poly(
    [
      [x + hw, base, c0],
      [x + hw, top, ct],
      [x + hw, top, c0],
    ],
    cheek,
    0.85,
  );
  w.poly(
    [
      [x - hw, base, c0],
      [x - hw, top, c0],
      [x - hw, top, ct],
    ],
    cheek,
    0.85,
  );
  const ridge = Math.min(top + 0.62, shape.y + shape.rise - 0.08);
  const cr = back(ridge);
  const eave = top - 0.1;
  const ce = back(eave);
  const o = hw + 0.18;
  const f = c0 + 0.24;
  const tiles = paint(shape.look.layer, shape.look.tint);
  w.quad([x + o, eave, f], [x + o, eave, ce], [x, ridge, cr], [x, ridge, f], tiles);
  w.quad([x - o, eave, ce], [x - o, eave, f], [x, ridge, f], [x, ridge, cr], tiles);
  w.poly(
    [
      [x - hw, top, c0],
      [x + hw, top, c0],
      [x, ridge - 0.1, c0],
    ],
    wall,
    0.75,
  );
  w.at(0, 0, c0, 0, () => windowPart(w, x, base + 0.16, 0.86, top - base - 0.34, look, far));
  if (far) return;
  const board = paint('beam', shape.board);
  w.quad(
    [x - o, eave - 0.12, f + 0.01],
    [x, ridge - 0.12, f + 0.01],
    [x, ridge + 0.04, f + 0.01],
    [x - o, eave + 0.04, f + 0.01],
    board,
  );
  w.quad(
    [x, ridge - 0.12, f + 0.01],
    [x + o, eave - 0.12, f + 0.01],
    [x + o, eave + 0.04, f + 0.01],
    [x, ridge + 0.04, f + 0.01],
    board,
  );
}

/** Brick stack with a cap and pots; the frame is the roof's, `y` = where it leaves the roof. */
export function chimney(
  w: KitWriter,
  x: number,
  z: number,
  y: number,
  top: number,
  hash: Hash,
  far = false,
): void {
  const p = paint(
    'brick',
    BRICK_TINTS[Math.floor(hash(31) * BRICK_TINTS.length)] ?? BRICK_TINTS[0],
  );
  const hw = 0.34 + 0.12 * hash(32);
  const hd = 0.3;
  w.box(x - hw, x + hw, y - 0.5, top, z - hd, z + hd, p, far ? 'rlfkt' : 'rlfk');
  if (far) return;
  w.box(
    x - hw - 0.08,
    x + hw + 0.08,
    top,
    top + 0.16,
    z - hd - 0.08,
    z + hd + 0.08,
    paint('plaster', shade(TRIM_STONE, 0.8)),
    'rltbfk',
  );
  const pots = hash(33) < 0.5 ? 2 : 1;
  for (let i = 0; i < pots; i++) {
    const px = x + (pots === 1 ? 0 : (i - 0.5) * hw);
    const h = 0.34 + 0.14 * hash(34 + i);
    w.box(
      px - 0.1,
      px + 0.1,
      top + 0.16,
      top + 0.16 + h,
      z - 0.1,
      z + 0.1,
      paint('plaster', 0xa97a66),
      'rltfk',
    );
  }
}

// --- things on walls -------------------------------------------------------------------------------

/** Bay window hanging on an upper storey (frame of the wall). */
export function oriel(
  w: KitWriter,
  x: number,
  y0: number,
  y1: number,
  wall: Paint,
  beam: number,
  roof: RoofLook,
  look: WindowLook,
  far = false,
): void {
  const hw = 0.95;
  const d = 0.62;
  const fw = 0.68;
  const post = paint('beam', beam);
  const ring: V2[] = [
    [-hw, 0],
    [-fw, d],
    [fw, d],
    [hw, 0],
  ];
  for (let i = 0; i < 3; i++) {
    const [ax, az] = ring[i] as V2;
    const [bx, bz] = ring[i + 1] as V2;
    const length = Math.hypot(bx - ax, bz - az);
    const yaw = Math.atan2(-(bz - az), bx - ax);
    w.at(x + (ax + bx) / 2, 0, (az + bz) / 2, yaw, () => {
      const h = length / 2;
      w.panel(-h, h, y0, y1, 0, wall, 0.95, 0.75);
      const width = i === 1 ? 0.98 : 0.42;
      if (far) {
        w.decal(-width / 2, width / 2, y0 + 0.75, y1 - 0.35, 0.03, paneOf(look));
        return;
      }
      windowPart(w, 0, y0 + 0.78, width, y1 - y0 - 1.15, look);
      w.strut(-h, y0 + 0.08, h, y0 + 0.08, 0.18, 0, 0.05, post, true);
      w.strut(-h, y1 - 0.08, h, y1 - 0.08, 0.16, 0, 0.05, post);
      w.strut(-h + 0.05, y0, -h + 0.05, y1, 0.12, 0, 0.04, post);
      w.strut(h - 0.05, y0, h - 0.05, y1, 0.12, 0, 0.04, post);
    });
    // Corbel below, little roof above.
    w.poly(
      [
        [x + ax * 0.55, y0 - 0.65, 0],
        [x + bx * 0.55, y0 - 0.65, 0],
        [x + bx, y0, bz],
        [x + ax, y0, az],
      ],
      paint('plaster', shade(TRIM_STONE, 0.8)),
      [0.5, 0.5, 0.7, 0.7],
    );
    const o = 1.16;
    w.poly(
      [
        [x + ax * o, y1, az * o],
        [x + bx * o, y1, bz * o],
        [x + bx * 0.3, y1 + 0.85, 0],
        [x + ax * 0.3, y1 + 0.85, 0],
      ],
      paint(roof.layer, roof.tint),
    );
  }
}

/** Striped cloth awning over a shop front. */
export function awning(
  w: KitWriter,
  x: number,
  y: number,
  width: number,
  cloth: number,
  far = false,
): void {
  const hw = width / 2;
  const p = paint('plaster', cloth, 'cloth', Math.round(width / 0.32) / 100);
  const a: V3 = [x - hw, y - 0.55, 1.15];
  const b: V3 = [x + hw, y - 0.55, 1.15];
  const c: V3 = [x + hw, y, 0.03];
  const d: V3 = [x - hw, y, 0.03];
  const uv: V2[] = [
    [0, 0.2],
    [1, 0.2],
    [1, 1],
    [0, 1],
  ];
  w.quad(a, b, c, d, p, 1, uv);
  w.quad([a[0], a[1] - 0.22, a[2]], [b[0], b[1] - 0.22, b[2]], b, a, p, 0.95, [
    [0, 0],
    [1, 0],
    [1, 0.2],
    [0, 0.2],
  ]);
  if (far) return;
  w.quad(b, a, d, c, p, 0.45, [
    [1, 0.2],
    [0, 0.2],
    [0, 1],
    [1, 1],
  ]);
  w.quad([b[0], b[1] - 0.22, b[2]], [a[0], a[1] - 0.22, a[2]], a, b, p, 0.5, [
    [1, 0],
    [0, 0],
    [0, 0.2],
    [1, 0.2],
  ]);
  for (const s of [-1, 1]) {
    const px = x + s * (hw - 0.05);
    w.box(px - 0.03, px + 0.03, y - 0.62, y - 0.56, 0, 1.15, paint('plaster', IRON), 'rltb');
  }
}

/**
 * Guild sign on a bracket, swinging (moving writer): board with a gilded emblem. Both writers must be in
 * the frame of the wall.
 */
export function guildSign(
  w: KitWriter,
  moving: KitWriter,
  x: number,
  y: number,
  board: number,
  hash: Hash,
): void {
  const iron = paint('plaster', IRON);
  w.box(x - 0.025, x + 0.025, y, y + 0.05, 0, 1.0, iron, 'rltbf');
  const pivot: V3 = [x, y, 0.58];
  moving.animate(
    {
      kind: 'swing',
      amount: 0.09,
      speed: 1.4 + hash(41),
      phase: hash(42) * 6,
      pivot,
      axis: [0, 0, 1],
    },
    () => {
      const emblem = guildEmblemOf(hash(43));
      moving.box(
        x - 0.035,
        x + 0.035,
        y - 0.8,
        y - 0.1,
        0.26,
        0.9,
        paint('planks', board),
        'rltbfk',
      );
      // Two straps carry the board; without them it floated under the bracket.
      for (const z of [0.36, 0.8])
        moving.box(x - 0.015, x + 0.015, y - 0.12, y + 0.02, z - 0.02, z + 0.02, iron, 'rlfk');
      // The craft on both sides, in a gilded frame.
      const rim = paint('plaster', shade(GOLD, 0.8), 'metal');
      for (const s of [-1, 1]) {
        moving.at(x + s * 0.036, y - 0.45, 0.58, (s * Math.PI) / 2, () => {
          moving.panel(-0.31, 0.31, 0.3, 0.335, 0.002, rim);
          moving.panel(-0.31, 0.31, -0.335, -0.3, 0.002, rim);
          moving.panel(-0.31, -0.28, -0.3, 0.3, 0.002, rim);
          moving.panel(0.28, 0.31, -0.3, 0.3, 0.002, rim);
          drawGuildEmblem(moving, emblem);
        });
      }
    },
  );
}

export function circlePoints(radius: number, count: number, z = 0): V3[] {
  return Array.from({ length: count }, (_, i): V3 => {
    const a = (i / count) * Math.PI * 2;
    return [Math.cos(a) * radius, Math.sin(a) * radius, z];
  });
}

/** Wooden gallery along a wall: floor on brackets, posts and a railing. */
export function gallery(
  w: KitWriter,
  x0: number,
  x1: number,
  y: number,
  depth: number,
  height: number,
  tint: number,
  far = false,
  spans = Math.max(1, Math.round((x1 - x0) / 2.1)),
): void {
  const p = paint('beam', tint);
  const floor = paint('planks', WOOD);
  w.box(x0, x1, y - 0.16, y, 0, depth, floor, 'rltbf', 0.9);
  w.box(x0, x1, y + 0.92, y + 1.02, depth - 0.1, depth, p, far ? 'f' : 'ftbk');
  const posts = spans + 1;
  for (let i = 0; i < posts; i++) {
    const x = x0 + 0.08 + ((x1 - x0 - 0.16) * i) / (posts - 1);
    w.box(x - 0.08, x + 0.08, y, y + height, depth - 0.16, depth, p, far ? 'f' : 'rlfk');
    if (!far) w.strut(x, y - 0.75, x, y - 0.16, 0.14, 0, depth * 0.55, p, true, 0.7);
  }
  if (far) return;
  const bars = Math.round((x1 - x0) / 0.36);
  for (let i = 1; i < bars; i++) {
    const x = x0 + ((x1 - x0) * i) / bars;
    w.box(x - 0.03, x + 0.03, y, y + 0.92, depth - 0.08, depth - 0.03, p, 'fk');
  }
}

/** Cloth banner on a wall, waving (moving writer). The emblem is an anchor unless somebody has his own. */
export function wallBanner(
  moving: KitWriter,
  x: number,
  y: number,
  width: number,
  length: number,
  cloth: number,
  phase: number,
  sign: DrawSign = anchor,
): void {
  const p = paint('plaster', cloth, 'cloth', 0);
  const top = y;
  const amount = (q: V3) => 0.16 * Math.max(0, Math.min(1, (top - q[1]) / length)) ** 1.4;
  moving.animate(
    { kind: 'wave', amount, speed: 1.9, phase, pivot: [x, top, 0], axis: [0, 0, 1] },
    () => {
      const rows = 4;
      const hw = width / 2;
      for (let i = 0; i < rows; i++) {
        const y0 = top - (length * (i + 1)) / rows;
        const y1 = top - (length * i) / rows;
        if (i === rows - 1) {
          // Swallow tail.
          moving.poly(
            [
              [x - hw, y0, 0.14],
              [x, y0 + 0.35, 0.14],
              [x, y1, 0.14],
              [x - hw, y1, 0.14],
            ],
            p,
          );
          moving.poly(
            [
              [x, y0 + 0.35, 0.14],
              [x + hw, y0, 0.14],
              [x + hw, y1, 0.14],
              [x, y1, 0.14],
            ],
            p,
          );
        } else {
          moving.panel(x - hw, x + hw, y0, y1, 0.14, p);
        }
      }
      sign(moving, x, top - length * 0.42, 0.17, width * 0.62, paint('plaster', GOLD));
    },
  );
  moving.box(
    x - width / 2 - 0.12,
    x + width / 2 + 0.12,
    top - 0.03,
    top + 0.05,
    0.02,
    0.18,
    paint('beam', WOOD_DARK),
    'rltbf',
  );
}

/** The golden anchor of Kotvín, flat in the plane z, `size` m high. */
export function anchor(
  w: KitWriter,
  x: number,
  y: number,
  z: number,
  size: number,
  p: Paint,
): void {
  w.detail(() => {
    const s = size / 2;
    const t = size * 0.075;
    w.panel(x - t, x + t, y - s * 0.82, y + s * 0.62, z, p);
    w.panel(x - s * 0.42, x + s * 0.42, y + s * 0.3, y + s * 0.46, z, p);
    w.poly(
      circlePoints(size * 0.11, 6, z).map((q): V3 => [q[0] + x, q[1] + y + s * 0.78, z]),
      p,
    );
    const arc = 6;
    for (let i = 0; i < arc; i++) {
      const a = Math.PI * (1.12 + (0.76 * i) / arc);
      const b = Math.PI * (1.12 + (0.76 * (i + 1)) / arc);
      const r = s * 0.74;
      const q = s * 0.55;
      const cy = y - s * 0.12;
      w.poly(
        [
          [x + Math.cos(a) * r, cy + Math.sin(a) * r * 1.12, z],
          [x + Math.cos(b) * r, cy + Math.sin(b) * r * 1.12, z],
          [x + Math.cos(b) * q, cy + Math.sin(b) * q, z],
          [x + Math.cos(a) * q, cy + Math.sin(a) * q, z],
        ],
        p,
      );
    }
  });
}

/** Flag on a pole, streaming (moving writer); the frame's x axis is downwind. */
export function flag(
  moving: KitWriter,
  x: number,
  y: number,
  z: number,
  height: number,
  cloth: number,
  phase: number,
): void {
  // The pole belongs to the mesh of the cloth: one level of detail, so no flag ever floats.
  moving.at(x, y, z, 0, () => {
    moving.revolve(
      [
        [0.075, 0],
        [0.05, height],
      ],
      6,
      paint('beam', WOOD_GREY, 'pole'),
    );
    moving.revolve(
      [
        [0.12, height],
        [0, height + 0.2],
      ],
      6,
      paint('plaster', GOLD, 'metal'),
    );
  });
  const length = Math.min(2.4, height * 0.6);
  const top = y + height - 0.1;
  const p = paint('plaster', cloth, 'cloth', 0);
  moving.animate(
    {
      kind: 'wave',
      amount: (q) => 0.42 * Math.max(0, (q[0] - x) / length),
      speed: 3.1,
      phase,
      pivot: [x, top, z],
      axis: [0, 0, 1],
    },
    () => {
      const columns = 5;
      for (let i = 0; i < columns; i++) {
        const x0 = x + 0.05 + (length * i) / columns;
        const x1 = x + 0.05 + (length * (i + 1)) / columns;
        const drop = (q: number) => 0.12 * ((q - x) / length) ** 2;
        const h0 = 1.05 - 0.35 * ((x0 - x) / length);
        const h1 = 1.05 - 0.35 * ((x1 - x) / length);
        const [a, b, c, d]: [V3, V3, V3, V3] = [
          [x0, top - h0 - drop(x0), z],
          [x1, top - h1 - drop(x1), z],
          [x1, top - drop(x1), z],
          [x0, top - drop(x0), z],
        ];
        moving.quad(a, b, c, d, p);
        moving.quad(b, a, d, c, p, 0.85);
      }
    },
  );
}

/** Pointed metal finial with a ball. */
export function finial(
  w: KitWriter,
  x: number,
  y: number,
  z: number,
  height: number,
  tint = GOLD,
): void {
  w.at(x, y, z, 0, () =>
    w.revolve(
      [
        [0.05, 0],
        [0.05, height * 0.35],
        [0.16, height * 0.45],
        [0.05, height * 0.58],
        [0, height],
      ],
      5,
      paint('plaster', tint, 'metal'),
    ),
  );
}
