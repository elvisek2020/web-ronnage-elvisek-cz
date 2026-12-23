/**
 * M6.3 town kit (docs/milestones/M6.3.md §6.1, ADR 0053): the houses of Kotvín. `buildTownBuilding`
 * draws any kit prop; this file holds the houses (four styles, one to three storeys, jetties, six
 * roof forms, dormers, bay windows, shop fronts…), `special-buildings.ts` the named buildings and
 * `fortification.ts` walls, gates, quay and bridge. Every choice hashes the position of the prop.
 */
import type { TownBuildingPlan, Side } from './town-plan';
import { SIDES } from './town-plan';
import type { KitWriter, Paint, V2 } from './kit-writer';
import {
  archBand,
  archFill,
  archPoints,
  awning,
  bays,
  chimney,
  doorPart,
  dormer,
  flag,
  gableRoof,
  gableWall,
  gallery,
  guildSign,
  jetty,
  limewash,
  onSide,
  oriel,
  paint,
  plateOf,
  quoins,
  roofLine,
  shade,
  steppedGable,
  stringCourse,
  timberStorey,
  windowPart,
  type GroundLine,
  type KitContext,
  type Opening,
  type RoofShape,
  type WindowLook,
} from './kit-parts';
import { buildFortification, isFortification } from './fortification';
import { cutRoom, plinthTop } from './cutaway';
import { ivy, type IvyPatch } from './ivy';
import { wallLantern } from './lantern';
import { buildSpecial, isSpecial } from './special-buildings';
import {
  BEAM_TINTS,
  CLOTH_TINTS,
  COPPER,
  FLAG_BLUE,
  FLOWER_TINTS,
  IRON,
  STONE_TINTS,
  TRIM_STONE,
  WHITEWASH,
  WOOD_DARK,
} from './town-palette';

export function buildTownBuilding(context: KitContext, ground: GroundLine): void {
  const { plan, w, moving } = context;
  const { prop, hash } = plan;
  const straight = isFortification(prop.model) || isSpecial(prop.model);
  const frame = {
    id: plan.id,
    x: prop.x,
    y: ground.y,
    z: prop.z,
    // Nothing in an old town is quite square: ±0.7° and a lean of up to 12 cm at the eaves.
    rot: prop.rot + (straight ? 0 : (hash(1) - 0.5) * 0.024),
    leanX: straight ? 0 : (hash(2) - 0.5) * 0.034,
    leanZ: straight ? 0 : (hash(3) - 0.35) * 0.024,
    slope: ground.slope ?? 0,
  };
  w.begin(frame);
  moving?.begin(frame);
  if (isFortification(prop.model)) buildFortification(context);
  else if (isSpecial(prop.model)) buildSpecial(context);
  else buildHouse(context);
}

// --- houses ----------------------------------------------------------------------------------------

const GROUND_STOREY_M = 2.75;
const UPPER_STOREY_M = 2.4;
const PLINTH_M = 0.42;
/** Every timbered storey leans this far over the street (m). */
const JETTY_M = 0.44;

type StoreyStyle = 'timber' | 'plaster' | 'stone' | 'brick';

/** Shares of a house that decide its silhouette; exported for tests. */
export interface HouseShape {
  readonly width: number;
  readonly depth: number;
  readonly storeys: number;
  /** Top of every storey. */
  readonly tops: readonly number[];
  /** Outward step of the front at every storey (m). */
  readonly out: readonly number[];
  readonly styles: readonly StoreyStyle[];
  /** Gable towards the street. */
  readonly gableFront: boolean;
  readonly stepped: boolean;
  readonly roof: RoofShape;
  /** Centre of the roof along local z (jetties push it forward). */
  readonly roofZ: number;
}

/** Share of a side covered by neighbours at least `height` high (0–1). */
function attached(plan: TownBuildingPlan, side: Side, half: number, height: number): number {
  let hits = 0;
  for (let i = 0; i < 6; i++) {
    if (plan.coveredTo(side, -half + ((i + 0.5) / 6) * 2 * half) >= height) hits++;
  }
  return hits / 6;
}

export function houseShape(plan: TownBuildingPlan): HouseShape {
  const { prop, hash } = plan;
  // Party walls of attached houses must not coincide.
  const width = plan.width - 0.05 - 0.09 * hash(4);
  const depth = plan.depth - 0.05 - 0.2 * hash(5);
  const storeys = Math.min(Math.max(prop.storeys ?? 2, 1), 3);
  const style = prop.style ?? 'plaster';
  const styles: StoreyStyle[] = [];
  for (let s = 0; s < storeys; s++) {
    if (style === 'timber')
      styles.push(s === 0 && storeys > 1 && hash(6) < 0.35 ? 'stone' : 'timber');
    else if (style === 'stone_base')
      styles.push(s === 0 ? 'stone' : hash(6) < 0.72 ? 'timber' : 'plaster');
    else if (style === 'brick')
      styles.push(s === storeys - 1 && storeys > 1 && hash(6) < 0.25 ? 'timber' : 'brick');
    else styles.push('plaster');
  }
  const ground = GROUND_STOREY_M + 0.3 * hash(7);
  const tops: number[] = [];
  const out: number[] = [];
  let push = 0;
  for (let s = 0; s < storeys; s++) {
    tops.push((tops[s - 1] ?? 0) + (s === 0 ? ground : UPPER_STOREY_M + 0.14 * hash(8)));
    if (s > 0 && styles[s] === 'timber' && (style === 'timber' || s === 1)) push += JETTY_M;
    out.push(push);
  }
  const wall = tops[storeys - 1] as number;
  const deep = depth + push;
  const attachedSides = [1, 3].filter(
    (s) => attached(plan, s as Side, depth / 2, wall) > 0.5,
  ).length;
  const gableFront =
    width < deep * 1.3 && (deep > width * 1.45 || hash(9) < (attachedSides === 2 ? 0.55 : 0.48));
  const span = (gableFront ? width : deep) / 2;
  const half = (gableFront ? deep : width) / 2;
  // Steep northern roofs: 38–58°, but never taller than a third above the planned ridge. No two
  // ridges of a row lie at the same height.
  const steep = Math.tan(((38 + 20 * hash(10)) * Math.PI) / 180) * span;
  const rise = Math.max(Math.min(steep, plan.height * (1.16 + 0.18 * hash(26)) - wall), span * 0.6);
  const stepped =
    gableFront && style === 'brick' && styles[storeys - 1] === 'brick' && hash(16) < 0.75;
  const free = (side: Side) =>
    attached(plan, side, (side % 2 === 0 ? width : depth) / 2, wall - 0.5) < 0.34;
  // Ends of the ridge: front/back for a gable to the street, left/right otherwise.
  const ends: [Side, Side] = gableFront ? [0, 2] : [3, 1];
  const hipRoll = hash(17);
  const hip = ends.map((side) =>
    stepped || !free(side)
      ? 0
      : hipRoll < 0.3
        ? 0.3 + 0.16 * hash(18)
        : hipRoll > 0.93 && !gableFront
          ? 1
          : 0,
  ) as [number, number];
  const verge = ends.map((side) => (stepped && side === 0 ? 0 : free(side) ? 0.42 : 0)) as [
    number,
    number,
  ];
  return {
    width,
    depth,
    storeys,
    tops,
    out,
    styles,
    gableFront,
    stepped,
    roof: {
      half,
      span,
      y: wall,
      rise,
      eave: 0.42,
      verge,
      hip,
      sag: 0.06 + 0.16 * hash(19) * Math.min(1, half / 5),
      look: plan.roof,
      board: plan.prop.style === 'plaster' ? shade(plan.paint, 0.8) : plan.beam,
    },
    roofZ: push / 2,
  };
}

function wallPaint(plan: TownBuildingPlan, style: StoreyStyle): Paint {
  switch (style) {
    case 'stone':
      return paint(
        'stone',
        STONE_TINTS[Math.floor(plan.hash(20) * STONE_TINTS.length)] ?? STONE_TINTS[0],
      );
    case 'brick':
      return paint('brick', plan.wall);
    default:
      return limewash(plan.wall);
  }
}

function buildHouse(context: KitContext): void {
  const { plan, w, moving, far } = context;
  const { hash, role } = plan;
  const shape = houseShape(plan);
  const { width, depth, storeys, tops, out, styles, roof, gableFront } = shape;
  const hw = width / 2;
  const hd = depth / 2;
  const look = (salt: number, extra: Partial<WindowLook> = {}): WindowLook => ({
    frame: styles[storeys - 1] === 'timber' && hash(25) < 0.5 ? 0xb39c7c : WHITEWASH,
    // The harbour side lights its lamps first and leaves few windows dark (`town-material.ts`).
    light: hash(salt) * (plan.early ? 0.62 : 1),
    lattice: hash(21) < 0.4,
    ...extra,
  });
  const shutters = hash(22) < 0.62 ? plan.paint : undefined;

  // Plinth down into the ground.
  const bottom = -context.foundation - 0.25;
  const rubble = paint('rubble', 0x8f897d);
  w.box(-hw - 0.07, hw + 0.07, bottom, PLINTH_M, -hd - 0.07, hd + 0.07, rubble, 'rlfk', 0.85);
  plinthTop(w, hw + 0.07, -hd - 0.07, hd + 0.07, PLINTH_M, rubble, 0.85);
  cutRoom(w, hw, -hd, hd, wallPaint(plan, styles[0] as StoreyStyle).tint);

  for (let s = 0; s < storeys; s++) {
    const y0 = s === 0 ? 0 : (tops[s - 1] as number);
    const last = s === storeys - 1;
    const y1 = tops[s] as number;
    const style = styles[s] as StoreyStyle;
    const body = wallPaint(plan, style);
    const step = out[s] as number;
    const deep = depth + step;
    // Eaves walls reach up to the roof surface.
    const plate = last ? plateOf(roof) : y1;
    w.at(0, 0, step / 2, 0, () => {
      for (const side of SIDES) {
        const half = side % 2 === 0 ? hw : deep / 2;
        const eaves = gableFront ? side % 2 === 1 : side % 2 === 0;
        const top = eaves ? plate : y1;
        onSide(w, side, width, deep, () => {
          w.panel(
            -half,
            half,
            y0,
            top,
            0,
            body,
            s === 0 ? 0.95 : 1,
            // Shade under eaves and jetties only: a darker top of every storey drew a seam.
            last ? 0.72 : side === 0 && (out[s + 1] ?? 0) > step ? 0.72 : 1,
          );
          if (side === 0) return;
          drawSide(context, shape, s, side, half, y0, y1, look, shutters);
        });
      }
    });
    onSide(w, 0, width, depth + step * 2, () => {
      if (step > (out[s - 1] ?? 0)) jetty(w, hw, y0, step - (out[s - 1] ?? 0), plan.beam, far);
      const openings = drawFront(context, shape, s, y0, y1, look, shutters);
      if (style === 'timber')
        timberStorey(w, hw, y0, y1, openings, plan.beam, (salt) => hash(salt + 40 * s), far);
      else if (!far) {
        if (s > 0)
          stringCourse(
            w,
            -hw - 0.02,
            hw + 0.02,
            y0 - 0.08,
            0.16,
            0.09,
            style === 'brick' ? shade(TRIM_STONE, 0.9) : TRIM_STONE,
          );
        if ((style === 'plaster' || style === 'brick') && hash(23) < 0.6) {
          for (const side of [-1, 1] as const)
            quoins(w, hw, side, s === 0 ? PLINTH_M : y0 + 0.1, y1 - 0.1, undefined, openings);
        }
      }
    });
  }
  drawRoof(context, shape, look);
  if (role === 'alchemist') cornerTurret(context, shape);
  if (role === 'guardhouse' && moving) {
    for (const x of [-hw * 0.5, hw * 0.5]) {
      flag(moving, x, roofLine(roof, 0) - 0.2, shape.roofZ, 2.6, FLAG_BLUE, hash(24) * 6);
    }
  }
  if (role === 'harbour_office') lookout(context, shape);
  if (role === 'fire_tower') fireTower(context, shape);
  if (role === 'dovecote') dovecote(context, shape);
}

/** Side and back walls: fewer, plainer openings, none towards a neighbour. */
function drawSide(
  context: KitContext,
  shape: HouseShape,
  s: number,
  side: Side,
  half: number,
  y0: number,
  y1: number,
  look: (salt: number, extra?: Partial<WindowLook>) => WindowLook,
  shutters: number | undefined,
): void {
  const { plan, w, moving, far } = context;
  const { hash } = plan;
  const style = shape.styles[s] as StoreyStyle;
  const blind = attached(plan, side, half, y1) > 0.5;
  // A free side wall looks at a street or a yard: it is dressed like a front, the back stays plain.
  // Whatever looks at the main square has a door, a shop window and an awning, the back as well.
  const square = plan.onSquare(side);
  const open = square || (side !== 2 && half > 2.7 && attached(plan, side, half, y0 + 1) < 0.2);
  const openings: Opening[] = [];
  const n = Math.max(1, Math.round((half * 2) / (open ? 2.8 : 3.1)));
  const base = y0 + (s === 0 ? 0.95 : 0.85);
  const door =
    open && s === 0 && (square || hash(340 + side) < 0.62) ? Math.floor(hash(342 + side) * n) : -1;
  const shop =
    open && s === 0 && n > 1 && (square || hash(346 + side) < 0.55) ? (door + 1) % n : -1;
  bays(half, n).forEach((x, i) => {
    const salt = 300 + side * 40 + s * 10 + i;
    if (i === door) {
      const stone = style !== 'timber';
      doorPart(
        w,
        x,
        PLINTH_M * 0.8,
        1.05,
        2.05,
        {
          paint: plan.paint,
          frame: plan.beam,
          stone,
          arched: stone && hash(348 + side) < 0.5,
          steps: 2,
          ...(hash(350 + side) < 0.4 ? { hood: plan.roof } : {}),
        },
        far,
      );
      openings.push({ x0: x - 0.53, x1: x + 0.53, y0: PLINTH_M, y1: PLINTH_M + 2.1 });
      if (!far) wallLantern(w, x + (i === n - 1 ? -1 : 1) * 0.98, 2.0);
      return;
    }
    if (i === shop) {
      const wide = Math.min(1.6, (half * 2) / n - 0.7);
      windowPart(
        w,
        x,
        0.85,
        wide,
        1.3,
        look(salt + 5, { light: hash(salt + 5) * 0.7, frame: plan.paint }),
        far,
      );
      openings.push({ x0: x - wide / 2, x1: x + wide / 2, y0: 0.85, y1: 2.15 });
      awning(
        w,
        x,
        2.62,
        wide + 0.5,
        CLOTH_TINTS[Math.floor(hash(352 + side) * CLOTH_TINTS.length)] ?? CLOTH_TINTS[0],
        far,
      );
      return;
    }
    if (plan.coveredTo(side, x) > base + 0.6 || (!open && hash(salt) > 0.86)) return;
    const width = s === 0 ? 0.8 : 0.86;
    const height = Math.min(1.12, y1 - base - 0.42);
    windowPart(
      w,
      x,
      base,
      width,
      height,
      look(salt + 5, {
        ...(shutters === undefined && !open ? {} : { shutters: plan.paint }),
        ...((side === 2 || square) && style !== 'timber' ? { stone: true } : {}),
        ...(open && s > 0 && hash(salt + 7) < 0.4
          ? { flowers: FLOWER_TINTS[Math.floor(hash(97 + side) * 4)] ?? FLOWER_TINTS[0] }
          : {}),
      }),
      far,
    );
    openings.push({ x0: x - width / 2, x1: x + width / 2, y0: base, y1: base + height });
  });
  if (style === 'timber' && !blind && !(far && side === 2)) {
    timberStorey(
      w,
      half,
      y0,
      y1,
      openings,
      plan.beam,
      (salt) => hash(salt + 40 * s + side * 7),
      far || side === 2,
    );
  }
  if (!far && open && s === 0) {
    if (door < 0) wallLantern(w, n > 1 ? half * (1 - 2 / n) : half - 0.7, 2.1);
    // Seen by whoever walks along the street, not only by whoever faces the front.
    if (moving && (square || hash(354 + side) < 0.7)) {
      const at =
        door < 0 ? half - 0.45 : (bays(half, n)[door] ?? 0) + (door === n - 1 ? 1.15 : -1.15);
      onSide(moving, side, shape.width, shape.depth, () =>
        guildSign(w, moving, at, 3.0, plan.paint, hash),
      );
    }
  }
  if (side === 2 && !blind && style !== 'timber')
    dressBack(context, shape, s, half, y0, y1, openings);
  if (!far && !blind && hash(330 + side) < 0.16) {
    const x = (hash(331 + side) - 0.5) * half;
    const plant = { x0: x - half * 0.5, x1: x + half * 0.5, top: ivyTop(shape, hash) };
    ivy(w, plant, y0, y1, withShutters(openings), hash);
  }
}

/** Plants stop under the eaves of the last storey but one, or half way up a low house. */
const ivyTop = (shape: HouseShape, hash: (salt: number) => number): number =>
  (shape.tops[shape.storeys - 1] as number) * (0.72 + 0.22 * hash(61));

/** Openings with the room their open shutters take on the wall. */
const withShutters = (openings: readonly Opening[]): Opening[] =>
  openings.map((o) => ({ ...o, x0: o.x0 - (o.x1 - o.x0) * 0.6, x1: o.x1 + (o.x1 - o.x0) * 0.6 }));

/**
 * The back of a brick, stone or plastered house that nobody builds against looks at a yard or a lane as
 * well: corner stones, a course on every floor and the iron anchors of the beams.
 */
function dressBack(
  context: KitContext,
  shape: HouseShape,
  s: number,
  half: number,
  y0: number,
  y1: number,
  openings: readonly Opening[],
): void {
  const { plan, w, far } = context;
  const { hash } = plan;
  const last = s === shape.storeys - 1;
  if (far) return;
  if (s > 0) stringCourse(w, -half - 0.02, half + 0.02, y0 - 0.08, 0.16, 0.08);
  if (hash(23) < 0.6 || shape.styles[s] === 'brick')
    for (const side of [-1, 1] as const)
      quoins(w, half, side, s === 0 ? PLINTH_M : y0 + 0.1, y1 - 0.1, undefined, openings);
  if (last || shape.styles[s] !== 'brick') {
    // A moulded cornice where the gable begins.
    if (!shape.gableFront || !last) return;
    stringCourse(w, -half - 0.02, half + 0.02, y1 - 0.06, 0.13, 0.1);
    return;
  }
  // Wall anchors between the windows, at the height of the beams of the next floor.
  const iron = paint('plaster', IRON);
  const free = bays(half, 4).filter((x) =>
    openings.every((o) => x < o.x0 - 0.35 || x > o.x1 + 0.35),
  );
  w.detail(() => {
    for (const x of free) {
      w.strut(x - 0.16, y1 - 0.66, x + 0.16, y1 - 0.22, 0.045, 0, 0.05, iron, true);
      w.strut(x + 0.16, y1 - 0.66, x - 0.16, y1 - 0.22, 0.045, 0, 0.06, iron, true);
    }
  });
}

/** The street front of one storey; returns its openings for the timber frame. */
function drawFront(
  context: KitContext,
  shape: HouseShape,
  s: number,
  y0: number,
  y1: number,
  look: (salt: number, extra?: Partial<WindowLook>) => WindowLook,
  shutters: number | undefined,
): Opening[] {
  const { plan, w, moving, far } = context;
  const { hash, role } = plan;
  const { width, storeys, styles } = shape;
  const hw = width / 2;
  const n = Math.max(2, Math.round(width / 2.55));
  const centres = bays(hw - 0.15, n);
  const openings: Opening[] = [];
  const add = (x: number, y: number, ow: number, oh: number) =>
    openings.push({ x0: x - ow / 2, x1: x + ow / 2, y0: y, y1: y + oh });
  const stone = styles[s] !== 'timber';

  if (s === 0) {
    const door = Math.min(Math.floor(hash(50) * n), n - 1);
    const shop = role !== 'house' || (width > 7 && hash(51) < 0.42);
    const cloth = CLOTH_TINTS[Math.floor(hash(52) * CLOTH_TINTS.length)] ?? CLOTH_TINTS[0];
    centres.forEach((x, i) => {
      if (i === door) {
        const doorWidth = 1.05 + 0.2 * hash(53);
        doorPart(
          w,
          x,
          PLINTH_M * 0.8,
          doorWidth,
          2.08,
          {
            paint: plan.paint,
            frame: plan.beam,
            stone,
            arched: stone && hash(54) < 0.55,
            steps: 2,
            ...(hash(55) < 0.34 && !shop ? { hood: plan.roof } : {}),
          },
          far,
        );
        add(x, PLINTH_M, doorWidth, 2.1);
        if (!far && hash(56) < 0.55)
          wallLantern(w, x + (door === n - 1 ? -1 : 1) * (doorWidth / 2 + 0.42), 1.95);
        return;
      }
      if (shop && Math.abs(i - door) === 1) {
        const sw = Math.min(1.75, (hw * 2) / n - 0.5);
        const outline = archPoints(sw, 1.15, 1.55, 6);
        if (stone && !far) {
          archFill(
            w,
            x,
            0.78,
            0.02,
            outline,
            paint('slate', plan.paint, 'glass', hash(57 + i) * 0.7),
            true,
          );
          archBand(w, x, 0.78, outline, 0.17, 0.12, paint('plaster', TRIM_STONE));
          stringCourse(w, x - sw / 2 - 0.25, x + sw / 2 + 0.25, 0.66, 0.12, 0.28);
        } else {
          windowPart(
            w,
            x,
            0.82,
            sw,
            1.35,
            look(57 + i, { light: hash(57 + i) * 0.7, frame: plan.paint }),
            far,
          );
        }
        add(x, 0.8, sw, 1.4);
        if (hash(58) < 0.62) awning(w, x, 2.62, sw + 0.5, cloth, far);
        return;
      }
      const height = Math.min(1.15, y1 - 1.5);
      windowPart(
        w,
        x,
        1.0,
        0.9,
        height,
        look(59 + i, {
          ...(shutters !== undefined ? { shutters } : {}),
          ...(stone ? { stone: true } : {}),
        }),
        far,
      );
      add(x, 1.0, 0.9, height);
    });
    if (!far && moving && hash(66) < (role === 'house' ? 0.45 : 0)) {
      onSide(moving, 0, width, shape.depth, () =>
        guildSign(w, moving, hw - 0.5, 3.0, plan.paint, hash),
      );
    }
    frontIvy(context, shape, y0, y1, openings);
    return openings;
  }

  const base = y0 + 0.82;
  const height = Math.min(1.24, y1 - base - 0.36);
  const bay =
    storeys > 1 && s === storeys - 1 && hash(68) < 0.17 && n >= 3 ? Math.floor(n / 2) : -1;
  const balcony = !far && s === 1 && storeys === 3 && hash(69) < 0.2;
  const twin = hash(70) < 0.32;
  centres.forEach((x, i) => {
    if (i === bay) {
      oriel(
        w,
        x,
        y0 + 0.1,
        y1 - 0.12,
        wallPaint(plan, styles[s] as StoreyStyle),
        plan.beam,
        plan.roof,
        look(71),
        far,
      );
      add(x, y0 + 0.3, 1.9, y1 - y0 - 0.6);
      return;
    }
    const roll = hash(72 + s * 9 + i);
    if (roll > 0.93) return; // a bricked-up bay
    const paired = twin && (hw * 2) / n > 2.4;
    const ow = paired ? 1.36 : 0.92;
    const flowers =
      hash(90 + i + s * 5) < 0.34
        ? (FLOWER_TINTS[Math.floor(hash(95 + s) * FLOWER_TINTS.length)] ?? FLOWER_TINTS[0])
        : undefined;
    windowPart(
      w,
      x,
      base,
      ow,
      height,
      look(72 + s * 9 + i, {
        ...(shutters !== undefined && !paired ? { shutters } : {}),
        ...(flowers !== undefined && !balcony ? { flowers } : {}),
        ...(stone ? { stone: true } : {}),
      }),
      far,
    );
    add(x, base, ow, height);
  });
  if (balcony) gallery(w, -hw * 0.72, hw * 0.72, y0 + 0.02, 1.0, 2.25, plan.beam);
  else frontIvy(context, shape, y0, y1, openings);
  return openings;
}

/** A climber at the corner of the street front of some houses, never on a jetty. */
function frontIvy(
  context: KitContext,
  shape: HouseShape,
  y0: number,
  y1: number,
  openings: readonly Opening[],
): void {
  const { plan, w, far } = context;
  const { hash } = plan;
  if (far || hash(67) > 0.13 || (shape.out.at(-1) ?? 0) > 0) return;
  const right = shape.width / 2;
  const plant: IvyPatch = { x0: right - 2.1, x1: right + 0.04, top: ivyTop(shape, hash) };
  // The guild sign hangs half a metre from this corner.
  const sign = { x0: right - 0.7, x1: right - 0.3, y0: 2.1, y1: 3.1 };
  ivy(w, plant, y0, y1, [...withShutters(openings), sign], hash);
}

function drawRoof(
  context: KitContext,
  shape: HouseShape,
  look: (salt: number, extra?: Partial<WindowLook>) => WindowLook,
): void {
  const { plan, w, far } = context;
  const { hash } = plan;
  const { roof, gableFront, stepped, styles, storeys, width } = shape;
  const top = styles[storeys - 1] as StoreyStyle;
  const body = wallPaint(plan, top);
  // Frame of the ridge: local x along it; a gable to the street puts its −x end in front.
  w.at(0, 0, shape.roofZ, gableFront ? Math.PI / 2 : 0, () => {
    gableRoof(w, roof, far);
    for (const end of [0, 1] as const) {
      if (stepped && end === 0) continue;
      gableWall(w, roof, end, body, far);
      // Loft window in the gables away from the street.
      const high = roof.rise * (1 - roof.hip[end]);
      if (roof.verge[end] < 0.05 || (gableFront && end === 0) || high < 2 || hash(118 + end) > 0.8)
        continue;
      w.at((end === 0 ? -1 : 1) * roof.half, 0, 0, ((end === 0 ? -1 : 1) * Math.PI) / 2, () =>
        windowPart(w, 0, roof.y + 0.4, 0.74, Math.min(1.05, high * 0.36), look(120 + end), far),
      );
    }
    if (!gableFront && roof.span > 2.8 && !(roof.hip[0] >= 1)) {
      // Dormers towards the street, a few to the yard.
      const count = roof.half > 4.4 ? 2 : 1;
      if (hash(100) < 0.62) {
        for (const x of bays(roof.half * 0.78, count))
          dormer(w, roof, x, look(101 + Math.round(x)), body, far);
      }
      if (!far && hash(102) < 0.3)
        w.at(0, 0, 0, Math.PI, () => dormer(w, roof, 0, look(103), body));
    }
    const stacks = hash(104) < 0.2 ? 2 : hash(104) < 0.93 ? 1 : 0;
    for (let i = 0; i < stacks; i++) {
      const side = i === 0 ? (hash(105) < 0.5 ? -1 : 1) : hash(105) < 0.5 ? 1 : -1;
      const x = side * roof.half * (0.35 + 0.4 * hash(106 + i)) * (roof.hip[0] >= 1 ? 0.5 : 1);
      const z = -roof.span * (0.12 + 0.3 * hash(108 + i));
      chimney(
        w,
        x,
        z,
        roofLine(roof, Math.abs(z)),
        roof.y + roof.rise + 0.45 + 0.5 * hash(110 + i),
        hash,
        far,
      );
    }
  });
  if (!gableFront) return;
  // The street gable: attic window, loft hatch and its timber.
  onSide(w, 0, width, shape.depth + 2 * (shape.out[storeys - 1] as number), () => {
    if (stepped) steppedGable(w, roof, body, far);
    const high = roof.rise * (1 - roof.hip[0]);
    if (high < 1.7) return;
    const y = roof.y + 0.34;
    const wh = Math.min(1.12, high * 0.36);
    const paired = roof.span > 3.6 && hash(112) < 0.55;
    const z = stepped ? 0.04 : 0;
    w.at(0, 0, z, 0, () => {
      for (const x of paired ? [-0.72, 0.72] : [0]) {
        windowPart(
          w,
          x,
          y,
          0.78,
          wh,
          look(113 + Math.round(x), top !== 'timber' ? { stone: true } : {}),
          far,
        );
      }
      if (high > 3 && !far) windowPart(w, 0, y + wh + 0.75, 0.5, 0.55, look(116));
    });
    if (top === 'timber') gableTimber(w, roof, plan.beam, y, wh, paired ? 1.3 : 0.58, far);
  });
}

/** King post, collars and curved braces of a timbered gable (frame of the wall). */
function gableTimber(
  w: KitWriter,
  roof: RoofShape,
  beam: number,
  y: number,
  wh: number,
  half: number,
  far: boolean,
): void {
  const p = paint('beam', beam);
  const z = far ? 0.06 : 0.045;
  const inner = (height: number): number =>
    Math.max(0, ((roof.y + roof.rise - height) / roof.rise) * roof.span * 0.96 - 0.1);
  const limit = roof.y + roof.rise * (1 - roof.hip[0]);
  const collar = y + wh + 0.22;
  w.strut(-roof.span, roof.y + 0.1, roof.span, roof.y + 0.1, 0.22, 0, z, p, !far);
  if (collar < limit - 0.2) w.strut(-inner(collar), collar, inner(collar), collar, 0.17, 0, z, p);
  if (far) return;
  for (const s of [-1, 1]) {
    w.strut(s * half, roof.y + 0.2, s * half, collar, 0.15, 0, z, p);
    const foot = Math.min(roof.span * 0.82, half + 1.7);
    if (foot - half > 0.6)
      w.strut(
        s * foot,
        roof.y + 0.2,
        s * half,
        Math.min(collar, y + (foot - half) * 0.9),
        0.14,
        0,
        z,
        p,
      );
    const high = Math.min(limit, collar + 1.5);
    if (high - collar > 0.7)
      w.strut(s * inner(collar) * 0.62, collar, s * 0.42, high - 0.15, 0.13, 0, z, p);
  }
  if (limit - collar > 1.4 && roof.rise < 4) w.strut(0, collar, 0, limit - 0.35, 0.16, 0, z, p);
}

// --- roles -----------------------------------------------------------------------------------------

/** The alchemist's round corner turret with a witch-hat roof. */
function cornerTurret(context: KitContext, shape: HouseShape): void {
  const { plan, w, far } = context;
  const r = 1.75;
  const top = shape.roof.y + 2.3;
  w.at(shape.width / 2 - 0.4, 0, shape.depth / 2 + (shape.out.at(-1) as number) - 0.4, 0, () => {
    const body = limewash(shade(plan.wall, 0.94));
    const profile: V2[] = [
      [0.35, 1.5],
      [r, 3.1],
      [r, top],
    ];
    w.revolve(
      profile,
      far ? 8 : 14,
      (k) => (k === 0 ? paint('plaster', shade(TRIM_STONE, 0.85)) : body),
      {
        ao: (k, up) => (k === 0 ? (up ? 0.8 : 0.5) : up ? 0.75 : 1),
      },
    );
    w.revolve(
      [
        [r + 0.45, top - 0.2],
        [r * 0.62, top + 1.3],
        [0, top + 4.4],
      ],
      far ? 8 : 14,
      paint('slate', 0x4d5a78),
    );
    if (!far) {
      w.revolve(
        [
          [r, top - 0.22],
          [r + 0.45, top - 0.2],
        ],
        14,
        paint('planks', WOOD_DARK),
        { ao: () => 0.4 },
      );
      w.at(0, top + 4.2, 0, 0, () =>
        w.revolve(
          [
            [0.1, 0],
            [0.05, 0.5],
            [0.17, 0.62],
            [0, 1.1],
          ],
          5,
          paint('plaster', 0xd9a441, 'metal'),
        ),
      );
    }
    for (const yaw of [-0.6, 0.5, 1.6]) {
      w.at(Math.sin(yaw) * r, 0, Math.cos(yaw) * r, yaw, () => {
        windowPart(w, 0, 4.0, 0.62, 1.3, { frame: 0x3a3350, light: 0.05, lattice: true }, far);
        windowPart(
          w,
          0,
          top - 1.55,
          0.62,
          1.1,
          { frame: 0x3a3350, light: 0.1, lattice: true },
          far,
        );
      });
    }
  });
}

/** The harbour master's look-out on the ridge with the town flag. */
function lookout(context: KitContext, shape: HouseShape): void {
  const { plan, w, moving, far } = context;
  const { roof } = shape;
  const y = roof.y + roof.rise - 1.1;
  const h = 1.15;
  w.at(0, 0, shape.roofZ, 0, () => {
    const post = paint('planks', WHITEWASH);
    w.box(-h, h, y, y + 1.6, -h, h, post, 'rlfk');
    for (const side of SIDES) {
      onSide(w, side, h * 2, h * 2, () => {
        for (const x of [-0.52, 0.52])
          windowPart(w, x, y + 1.72, 0.84, 1.05, { frame: WHITEWASH, light: 0.02 }, far);
        w.panel(-h, h, y + 1.6, y + 2.9, 0, post, 1, 0.8);
      });
    }
    gableRoof(
      w,
      {
        half: h,
        span: h,
        y: y + 2.9,
        rise: 1.5,
        eave: 0.4,
        verge: [0.4, 0.4],
        hip: [1, 1],
        sag: 0,
        look: plan.roof,
        board: BEAM_TINTS[0],
        plain: true,
      },
      far,
    );
    if (moving) flag(moving, 0, y + 4.3, 0, 3.4, FLAG_BLUE, 1.2);
  });
}

/** A square timbered watch room on the ridge under a pyramid of copper (the fire watch). */
function fireTower(context: KitContext, shape: HouseShape): void {
  const { plan, w, moving, far } = context;
  const { roof } = shape;
  const h = 1.25;
  const y = roof.y + roof.rise - 1.6;
  const floor = y + 3.6;
  const top = floor + 1.9;
  const wall = limewash(shade(plan.wall, 1.03));
  const beam = paint('beam', plan.beam);
  w.at(0, 0, shape.roofZ, 0, () => {
    for (const side of SIDES) {
      onSide(w, side, h * 2, h * 2, () => {
        w.panel(-h, h, y, floor, 0, wall, 0.9, 0.8);
        for (const x of [-h + 0.1, h - 0.1]) w.strut(x, y, x, floor, 0.2, 0, 0.05, beam);
        w.strut(-h, floor - 1.7, h, floor - 1.7, 0.16, 0, 0.05, beam);
        if (!far) {
          w.strut(-h, y + 0.5, h, floor - 1.7, 0.13, 0, 0.045, beam);
          windowPart(w, 0, floor - 1.4, 0.6, 0.85, { frame: WHITEWASH, light: 0.03 });
        }
      });
    }
    // Open gallery with a bell under the roof.
    const g = h + 0.45;
    w.box(-g, g, floor - 0.12, floor + 0.05, -g, g, paint('planks', WOOD_DARK), 'rltbfk', 0.9);
    for (const side of SIDES) {
      onSide(w, side, g * 2, g * 2, () => {
        w.box(-g, g, floor + 0.8, floor + 0.9, -0.1, 0, beam, 'tfkb');
        for (const x of [-g + 0.08, 0, g - 0.08])
          w.box(x - 0.08, x + 0.08, floor, top, -0.16, 0, beam, 'rlfk');
        if (!far)
          for (const [a, b] of [
            [-g + 0.16, -g + 0.7],
            [g - 0.16, g - 0.7],
          ] as const)
            w.strut(a, top - 0.6, b, top - 0.05, 0.12, -0.1, 0.06, beam);
      });
    }
    w.revolve(
      [
        [0.42, floor + 0.75],
        [0.24, floor + 1.25],
        [0.02, floor + 1.4],
      ],
      far ? 5 : 8,
      paint('plaster', 0xc79a4a, 'metal'),
    );
    pyramid(w, g, top, 2.6, plan.beam, far);
    if (moving) flag(moving, 0, top + 2.4, 0, 2.6, 0xc8452f, 3.1);
  });
}

function pyramid(w: KitWriter, half: number, y: number, rise: number, board: number, far: boolean) {
  gableRoof(
    w,
    {
      half,
      span: half,
      y,
      rise,
      eave: 0.35,
      verge: [0.35, 0.35],
      hip: [1, 1],
      sag: 0,
      look: { tint: COPPER, layer: 'slate' },
      board,
      plain: true,
    },
    far,
  );
}

/** Eight-sided dovecote on the ridge: rows of flight holes with landing boards, a tall shingle hat. */
function dovecote(context: KitContext, shape: HouseShape): void {
  const { w, far } = context;
  const { roof } = shape;
  const y = roof.y + roof.rise - 1.2;
  const r = 1.35;
  const top = y + 3.7;
  const wall = limewash(WHITEWASH);
  w.at(0, 0, shape.roofZ, 0, () => {
    w.revolve(
      [
        [r, y],
        [r, top],
      ],
      8,
      wall,
      { facets: true, ao: (_, up) => (up ? 0.75 : 0.95) },
    );
    const side = Math.PI / 4;
    for (let i = 0; i < 8; i++) {
      const a = (i + 0.5) * side;
      const flat = r * Math.cos(side / 2);
      w.at(Math.sin(a) * flat, 0, Math.cos(a) * flat, a, () => {
        for (const [k, row] of [2.0, 2.75].entries()) {
          if (far && k === 0) continue;
          const board = paint('planks', WOOD_DARK);
          w.box(-0.42, 0.42, y + row - 0.12, y + row - 0.05, 0, 0.26, board, far ? 'tf' : 'tfb');
          for (const x of [-0.22, 0.22])
            archFill(
              w,
              x,
              y + row - 0.05,
              0.03,
              archPoints(0.2, 0.2, 0.32, 2),
              paint('plaster', 0x2a2420),
              false,
              0.7,
            );
        }
      });
    }
    w.revolve(
      [
        [r + 0.45, top - 0.15],
        [r * 0.7, top + 1.0],
        [0, top + 3.4],
      ],
      far ? 8 : 12,
      paint('slate', 0x6f5a47),
    );
    if (!far)
      w.revolve(
        [
          [r - 0.05, top - 0.2],
          [r + 0.45, top - 0.15],
        ],
        12,
        paint('planks', WOOD_DARK),
        { ao: () => 0.4 },
      );
    w.at(0, top + 3.2, 0, 0, () =>
      w.revolve(
        [
          [0.09, 0],
          [0.05, 0.6],
          [0.17, 0.75],
          [0, 1.2],
        ],
        5,
        paint('plaster', 0xd9a441, 'metal'),
      ),
    );
  });
}
