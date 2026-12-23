/**
 * M6.3 town kit (docs/milestones/M6.3.md §5.1, §6.1): the named buildings of Kotvín and the two
 * landmarks outside the walls. Sizes follow the prop; local +z = front, +x = right of the front
 * seen from outside.
 */
import type { MapProp, PropModel } from '@ronnage/content-schema';
import { propSize } from '../props';
import type { KitWriter, V2, V3 } from './kit-writer';
import {
  anchor,
  archBand,
  archFill,
  archPoints,
  archTunnel,
  archedWall,
  bays,
  chimney,
  circlePoints,
  doorPart,
  dormer,
  finial,
  flag,
  gableRoof,
  gableWall,
  gallery,
  jetty,
  limewash,
  onSide,
  paint,
  plateOf,
  quoins,
  roofLine,
  shade,
  stringCourse,
  timberStorey,
  wallBanner,
  windowPart,
  type KitContext,
  type Opening,
  type RoofShape,
  type WindowLook,
} from './kit-parts';
import { smithyForge } from './forge';
import { cutRoom, cutRound, plinthTop } from './cutaway';
import { ivy } from './ivy';
import { wallLantern } from './lantern';
import { SIDES, type Side } from './town-plan';
import {
  BEACON_RED,
  BEAM_TINTS,
  COPPER,
  FLAG_BLUE,
  FLOWER_TINTS,
  GOLD,
  IRON,
  STONE_TINTS,
  TOWN_BLUE,
  TRIM_STONE,
  WALL_STONE,
  WHITEWASH,
  WOOD,
  WOOD_DARK,
  WOOD_GREY,
  type RoofLook,
} from './town-palette';

const SPECIAL: Partial<Record<PropModel, (context: KitContext) => void>> = {
  town_hall: townHall,
  temple,
  inn,
  smithy,
  warehouse,
  shed,
  windmill,
  lighthouse,
};

export const isSpecial = (model: PropModel): boolean => SPECIAL[model] !== undefined;

export function buildSpecial(context: KitContext): void {
  SPECIAL[context.plan.prop.model]?.(context);
}

/** Height of the lighthouse flame above the prop's ground (m): the beam (W4) starts here. */
export function lighthouseLanternY(prop: MapProp): number {
  return propSize(prop).height * 0.86;
}

const rubble = paint('rubble', 0x8f897d);
const gold = paint('plaster', GOLD, 'metal');
const iron = paint('plaster', IRON);
const glow = (extra: Partial<WindowLook> = {}): WindowLook => ({
  frame: 0x5b4636,
  light: 0.02,
  ...extra,
});

function plinth(context: KitContext, hw: number, z0: number, z1: number, height = 0.6): void {
  const { w } = context;
  w.box(
    -hw - 0.1,
    hw + 0.1,
    -context.foundation - 0.25,
    height,
    z0 - 0.1,
    z1 + 0.1,
    rubble,
    'rlfk',
    0.85,
  );
  plinthTop(w, hw + 0.1, z0 - 0.1, z1 + 0.1, height, rubble, 0.85);
}

// --- town hall --------------------------------------------------------------------------------------

function townHall(context: KitContext): void {
  const { plan, w, moving, far } = context;
  const { width, depth, height, hash } = plan;
  const hw = width / 2;
  const hd = depth / 2;
  const tower = 4.7;
  const x0 = -hw + tower - 0.3;
  const ground = 4.1;
  const wallTop = 8.1;
  const stone = paint('stone', STONE_TINTS[1]);
  const wash = limewash(0xe9dcc0);
  const porch = 2.3;
  plinth(context, hw, -hd, hd - porch, 0.35);
  cutRoom(w, hw, -hd, hd - porch, STONE_TINTS[1]);
  // Arcade: a deep loggia behind four arches.
  const mid = (x0 + hw) / 2;
  const span = hw - x0;
  const n = 4;
  const pitch = span / n;
  const outline = archPoints(pitch - 0.62, 2.0, 3.35, far ? 4 : 8);
  const openings = bays(span / 2, n).map((x) => ({ x: mid + x, outline }));
  w.box(x0, hw, -0.3, 0.1, hd - porch, hd, paint('stone', 0xb3afa5), 'tfr');
  w.at(0, 0, 0, 0, () => {
    archedWall(w, x0, hw, 0, ground, hd, openings, stone);
  });
  if (!far) {
    for (const o of openings) {
      w.at(0, 0, hd, 0, () =>
        archBand(w, o.x, 0, outline, 0.22, 0.08, paint('plaster', TRIM_STONE)),
      );
      archTunnel(w, o.x, 0, outline, hd - 0.7, hd, stone, 0.6);
    }
  }
  const loggia = paint('plaster', 0xcbb893);
  w.panel(x0, hw, 0, ground, hd - porch, loggia, 0.6, 0.35);
  w.quad(
    [x0, ground, hd - porch],
    [hw, ground, hd - porch],
    [hw, ground, hd],
    [x0, ground, hd],
    paint('planks', WOOD_DARK),
    0.4,
  );
  w.at(0, 0, hd - porch, 0, () => {
    doorPart(
      w,
      openings[1]?.x ?? 0,
      0.1,
      1.9,
      2.9,
      { paint: TOWN_BLUE, frame: WOOD_DARK, stone: true, arched: true, steps: 0 },
      far,
    );
    for (const i of [0, 2, 3])
      windowPart(w, openings[i]?.x ?? 0, 1.1, 1.2, 1.7, glow({ lattice: true, stone: true }), far);
  });
  // Walls.
  const roof: RoofShape = {
    half: hw,
    span: hd,
    y: wallTop,
    rise: height - wallTop + 1,
    eave: 0.5,
    verge: [0, 0.45],
    hip: [0, 0.35],
    sag: 0.05,
    look: { tint: 0x64707c, layer: 'slate' },
    board: 0xd8cdb4,
  };
  const plate = plateOf(roof);
  for (const side of SIDES) {
    const half = side % 2 === 0 ? hw : hd;
    onSide(w, side, width, depth, () => {
      const y0 = side === 0 ? ground : 0;
      w.panel(-half, half, y0, ground, 0, stone, 0.9, 0.85);
      w.panel(-half, half, ground, side % 2 === 0 ? plate : wallTop, 0, wash, 1, 0.75);
      if (!far) stringCourse(w, -half - 0.05, half + 0.05, ground - 0.1, 0.24, 0.14);
      if (side === 0) return;
      hallSide(context, side, half, ground, wallTop);
      if (!far) for (const s of [-1, 1] as const) quoins(w, half, s, ground + 0.2, wallTop - 0.1);
    });
  }
  // Council chamber: tall stone-framed windows between banners.
  onSide(w, 0, width, depth, () => {
    openings.forEach((o, i) => {
      if (far) {
        windowPart(w, o.x, ground + 0.7, 1.4, 2.5, glow({ stone: true }), true);
        return;
      }
      const tall = archPoints(1.3, 1.9, 2.5, 6);
      archFill(w, o.x, ground + 0.75, 0.02, tall, paint('slate', 0xd8cdb4, 'glass', 0.02), true);
      archBand(w, o.x, ground + 0.75, tall, 0.2, 0.14, paint('plaster', TRIM_STONE));
      stringCourse(w, o.x - 0.95, o.x + 0.95, ground + 0.6, 0.15, 0.24);
      if (moving && (i === 0 || i === 2)) {
        wallBanner(moving, o.x + pitch / 2, ground + 3.5, 0.85, 2.6, TOWN_BLUE, i * 1.7);
      }
    });
    // Mayor's balcony over the door.
    if (!far)
      gallery(
        w,
        (openings[1]?.x ?? 0) - 1.3,
        (openings[1]?.x ?? 0) + 1.3,
        ground + 0.4,
        0.95,
        0.95,
        0x5d4a3a,
      );
  });
  gableRoof(w, roof, far);
  gableWall(w, roof, 1, wash, far);
  gableWall(w, roof, 0, wash, far);
  for (const x of [x0 + 2.2, x0 + 5.2, x0 + 8.2])
    dormer(w, roof, x, glow({ frame: 0xe9dfc9 }), wash, far);
  chimney(w, hw - 2.6, -1.6, roofLine(roof, 1.6), roof.y + roof.rise + 0.9, hash, far);
  chimney(
    w,
    x0 + 1.4,
    -2.2,
    roofLine(roof, 2.2),
    roof.y + roof.rise + 0.6,
    (s) => hash(s + 5),
    far,
  );
  clockTower(context, -hw + tower / 2 - 0.12, hd - tower / 2 + 0.55, tower);
}

/**
 * The back of the town hall looks at Kupecká over the garden wall, its gable at the street itself: buttresses
 * between the bays, tall windows of the archive with one big arched one among them, a side entrance for the
 * clerks with steps and lanterns, banners and a moulding under the eaves.
 */
function hallSide(
  context: KitContext,
  side: Side,
  half: number,
  ground: number,
  wallTop: number,
): void {
  const { plan, w, moving, far } = context;
  const { hash } = plan;
  const back = side === 2;
  const count = back ? 5 : 3;
  const centres = bays(half - 0.4, count);
  // Where the big arched window sits: beside the oak of the yard, not behind it.
  const middle = back ? 3 : 1;
  const trim = paint('plaster', TRIM_STONE);
  const door = back ? 1 : side === 1 ? 2 : -1;
  centres.forEach((x, i) => {
    if (i === middle && side !== 3 && !far) {
      const tall = archPoints(1.7, 2.15, 2.95, 7);
      archFill(w, x, ground + 0.62, 0.02, tall, paint('slate', 0xd8cdb4, 'glass', 0.03), true);
      archBand(w, x, ground + 0.62, tall, 0.24, 0.16, trim);
      stringCourse(w, x - 1.2, x + 1.2, ground + 0.46, 0.16, 0.26);
    } else {
      windowPart(
        w,
        x,
        ground + 1.0,
        0.95,
        1.9,
        glow({ light: hash(20 + i + side) * 0.7, lattice: true, stone: true }),
        far,
      );
    }
    if (i === door) {
      doorPart(
        w,
        x,
        0.34,
        1.35,
        2.35,
        { paint: 0x6a3529, frame: WOOD_DARK, stone: true, arched: true, steps: 3 },
        far,
      );
      if (!far) for (const s of [-1, 1]) wallLantern(w, x + s * 1.12, 2.35);
      return;
    }
    windowPart(
      w,
      x,
      1.35,
      1.0,
      1.75,
      glow({ light: hash(30 + i + side) * 0.8, lattice: true, stone: true }),
      far,
    );
  });
  if (far) return;
  // Stepped buttresses between the bays; none beside the clock tower.
  const stone = paint('plaster', shade(TRIM_STONE, 0.93));
  const joint = paint('plaster', shade(TRIM_STONE, 0.55));
  const posts = side === 3 ? [] : back ? [0, 1, 2, 3] : [0, 1];
  for (const i of posts) {
    const x = ((centres[i] as number) + (centres[i + 1] as number)) / 2;
    w.box(x - 0.36, x + 0.36, -0.2, 0.75, 0, 0.72, rubble, 'rltf', 0.9);
    w.box(x - 0.28, x + 0.28, 0.75, 3.1, 0, 0.55, stone, 'rlf');
    for (const y of [1.45, 2.15]) w.panel(x - 0.28, x + 0.28, y, y + 0.03, 0.555, joint);
    w.quad(
      [x - 0.32, 3.05, 0.6],
      [x + 0.32, 3.05, 0.6],
      [x + 0.32, 3.75, 0],
      [x - 0.32, 3.75, 0],
      paint('slate', 0x64707c),
    );
    for (const s of [-1, 1] as const) {
      const points: V3[] = [
        [x + s * 0.28, 3.05, 0],
        [x + s * 0.28, 3.05, 0.55],
        [x + s * 0.28, 3.72, 0],
      ];
      w.poly(s > 0 ? points.reverse() : points, stone);
    }
  }
  stringCourse(w, -half - 0.05, half + 0.05, wallTop - 0.22, 0.24, 0.16);
  if (side !== 3)
    for (const s of [-1, 1] as const) {
      const x = ((centres[middle] as number) + (centres[middle + s] as number)) / 2;
      if (moving)
        onSide(moving, side, plan.width, plan.depth, () =>
          wallBanner(moving, x, ground + 3.35, 0.72, 2.3, TOWN_BLUE, side + s),
        );
    }
}

function clockTower(context: KitContext, x: number, z: number, size: number): void {
  const { w, moving, far } = context;
  const h = size / 2;
  const stone = paint('stone', STONE_TINTS[3]);
  const top = 15.4;
  const belfry = 18.4;
  w.at(x, 0, z, 0, () => {
    w.box(
      -h - 0.16,
      h + 0.16,
      -context.foundation - 0.25,
      1.1,
      -h - 0.16,
      h + 0.16,
      rubble,
      'rltfk',
      0.85,
    );
    for (const side of SIDES) {
      onSide(w, side, size, size, () => {
        w.panel(-h, h, 1.0, top, 0, stone, 0.95, 0.9);
        const bell = archPoints(1.15, 1.15, 1.75, far ? 3 : 6);
        const pair = [-0.95, 0.95].map((bx) => ({ x: bx, outline: bell }));
        w.at(0, top + 0.5, 0, 0, () => archedWall(w, -h, h, 0, belfry - top - 0.5, 0, pair, stone));
        w.panel(-h, h, top, top + 0.5, 0, stone);
        w.panel(-h + 0.3, h - 0.3, top + 0.4, belfry, -0.35, paint('plaster', 0x2a2522), 0.5, 0.3);
        // Clock.
        const cy = 13.2;
        w.poly(
          circlePoints(1.42, far ? 10 : 20, 0.1).map(([px, py, pz]): V3 => [px, py + cy, pz]),
          paint('plaster', TRIM_STONE),
          0.9,
        );
        w.decal(-1.24, 1.24, cy - 1.24, cy + 1.24, 0.14, paint('plaster', 0xf2ead6, 'clock', 0.2));
        if (far) return;
        for (const s of [-1, 1] as const) quoins(w, h, s, 1.1, top, 0xcfc4ad);
        stringCourse(w, -h - 0.06, h + 0.06, 5.1, 0.2, 0.14);
        stringCourse(w, -h - 0.1, h + 0.1, 11.3, 0.24, 0.2);
        stringCourse(w, -h - 0.16, h + 0.16, top - 0.05, 0.32, 0.26);
        for (const o of pair)
          archBand(w, o.x, top + 0.5, bell, 0.16, 0.08, paint('plaster', TRIM_STONE));
        for (const y of side === 0 || side === 3 ? [5.45] : [6.6, 9.0])
          windowPart(w, 0, y, 0.7, 1.35, glow({ light: 0.3, stone: true }));
        if (side === 0)
          doorPart(w, 0, 0.5, 1.15, 2.2, {
            paint: 0x6a3529,
            frame: WOOD_DARK,
            stone: true,
            arched: true,
            steps: 2,
          });
      });
    }
    const copper: RoofLook = { tint: COPPER, layer: 'slate' };
    const spire: RoofShape = {
      half: h,
      span: h,
      y: belfry,
      rise: 1.9,
      eave: 0.5,
      verge: [0.5, 0.5],
      hip: [1, 1],
      sag: 0,
      look: copper,
      board: 0xcfc4ad,
      plain: true,
    };
    gableRoof(w, spire, true);
    // Lantern and needle.
    w.revolve(
      [
        [1.15, belfry + 0.9],
        [1.0, belfry + 2.5],
        [1.35, belfry + 2.6],
        [0.42, belfry + 4.0],
        [0.1, belfry + 6.6],
      ],
      8,
      (k) => (k === 0 ? paint('plaster', 0xe6d9bd) : paint('slate', COPPER)),
      { facets: true },
    );
    finial(w, 0, belfry + 6.4, 0, 1.5);
    if (moving) {
      for (const side of [0, 3] as const) {
        const yaw = (side * Math.PI) / 2;
        moving.at(x + Math.sin(yaw) * h, 0, z + Math.cos(yaw) * h, yaw, () =>
          wallBanner(moving, 0, 10.9, 1.35, 3.8, TOWN_BLUE, side),
        );
      }
    }
  });
}

// --- temple -----------------------------------------------------------------------------------------

function temple(context: KitContext): void {
  const { plan, w, moving, far } = context;
  const { width, depth, height } = plan;
  const hw = width / 2;
  const hd = depth / 2;
  const lime = paint('stone', 0xcac7bd);
  const smooth = paint('plaster', 0xe2dac8);
  const look: RoofLook = { tint: 0x648292, layer: 'slate' };
  const nave = hw * 0.6;
  const front = hd - 2.4;
  const back = -hd + 3.6;
  const length = front - back;
  const wall = height * 0.56;
  const aisle = 4.3;
  // The nave, its aisles and the front end as one room.
  cutRoom(w, hw - 0.7, back, front, 0xcac7bd, 0.34);
  // Terrace with steps to the garden.
  w.box(-hw, hw, -context.foundation - 0.25, 0.3, back - 0.2, hd, rubble, 'rltfk', 0.9);
  w.box(
    -nave - 0.6,
    nave + 0.6,
    0.3,
    0.6,
    front - 0.2,
    hd - 0.5,
    paint('stone', TRIM_STONE),
    'rltf',
  );
  const roof: RoofShape = {
    half: length / 2,
    span: nave,
    y: wall,
    rise: height - wall,
    eave: 0.45,
    verge: [0, 0.3],
    hip: [0, 0],
    sag: 0,
    look,
    board: 0xcfc4ad,
    plain: true,
  };
  w.at(0, 0, (front + back) / 2, 0, () => {
    for (const side of [1, 3] as const) {
      onSide(w, side, nave * 2, length, () => {
        const half = length / 2;
        w.panel(-half, half, aisle, plateOf(roof), 0, lime, 0.85, 0.75);
        // Clerestory.
        for (const x of bays(half - 0.5, 5)) {
          if (far) windowPart(w, x, aisle + 1.85, 0.8, 1.6, { frame: 0xe2dac8, light: 0.05 }, true);
          else {
            const arch = archPoints(0.85, 1.05, 1.65, 6, true);
            archFill(w, x, aisle + 1.85, 0.02, arch, paint('plaster', 0xe2dac8, 'rose', 0.4), true);
            archBand(w, x, aisle + 1.85, arch, 0.14, 0.1, smooth);
          }
        }
      });
      // Aisle under a lean-to roof, buttresses between the windows.
      const outer = hw - 0.7;
      w.at(0, 0, 0, side === 1 ? 0 : Math.PI, () => {
        const half = length / 2 - 0.4;
        onSide(w, 1, outer * 2, length, () => {
          w.panel(-half, half, 0.3, aisle - 0.4, 0, lime, 0.95, 0.75);
          for (const [i, x] of bays(half, 5).entries()) {
            const arch = archPoints(0.8, 1.15, 1.75, far ? 2 : 6, true);
            archFill(
              w,
              x,
              1.35,
              0.03,
              arch,
              paint('plaster', 0xe2dac8, 'rose', 0.2 + i * 0.12),
              true,
            );
            if (!far) archBand(w, x, 1.35, arch, 0.14, 0.1, smooth);
          }
          for (let i = 0; i <= 5; i++) {
            const x = -half + (i / 5) * 2 * half;
            w.box(x - 0.24, x + 0.24, 0, aisle - 1.0, 0, 0.55, lime, 'rlf');
            w.quad(
              [x - 0.24, aisle - 1.0, 0.55],
              [x + 0.24, aisle - 1.0, 0.55],
              [x + 0.24, aisle - 0.3, 0],
              [x - 0.24, aisle - 0.3, 0],
              smooth,
            );
          }
        });
        const tiles = paint(look.layer, look.tint);
        w.quad(
          [outer + 0.45, aisle - 0.5, half + 0.3],
          [outer + 0.45, aisle - 0.5, -half - 0.3],
          [nave, aisle + 1.45, -half - 0.3],
          [nave, aisle + 1.45, half + 0.3],
          tiles,
          1,
        );
        w.quad(
          [outer + 0.45, aisle - 0.5, -half - 0.3],
          [outer + 0.45, aisle - 0.5, half + 0.3],
          [nave, aisle - 0.5, half + 0.3],
          [nave, aisle - 0.5, -half - 0.3],
          paint('planks', WOOD_DARK),
          0.35,
        );
        for (const e of [-1, 1]) {
          const z = e * half;
          const a: V3 = [nave, 0.3, z];
          const b: V3 = [outer, 0.3, z];
          const c: V3 = [outer, aisle - 0.4, z];
          const d: V3 = [nave, aisle + 1.4, z];
          if (e > 0) w.quad(a, b, c, d, lime, 0.9);
          else w.quad(b, a, d, c, lime, 0.9);
        }
      });
    }
    // Ridge runs front to back: its −x end is the street gable.
    w.at(0, 0, 0, Math.PI / 2, () => {
      gableRoof(w, { ...roof, verge: [0, 0.3] }, far);
      gableWall(w, roof, 1, lime, far);
    });
  });
  // Street front: raised gable with the rose window, pinnacles and the golden anchor.
  w.at(0, 0, front, 0, () => {
    const top = roofLine(roof, 0) + 0.7;
    const portal = archPoints(2.5, 2.7, 4.2, far ? 4 : 8, true);
    w.at(0, 0.6, 0, 0, () =>
      archedWall(w, -nave - 0.25, nave + 0.25, 0, wall - 0.6, 0, [{ x: 0, outline: portal }], lime),
    );
    w.poly(
      [
        [-nave - 0.25, wall, 0],
        [nave + 0.25, wall, 0],
        [0, top, 0],
      ],
      lime,
      0.9,
    );
    w.poly(
      [
        [nave + 0.25, wall, -0.5],
        [-nave - 0.25, wall, -0.5],
        [0, top, -0.5],
      ],
      lime,
      0.8,
    );
    for (const s of [-1, 1]) {
      const a: V3 = [s * (nave + 0.42), wall - 0.12, 0.14];
      const b: V3 = [0, top + 0.18, 0.14];
      const c: V3 = [0, top + 0.18, -0.6];
      const d: V3 = [s * (nave + 0.42), wall - 0.12, -0.6];
      if (s > 0) w.quad(a, d, c, b, smooth);
      else w.quad(d, a, b, c, smooth);
      const a2: V3 = [a[0], a[1] - 0.3, 0.14];
      const b2: V3 = [0, b[1] - 0.36, 0.14];
      if (s > 0) w.quad(b2, a2, a, b, smooth);
      else w.quad(a2, b2, b, a, smooth);
      // Corner pinnacles.
      const px = s * (nave + 0.35);
      w.box(px - 0.45, px + 0.45, 0.3, wall + 0.9, -0.55, 0.35, lime, 'rltfk');
      w.at(px, 0, -0.1, Math.PI / 4, () =>
        w.revolve(
          [
            [0.62, wall + 0.9],
            [0.42, wall + 1.3],
            [0, wall + 3.3],
          ],
          4,
          smooth,
          { facets: true },
        ),
      );
      if (!far) finial(w, px, wall + 3.15, -0.1, 0.8);
    }
    archTunnel(w, 0, 0.6, portal, -0.9, 0, smooth, 0.6);
    for (let i = 0; i < (far ? 1 : 3); i++) {
      const ring = archPoints(2.5 + i * 0.5, 2.7, 4.2 + i * 0.3, far ? 4 : 8, true);
      archBand(w, 0, 0.6, ring, 0.2, 0.1 + i * 0.08, paint('plaster', i % 2 ? 0xb8ad97 : 0xe2dac8));
    }
    w.at(0, 0.6, -0.9, 0, () =>
      archFill(w, 0, 0, 0, portal, paint('planks', TOWN_BLUE), false, 0.75),
    );
    // Rose window.
    const cy = wall - 0.25;
    w.poly(
      circlePoints(1.75, far ? 12 : 24, 0.08).map(([x, y, z]): V3 => [x, y + cy, z]),
      smooth,
      0.95,
    );
    const rose = circlePoints(1.45, far ? 12 : 24, 0.11);
    w.poly(
      rose.map(([x, y, z]): V3 => [x, y + cy, z]),
      paint('beam', 0xe2dac8, 'rose', 1),
      1,
      rose.map(([x, y]): V2 => [x / 2.9 + 0.5, y / 2.9 + 0.5]),
    );
    anchor(w, 0, wall + (top - wall) * 0.52, 0.06, 1.7, gold);
    finial(w, 0, top + 0.1, -0.2, 1.4);
  });
  // Lanterns beside the portal, two broad steps and a processional way of slabs through the garden.
  if (!far)
    w.at(0, 0, front, 0, () => {
      for (const s of [-1, 1]) wallLantern(w, s * 2.05, 2.6);
    });
  for (const [out, top, half] of [
    [0.75, 0.13, 3.4],
    [0.38, 0.26, 3.1],
  ] as const)
    w.box(-half, half, -0.2, top, hd, hd + out, paint('stone', TRIM_STONE), 'rltf', 0.95);
  if (!far)
    w.detail(() => {
      for (let i = 0; i < 9; i++) {
        for (const s of [-1, 0, 1]) {
          const z = hd + 0.85 + i * 0.68;
          const shift = i % 2 ? 0.5 : 0;
          const x = s * 1.02 + (shift ? 0.25 : -0.25);
          const p = paint('stone', shade(0xbcbab4, 0.88 + 0.2 * plan.hash(80 + i * 3 + s)));
          w.quad(
            [x - 0.48, 0.03, z + 0.31],
            [x + 0.48, 0.03, z + 0.31],
            [x + 0.48, 0.03, z - 0.31],
            [x - 0.48, 0.03, z - 0.31],
            p,
          );
        }
      }
    });
  // Portico: two pairs of columns before the portal.
  for (const x of [-nave - 0.1, -2.05, 2.05, nave + 0.1]) {
    w.at(x, 0.6, hd - 0.95, 0, () => {
      w.box(-0.42, 0.42, 0, 0.35, -0.42, 0.42, smooth, 'rltfk');
      w.revolve(
        [
          [0.3, 0.35],
          [0.26, 3.5],
          [0.42, 3.8],
        ],
        far ? 6 : 10,
        smooth,
      );
      w.box(-0.44, 0.44, 3.8, 4.0, -0.44, 0.44, smooth, 'rlfkb');
    });
  }
  w.box(-nave - 0.7, nave + 0.7, 4.6, 5.05, hd - 1.45, hd - 0.45, smooth, 'rltbfk');
  const porch: RoofShape = {
    half: nave + 0.6,
    span: 0.9,
    y: 5.0,
    rise: 1.0,
    eave: 0.2,
    verge: [0.15, 0.15],
    hip: [1, 1],
    sag: 0,
    look,
    board: 0xcfc4ad,
    plain: true,
  };
  w.at(0, 0, (hd - 0.95 + front) / 2, 0, () =>
    gableRoof(w, { ...porch, span: (hd - 0.45 - front) / 2 + 0.1 }, true),
  );
  if (moving) {
    for (const s of [-1, 1]) {
      moving.at(s * (nave * 0.62 + 0.55), 0, front, 0, () =>
        wallBanner(moving, 0, wall - 0.4, 0.9, 3.4, s < 0 ? BEACON_RED : TOWN_BLUE, s),
      );
    }
  }
  // Apse and flèche.
  w.at(0, 0, back, 0, () => {
    const r = nave * 0.86;
    w.revolve(
      [
        [r, 0.3],
        [r, wall - 1.2],
      ],
      far ? 6 : 12,
      lime,
      { arc: [Math.PI / 2, Math.PI * 1.5], ao: (_, up) => (up ? 0.75 : 0.95) },
    );
    w.revolve(
      [
        [r + 0.4, wall - 1.35],
        [0.02, wall + 2.2],
      ],
      far ? 6 : 12,
      paint(look.layer, look.tint),
      { arc: [Math.PI / 2, Math.PI * 1.5] },
    );
    if (!far) {
      for (const a of [0.7, 1, 1.3]) {
        const yaw = Math.PI * a;
        w.at(Math.sin(yaw) * r, 0, Math.cos(yaw) * r, yaw, () => {
          const arch = archPoints(0.9, 2.4, 3.2, 6, true);
          archFill(w, 0, 1.7, 0.06, arch, paint('plaster', 0xe2dac8, 'rose', 0.6 + a * 0.2), true);
          archBand(w, 0, 1.7, arch, 0.15, 0.14, smooth);
        });
      }
    }
  });
  const ridge = wall + roof.rise;
  w.at(0, 0, back + length * 0.42, 0, () => {
    w.box(-0.75, 0.75, ridge - 0.9, ridge + 1.7, -0.75, 0.75, smooth, 'rlfk', 0.95);
    for (const side of SIDES) {
      onSide(w, side, 1.5, 1.5, () =>
        archFill(
          w,
          0,
          ridge + 0.2,
          0.02,
          archPoints(0.8, 0.7, 1.15, far ? 2 : 5, true),
          paint('plaster', 0x2a2522),
          false,
          0.6,
        ),
      );
    }
    w.at(0, 0, 0, Math.PI / 4, () =>
      w.revolve(
        [
          [1.35, ridge + 1.6],
          [0.85, ridge + 2.4],
          [0, ridge + 6.4],
        ],
        4,
        paint(look.layer, shade(look.tint, 1.08)),
        { facets: true },
      ),
    );
    finial(w, 0, ridge + 6.2, 0, 1.3);
  });
}

// --- inn --------------------------------------------------------------------------------------------

function inn(context: KitContext): void {
  const { plan, w, moving, far } = context;
  const { width, depth, hash } = plan;
  const hw = width / 2 - 0.1;
  const hd = depth / 2 - 0.35;
  const beam = 0x5d4a3a;
  const infill = limewash(0xeee2c8);
  const stone = paint('stone', 0xb0aea6);
  const tops = [3.2, 5.9, 8.5];
  const outs = [0, 0.4, 0.8];
  plinth(context, hw, -hd, hd, 0.45);
  cutRoom(w, hw, -hd, hd);
  const roof: RoofShape = {
    half: hw,
    span: hd + 0.4,
    y: tops[2] as number,
    rise: 5.2,
    eave: 0.5,
    verge: [0.45, 0.45],
    hip: [0.42, 0.42],
    sag: 0.22,
    look: { tint: 0xad6e59, layer: 'tiles' },
    board: beam,
  };
  const lit = (salt: number) => glow({ light: hash(salt) * 0.35, frame: 0xcdb990, lattice: true });
  tops.forEach((y1, s) => {
    const y0 = s === 0 ? 0 : (tops[s - 1] as number);
    const out = outs[s] as number;
    const deep = hd * 2 + out;
    w.at(0, 0, out / 2, 0, () => {
      for (const side of SIDES) {
        const half = side % 2 === 0 ? hw : deep / 2;
        const top = s === 2 && side % 2 === 0 ? plateOf(roof) : y1;
        onSide(w, side, hw * 2, deep, () => {
          w.panel(-half, half, y0, top, 0, s === 0 ? stone : infill, 0.95, side === 0 ? 0.68 : 0.8);
          const openings: Opening[] = [];
          if (side !== 0) {
            bays(half, 4).forEach((x, i) => {
              if (plan.coveredTo(side, x) > y0 + 1 || hash(150 + side * 9 + s * 4 + i) < 0.2)
                return;
              windowPart(
                w,
                x,
                y0 + 0.9,
                0.86,
                1.15,
                lit(170 + side * 9 + s * 4 + i),
                far || side === 2,
              );
              openings.push({ x0: x - 0.43, x1: x + 0.43, y0: y0 + 0.9, y1: y0 + 2.05 });
            });
          }
          if (s > 0 && side !== 0)
            timberStorey(
              w,
              half,
              y0,
              y1,
              openings,
              beam,
              (k) => hash(k + s * 31 + side),
              far || side === 2,
            );
        });
      }
    });
    onSide(w, 0, hw * 2, (hd + out) * 2, () => {
      if (s > 0) jetty(w, hw, y0, 0.4, beam, far);
      const openings: Opening[] = [];
      bays(hw - 0.2, 5).forEach((x, i) => {
        if (s === 0 && i === 2) {
          doorPart(
            w,
            x,
            0.4,
            1.7,
            2.35,
            { paint: 0x8f5548, frame: beam, stone: true, arched: true, steps: 2 },
            far,
          );
          if (!far) for (const e of [-1, 1]) wallLantern(w, x + e * 1.35, 2.15);
          return;
        }
        const wide = s === 0 ? 1.5 : 1.12;
        const h = s === 0 ? 1.35 : 1.3;
        windowPart(
          w,
          x,
          y0 + (s === 0 ? 1.05 : 0.88),
          wide,
          h,
          {
            ...lit(120 + s * 7 + i),
            ...(s === 0 ? { stone: true } : {}),
            ...(s === 2 ? { flowers: FLOWER_TINTS[(i % 2) * 2] } : {}),
          },
          far,
        );
        openings.push({ x0: x - wide / 2, x1: x + wide / 2, y0: y0 + 0.88, y1: y0 + 2.2 });
      });
      if (s > 0) timberStorey(w, hw, y0, y1, openings, beam, (k) => hash(k + s * 17), far);
      if (s === 1) gallery(w, -hw + 0.3, hw - 0.3, y0 + 0.04, 1.25, 2.35, 0x5b4636, far, 5);
    });
  });
  w.at(0, 0, 0.4, 0, () => {
    gableRoof(w, roof, far);
    for (const end of [0, 1] as const) gableWall(w, roof, end, infill, far);
    for (const x of [-hw * 0.68, hw * 0.68]) dormer(w, roof, x, lit(140), infill, far);
    w.at(0, 0, 0, Math.PI, () => {
      for (const x of [-hw * 0.5, 0.2, hw * 0.55]) dormer(w, roof, x, lit(141), infill, far);
    });
    chimney(w, -hw * 0.42, -1.2, roofLine(roof, 1.2), roof.y + roof.rise + 1.1, hash, far);
    chimney(
      w,
      hw * 0.5,
      -0.9,
      roofLine(roof, 0.9),
      roof.y + roof.rise + 1.3,
      (k) => hash(k + 9),
      far,
    );
  });
  // Cross gable over the door with the golden anchor of the house.
  const cross: RoofShape = {
    ...roof,
    half: (hd + 1.2) / 2,
    span: 2.7,
    rise: 3.6,
    eave: 0.35,
    verge: [0.55, 0],
    hip: [0, 0],
    sag: 0,
  };
  w.at(0, 0, hd + 0.86 - cross.half, Math.PI / 2, () => {
    gableRoof(w, cross, far);
    gableWall(w, cross, 0, infill, far);
  });
  onSide(w, 0, hw * 2, (hd + 0.88) * 2, () => {
    w.panel(
      -cross.span,
      cross.span,
      (tops[2] as number) - 0.05,
      plateOf(cross) - 0.1,
      0,
      infill,
      0.8,
    );
    w.strut(
      -cross.span,
      roof.y + 0.1,
      cross.span,
      roof.y + 0.1,
      0.24,
      0,
      0.06,
      paint('beam', beam),
      !far,
    );
    if (!far) {
      for (const s of [-1, 1]) {
        w.strut(s * 2.2, roof.y + 0.2, s * 0.9, roof.y + 1.9, 0.15, 0, 0.05, paint('beam', beam));
        w.strut(s * 1.0, roof.y + 0.2, s * 1.0, roof.y + 2.3, 0.15, 0, 0.055, paint('beam', beam));
      }
      w.poly(
        circlePoints(0.98, 16, 0.08).map(([x, y, z]): V3 => [x, y + roof.y + 1.3, z]),
        paint('planks', TOWN_BLUE),
      );
    }
    anchor(w, 0, roof.y + 1.3, 0.12, 1.55, gold);
  });
  if (moving) flag(moving, 0, roof.y + roof.rise - 0.4, 0.4, 3.2, 0xb8432f, 0.7);
}

// --- smithy -----------------------------------------------------------------------------------------

function smithy(context: KitContext): void {
  const { plan, w, far } = context;
  const { width, depth, height, hash } = plan;
  const hw = width / 2;
  const hd = depth / 2;
  const porch = 3.9;
  const body = hd - porch;
  const stone = paint('stone', 0x8f8a80);
  const beam = 0x43342a;
  const wall = 3.5;
  plinth(context, hw, -hd, body, 0.5);
  cutRoom(w, hw, -hd, body);
  const roof: RoofShape = {
    half: hw,
    span: (body + hd) / 2,
    y: wall,
    rise: height - wall,
    eave: 0.35,
    verge: [0.4, 0.4],
    hip: [0.3, 0.3],
    sag: 0.2,
    look: { tint: 0x7d6c5b, layer: 'slate' },
    board: beam,
  };
  const mid = (body - hd) / 2;
  const planks = paint('planks', WOOD_GREY);
  w.at(0, 0, mid, 0, () => {
    for (const side of SIDES) {
      const half = side % 2 === 0 ? hw : roof.span;
      onSide(w, side, width, roof.span * 2, () => {
        w.panel(
          -half,
          half,
          0,
          side % 2 === 0 ? plateOf(roof) : wall,
          0,
          stone,
          side === 0 ? 0.55 : 0.95,
          side === 0 ? 0.35 : 0.8,
        );
        if (side === 0) return;
        for (const x of bays(half, 2))
          if (plan.coveredTo(side, x) < 1.5)
            windowPart(w, x, 1.2, 0.95, 1.1, glow({ light: hash(20 + side), stone: true }), far);
      });
    }
    gableRoof(w, roof, far);
    for (const end of [0, 1] as const) {
      gableWall(w, roof, end, planks, far);
    }
  });
  // Porch roof on posts.
  const y1 = 4.15;
  const y0 = 2.75;
  const z1 = hd + 0.35;
  const tiles = paint('slate', 0x7d6c5b);
  w.quad(
    [-hw - 0.4, y0, z1],
    [hw + 0.4, y0, z1],
    [hw + 0.4, y1, body],
    [-hw - 0.4, y1, body],
    tiles,
  );
  w.quad(
    [hw + 0.4, y0 - 0.1, z1],
    [-hw - 0.4, y0 - 0.1, z1],
    [-hw - 0.4, y1 - 0.1, body],
    [hw + 0.4, y1 - 0.1, body],
    paint('planks', WOOD_DARK),
    0.4,
  );
  w.quad(
    [-hw - 0.4, y0 - 0.18, z1],
    [hw + 0.4, y0 - 0.18, z1],
    [hw + 0.4, y0, z1],
    [-hw - 0.4, y0, z1],
    paint('beam', beam),
  );
  const oak = paint('beam', beam);
  for (const s of [-1, 1]) {
    const x = s * (hw + 0.4);
    const a: V3 = [x, y0 - 0.18, z1];
    const b: V3 = [x, y1 - 0.18, body];
    const c: V3 = [x, y1, body];
    const d: V3 = [x, y0, z1];
    if (s > 0) w.quad(a, b, c, d, oak);
    else w.quad(b, a, d, c, oak);
  }
  // The posts leave the forge free: nobody works behind a post.
  const fx = -hw * 0.42;
  for (const x of [-hw + 0.25, fx + 2.05, hw * 0.52, hw - 0.25]) {
    w.box(x - 0.24, x + 0.24, -0.4, 0.5, hd - 0.58, hd - 0.1, rubble, 'rltfk');
    w.box(x - 0.13, x + 0.13, 0.5, y0, hd - 0.47, hd - 0.21, oak, 'rlfk');
    if (!far) {
      for (const s of [-1, 1])
        w.strut(x + s * 0.1, y0 - 0.85, x + s * 0.8, y0 - 0.12, 0.13, hd - 0.4, 0.08, oak, true);
    }
  }
  w.box(-hw, hw, y0 - 0.12, y0 + 0.08, hd - 0.48, hd - 0.2, oak, 'fkb');
  smithyForge(context, fx, body);
  const stack = height + 1.8;
  w.box(
    fx - 0.62,
    fx + 0.62,
    3.2,
    stack,
    body - 0.35,
    body + 0.8,
    paint('brick', 0x9c7768),
    'rlfk',
  );
  w.box(
    fx - 0.74,
    fx + 0.74,
    stack,
    stack + 0.25,
    body - 0.47,
    body + 0.92,
    paint('plaster', 0x8f8578),
    'rltbfk',
  );
  if (far) return;
  // Anvil on its block, water trough, tools on the wall.
  const ax = fx + 2.6;
  w.box(ax - 0.28, ax + 0.28, 0, 0.55, hd - 2.3, hd - 1.8, paint('beam', WOOD_DARK), 'rltfk');
  w.box(ax - 0.16, ax + 0.16, 0.55, 0.72, hd - 2.2, hd - 1.9, iron, 'rlfk');
  w.box(ax - 0.42, ax + 0.42, 0.72, 0.9, hd - 2.22, hd - 1.88, iron, 'rltbfk');
  w.box(hw - 2.4, hw - 0.9, 0, 0.6, body + 0.2, body + 0.85, planks, 'rlf');
  w.quad(
    [hw - 2.35, 0.5, body + 0.8],
    [hw - 0.95, 0.5, body + 0.8],
    [hw - 0.95, 0.5, body + 0.2],
    [hw - 2.35, 0.5, body + 0.2],
    paint('plaster', 0x2c4650),
  );
  w.at(0, 0, body, 0, () => {
    w.strut(0.6, 2.3, hw - 0.6, 2.3, 0.1, 0, 0.1, oak, true);
    for (let i = 0; i < 6; i++) {
      const x = 0.9 + i * 0.52;
      w.strut(x, 2.3, x + 0.04 * (i % 3), 1.4 + 0.12 * (i % 2), 0.06, 0.04, 0.08, iron);
      w.box(
        x - 0.13,
        x + 0.13,
        1.3 + 0.12 * (i % 2),
        1.48 + 0.12 * (i % 2),
        0.05,
        0.17,
        iron,
        'rlfb',
      );
    }
    doorPart(w, hw * 0.28 - 1.2, 0.05, 1.1, 2.1, { paint: 0x5b4636, frame: beam, steps: 0 });
  });
}

// --- warehouse and shed -----------------------------------------------------------------------------

function warehouse(context: KitContext): void {
  const { plan, w, moving, far } = context;
  const { width, depth, height, hash } = plan;
  const hw = width / 2 - 0.06;
  const hd = depth / 2 - 0.1;
  const base = 3.3;
  const wall = 5.4;
  const stone = paint('stone', shade(STONE_TINTS[2], 0.95 + 0.15 * hash(1)));
  const boards = paint(
    'planks',
    [0x8a6a4a, 0x7a6552, 0x94704a][Math.floor(hash(2) * 3)] ?? 0x8a6a4a,
  );
  const beam = BEAM_TINTS[Math.floor(hash(3) * 3)] ?? BEAM_TINTS[0];
  const oak = paint('beam', beam);
  plinth(context, hw, -hd, hd, 0.5);
  cutRoom(w, hw, -hd, hd);
  const roof: RoofShape = {
    half: hd,
    span: hw,
    y: wall,
    rise: Math.max(height - wall + 1.1, 4.4),
    eave: 0.45,
    verge: [0.55, 0.35],
    hip: [0.16, 0.3],
    sag: 0.24,
    look: plan.roof,
    board: beam,
  };
  for (const side of SIDES) {
    const half = side % 2 === 0 ? hw : hd;
    const covered = plan.coveredTo(side, 0) > wall;
    onSide(w, side, hw * 2, hd * 2, () => {
      w.panel(-half, half, 0, base, 0, stone, 0.95, 0.9);
      w.panel(-half, half, base, side % 2 === 1 ? plateOf(roof) : wall, 0, boards, 1, 0.75);
      w.strut(-half, base + 0.05, half, base + 0.05, 0.26, 0, 0.07, oak, !far);
      if (covered) return;
      const n = Math.round((half * 2) / 2.6);
      if (!far)
        for (let i = 0; i <= n; i++)
          w.strut(
            -half + 0.1 + ((half * 2 - 0.2) * i) / n,
            base,
            -half + 0.1 + ((half * 2 - 0.2) * i) / n,
            wall,
            0.2,
            0,
            0.05,
            oak,
          );
      if (side === 0) return;
      for (const x of bays(half, 3))
        windowPart(
          w,
          x,
          base + 0.75,
          0.75,
          0.85,
          glow({ light: hash(30 + side + x) }),
          far || side === 2,
        );
    });
  }
  w.at(0, 0, 0, Math.PI / 2, () => {
    gableRoof(w, roof, far);
    for (const end of [0, 1] as const) gableWall(w, roof, end, boards, far);
  });
  if (plan.role === 'hoist_tower') hoistTower(context, hw, hd, roof, boards, beam);
  onSide(w, 0, hw * 2, hd * 2, () => {
    // Gate wide enough for a wagon, loading doors above each other under the hoist.
    const gate = archPoints(3.2, 1.75, 2.85, far ? 4 : 8);
    archFill(w, 0, 0.1, 0.03, gate, paint('planks', plan.paint), false, 0.85);
    if (!far) {
      archBand(w, 0, 0.1, gate, 0.32, 0.14, paint('plaster', shade(TRIM_STONE, 0.92)));
      w.panel(-0.03, 0.03, 0.1, 2.9, 0.045, paint('plaster', 0x221c18));
      for (const s of [-1, 1]) {
        for (const y of [0.7, 1.7]) w.strut(s * 0.15, y, s * 1.45, y, 0.09, 0.03, 0.03, iron);
        windowPart(w, s * (hw - 1.7), 1.25, 0.9, 1.0, glow({ light: hash(8 + s), stone: true }));
        wallLantern(w, s * 2.25, 2.3);
      }
    }
    const hatch = paint('planks', shade(plan.paint, 0.9));
    const limit = roof.y + roof.rise;
    for (const y of [base + 0.45, wall + 0.75]) {
      w.panel(-0.72, 0.72, y, y + 1.55, 0.06, hatch, 0.9);
      if (far) continue;
      w.strut(-0.8, y - 0.02, 0.8, y - 0.02, 0.14, 0, 0.2, oak, true);
      for (const s of [-1, 1]) w.strut(s * 0.8, y, s * 0.8, y + 1.6, 0.13, 0, 0.1, oak, true);
      w.strut(-0.88, y + 1.62, 0.88, y + 1.62, 0.15, 0, 0.1, oak, true);
      w.strut(-0.68, y + 0.05, 0.68, y + 1.5, 0.1, 0.06, 0.02, paint('beam', shade(beam, 1.3)));
    }
    for (const s of [-1, 1]) {
      windowPart(
        w,
        s * 2.1,
        base + 0.7,
        0.8,
        0.95,
        glow({ light: hash(12 + s), shutters: plan.paint }),
        far,
      );
      if (!far) w.strut(s * hw * 0.86, wall + 0.2, s * 1.0, wall + 2.6, 0.17, 0, 0.05, oak);
    }
    w.strut(-hw, wall + 0.06, hw, wall + 0.06, 0.24, 0, 0.07, oak, !far);
    // Hoist beam, wheel, rope and a crate on its way up.
    const by = limit - 1.35;
    w.box(-0.13, 0.13, by, by + 0.26, -0.3, 1.75, oak, 'rltbf');
    if (!far)
      w.quad(
        [-0.02, by - 1.2, 0.02],
        [0.02, by - 1.2, 0.02],
        [0.02, by, 1.2],
        [-0.02, by, 1.2],
        oak,
      );
    if (!moving) return;
    const drop = 2.2 + 1.6 * hash(14);
    const rope = paint('plaster', 0xb49a6a);
    moving.at(0, 0, hd, 0, () =>
      moving.animate(
        {
          kind: 'swing',
          amount: 0.05,
          speed: 0.9,
          phase: hash(15) * 6,
          pivot: [0, by, 1.55],
          axis: [0, 0, 1],
        },
        () => {
          moving.box(-0.025, 0.025, by - drop, by, 1.53, 1.58, rope, 'rlfk');
          moving.box(
            -0.42,
            0.42,
            by - drop - 0.75,
            by - drop - 0.05,
            1.15,
            1.95,
            paint('planks', 0x9c7a4e),
            'rltbfk',
          );
          for (const y of [by - drop - 0.7, by - drop - 0.18])
            moving.box(-0.45, 0.45, y, y + 0.08, 1.12, 1.98, paint('beam', WOOD), 'rlfk');
        },
      ),
    );
  });
}

/** Tall boarded tower behind the ridge with a windlass beam towards the quay: seen from the bay. */
function hoistTower(
  context: KitContext,
  hw: number,
  hd: number,
  roof: RoofShape,
  boards: ReturnType<typeof paint>,
  beam: number,
): void {
  const { w, far } = context;
  const h = 1.7;
  const x = hw - h - 0.4;
  const y = 3;
  const top = roof.y + roof.rise + 3.4;
  const oak = paint('beam', beam);
  w.at(x, 0, -hd * 0.25, 0, () => {
    for (const side of SIDES) {
      onSide(w, side, h * 2, h * 2, () => {
        w.panel(-h, h, y, top, 0, boards, 0.9, 0.8);
        for (const sx of [-1, 1])
          w.strut(sx * (h - 0.1), y, sx * (h - 0.1), top, 0.22, 0, 0.06, oak);
        w.strut(-h, top - 2.6, h, top - 2.6, 0.18, 0, 0.06, oak);
        if (far) return;
        w.strut(-h, top - 5, h, top - 2.6, 0.15, 0, 0.05, oak);
        if (side !== 0) windowPart(w, 0, top - 1.9, 0.7, 0.9, glow({ light: 0.12 * side }));
      });
    }
    onSide(w, 0, h * 2, h * 2, () => {
      w.panel(
        -0.6,
        0.6,
        top - 2.4,
        top - 0.7,
        0.07,
        paint('planks', shade(context.plan.paint, 0.9)),
      );
      w.box(-0.12, 0.12, top - 0.5, top - 0.26, -0.2, 1.9, oak, 'rltbf');
      w.box(-0.02, 0.02, top - 3.6, top - 0.5, 1.68, 1.72, paint('plaster', 0xb49a6a), 'rlfk');
      if (!far)
        w.box(-0.3, 0.3, top - 4.2, top - 3.6, 1.4, 2.0, paint('planks', 0x9c7a4e), 'rltbfk');
    });
    w.at(0, 0, 0, Math.PI / 2, () => {
      const cap: RoofShape = {
        half: h,
        span: h,
        y: top,
        rise: 2.3,
        eave: 0.4,
        verge: [0.5, 0.4],
        hip: [0.35, 0.35],
        sag: 0,
        look: { tint: 0x6d7f90, layer: 'slate' },
        board: beam,
        plain: true,
      };
      gableRoof(w, cap, far);
      for (const end of [0, 1] as const) gableWall(w, cap, end, boards, far);
    });
  });
}

function shed(context: KitContext): void {
  const { plan, w, far } = context;
  const { width, depth, height, hash } = plan;
  const hw = width / 2 - 0.1;
  const hd = depth / 2 - 0.1;
  const wall = 2.05;
  const boards = paint(
    'planks',
    [0x8a7b68, 0x7d6a52, 0x91785a, 0x6f6458][Math.floor(hash(1) * 4)] ?? 0x8a7b68,
  );
  const across = hash(2) < 0.5;
  const roof: RoofShape = {
    half: across ? hd : hw,
    span: across ? hw : hd,
    y: wall,
    rise: Math.max(height - wall, 1.1) + 0.3 * hash(3),
    eave: 0.3,
    verge: [0.28, 0.28],
    hip: [0, 0],
    sag: 0.12,
    look: hash(4) < 0.5 ? { tint: 0x776654, layer: 'slate' } : plan.roof,
    board: WOOD_DARK,
    plain: true,
  };
  w.box(
    -hw - 0.05,
    hw + 0.05,
    -context.foundation - 0.2,
    0.22,
    -hd - 0.05,
    hd + 0.05,
    rubble,
    'rlfk',
  );
  cutRoom(w, hw, -hd, hd);
  for (const side of SIDES) {
    const half = side % 2 === 0 ? hw : hd;
    onSide(w, side, hw * 2, hd * 2, () => w.panel(-half, half, 0.1, wall, 0, boards, 0.9, 0.75));
  }
  w.at(0, 0, 0, across ? Math.PI / 2 : 0, () => {
    gableRoof(w, roof, true);
    for (const end of [0, 1] as const) gableWall(w, roof, end, boards, true);
  });
  onSide(w, 0, hw * 2, hd * 2, () => {
    const door = (hash(5) - 0.5) * hw * 0.8;
    doorPart(w, door, 0.05, 1.05, 1.85, { paint: shade(plan.paint, 0.85), frame: WOOD_DARK }, true);
    if (far || hash(6) > 0.4) return;
    // On the wider side of the door, never over it.
    const plant =
      door > 0
        ? { x0: -hw - 0.02, x1: door - 0.4, top: wall * 0.98 }
        : { x0: door + 0.4, x1: hw + 0.02, top: wall * 0.98 };
    const opening = { x0: door - 0.53, x1: door + 0.53, y0: 0, y1: 2 };
    ivy(w, plant, 0, wall, [opening], hash);
  });
}

// --- windmill ---------------------------------------------------------------------------------------

function windmill(context: KitContext): void {
  const { plan, w, moving, far } = context;
  const { height } = plan;
  const r = plan.width / 2 - 0.3;
  const segments = far ? 8 : 16;
  const top = height * 0.7;
  const deck = 3.5;
  const at = (y: number) => r - (r - 2.75) * (y / top);
  w.revolve(
    [
      [r + 0.35, -context.foundation - 0.3],
      [r + 0.12, 0.8],
      [at(deck), deck],
      [2.75, top],
      [3.05, top + 0.25],
    ],
    segments,
    (k) => (k === 0 ? rubble : k === 1 ? paint('stone', WALL_STONE) : limewash(WHITEWASH)),
    { ao: (k, up) => (k === 2 && up ? 0.8 : k === 3 ? 0.6 : 1) },
  );
  cutRound(w, at(0.75) + 0.12, segments, at(0.75) - 0.35, WALL_STONE);
  // Stage for turning the sails.
  w.revolve(
    [
      [at(deck), deck - 0.15],
      [at(deck) + 1.25, deck - 0.1],
      [at(deck) + 1.25, deck + 0.05],
      [at(deck), deck + 0.08],
    ],
    segments,
    paint('planks', WOOD),
    { ao: (k) => (k === 0 ? 0.4 : 1) },
  );
  if (!far) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const rr = at(deck) + 1.15;
      w.at(Math.sin(a) * rr, deck, Math.cos(a) * rr, a, () => {
        const half = rr * Math.tan(Math.PI / 16);
        w.box(-0.05, 0.05, 0, 0.95, -0.05, 0.05, paint('beam', WOOD), 'rlfk');
        w.box(-half, half, 0.85, 0.95, -0.04, 0.04, paint('beam', WOOD), 'tfk');
        w.quad(
          [0.05, -1.2, -1.15],
          [0.05, -0.12, -0.1],
          [0.05, 0, -0.25],
          [0.05, -1.0, -1.15],
          paint('beam', WOOD_DARK),
        );
        w.quad(
          [-0.05, -0.12, -0.1],
          [-0.05, -1.2, -1.15],
          [-0.05, -1.0, -1.15],
          [-0.05, 0, -0.25],
          paint('beam', WOOD_DARK),
        );
      });
    }
  }
  for (const [yaw, y] of [
    [0, 5.0],
    [1.7, 6.2],
    [Math.PI, 5.4],
    [-1.7, 6.8],
  ] as const) {
    w.at(Math.sin(yaw) * (at(y) + 0.02), 0, Math.cos(yaw) * (at(y) + 0.02), yaw, () =>
      windowPart(w, 0, y, 0.8, 1.05, glow({ light: 0.4, frame: 0x7a5a3c, stone: true }), far),
    );
  }
  // The door stands upright in a stone porch, the wall leans away behind it.
  w.at(0, 0, at(2.4), 0, () => {
    const outline = archPoints(1.35, 1.7, 2.4, far ? 3 : 6);
    const out = at(0) - at(2.4) + 0.55;
    archFill(w, 0, 0.15, out - 0.12, outline, paint('planks', 0x4f776d), false, 0.8);
    if (!far) archBand(w, 0, 0.15, outline, 0.3, out, paint('stone', TRIM_STONE));
    w.box(-0.95, 0.95, -0.2, 0.15, 0, out + 0.5, paint('stone', TRIM_STONE), 'rltf');
  });
  // Boat-shaped cap with the wind shaft.
  const cap = top + 0.2;
  w.revolve(
    [
      [3.3, cap],
      [2.75, cap + 1.7],
      [1.5, cap + 3.1],
      [0, cap + 3.9],
    ],
    segments,
    paint('slate', 0x6f5a47),
  );
  finial(w, 0, cap + 3.8, 0, 1.1);
  const hub: V3 = [0, cap + 1.35, 4.0];
  w.box(-0.24, 0.24, hub[1] - 0.24, hub[1] + 0.24, 2.0, 3.9, paint('beam', WOOD_DARK), 'rltbf');
  // Tail pole to the ground.
  if (!far)
    w.quad(
      [-0.08, 0.4, -7.2],
      [-0.08, cap + 0.6, -2.7],
      [0.08, cap + 0.6, -2.7],
      [0.08, 0.4, -7.2],
      paint('beam', WOOD_DARK),
    );
  const sails = moving ?? w;
  const draw = () => {
    for (let i = 0; i < 4; i++) {
      sails.roll(hub[0], hub[1], hub[2], (i * Math.PI) / 2 + 0.4, () => sail(sails, far));
    }
    sails.box(
      -0.34,
      0.34,
      hub[1] - 0.34,
      hub[1] + 0.34,
      hub[2] - 0.2,
      hub[2] + 0.22,
      paint('beam', WOOD_DARK),
      'rltbfk',
    );
  };
  if (moving) moving.animate({ kind: 'spin', speed: 0.42, pivot: hub, axis: [0, 0, 1] }, draw);
  else draw();
}

/** One sail along local +y: spar, lattice and the canvas half drawn over it. */
function sail(w: KitWriter, far: boolean): void {
  const oak = paint('beam', WOOD);
  const canvas = paint('plaster', 0xe7dcc0, 'cloth', 0);
  const r0 = 1.1;
  const r1 = 6.6;
  w.box(-0.09, 0.09, 0, r1, -0.08, 0.08, oak, 'rltfk');
  w.quad([0.09, r0, 0.04], [1.45, r0, 0.16], [1.35, r1 - 0.1, 0.1], [0.09, r1 - 0.1, 0.04], canvas);
  w.quad(
    [1.45, r0, 0.14],
    [0.09, r0, 0.02],
    [0.09, r1 - 0.1, 0.02],
    [1.35, r1 - 0.1, 0.08],
    canvas,
    0.8,
  );
  if (far) return;
  for (let i = 0; i <= 7; i++) {
    const y = r0 + ((r1 - r0 - 0.1) * i) / 7;
    w.box(-0.42, 1.48, y - 0.03, y + 0.03, 0.09, 0.15, oak, 'fkt');
  }
  w.box(-0.44, -0.38, r0, r1 - 0.1, 0.08, 0.15, oak, 'fkl');
  w.box(1.4, 1.47, r0, r1 - 0.1, 0.1, 0.18, oak, 'fkr');
}

// --- lighthouse -------------------------------------------------------------------------------------

function lighthouse(context: KitContext): void {
  const { plan, w, moving, far } = context;
  const { height } = plan;
  const segments = far ? 12 : 24;
  const deck = height * 0.775;
  const r0 = 3.15;
  const r1 = 1.95;
  const at = (y: number) => r1 + (r0 - r1) * (1 - y / deck) ** 1.25;
  const white = limewash(0xf2eee4);
  const red = paint('plaster', BEACON_RED);
  const cuts = [0.9, 0.2, 0.36, 0.56, 0.72].map((s, i) => (i === 0 ? 0.9 : s * deck));
  const profile: V2[] = [
    [r0 + 0.75, -context.foundation - 0.6],
    [r0 + 0.45, 0.9],
    ...cuts.map((y): V2 => [at(y), y]),
    [r1, deck - 0.7],
    [r1 + 0.95, deck],
  ];
  // Two dark red bands on whitewash.
  w.revolve(
    profile,
    segments,
    (k) =>
      k === 0 ? rubble : k === 1 ? paint('stone', TRIM_STONE) : k === 3 || k === 5 ? red : white,
    {
      ao: (k, up) =>
        k === profile.length - 2 ? (up ? 0.6 : 0.75) : k === profile.length - 3 && up ? 0.8 : 1,
    },
  );
  cutRound(w, r0 + 0.5, segments, r0 - 0.4, TRIM_STONE);
  // Gallery.
  const rail = r1 + 1.05;
  w.revolve(
    [
      [rail, deck],
      [rail, deck + 0.2],
      [1.2, deck + 0.24],
    ],
    segments,
    paint('stone', TRIM_STONE),
  );
  const posts = far ? 0 : 18;
  for (let i = 0; i < posts; i++) {
    const a = (i / posts) * Math.PI * 2;
    const half = (rail - 0.08) * Math.tan(Math.PI / posts);
    w.at(Math.sin(a) * (rail - 0.08), deck + 0.2, Math.cos(a) * (rail - 0.08), a, () => {
      w.box(-0.035, 0.035, 0, 1.05, -0.035, 0.035, iron, 'rlfk');
      w.box(-half, half, 1.0, 1.07, -0.035, 0.035, iron, 'tfk');
      w.box(-half, half, 0.5, 0.55, -0.02, 0.02, iron, 'fk');
    });
  }
  // Lantern room: glass between iron ribs under a red dome; its middle lies at 0.86 of the height,
  // where the beam starts (`town-emitters.ts`).
  const lamp = deck + 0.24;
  const glass = height * 0.105;
  w.revolve(
    [
      [1.42, lamp],
      [1.42, lamp + 0.55],
    ],
    segments,
    white,
  );
  w.revolve(
    [
      [1.32, lamp + 0.55],
      [1.32, lamp + 0.55 + glass],
    ],
    far ? 8 : 12,
    paint('plaster', 0xffe2a8, 'lamp', 1),
    { facets: true },
  );
  for (let i = 0; i < (far ? 0 : 12); i++) {
    const a = (i / 12) * Math.PI * 2;
    w.at(Math.sin(a) * 1.35, lamp + 0.55, Math.cos(a) * 1.35, a, () =>
      w.box(-0.045, 0.045, 0, glass, -0.05, 0.05, iron, 'rlf'),
    );
  }
  const dome = lamp + 0.55 + glass;
  w.revolve(
    [
      [1.85, dome - 0.1],
      [1.72, dome + 0.2],
      [1.2, dome + 1.0],
      [0.5, dome + 1.5],
      [0, dome + 1.62],
    ],
    segments,
    paint('plaster', BEACON_RED),
  );
  finial(w, 0, dome + 1.5, 0, 1.7);
  // Windows winding up the shaft, the door, the keeper's cottage leaning on the tower.
  [
    [0.1, 4.2],
    [1.3, 7.4],
    [2.5, 10.6],
    [3.9, 13.6],
    [5.2, 16.2],
  ].forEach(([yaw, y]) => {
    const a = yaw as number;
    const h = y as number;
    const r = at(h) + 0.02;
    w.at(Math.sin(a) * r, 0, Math.cos(a) * r, a, () =>
      windowPart(w, 0, h, 0.62, 1.05, glow({ stone: true, light: 0.1 }), far),
    );
  });
  w.at(0, 0, at(1.6) + 0.18, 0, () =>
    doorPart(
      w,
      0,
      0.55,
      1.2,
      2.2,
      { paint: TOWN_BLUE, frame: WOOD_DARK, stone: true, arched: true, steps: 2 },
      far,
    ),
  );
  w.at(r0 + 0.35, 0, -1.6, Math.PI / 2, () => {
    const roof: RoofShape = {
      half: 2.6,
      span: 2.1,
      y: 2.6,
      rise: 2.3,
      eave: 0.35,
      verge: [0.35, 0.35],
      hip: [0, 0],
      sag: 0.1,
      look: { tint: 0x9f6957, layer: 'tiles' },
      board: WHITEWASH,
    };
    w.box(-2.68, 2.68, -context.foundation - 0.5, 0.4, -2.18, 2.18, rubble, 'rltfk');
    for (const side of SIDES) {
      const half = side % 2 === 0 ? 2.6 : 2.1;
      onSide(w, side, 5.2, 4.2, () => {
        w.panel(
          -half,
          half,
          0,
          side % 2 === 0 ? plateOf(roof) : 2.6,
          0,
          paint('plaster', 0xe9e2d2),
          0.95,
          0.75,
        );
        if (side !== 2)
          for (const x of side === 0 ? [-1.6, 1.6] : [0])
            windowPart(w, x, 1.1, 0.8, 1.0, glow({ shutters: TOWN_BLUE, light: 0.2 }), far);
        if (side === 0)
          doorPart(w, 0, 0.35, 1.05, 2.0, { paint: 0x8f5548, frame: WOOD_DARK, steps: 1 }, far);
      });
    }
    gableRoof(w, roof, far);
    for (const end of [0, 1] as const) gableWall(w, roof, end, paint('plaster', 0xe9e2d2), far);
    chimney(w, 1.5, -0.6, roofLine(roof, 0.6), 5.7, plan.hash, far);
  });
  if (moving) flag(moving, rail - 0.2, deck + 0.2, -0.4, 2.6, FLAG_BLUE, 2.4);
}
