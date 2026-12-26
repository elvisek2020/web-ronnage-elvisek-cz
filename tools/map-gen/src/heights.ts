/**
 * M6.2 height field (ADR 0039, docs/milestones/M6.2.md §3.3): 257 × 257 samples every 4 m,
 * visual only (server and sim never read it). Deterministic: own value noise, fixed order of
 * operations, quantised to 1 cm before anything reads it back (the committed 16-bit PNG is the
 * contract; content-build re-checks the slope rule on exactly these values).
 *
 * Pipeline (each step works on the result of the previous one):
 * 1. base: region levels blended over ~140 m, gentle hills, barrow mounds, the vista knoll,
 *    flattened towards 0 next to the valley window;
 * 2. lake basin (`LAKE`, bed to −6 m) and the stag islet;
 * 3. rivers: monotone (running minimum) profile along each river, shallow bed, banks clamped to a
 *    0.12 cone;
 * 4. settlements flattened to their centre height;
 * 5. roads: grade-limited profile below the terrain (≤ ROAD_GRADE), flat core, 0.12 cone beside
 *    the road, flat bridges over rivers;
 * 6. waystone circles;
 * 7. crater (Popelný kotel) and the Černá Hláska mesa;
 * 8. ridges (masked at the passes), highland massifs, the world rim;
 * 9. trails (hidden ford, massif paths, crater gap): short local cuts;
 * 10. M4.17: the land bent back to its waters (./waters);
 * 11. the valley window forced to exactly 0.
 * Cones (lake, rivers, settlements, roads, waystones) reach CONE_REACH_M and fade over its outer
 * half, so no artificial cliff arcs appear where a clamp ends.
 */
import { HEIGHT_FIELD_OFFSET_M, HEIGHT_FIELD_SCALE } from '@ronnage/content-schema';
import {
  clamp01,
  distanceToRect,
  lerp,
  nearestOnPolyline,
  pointAt,
  polylineLength,
  smoothstep,
} from './canvas';
import {
  coneClamp,
  gradeLimit,
  gradeLimitBelow,
  HEIGHT_SPACING_M,
  HeightGrid,
  lakeDistance,
  marshPoolNoise,
  MARSH_POOL_RIM,
  profileAt,
  rimDepth,
  sampleAlong,
  type Profile,
  type RiverProfile,
} from './height-grid';
import { type Point } from './layout';
import { type Pool } from './pools';
import { fbm, hashInts, stream, valueNoise } from './random';
import {
  BLACK_WATCH,
  CAULDRON,
  LAKE,
  MASSIF_BOWL,
  MASSIFS,
  REGIONS,
  regionOf,
  RIDGES,
  RIM,
  RIVERS,
  ROADS,
  SETTLEMENTS,
  STAG_ISLE,
  TRAILS,
  VALLEY,
  WAYSTONES,
  WORLD_SIZE_M,
  type Road,
} from './world-layout';
import { borderHillAdd } from './border-hills';
import { levelWatchTop } from './watch-top';
import { settleWaters } from './waters';

export * from './height-grid';

/** Steepest grade of a road along its line (M6.2 §3.3: ≤ 0.10, with a margin). */
export const ROAD_GRADE = 0.08;
/** Flat core of a road on both sides of the centre line (covers every quad touching the band). */
const ROAD_CORE_M = 8.5;
/**
 * Reach of the long cones (lake, rivers, settlements, roads, waystones). They fade over the outer
 * half of the reach: a short fade draws steep arcs that the slope rule turns into rock.
 */
const CONE_REACH_M = 200;
/** Depth of a river bed below its banks in the 4 m field (shallow: bridges and fords stay flat). */
const RIVER_DEPTH_M = 0.55;
/**
 * Shore of the lake basin while the land takes shape (M6.2). The cones of 200 m hang on it, so it stays; the real
 * shore line `LAKE.shore` is drawn by ./waters at the end.
 */
const BASIN_SHORE_M = -1.7;
/** Extra height of the land near the world edge (basin shape, bible §11.1). */
const EDGE_RISE_M = 14;
/** Steepest fall of a river along its line and the cone of its banks. */
const RIVER_GRADE = 0.08;
const RIVER_CONE = 0.1;

/** Barrow mounds (gentle, walkable): deterministic centres inside the barrow vale. */
export function barrowMounds(seed: number): { x: number; z: number; r: number; h: number }[] {
  const rand = stream(seed, 'barrow-mounds');
  const mounds: { x: number; z: number; r: number; h: number }[] = [];
  for (let k = 0; k < 40 && mounds.length < 16; k++) {
    const x = 360 + rand() * 260;
    const z = 640 + rand() * 360;
    const r = 30 + rand() * 10;
    const h = 1.8 + rand() * 1.1;
    if (mounds.some((m) => Math.hypot(m.x - x, m.z - z) < m.r + r + 6)) continue;
    mounds.push({ x, z, r, h });
  }
  mounds.push({ x: 560, z: 980, r: 34, h: 3 }); // Zapomenutá mohyla
  return mounds;
}

const bump = (t: number) => (t >= 1 ? 0 : (1 + Math.cos(Math.PI * t)) / 2);

/** Signed lateral distance of (x, z) from the crater gap axis and the radius along it. */
function cauldronGap(x: number, z: number): { lateral: number; forward: number; r: number } {
  const dx = x - CAULDRON.x;
  const dz = z - CAULDRON.z;
  const forward = dx * CAULDRON.gap.x + dz * CAULDRON.gap.z;
  const lateral = Math.abs(-dx * CAULDRON.gap.z + dz * CAULDRON.gap.x);
  return { lateral, forward, r: Math.hypot(dx, dz) };
}

/** Domain warp of the massif outlines (m, ± at a ~120 m scale): no ruler-straight foot. */
const MASSIF_WARP_M = 10;
/** Corner radius of the massif outline (m; the massifs are only ~110 m across). */
const MASSIF_CORNER_M = 34;
/** The warped outline may reach this far beyond its rect (m). */
const MASSIF_SLACK_M = 8;
/** Talus apron outside the massif foot: width and height (m). */
const MASSIF_TALUS_M = 12;
const MASSIF_TALUS_H = 4;

/**
 * Inset (m, > 0 inside) of a massif outline at (x, z): a rounded rectangle (corner radius
 * MASSIF_CORNER_M) of the rect shrunk by the warp, sampled at a domain-warped point, minus a
 * ridged roughness, never more than MASSIF_SLACK_M beyond the rect itself (round 1, M6.2 §3.3).
 */
export function massifInset(x: number, z: number, seed: number, k: number): number {
  const r = MASSIFS[k]!.rect;
  const raw = Math.min(x - r.x0, r.x1 - x, z - r.z0, r.z1 - z);
  if (raw <= -MASSIF_SLACK_M - MASSIF_TALUS_M) return raw;
  const wx = x + (fbm(hashInts(seed, 83, k), x, z, 120) - 0.5) * 2 * MASSIF_WARP_M;
  const wz = z + (fbm(hashInts(seed, 84, k), x, z, 120) - 0.5) * 2 * MASSIF_WARP_M;
  const hx = (r.x1 - r.x0) / 2 - MASSIF_WARP_M + MASSIF_SLACK_M;
  const hz = (r.z1 - r.z0) / 2 - MASSIF_WARP_M + MASSIF_SLACK_M;
  const radius = Math.min(MASSIF_CORNER_M, hx, hz);
  const qx = Math.abs(wx - (r.x0 + r.x1) / 2) - (hx - radius);
  const qz = Math.abs(wz - (r.z0 + r.z1) / 2) - (hz - radius);
  const sdf = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - radius;
  // Ridged roughness of the foot only (the core keeps its full height).
  const rough = (1 - Math.abs(2 * valueNoise(hashInts(seed, 85, k), x, z, 26) - 1)) * 7;
  const foot = Math.min(Math.max(1 + sdf / 30, 0), 1);
  return Math.min(-sdf - rough * foot, raw + MASSIF_SLACK_M);
}

/** Massif height above the plateau (0 outside), with the bowl and the trails cut out. */
export function massifAdd(x: number, z: number, seed: number): number {
  let best = 0;
  MASSIFS.forEach((massif, k) => {
    const inset = massifInset(x, z, seed, k);
    if (inset <= -MASSIF_TALUS_M) return;
    if (inset <= 0) {
      // Talus apron: a concave scree fan in front of the foot (smooth into the massif's toe).
      const t = 1 + inset / MASSIF_TALUS_M;
      best = Math.max(best, MASSIF_TALUS_H * t * t);
      return;
    }
    const edge = smoothstep(inset / 28);
    const ridged = 1 - Math.abs(2 * fbm(hashInts(seed, 81, k), x, z, 46) - 1);
    const height =
      MASSIF_TALUS_H + edge * (20 + (massif.peak - 24) * ridged * ridged * (0.55 + 0.45 * edge));
    best = Math.max(best, height);
  });
  if (best === 0) return 0;
  return best * massifOpening(x, z);
}

/** 0 inside the bowl / on the trails, 1 away from them (blends over a few metres). */
export function massifOpening(x: number, z: number): number {
  const dx = (x - MASSIF_BOWL.x) / MASSIF_BOWL.rx;
  const dz = (z - MASSIF_BOWL.z) / MASSIF_BOWL.rz;
  const e = Math.sqrt(dx * dx + dz * dz);
  let factor = smoothstep((e - 1) / 0.35);
  for (const trail of TRAILS) {
    if (!trail.id.startsWith('massif_')) continue;
    const { distance } = nearestOnPolyline(trail.points, x, z);
    factor = Math.min(factor, smoothstep((distance - trail.halfWidth - 7) / 9));
  }
  return factor;
}

/** Ridge height above the terrain at (x, z) (0 at passes and outside the bands). */
export function ridgeAdd(x: number, z: number, seed: number): number {
  let best = 0;
  RIDGES.forEach((ridge, k) => {
    const across = ridge.axis === 'x' ? x : z;
    const along = ridge.axis === 'x' ? z : x;
    if (along < ridge.along[0] - 4 || along > ridge.along[1] + 4) return;
    const mid = (ridge.from + ridge.to) / 2;
    const half = (ridge.to - ridge.from) / 2;
    // The crest sits on the band; the flanks spread beyond it (blocked by the slope rule). Round 1:
    // the spread varies along the ridge (8–24 m) on every side that does not face the valley
    // window, so the foot meanders instead of running ruler-straight (the valley side keeps 13 m).
    const valleySide = ridge.from === VALLEY.x1 && across < mid;
    const spread = valleySide
      ? 13
      : 8 + 16 * fbm(hashInts(seed, 64, k * 2 + (across < mid ? 0 : 1)), along, 0, 55);
    const t = Math.abs(across - mid) / (half + spread);
    if (t >= 1) return;
    let mask = 1;
    for (const [p0, p1] of ridge.passes) {
      const outside = Math.max(p0 - along, along - p1);
      mask = Math.min(mask, smoothstep(outside / 9));
    }
    // Taper the open south end of Jelení hřbet; the other ends meet a rim or another ridge.
    const end = ridge.along[1] < WORLD_SIZE_M - 1 && ridge.name === 'Jelení hřbet';
    if (end) mask *= smoothstep((ridge.along[1] - along) / 24);
    const crest = lerp(ridge.crest[0], ridge.crest[1], fbm(hashInts(seed, 61, k), along, 0, 40));
    // Peaks along the crest: a ridged noise lifts summits and cuts saddles.
    const peaks = 1 - Math.abs(2 * valueNoise(hashInts(seed, 63, k), along, 0, 26) - 1);
    const jag = (0.75 + 0.55 * peaks) * (0.85 + 0.3 * valueNoise(hashInts(seed, 62, k), x, z, 7));
    const shape = (1 - t * t) * (1 - t * t);
    best = Math.max(best, crest * shape * mask * jag);
  });
  return best;
}

function regionLevel(id: string, x: number, z: number, seed: number): number {
  const s = (k: number) => hashInts(seed, 40, k);
  switch (id) {
    case 'glades':
      return 2 + 7 * fbm(s(1), x, z, 150);
    case 'heath':
      return 3 + 9 * fbm(s(2), x, z, 175);
    case 'lake':
      return 0.4 + 2.2 * fbm(s(3), x, z, 140);
    case 'marsh':
      return -0.8 + 1.8 * fbm(s(4), x, z, 90);
    case 'dusk_forest':
      return 6 + 14 * fbm(s(5), x, z, 240);
    case 'alder_wood':
      return 0.5 + 6 * fbm(s(6), x, z, 120);
    case 'highland':
      return 11 + 17 * smoothstep((x - 720) / 300) + 3 * fbm(s(7), x, z, 220);
    case 'barrow_vale':
      return 4 + 7 * fbm(s(8), x, z, 160);
    case 'ash_waste':
      return 12 + 10 * fbm(s(9), x, z, 170);
    default:
      return 0;
  }
}

const LAKE_RECT = regionOf('lake').rect;
const MARSH_RECT = regionOf('marsh').rect;

/**
 * Level of the regions before anything is carved or raised. M6.4: also south of z 1024, where the old land runs out
 * under the coast (./south-heights): there the edge of the world is no edge any more.
 */
export function regionBase(x: number, z: number, seed: number): number {
  // Wide blends (220 m transitions) keep the level change between regions under ~0.08.
  const blend = 110;
  let sum = 0;
  let weight = 0;
  for (const region of REGIONS) {
    const d = distanceToRect(region.rect, x, z);
    if (d >= blend) continue;
    const w = 1 - smoothstep(d / blend);
    sum += w * regionLevel(region.id, x, z, seed);
    weight += w;
  }
  let h = weight > 0 ? sum / weight : 0;
  // The land climbs gently towards the world rim (a basin around the lake), except the wet
  // lowlands: up to EDGE_RISE_M over the outer 260 m.
  const edge = Math.max(0, Math.min(x, z, WORLD_SIZE_M - x, WORLD_SIZE_M - z));
  const wet =
    smoothstep(1 - distanceToRect(LAKE_RECT, x, z) / 120) * 0.9 +
    smoothstep(1 - distanceToRect(MARSH_RECT, x, z) / 80) * 0.7;
  h += EDGE_RISE_M * (1 - smoothstep(edge / 260)) * Math.max(0, 1 - wet);
  return h;
}

/** Step 1: blended region levels, hills, mounds, the vista knoll and the valley flattening. */
function baseHeights(grid: HeightGrid, seed: number): void {
  const mounds = barrowMounds(seed);
  grid.forAll((i, j, x, z) => {
    let h = regionBase(x, z, seed);
    // Vyhlídka nad úžlabinou: a gentle knoll by the ridge junction.
    h += 9 * bump(Math.hypot(x - 270, z - 300) / 85);
    // Obří jedle stands on a slight rise.
    h += 3 * bump(Math.hypot(x - 760, z - 80) / 40);
    for (const mound of mounds) h += mound.h * bump(Math.hypot(x - mound.x, z - mound.z) / mound.r);
    const window = distanceToRect(VALLEY, x, z);
    h *= smoothstep(window / 110);
    // Marsh pools lie in shallow basins (water surface under the mud), 0.5 m at most.
    if (x < 344 && z > 446 && z < 764) {
      const pool = marshPoolNoise(seed, x, z);
      if (pool > MARSH_POOL_RIM) h -= 0.5 * smoothstep((pool - MARSH_POOL_RIM) / 0.06);
    }
    grid.set(i, j, h);
  });
}

/** Step 2: lake basin and the stag islet. */
function carveLake(grid: HeightGrid): void {
  const r = CONE_REACH_M;
  grid.forBox(
    LAKE.x - LAKE.rx - r,
    LAKE.z - LAKE.rz - r,
    LAKE.x + LAKE.rx + r,
    LAKE.z + LAKE.rz + r,
    (i, j, x, z) => {
      const d = lakeDistance(x, z);
      let h = grid.get(i, j);
      if (d < 0) h = Math.max(-6, BASIN_SHORE_M - 0.14 * -d);
      else h = coneClamp(h, BASIN_SHORE_M, d, 0, CONE_REACH_M, 0.11);
      const isle = Math.hypot(x - STAG_ISLE.x, z - STAG_ISLE.z);
      if (isle < 30) h = Math.max(h, -0.9 - 0.14 * Math.max(0, isle - 6));
      grid.set(i, j, h);
    },
  );
}

/** Length of a river mouth into the lake and how much wider it gets there (round 1). */
const RIVER_MOUTH_M = 36;
const RIVER_MOUTH_WIDEN = 1.4;

/** Step 3: monotone river profiles and the carved river valleys. */
function carveRivers(grid: HeightGrid): RiverProfile[] {
  const out: RiverProfile[] = [];
  for (const river of RIVERS) {
    const step = 2;
    const raw = sampleAlong(river.points, step, (p) => grid.at(p.x, p.z));
    const values: number[] = [];
    let low = Infinity;
    for (const value of raw) {
      low = Math.min(low, value);
      values.push(low);
    }
    // Rivers into the lake end at the shore level.
    const last = river.points[river.points.length - 1] as Point;
    const intoLake = lakeDistance(last.x, last.z) < 8;
    if (intoLake) {
      for (let k = 0; k < values.length; k++)
        values[k] = Math.max(values[k] as number, BASIN_SHORE_M);
    }
    // Grade-limited from below: the cone beside a falling river stays walkable
    // (|∇| ≤ √(RIVER_CONE² + RIVER_GRADE²) < 0.15); the river cuts a gorge where the land drops.
    let limited = gradeLimitBelow(values, step, RIVER_GRADE);
    if (intoLake) limited = limited.map((value) => Math.max(value, BASIN_SHORE_M));
    const length = polylineLength(river.points);
    // Round 1: a river widens into the lake over its last RIVER_MOUTH_M (a funnel, not a channel).
    const mouth = (s: number) =>
      intoLake
        ? 1 + RIVER_MOUTH_WIDEN * smoothstep((s - (length - RIVER_MOUTH_M)) / RIVER_MOUTH_M)
        : 1;
    // M4.17: a river that leaves the world fills its notch in the rim.
    const leaves = last.x <= 0;
    const notch = (s: number) => (leaves ? 2.5 * smoothstep((s - (length - 36)) / 10) : 0);
    const halfWidth = (s: number) =>
      lerp(river.halfWidth[0], river.halfWidth[1], clamp01(s / length)) * mouth(s) + notch(s);
    const profile: Profile = { step, values: limited };
    out.push({
      id: river.id,
      points: river.points,
      profile,
      halfWidth,
      length,
      gorge: river.gorgeM,
      intoLake,
    });
  }
  for (const river of out) {
    const pts = river.points;
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (const p of pts) {
      x0 = Math.min(x0, p.x);
      z0 = Math.min(z0, p.z);
      x1 = Math.max(x1, p.x);
      z1 = Math.max(z1, p.z);
    }
    const cut = CONE_REACH_M;
    grid.forBox(x0 - cut, z0 - cut, x1 + cut, z1 + cut, (i, j, x, z) => {
      const { distance, s } = nearestOnPolyline(pts, x, z);
      if (distance >= cut) return;
      const target = profileAt(river.profile, s);
      const half = river.halfWidth(s);
      const h = grid.get(i, j);
      if (distance <= half) grid.set(i, j, Math.min(h, target - RIVER_DEPTH_M));
      // Inside the lake the basin stays (no banks raised into the open water at the mouth).
      else if (river.intoLake && lakeDistance(x, z) < 0) return;
      else grid.set(i, j, coneClamp(h, target, distance, half, cut, RIVER_CONE));
    });
  }
  return out;
}

/** Step 7: the crater and the mesa (after roads and waystones: nothing flattens them later). */
function shapeLandmarks(grid: HeightGrid, seed: number): void {
  // Popelný kotel. The floor lies 3 m below the mouth of the gap so the ramp stays gentle.
  const reach = 74;
  const mouth = grid.at(CAULDRON.x + CAULDRON.gap.x * reach, CAULDRON.z + CAULDRON.gap.z * reach);
  const floor = mouth - 3;
  grid.forBox(
    CAULDRON.x - reach,
    CAULDRON.z - reach,
    CAULDRON.x + reach,
    CAULDRON.z + reach,
    (i, j, x, z) => {
      const { lateral, forward, r } = cauldronGap(x, z);
      if (r > reach) return;
      const terrain = grid.get(i, j);
      const floorNoise = 0.6 * (fbm(hashInts(seed, 91), x, z, 14) - 0.5);
      const crest = floor + CAULDRON.rimRise + 5 * (fbm(hashInts(seed, 92), x, z, 22) - 0.5);
      let h: number;
      if (r <= CAULDRON.floorRadius) h = floor + floorNoise;
      else if (r <= CAULDRON.rimCrest) {
        const t = smoothstep(
          (r - CAULDRON.floorRadius) / (CAULDRON.rimCrest - CAULDRON.floorRadius),
        );
        h = lerp(floor, crest, t);
      } else if (r <= CAULDRON.rimOuter) {
        const t = smoothstep((r - CAULDRON.rimCrest) / (CAULDRON.rimOuter - CAULDRON.rimCrest));
        h = lerp(crest, terrain, t);
      } else h = terrain;
      // Kotelní průrva: the rim falls away along the gap axis to a ramp down to the floor.
      if (forward > 0 && r > CAULDRON.floorRadius - 2) {
        const open = 1 - smoothstep((lateral - CAULDRON.gapHalfWidth - 3) / 10);
        if (open > 0) {
          const t = clamp01((r - CAULDRON.floorRadius) / (reach - CAULDRON.floorRadius));
          const ramp = lerp(floor, terrain, t);
          h = lerp(h, ramp, open);
        }
      }
      grid.set(i, j, h);
    },
  );
  // Černá Hláska: a craggy mesa (irregular rim, a talus skirt) 40 m above its foot.
  const foot = grid.at(BLACK_WATCH.x, BLACK_WATCH.z);
  const reachMesa = BLACK_WATCH.footRadius + 14;
  grid.forBox(
    BLACK_WATCH.x - reachMesa,
    BLACK_WATCH.z - reachMesa,
    BLACK_WATCH.x + reachMesa,
    BLACK_WATCH.z + reachMesa,
    (i, j, x, z) => {
      const r = Math.hypot(x - BLACK_WATCH.x, z - BLACK_WATCH.z);
      const angle = Math.atan2(z - BLACK_WATCH.z, x - BLACK_WATCH.x);
      // Lobed outline: a few broad bays plus crags.
      const lobes =
        3.5 * Math.sin(3 * angle + 0.7) +
        2.2 * Math.sin(5 * angle + 2.1) +
        3 * (valueNoise(hashInts(seed, 93), x, z, 7) - 0.5);
      const top = foot + BLACK_WATCH.rise + 3 * (fbm(hashInts(seed, 94), x, z, 10) - 0.5);
      const edge = BLACK_WATCH.topRadius + lobes;
      const skirt = BLACK_WATCH.footRadius + 0.6 * lobes;
      let h: number;
      if (r <= edge) h = top;
      else if (r <= edge + 4)
        h = lerp(top, foot + BLACK_WATCH.rise * 0.42, smoothstep((r - edge) / 4));
      else if (r <= skirt + 10) {
        const t = smoothstep((r - edge - 4) / (skirt + 10 - edge - 4));
        h = lerp(foot + BLACK_WATCH.rise * 0.42, foot, t);
      } else return;
      // R2.4: one stands up there now.
      h = levelWatchTop(r, h, foot + BLACK_WATCH.rise);
      grid.set(i, j, Math.max(grid.get(i, j), h));
    },
  );
}

/** Step 4: settlements flat at their centre height. */
function flattenSettlements(grid: HeightGrid): void {
  const r = CONE_REACH_M;
  for (const town of SETTLEMENTS) {
    const target = grid.at(town.centre.x, town.centre.z);
    grid.forBox(
      town.rect.x0 - r,
      town.rect.z0 - r,
      town.rect.x1 + r,
      town.rect.z1 + r,
      (i, j, x, z) => {
        const d = distanceToRect(town.rect, x, z);
        grid.set(i, j, coneClamp(grid.get(i, j), target, d, 5, r, 0.1));
      },
    );
  }
}

/** True when (x, z) lies in the water of a river (core) or the lake. */
function inWater(rivers: readonly RiverProfile[], x: number, z: number): boolean {
  if (lakeDistance(x, z) < 0) return true;
  for (const river of rivers) {
    const { distance, s } = nearestOnPolyline(river.points, x, z);
    if (distance <= river.halfWidth(s) + 1.5) return true;
  }
  return false;
}

export interface RoadProfile {
  road: Road;
  profile: Profile;
}

/** Step 6: grade-limited road profiles and the carved road beds (sequential, in ROADS order). */
function carveRoads(
  grid: HeightGrid,
  rivers: readonly RiverProfile[],
  list: readonly Road[],
): RoadProfile[] {
  const out: RoadProfile[] = [];
  for (const road of list) {
    const step = 2;
    const length = polylineLength(road.points);
    const raw = sampleAlong(road.points, step, (p) => grid.at(p.x, p.z));
    if (road.exit !== undefined) {
      raw[raw.length - 1] = Math.min(raw[raw.length - 1] as number, road.exit);
    }
    if (road.crossing === 'bridge') {
      // Bridges: the deck stays at bank level (interpolate across the water).
      const wet = raw.map((_, k) => {
        const p = pointAt(road.points, Math.min(length, k * step));
        return inWater(rivers, p.x, p.z);
      });
      let k = 0;
      while (k < raw.length) {
        if (!wet[k]) {
          k++;
          continue;
        }
        let end = k;
        while (end < raw.length && wet[end]) end++;
        const before = k > 0 ? (raw[k - 1] as number) : (raw[end] ?? 0);
        const after = end < raw.length ? (raw[end] as number) : before;
        for (let m = k; m < end; m++) raw[m] = lerp(before, after, (m - k + 1) / (end - k + 1));
        k = end;
      }
    }
    // Roads always cut into the terrain (largest grade-limited profile below it), so a road
    // leaving the flat valley starts exactly at 0 and never sits on an embankment.
    const profile: Profile = { step, values: gradeLimitBelow(raw, step, ROAD_GRADE) };
    out.push({ road, profile });
    const cut = road.cutM ?? CONE_REACH_M;
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (const p of road.points) {
      x0 = Math.min(x0, p.x);
      z0 = Math.min(z0, p.z);
      x1 = Math.max(x1, p.x);
      z1 = Math.max(z1, p.z);
    }
    grid.forBox(x0 - cut, z0 - cut, x1 + cut, z1 + cut, (i, j, x, z) => {
      const { distance, s } = nearestOnPolyline(road.points, x, z);
      if (distance >= cut) return;
      // Cone at the road grade: a later road crossing or joining an earlier one never makes the
      // earlier one steeper than ROAD_GRADE (min/max keep the Lipschitz bound).
      grid.set(
        i,
        j,
        coneClamp(grid.get(i, j), profileAt(profile, s), distance, ROAD_CORE_M, cut, ROAD_GRADE),
      );
    });
  }
  return out;
}

/** Step 7: ridges, massifs and the world rim (all blocked by the painter). */
function raiseMountains(grid: HeightGrid, seed: number): void {
  grid.forAll((i, j, x, z) => {
    let h = grid.get(i, j);
    const ridge = ridgeAdd(x, z, seed);
    if (ridge > 0) h += ridge;
    const massif = massifAdd(x, z, seed);
    if (massif > 0) h += massif;
    const depth = rimDepth(x, z, seed);
    if (depth > -10) {
      const rise = lerp(RIM.rise[0], RIM.rise[1], fbm(hashInts(seed, 72), x, z, 70));
      const t = smoothstep((depth + 10) / 30);
      h = Math.max(h, h + rise * t);
    }
    grid.set(i, j, h + borderHillAdd(x, z, seed));
  });
}

/**
 * Step 7b: the colossus bowl is levelled at its centre height before the massif rises around it
 * (the massif is not raised in the bowl, massifOpening), so the ledge path starts on flat ground.
 */
function levelBowl(grid: HeightGrid): void {
  const bowl = grid.at(MASSIF_BOWL.x, MASSIF_BOWL.z);
  const reach = 110;
  grid.forBox(
    MASSIF_BOWL.x - reach,
    MASSIF_BOWL.z - reach,
    MASSIF_BOWL.x + reach,
    MASSIF_BOWL.z + reach,
    (i, j, x, z) => {
      const e = Math.hypot(
        (x - MASSIF_BOWL.x) / MASSIF_BOWL.rx,
        (z - MASSIF_BOWL.z) / MASSIF_BOWL.rz,
      );
      // Approximate distance outside the bowl ellipse (m).
      const d = Math.max(0, (e - 1) * Math.min(MASSIF_BOWL.rx, MASSIF_BOWL.rz));
      grid.set(i, j, coneClamp(grid.get(i, j), bowl, d, 0, reach - 30, 0.1, 0.6));
    },
  );
}

/** Step 9: trails (hidden ford, massif paths, crater gap); short local cuts with a fade. */
function carveTrails(grid: HeightGrid): void {
  for (const trail of TRAILS) {
    // Massif paths: the massif is not raised on them (massifOpening); a narrow cut only evens
    // out the plateau slope inside the opening.
    const massif = trail.id.startsWith('massif_');
    if (trail.carve === false) continue;
    const step = 2;
    // A fixed height applies over the lake only (the ford); on land the trail follows the ground.
    const raw = sampleAlong(trail.points, step, (p) =>
      trail.height !== undefined && lakeDistance(p.x, p.z) < 0 ? trail.height : grid.at(p.x, p.z),
    );
    const values = massif
      ? gradeLimitBelow(raw, step, 0.09)
      : gradeLimit(raw, step, trail.height !== undefined ? 0.12 : 0.09);
    const profile: Profile = { step, values };
    const core = trail.halfWidth + (trail.height !== undefined ? 2.5 : massif ? 4 : 5);
    const cut = trail.halfWidth + (trail.height !== undefined ? 12 : massif ? 9 : 24);
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (const p of trail.points) {
      x0 = Math.min(x0, p.x);
      z0 = Math.min(z0, p.z);
      x1 = Math.max(x1, p.x);
      z1 = Math.max(z1, p.z);
    }
    grid.forBox(x0 - cut, z0 - cut, x1 + cut, z1 + cut, (i, j, x, z) => {
      const { distance, s } = nearestOnPolyline(trail.points, x, z);
      if (distance >= cut) return;
      grid.set(
        i,
        j,
        coneClamp(grid.get(i, j), profileAt(profile, s), distance, core, cut, 0.13, 0.7),
      );
    });
  }
}

/** Step 6: flat circles around the new waystones. */
function flattenWaystones(grid: HeightGrid): void {
  for (const stone of WAYSTONES) {
    const r = stone.reachM ?? CONE_REACH_M;
    if (stone.x < VALLEY.x1 && stone.z < VALLEY.z1) continue;
    const target = grid.at(stone.x, stone.z);
    grid.forBox(stone.x - r, stone.z - r, stone.x + r, stone.z + r, (i, j, x, z) => {
      const d = Math.hypot(x - stone.x, z - stone.z);
      // Cone at the road grade, so a road passing the circle never gets steeper than ROAD_GRADE.
      grid.set(i, j, coneClamp(grid.get(i, j), target, d, 10, r, ROAD_GRADE));
    });
  }
}

export interface HeightResult {
  /** Quantised samples (the PNG contents). */
  samples: Uint16Array;
  /** Heights read back from the quantised samples (what content-build and the client see). */
  grid: HeightGrid;
  /** Rivers with the level of their banks (falling, ./waters). */
  rivers: RiverProfile[];
  /** Pools of the marsh as the painter fills them. */
  pools: Pool[];
  roads: RoadProfile[];
}

export function quantise(h: number): number {
  return Math.max(
    0,
    Math.min(0xffff, Math.round((h + HEIGHT_FIELD_OFFSET_M) * HEIGHT_FIELD_SCALE)),
  );
}

/** The whole pipeline; deterministic for a seed. */
export function buildHeights(seed: number): HeightResult {
  const grid = new HeightGrid();
  baseHeights(grid, seed);
  carveLake(grid);
  const rivers = carveRivers(grid);
  flattenSettlements(grid);
  const roads = carveRoads(
    grid,
    rivers,
    ROADS.filter(({ exit }) => exit === undefined),
  );
  flattenWaystones(grid);
  shapeLandmarks(grid, seed);
  levelBowl(grid);
  // M6.4: the pass roads last, so nothing that hangs on a level (stones, crater) moves for them.
  roads.push(
    ...carveRoads(
      grid,
      rivers,
      ROADS.filter(({ exit }) => exit !== undefined),
    ),
  );
  raiseMountains(grid, seed);
  carveTrails(grid);
  const waters = settleWaters(grid, rivers, seed);
  // Step 9: the valley window stays exactly flat.
  grid.forBox(0, 0, VALLEY.x1, VALLEY.z1, (i, j, x, z) => {
    if (x <= VALLEY.x1 && z <= VALLEY.z1) grid.set(i, j, 0);
  });
  const samples = new Uint16Array(grid.h.length);
  const read = new HeightGrid();
  for (let k = 0; k < samples.length; k++) {
    samples[k] = quantise(grid.h[k] as number);
    read.h[k] = (samples[k] as number) / HEIGHT_FIELD_SCALE - HEIGHT_FIELD_OFFSET_M;
  }
  return { samples, grid: read, rivers: waters.rivers, pools: waters.pools, roads };
}

/** Steepness s of the quad (i, j) (M6.2 §3.3 step 6). */
export function quadSlope(grid: HeightGrid, i: number, j: number): number {
  const h00 = grid.get(i, j);
  const h10 = grid.get(i + 1, j);
  const h01 = grid.get(i, j + 1);
  const h11 = grid.get(i + 1, j + 1);
  return (
    Math.max(Math.abs(h10 - h00), Math.abs(h01 - h00), Math.abs(h11 - h10), Math.abs(h11 - h01)) /
    HEIGHT_SPACING_M
  );
}
