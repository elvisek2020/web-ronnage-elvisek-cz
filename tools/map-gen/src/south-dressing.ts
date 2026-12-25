/**
 * M6.3 small props of Kotvín (docs/milestones/M6.3.md §4.4, §5.1): lamp posts, clutter, shop signs,
 * clothes lines, the two gardens, yards and the harbour. Only `garden_bed`, `hedge`, `planter`,
 * `hay_stack`, `crane` and trees block; the rest is visual. Random choices hash the house id or the
 * position, never an index of a list, so one more house never repaints the others.
 */
import type { PropModel } from '@ronnage/content-schema';
import { distanceToRect, GROUND_INDEX, inRect } from './canvas';
import { rect, type Rect } from './layout';
import { hashInts, hashString, valueNoise } from './random';
import { disc, facingDeg, round2, type SouthCtx } from './south-canvas';
import { gardenBed, plantTree, roll } from './south-land';
import { CORNER_YARDS, dressFirst, dressLively } from './south-lively';
import { southSeed } from './south-shape';
import {
  buildingSize,
  CRANE,
  FOUNTAIN,
  FRONT_DIR,
  insideWalls,
  PIER_END_Z,
  PIER_HALF_WIDTH_M,
  PIERS_X,
  QUAY_EDGE_Z,
  TOWN_HOUSES,
  TOWN_SPECIAL,
  TOWN_STREETS,
  type TownBuilding,
} from './south-town';
import type { PropSpec } from './world';

const G = GROUND_INDEX;
/** Lamp posts stand this far apart, alternating between the sides of a street (m). */
const LAMP_STEP_M = 14;
const CLUTTER_SHARE = 0.45;
/** Zahrady u Valů and the garden of the temple (their own plan, no random yard props). */
export const RAMPART_GARDEN: Rect = rect(569, 1243, 605, 1268);
export const TEMPLE_GARDEN: Rect = rect(445, 1270, 473.5, 1303.5);

export function dressTown(ctx: SouthCtx): void {
  rampartGarden(ctx);
  templeGarden(ctx);
  square(ctx);
  dressFirst(ctx, add);
  harbour(ctx);
  yards(ctx);
  streets(ctx);
  dressLively(ctx, add);
}

function add(
  ctx: SouthCtx,
  model: PropModel,
  x: number,
  z: number,
  rotationDeg = 0,
  extra: Partial<PropSpec> = {},
): void {
  // Visual props only need a walkable spot of their own and room around the people.
  if (!ctx.isFree(x, z, 0)) return;
  ctx.props.push({
    model,
    x: round2(x),
    z: round2(z),
    ...(rotationDeg ? { rotationDeg: round2(rotationDeg) } : {}),
    ...extra,
  });
}

/** A clipped hedge a → b along one axis (0.8 m wide, blocked), in pieces of at most 6 m. */
function hedge(ctx: SouthCtx, x0: number, z0: number, x1: number, z1: number): void {
  const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
  const length = alongX ? x1 - x0 : z1 - z0;
  const count = Math.max(1, Math.round(length / 5));
  for (let k = 0; k < count; k++) {
    const mid = ((k + 0.5) / count) * length;
    const x = alongX ? x0 + mid : x0;
    const z = alongX ? z0 : z0 + mid;
    const half = length / count / 2;
    const area = alongX
      ? rect(x - half, z - 0.4, x + half, z + 0.4)
      : rect(x - 0.4, z - half, x + 0.4, z + half);
    if (!ctx.isFreeRect(area, 0)) continue;
    ctx.canvas.paint(area, 'grass', 1);
    ctx.props.push({
      model: 'hedge',
      x: round2(x),
      z: round2(z),
      ...(alongX ? {} : { rotationDeg: 90 }),
      width: round2(2 * half),
      depth: 0.8,
      height: 1.1,
    });
  }
}

function planter(ctx: SouthCtx, x: number, z: number, size = 1): void {
  const area = rect(x - size / 2, z - size / 2, x + size / 2, z + size / 2);
  if (!ctx.isFreeRect(area, 0.25)) return;
  ctx.canvas.paint(area, null, 1);
  ctx.props.push({ model: 'planter', x, z, width: size, depth: size });
}

// --- gardens ------------------------------------------------------------------------------------------

/** Zahrady u Valů: a park between the wall and the weavers' lane, with paths to all four sides. */
function rampartGarden(ctx: SouthCtx): void {
  const { canvas } = ctx;
  const c = { x: 587, z: 1256 };
  canvas.paint(rect(c.x - 1.5, 1242, c.x + 1.5, 1268.5), 'sand', 0);
  canvas.paint(rect(568.5, c.z - 1.5, 607.5, c.z + 1.5), 'sand', 0);
  canvas.forCircle(c.x, c.z, 5.2, (index) => {
    canvas.ground[index] = G.sand;
  });
  planter(ctx, c.x, c.z, 2.5);
  for (const [x0, x1] of [
    [571, 584.5],
    [589.5, 601.5],
  ] as const) {
    hedge(ctx, x0, 1243.6, x1, 1243.6);
    hedge(ctx, x0, 1267.4, x1, 1267.4);
  }
  for (const [z0, z1] of [
    [1245, 1253.5],
    [1258.5, 1266],
  ] as const) {
    hedge(ctx, 569.8, z0, 569.8, z1);
    hedge(ctx, 604.4, Math.max(z0, 1249), 604.4, z1);
  }
  for (const dx of [-9.5, 9.5]) {
    for (const dz of [-7.6, -4.4, 4.4, 7.6]) {
      gardenBed(
        ctx,
        c.x + dx,
        c.z + dz,
        6,
        1.6,
        Math.abs(dz) > 5 && dx < 0 ? 'cabbage' : 'flowers',
      );
    }
  }
  for (const [x, z, scale] of [
    [573, 1246.6, 1.05],
    [582.6, 1245.8, 0.85],
    [573, 1265, 0.95],
    [591.6, 1265.2, 0.85],
    [602.2, 1264.8, 1.1],
    [601.8, 1251.4, 0.95],
  ] as const) {
    plantTree(ctx, 'tree_oak', x, z, scale);
  }
  for (const [dx, dz] of [
    [-3, -3],
    [3, -3],
    [-3, 3],
    [3, 3],
  ] as const) {
    add(ctx, 'bench', c.x + dx, c.z + dz, facingDeg(-dx, -dz));
    add(ctx, 'lamp_post', c.x + dx * 1.35, c.z + dz * 1.35);
  }
}

/** Zahrada Světlé kotvy: lanterns and flowers around the temple, hedges towards the streets. */
function templeGarden(ctx: SouthCtx): void {
  const { canvas } = ctx;
  canvas.paint(rect(467, 1284, 473.5, 1290), 'cobble', null);
  // A gravel path from the gap of the hedge around the temple to the other gap (whole ground cells).
  canvas.paint(rect(446, 1276, 473.5, 1278), 'sand', 0);
  canvas.paint(rect(446, 1296, 473.5, 1298), 'sand', 0);
  canvas.paint(rect(446, 1276, 448, 1298), 'sand', 0);
  hedge(ctx, 446, 1270.4, 457, 1270.4);
  hedge(ctx, 460.5, 1270.4, 472.5, 1270.4);
  hedge(ctx, 446, 1303, 457, 1303);
  hedge(ctx, 460.5, 1303, 472.5, 1303);
  hedge(ctx, 472.9, 1271.5, 472.9, 1275.5);
  hedge(ctx, 472.9, 1279, 472.9, 1283.5);
  hedge(ctx, 472.9, 1290.5, 472.9, 1295);
  hedge(ctx, 472.9, 1298.5, 472.9, 1302);
  hedge(ctx, 445.4, 1271.5, 445.4, 1284);
  hedge(ctx, 445.4, 1290, 445.4, 1302);
  gardenBed(ctx, 469.8, 1281.8, 3.6, 1.4, 'flowers');
  gardenBed(ctx, 469.8, 1292.2, 3.6, 1.4, 'flowers');
  for (const x of [451.5, 463.5]) {
    gardenBed(ctx, x, 1274.6, 5, 1.4, 'flowers');
    gardenBed(ctx, x, 1299.4, 5, 1.4, 'flowers');
  }
  for (const [x, z, scale] of [
    [448, 1272.6, 0.6],
    [457.5, 1272.8, 0.68],
    [469.6, 1273, 0.55],
    [448, 1300.9, 0.64],
    [457.5, 1301, 0.58],
    [469.4, 1300.6, 0.5],
  ] as const) {
    plantTree(ctx, 'tree_birch', x, z, scale);
  }
  // Four tall lamps only: the garden belongs to the little stone lanterns (`town-lights.ts`).
  add(ctx, 'lamp_post', 452, 1278.6);
  add(ctx, 'lamp_post', 452, 1295.4);
  add(ctx, 'lamp_post', 472, 1284.6);
  add(ctx, 'lamp_post', 472, 1289.4);
  add(ctx, 'bench', 455, 1275.6, 180);
  add(ctx, 'bench', 460.5, 1298.4, 0);
}

// --- square and streets ---------------------------------------------------------------------------------

function square(ctx: SouthCtx): void {
  for (const [dx, dz] of [
    [-3.9, -3.9],
    [3.9, -3.9],
    [-3.9, 3.9],
    [3.9, 3.9],
  ] as const) {
    add(ctx, 'bench', FOUNTAIN.x + dx, FOUNTAIN.z + dz, facingDeg(-dx, -dz));
  }
  for (const [x, z] of [
    [499, 1303.7],
    [499, 1312.2],
    [541, 1303.7],
    [541, 1312.2],
    [514.8, 1291],
    [525.2, 1291],
    [514.8, 1325.4],
    [525.2, 1325.4],
    [511.5, 1308],
    [528.5, 1308],
  ] as const) {
    add(ctx, 'lamp_post', x, z);
  }
  // Flowers beside the doors of the town hall and the inn.
  planter(ctx, 501.2, 1290);
  planter(ctx, 513, 1290);
  planter(ctx, 542.4, 1291);
  planter(ctx, 542.4, 1301.8);
  planter(ctx, 498.7, 1306);
  planter(ctx, 498.7, 1310);
  add(ctx, 'wagon', 531.8, 1298.6, 62);
  add(ctx, 'clutter', 533.4, 1296.2, 20, { style: 'sacks' });
  add(ctx, 'clutter', 542.6, 1295.6, 90, { style: 'barrels' });
  add(ctx, 'clutter', 498.2, 1322.8, 270, { style: 'crates' });
  add(ctx, 'clutter', 542.6, 1322.6, 90, { style: 'crates' });
  add(ctx, 'clutter', 507.6, 1322.4, 0, { style: 'sacks' });
  add(ctx, 'clutter', 531.9, 1315.3, 0, { style: 'crates' });
  // The yard of the smithy: coal, iron and a cart.
  add(ctx, 'clutter', 488.6, 1325, 180, { style: 'barrels' });
  add(ctx, 'clutter', 495.4, 1325.2, 180, { style: 'crates' });
  add(ctx, 'wagon', 491.8, 1329.6, 100);
}

function streets(ctx: SouthCtx): void {
  const { seed } = ctx;
  const doors = [...TOWN_SPECIAL, ...TOWN_HOUSES].map(doorOf);
  for (const { name, area } of TOWN_STREETS) {
    if (name === 'Kotevní náměstí' || name === 'Nábřeží') continue;
    const alongX = area.x1 - area.x0 >= area.z1 - area.z0;
    const length = alongX ? area.x1 - area.x0 : area.z1 - area.z0;
    const width = alongX ? area.z1 - area.z0 : area.x1 - area.x0;
    const shift = 4 + 5 * roll(seed, name, 0);
    for (let k = 0, s = shift; s < length - 2; k++, s += LAMP_STEP_M) {
      const side = k % 2 === 0 ? 0.55 : width - 0.55;
      const x = alongX ? area.x0 + s : area.x0 + side;
      const z = alongX ? area.z0 + side : area.z0 + s;
      // Not in front of a door, not in the middle of a crossing, not in a gateway.
      if (doors.some((door) => Math.hypot(door.x - x, door.z - z) < 1.6)) continue;
      if (TOWN_STREETS.some((other) => other.name !== name && inRect(other.area, x, z))) continue;
      add(ctx, 'lamp_post', x, z);
    }
  }
  for (const house of TOWN_HOUSES) {
    const hash = hashInts(seed, 910, hashString(house.id));
    const [dx, dz] = FRONT_DIR[house.front];
    const { width, depth } = buildingSize(house);
    const cx = (house.area.x0 + house.area.x1) / 2;
    const cz = (house.area.z0 + house.area.z1) / 2;
    const beside = (along: number, out: number) =>
      [cx + dx * (depth / 2 + out) + dz * along, cz + dz * (depth / 2 + out) + dx * along] as const;
    const side = (hash >>> 8) % 2 === 0 ? 1 : -1;
    if (hash % 100 < 100 * CLUTTER_SHARE) {
      const [x, z] = beside(side * (width / 2 - 1.1), 0.6);
      add(ctx, 'clutter', x, z, facingDeg(dx, dz), {
        style: (['barrels', 'crates', 'sacks'] as const)[(hash >>> 12) % 3],
      });
    } else if ((hash >>> 16) % 100 < 30 && house.storeys !== 1) {
      const [x, z] = beside(side * (width / 2 - 1.4), 0.5);
      planter(ctx, round2(x), round2(z), 0.9);
    }
  }
  // Shop signs hang over the doors (local +z = away from the wall), each where its trader stands (SOUTH_NPC_POINTS):
  // M6.5 moved Markéta from the armoury at the square to a house (h039) on the way to the harbour.
  for (const [id, style] of [
    ['smithy', 'sign_weapons'],
    ['h039', 'sign_armour'],
    ['alchemist', 'sign_potions'],
    ['inn', 'sign_inn'],
    ['harbour_office', 'sign_trade'],
  ] as const) {
    const building = [...TOWN_SPECIAL, ...TOWN_HOUSES].find((entry) => entry.id === id);
    if (!building) continue;
    const [dx, dz] = FRONT_DIR[building.front];
    const { depth } = buildingSize(building);
    // Two metres beside the door; the sign of the smithy keeps clear of the forge and its fire.
    const along = id === 'smithy' ? -3.2 : 2;
    ctx.props.push({
      model: 'shop_sign',
      style,
      x: round2((building.area.x0 + building.area.x1) / 2 + dx * (depth / 2) + dz * along),
      z: round2((building.area.z0 + building.area.z1) / 2 + dz * (depth / 2) + dx * along),
      rotationDeg: facingDeg(dx, dz),
    });
  }
  // Clothes lines between facing houses (centre, span, across x or z).
  for (const [x, z, width, across] of [
    [558, 1271, 6, 'z'],
    [483, 1344.5, 6, 'x'],
    [558.75, 1338, 6.5, 'x'],
    [566, 1279, 6, 'x'],
    [542, 1346.25, 7.5, 'z'],
    [490, 1353.25, 6.5, 'z'],
  ] as const) {
    add(ctx, 'clothes_line', x, z, across === 'x' ? 0 : 90, { width });
  }
}

/** The free point in front of a door (middle of the front). */
export function doorOf(building: TownBuilding): { x: number; z: number } {
  const [dx, dz] = FRONT_DIR[building.front];
  const { depth } = buildingSize(building);
  return {
    x: (building.area.x0 + building.area.x1) / 2 + dx * (depth / 2 + 1),
    z: (building.area.z0 + building.area.z1) / 2 + dz * (depth / 2 + 1),
  };
}

// --- yards --------------------------------------------------------------------------------------------

/**
 * Trees, vegetable beds and stores in the yards behind the houses (jittered 3.5 m lattice). The shares
 * are a budget too: a clutter pile costs the client about 1 500 triangles.
 */
function yards(ctx: SouthCtx): void {
  const { canvas, seed } = ctx;
  const step = 3.5;
  const taken: { x: number; z: number; r: number }[] = [];
  const doors = [...TOWN_SPECIAL, ...TOWN_HOUSES].map(doorOf);
  for (let z0 = 1242; z0 < 1390; z0 += step) {
    for (let x0 = 445; x0 < 607; x0 += step) {
      const r = (salt: number) =>
        roll(seed, 'yard', Math.round(x0 * 2) * 4096 + Math.round(z0 * 2), salt);
      const x = x0 + r(0) * (step - 1);
      const z = z0 + r(1) * (step - 1);
      if (inRect(RAMPART_GARDEN, x, z) || inRect(TEMPLE_GARDEN, x, z)) continue;
      if (CORNER_YARDS.some((yard) => inRect(yard, x, z))) continue;
      const index = canvas.indexAt(x, z);
      const ground = canvas.ground[index];
      if (ground !== G.grass && ground !== G.dirt) continue;
      if (!insideWalls(x - 2, z - 2) || !insideWalls(x + 2, z - 2)) continue;
      if (doors.some((door) => Math.hypot(door.x - x, door.z - z) < 2.6)) continue;
      if (TOWN_STREETS.some(({ area }) => distanceToRect(area, x, z) < 1)) continue;
      const clear = (radius: number) =>
        !taken.some((spot) => Math.hypot(spot.x - x, spot.z - z) < spot.r + radius);
      const kind = r(2);
      if (kind < 0.42 && clear(3.2) && ctx.isFree(x, z, 2.2)) {
        if (plantTree(ctx, r(3) < 0.7 ? 'tree_oak' : 'tree_birch', x, z, 0.5 + 0.24 * r(4))) {
          taken.push({ x, z, r: 2.4 });
        }
      } else if (kind < 0.7 && clear(2)) {
        const lengthwise = r(3) < 0.5;
        const width = 2.6 + round2(r(4));
        const style = r(5) < 0.65 ? 'cabbage' : 'flowers';
        if (gardenBed(ctx, x, z, lengthwise ? width : 1.4, lengthwise ? 1.4 : width, style)) {
          taken.push({ x, z, r: 1.6 });
        }
      } else if (kind > 0.9 && clear(1.6) && ctx.isFree(x, z, 0.8)) {
        add(ctx, 'clutter', x, z, 360 * r(3), {
          style: (['crates', 'barrels', 'sacks'] as const)[Math.floor(3 * r(4))],
        });
        taken.push({ x, z, r: 1 });
      }
    }
  }
}

/** Trampled earth in the yards (lawn in the corners), before anything is placed there. */
export function paintYards(ctx: SouthCtx): void {
  const { canvas, seed } = ctx;
  canvas.forRect(rect(440, 1242, 610, 1390), (index, x, z) => {
    if (canvas.ground[index] !== G.grass || canvas.blocked[index]) return;
    if (!insideWalls(x, z)) return;
    if (inRect(RAMPART_GARDEN, x, z) || inRect(TEMPLE_GARDEN, x, z)) return;
    if (valueNoise(southSeed(seed, 30), x, z, 6) > 0.56) canvas.ground[index] = G.dirt;
  });
}

// --- harbour ------------------------------------------------------------------------------------------

function harbour(ctx: SouthCtx): void {
  const { canvas, props } = ctx;
  const nearPier = (x: number, margin: number) =>
    PIERS_X.some((pier) => Math.abs(pier - x) < PIER_HALF_WIDTH_M + margin);
  for (let x = 442; x <= 612; x += 8.5) {
    if (!nearPier(x, 0.8)) add(ctx, 'bollard', x, QUAY_EDGE_Z - 0.6);
  }
  for (const x of [446, 462, 482, 500, 534, 548, 572, 588, 606]) {
    if (!nearPier(x, 1)) add(ctx, 'lamp_post', x, QUAY_EDGE_Z - 1.4);
  }
  for (const pier of PIERS_X) {
    for (const [side, z] of [
      [-1, 1414],
      [1, 1425],
      [-1, PIER_END_Z - 1.4],
      [1, PIER_END_Z - 1.4],
    ] as const) {
      add(ctx, 'lamp_post', pier + side * 2.5, z);
    }
    add(ctx, 'bollard', pier - 2.6, 1420);
    add(ctx, 'bollard', pier + 2.6, 1432);
    add(ctx, 'clutter', pier + 2.1, 1417, 90, { style: 'crates' });
  }
  canvas.paint(rect(CRANE.x - 1, CRANE.z - 1, CRANE.x + 1, CRANE.z + 1), null, 1);
  props.push({ model: 'crane', x: CRANE.x, z: CRANE.z });
  // Goods, nets, wagons and boats ashore: the clusters of ./south-lively.
  add(ctx, 'net_rack', 447, 1414, 20);
  disc(canvas, 611, 1393, 0.9);
  props.push({ model: 'hay_stack', x: 611, z: 1393, scale: 0.8 });
}
