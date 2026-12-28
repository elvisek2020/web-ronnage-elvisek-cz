/**
 * M6.2 "Větší svět" content checks (docs/milestones/M6.2.md §3.10, ADR 0038–0041):
 *
 * - `readHeightPng`: decodes `content/maps/<name>.height.png` (16-bit grey PNG written by
 *   tools/map-gen) into the `HeightField` of the compiled map.
 * - `checkWorldRules`: per zone with a map: slope rule, waystones (prop within 1 m, walkable 4 m
 *   ring, reachable), respawn points, mob area distances, area order, discoveries and vistas,
 *   and the circle spawns of M4.13 (docs/milestones/M4.13.md §3.2); M6.3 derives the region
 *   pattern from `BIOMES` and keeps aggressive circles off the roads (rule 9).
 * - `checkAtmosphere`: content/visuals/atmosphere.yaml has a mood for every biome.
 *
 * Pure apart from `node:zlib` (tools may use node built-ins).
 */
import { inflateSync } from 'node:zlib';
import {
  BIOMES,
  decodeHeightField,
  HEIGHT_FIELD_OFFSET_M,
  HEIGHT_FIELD_SCALE,
  HEIGHT_FIELD_SPACING_M,
  MAX_WALKABLE_SLOPE,
  type Atmosphere,
  type Balance,
  type HeightField,
  type Mob,
  type Zone,
  type ZoneMap,
} from '@ronnage/content-schema';
import type { ContentIssue } from '../issues';
import { issueAt, type Loaded } from '../loaded';
import { checkFloors, floorsOf } from './floor-checks';
import { cellIndexAt, decodeNav, floodFill, type DecodedNav } from './zone-checks';

// --- height PNG -----------------------------------------------------------------------------------

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Largest height PNG accepted (M6.2 §3.2 target is 200 kB; guard against accidental huge files). */
export const MAX_HEIGHT_PNG_BYTES = 2_000_000;

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/**
 * Decodes a 16-bit greyscale, non-interlaced PNG into big-endian samples. Throws a readable
 * error for anything else (colour type, bit depth, interlace, truncated data).
 */
export function decodeGrey16Png(bytes: Uint8Array): {
  width: number;
  height: number;
  samples: Uint16Array;
} {
  if (bytes.length < 8 || PNG_SIGNATURE.some((value, i) => bytes[i] !== value)) {
    throw new Error('not a PNG file');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (data.length !== length) throw new Error(`truncated ${type} chunk`);
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      const depth = data[8];
      const colour = data[9];
      const interlace = data[12];
      if (depth !== 16 || colour !== 0) {
        throw new Error(
          `expected 16-bit greyscale (got bit depth ${depth}, colour type ${colour})`,
        );
      }
      if (interlace !== 0) throw new Error('interlaced PNGs are not supported');
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (width === 0 || height === 0) throw new Error('missing IHDR chunk');
  const compressed = new Uint8Array(idat.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of idat) {
    compressed.set(part, at);
    at += part.length;
  }
  const raw = inflateSync(compressed);
  const stride = width * 2;
  if (raw.length !== height * (stride + 1)) {
    throw new Error(`pixel data has ${raw.length} B, expected ${height * (stride + 1)}`);
  }
  const rows = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] as number;
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[src + x] as number;
      const left = x >= 2 ? (rows[dst + x - 2] as number) : 0;
      const up = y > 0 ? (rows[dst - stride + x] as number) : 0;
      const upLeft = y > 0 && x >= 2 ? (rows[dst - stride + x - 2] as number) : 0;
      let out: number;
      switch (filter) {
        case 0:
          out = value;
          break;
        case 1:
          out = value + left;
          break;
        case 2:
          out = value + up;
          break;
        case 3:
          out = value + ((left + up) >> 1);
          break;
        case 4:
          out = value + paeth(left, up, upLeft);
          break;
        default:
          throw new Error(`unknown PNG filter ${filter} in row ${y}`);
      }
      rows[dst + x] = out & 0xff;
    }
  }
  const samples = new Uint16Array(width * height);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = ((rows[2 * i] as number) << 8) | (rows[2 * i + 1] as number);
  }
  return { width, height, samples };
}

/**
 * `content/maps/<name>.height.png` → `HeightField` (samples every `HEIGHT_FIELD_SPACING_M`,
 * little-endian uint16 base64). Pushes an issue and returns undefined on a broken file.
 */
export function readHeightPng(
  bytes: Uint8Array,
  file: string,
  issues: ContentIssue[],
): HeightField | undefined {
  if (bytes.length > MAX_HEIGHT_PNG_BYTES) {
    issues.push({
      file,
      message: `height PNG has ${bytes.length} B (max ${MAX_HEIGHT_PNG_BYTES})`,
    });
    return undefined;
  }
  let decoded;
  try {
    decoded = decodeGrey16Png(bytes);
  } catch (error) {
    issues.push({
      file,
      message: `cannot read height PNG: ${error instanceof Error ? error.message : String(error)}`,
    });
    return undefined;
  }
  const le = new Uint8Array(decoded.samples.length * 2);
  decoded.samples.forEach((sample, i) => {
    le[2 * i] = sample & 0xff;
    le[2 * i + 1] = sample >>> 8;
  });
  return {
    spacing_m: HEIGHT_FIELD_SPACING_M,
    cols: decoded.width,
    rows: decoded.height,
    offset_m: HEIGHT_FIELD_OFFSET_M,
    scale: HEIGHT_FIELD_SCALE,
    data: Buffer.from(le).toString('base64'),
  };
}

// --- atmosphere --------------------------------------------------------------------------------------

/** M6.2 §4: every biome has a mood; keyframes ascend (the schema checks the order too). */
export function checkAtmosphere(atmosphere: Loaded<Atmosphere>): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const { value, source } = atmosphere;
  for (const biome of BIOMES) {
    if (!value.moods[biome]) {
      issues.push(issueAt(source, ['moods'], `missing mood for biome "${biome}"`));
    }
  }
  for (let i = 1; i < value.keyframes.length; i++) {
    if ((value.keyframes[i]?.at ?? 0) <= (value.keyframes[i - 1]?.at ?? 0)) {
      issues.push(
        issueAt(source, ['keyframes', i, 'at'], 'keyframes must ascend strictly by `at`'),
      );
    }
  }
  return issues;
}

// --- world rules -------------------------------------------------------------------------------------

/**
 * Mob areas named `<region>_<name>` (M6.2 §3.9) and the boss areas. M6.3: every biome but `valley` is a
 * region (region area id = biome id), so a new region is checked without touching this file.
 */
const NEW_REGION_AREA = new RegExp(`^(${BIOMES.filter((biome) => biome !== 'valley').join('|')})_`);
const BOSS_AREA_REGION: Readonly<Record<string, string>> = {
  highland_boss: 'highland',
  barrow_boss: 'barrow_vale',
  ash_boss: 'ash_waste',
  ash_watch: 'ash_waste',
  crow_boss: 'crow_cliffs',
};
/** M6.2 §3.9 clearances of mob areas of the new regions (m). */
export const MOB_AREA_ROAD_CLEARANCE_M = 20;
export const MOB_AREA_TOWN_CLEARANCE_M = 40;
export const MOB_AREA_WAYSTONE_CLEARANCE_M = 25;
/**
 * M4.13 §3.2: rules of the circle spawns (`center` + `radius`), distances measured from the edge of
 * the circle. Peaceful mobs may graze right behind the walls, aggressive ones keep their distance.
 */
export const CIRCLE_SPAWN_MIN_WALKABLE_SHARE = 0.6;
export const PASSIVE_CIRCLE_TOWN_CLEARANCE_M = 4;
export const PASSIVE_CIRCLE_STONE_CLEARANCE_M = 10;
export const AGGRESSIVE_CIRCLE_TOWN_CLEARANCE_M = 25;
export const AGGRESSIVE_CIRCLE_STONE_CLEARANCE_M = 25;
/** Aggressive circles stay this far from the starting town (the one with the zone spawn point). */
export const AGGRESSIVE_CIRCLE_START_TOWN_CLEARANCE_M = 80;
/**
 * M4.13 §3.2: living mobs of one zone (sum of `count` over all spawns and one per lair, tick budget §3.5). M4.18 raised it to 1 200, M6.4 to
 * 1 490 for Slaniska and Vraní útesy: idle mobs far from players sleep, so a tick costs the same (measured with
 * `sim:run --scenario world` and 300 walkers, docs/milestones/M6.4.md §8.3). P2 raised it to 1 720 for Odlivové mělčiny (one creature costs about
 * 0.8 µs a tick; docs/milestones/T2.md §8). Since the tick got quicker there is room for about 500 more (docs/adr/0101): raise it together with
 * the creatures and measure again.
 */
export const MAX_ZONE_MOBS = 1720;
/**
 * M6.3 §3.1, rule 9: the edge of an aggressive circle spawn stays this far from every road cell
 * (dirt, cobble, bridge, boardwalk); a peaceful one may touch a road.
 */
export const AGGRESSIVE_CIRCLE_ROAD_CLEARANCE_M = 18;
/** Half width of a road (dirt or cobble band), so the centreline clearance is checked on ground. */
export const ROAD_HALF_WIDTH_M = 2.25;
/** M6.2 §3.10: a waystone prop lies within this distance of its YAML point. */
export const WAYSTONE_PROP_TOLERANCE_M = 1;
/** M6.2 §3.10: every cell within this radius of a waystone is walkable. */
export const WAYSTONE_FREE_RADIUS_M = 4;

export interface WorldCheckInput {
  zones: ReadonlyMap<string, Loaded<Zone>>;
  maps: ReadonlyMap<string, ZoneMap>;
  balance: Balance | undefined;
  invalidMapIds: ReadonlySet<string>;
  /** Mob templates (M4.13: `ai.type` decides the clearances of a circle spawn). */
  mobs: ReadonlyMap<string, Loaded<Mob>>;
}

interface RectLike {
  x: number;
  z: number;
  width: number;
  depth: number;
}

const rectsOverlap = (a: RectLike, b: RectLike) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.z < b.z + b.depth && b.z < a.z + a.depth;
const rectContains = (outer: RectLike, inner: RectLike) =>
  inner.x >= outer.x - 1e-9 &&
  inner.z >= outer.z - 1e-9 &&
  inner.x + inner.width <= outer.x + outer.width + 1e-9 &&
  inner.z + inner.depth <= outer.z + outer.depth + 1e-9;
const pointIn = (r: RectLike, x: number, z: number) =>
  x >= r.x && x <= r.x + r.width && z >= r.z && z <= r.z + r.depth;

/** Distance from a point to a rectangle (0 inside). */
function distanceToRect(r: RectLike, x: number, z: number): number {
  const dx = Math.max(r.x - x, 0, x - (r.x + r.width));
  const dz = Math.max(r.z - z, 0, z - (r.z + r.depth));
  return Math.sqrt(dx * dx + dz * dz);
}

/** Cell index ranges whose centres lie in the rect (clamped). */
function cellRange(nav: DecodedNav, r: RectLike): [number, number, number, number] {
  const c0 = Math.max(0, Math.ceil(r.x / nav.cellSize - 0.5));
  const c1 = Math.min(nav.cols - 1, Math.ceil((r.x + r.width) / nav.cellSize - 0.5) - 1);
  const r0 = Math.max(0, Math.ceil(r.z / nav.cellSize - 0.5));
  const r1 = Math.min(nav.rows - 1, Math.ceil((r.z + r.depth) / nav.cellSize - 0.5) - 1);
  return [c0, c1, r0, r1];
}

function anyCell(nav: DecodedNav, r: RectLike, test: (index: number) => boolean): boolean {
  const [c0, c1, r0, r1] = cellRange(nav, r);
  for (let row = r0; row <= r1; row++) {
    for (let col = c0; col <= c1; col++) if (test(row * nav.cols + col)) return true;
  }
  return false;
}

/** Ground palette index per nav cell from the compiled 1 m ground grid. */
function groundPerScene(map: ZoneMap): { at: (x: number, z: number) => string | undefined } {
  const { ground } = map;
  const cells = new Uint8Array(ground.cols * ground.rows);
  let index = 0;
  for (let i = 0; i + 1 < ground.runs.length; i += 2) {
    const run = ground.runs[i] as number;
    cells.fill(ground.runs[i + 1] as number, index, index + run);
    index += run;
  }
  return {
    at: (x, z) => {
      const c = Math.floor(x / ground.cell_size_m);
      const r = Math.floor(z / ground.cell_size_m);
      if (c < 0 || r < 0 || c >= ground.cols || r >= ground.rows) return undefined;
      return ground.palette[cells[r * ground.cols + c] as number];
    },
  };
}

/** Problems of the M6.2 world rules for every zone with a map (empty = consistent). */
export function checkWorldRules(input: WorldCheckInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  for (const { value: zone, source } of input.zones.values()) {
    const at = (path: PropertyKey[], message: string) =>
      issues.push(issueAt(source, path, message));
    const waystones = zone.waystones ?? [];
    if (waystones.length > 0 && !input.balance?.world) {
      at(['waystones'], 'a zone with waystones needs balance.world');
    }
    // Area order: a landmark or town must come before every wild area it overlaps.
    zone.areas.forEach((area, i) => {
      if (area.kind === 'wild') return;
      zone.areas.forEach((other, j) => {
        if (j < i && other.kind === 'wild' && rectsOverlap(area.rect, other.rect)) {
          at(
            ['areas', i, 'id'],
            `${area.kind} area "${area.id}" comes after the wild area "${other.id}" it overlaps (it could never win; move it up)`,
          );
        }
      });
    });
    const mobTotal = zone.spawns.reduce((sum, s) => sum + s.count + (s.rare?.lair ? 1 : 0), 0);
    if (mobTotal > MAX_ZONE_MOBS) {
      at(['spawns'], `the zone spawns ${mobTotal} mobs (max ${MAX_ZONE_MOBS})`);
    }
    if (zone.map === undefined) continue;
    const map = input.maps.get(zone.map);
    if (!map || map.width_m !== zone.size.width || map.depth_m !== zone.size.depth) continue;

    const nav = decodeNav(map);
    const walkable = (x: number, z: number) => {
      const index = cellIndexAt(nav, x, z);
      return index >= 0 && nav.blocked[index] === 0;
    };
    const spawnIndex = cellIndexAt(nav, zone.spawn_point.x, zone.spawn_point.z);
    const reached =
      spawnIndex >= 0 && nav.blocked[spawnIndex] === 0 ? floodFill(nav, spawnIndex) : undefined;
    const reachable = (x: number, z: number) => {
      const index = cellIndexAt(nav, x, z);
      return reached !== undefined && index >= 0 && reached[index] === 1;
    };

    // 1. Slope rule (M6.2 §3.3 step 6): no walkable cell inside a quad steeper than allowed.
    // A big map without a height file is valid (flat); docs/maps.md documents the expectation.
    if (map.height) checkSlopes(map, nav, (message) => at(['map'], message));
    // 2. H1: floors over the land and the grid belong together.
    checkFloors(map, nav, (message) => at(['map'], message));

    // 3. Waystones.
    waystones.forEach((stone, i) => {
      const props = map.props.filter(
        (prop) =>
          prop.model === 'waystone' &&
          Math.hypot(prop.x - stone.x, prop.z - stone.z) <= WAYSTONE_PROP_TOLERANCE_M,
      );
      if (props.length === 0) {
        at(
          ['waystones', i],
          `waystone "${stone.id}" has no "waystone" prop within ${WAYSTONE_PROP_TOLERANCE_M} m of (${stone.x}, ${stone.z}) in ${map.id}`,
        );
      }
      // Ring 4 m around the stone (the stone itself blocks its 0.6 m disc).
      const r = WAYSTONE_FREE_RADIUS_M;
      let blockedCell: string | undefined;
      const [c0, c1, r0, r1] = cellRange(nav, {
        x: stone.x - r,
        z: stone.z - r,
        width: 2 * r,
        depth: 2 * r,
      });
      for (let row = r0; row <= r1 && !blockedCell; row++) {
        for (let col = c0; col <= c1; col++) {
          const cx = (col + 0.5) * nav.cellSize;
          const cz = (row + 0.5) * nav.cellSize;
          const d = Math.hypot(cx - stone.x, cz - stone.z);
          if (d > r || d <= 1) continue;
          if (nav.blocked[row * nav.cols + col] !== 0) {
            blockedCell = `(${cx}, ${cz})`;
            break;
          }
        }
      }
      if (blockedCell) {
        at(
          ['waystones', i],
          `cell ${blockedCell} within ${r} m of waystone "${stone.id}" is blocked in ${map.id}`,
        );
      }
      const near = nearestOpen(nav, stone.x, stone.z, 2);
      if (!near || !reachable(near.x, near.z)) {
        at(['waystones', i], `waystone "${stone.id}" is not reachable from the spawn point`);
      }
    });

    // 4. Respawn points.
    (zone.respawn_points ?? []).forEach((point, i) => {
      const { x, z } = point.point;
      if (!walkable(x, z)) {
        at(['respawn_points', i, 'point'], `respawn point "${point.id}" is not walkable`);
      } else if (!reachable(x, z)) {
        at(['respawn_points', i, 'point'], `respawn point "${point.id}" is not reachable`);
      }
      const area = zone.areas.find((candidate) => candidate.id === point.area);
      if (area && !pointIn(area.rect, x, z)) {
        at(
          ['respawn_points', i, 'point'],
          `respawn point "${point.id}" lies outside its town area "${point.area}"`,
        );
      }
    });

    // 5. Mob area distances of the new regions (M6.2 §3.9).
    const towns = zone.areas.filter((area) => area.kind === 'town');
    const ground = groundPerScene(map);
    for (const area of map.areas) {
      const region = BOSS_AREA_REGION[area.name] ?? NEW_REGION_AREA.exec(area.name)?.[1];
      if (!region) continue;
      const spawnIndices = zone.spawns.flatMap((spawn, i) =>
        'area' in spawn && spawn.area === area.name ? [i] : [],
      );
      const path: PropertyKey[] = spawnIndices.length > 0 ? ['spawns', spawnIndices[0]!] : ['map'];
      const regionArea = zone.areas.find((candidate) => candidate.id === region);
      if (regionArea && !rectContains(regionArea.rect, area)) {
        at(path, `mob area "${area.name}" is not inside its region "${region}"`);
      }
      for (const town of towns) {
        const gap = rectGap(area, town.rect);
        if (gap < MOB_AREA_TOWN_CLEARANCE_M) {
          at(
            path,
            `mob area "${area.name}" is ${gap.toFixed(1)} m from town "${town.id}" (min ${MOB_AREA_TOWN_CLEARANCE_M} m)`,
          );
        }
      }
      for (const stone of waystones) {
        const gap = distanceToRect(area, stone.x, stone.z);
        if (gap < MOB_AREA_WAYSTONE_CLEARANCE_M) {
          at(
            path,
            `mob area "${area.name}" is ${gap.toFixed(1)} m from waystone "${stone.id}" (min ${MOB_AREA_WAYSTONE_CLEARANCE_M} m)`,
          );
        }
      }
      // Road clearance on the ground: no dirt/cobble/bridge/boardwalk 1 m cell whose centre is
      // closer than (clearance - road half width) to the rect.
      const margin = MOB_AREA_ROAD_CLEARANCE_M - ROAD_HALF_WIDTH_M;
      let road: string | undefined;
      for (let z = Math.floor(area.z - margin); z < area.z + area.depth + margin && !road; z++) {
        for (let x = Math.floor(area.x - margin); x < area.x + area.width + margin; x++) {
          const cx = x + 0.5;
          const cz = z + 0.5;
          if (distanceToRect(area, cx, cz) >= margin) continue;
          const kind = ground.at(cx, cz);
          if (isRoadGround(kind)) {
            road = `${kind} at (${cx}, ${cz})`;
            break;
          }
        }
      }
      if (road) {
        at(
          path,
          `mob area "${area.name}" is closer than ${MOB_AREA_ROAD_CLEARANCE_M} m to a road centreline (${road})`,
        );
      }
    }

    // 6. Circle spawns (M4.13 §3.2). An unwalkable centre is reported by checkZoneAgainstMap.
    if (reached) checkCircleSpawns(zone, map, nav, reached, input.mobs, at);

    // 9. Aggressive circle spawns keep off the roads (M6.3 §3.1).
    checkCircleRoads(zone, ground.at, input.mobs, at);

    // 8. Discoveries and vistas need a walkable, reachable cell.
    zone.areas.forEach((area, i) => {
      if (!area.discover && !area.vista) return;
      if (!anyCell(nav, area.rect, (index) => reached?.[index] === 1)) {
        at(['areas', i, 'rect'], `discovery area "${area.id}" has no reachable walkable cell`);
      }
    });
  }
  return issues;
}

interface SpawnCircle {
  mob: string;
  center: { x: number; z: number };
  radius: number;
  path: PropertyKey[];
  name: string;
}

/** Every circle of the zone where creatures appear: the circle spawns and the lairs of the rare mobs (`RareSpawn.lair`). */
const spawnCirclesOf = (zone: Zone): SpawnCircle[] =>
  zone.spawns.flatMap((spawn, i) => {
    const circle = (
      kind: string,
      mob: string,
      { center, radius }: Pick<SpawnCircle, 'center' | 'radius'>,
      path: PropertyKey[],
    ): SpawnCircle => ({
      ...{ mob, center, radius, path },
      name: `${kind} of "${mob}" at (${center.x}, ${center.z})`,
    });
    const { rare } = spawn;
    return [
      ...('area' in spawn ? [] : [circle('circle spawn', spawn.mob, spawn, ['spawns', i])]),
      ...(rare?.lair ? [circle('lair', rare.mob, rare.lair, ['spawns', i, 'rare', 'lair'])] : []),
    ];
  });

/**
 * M4.13 §3.2: a circle spawn is reachable, mostly walkable and far enough from towns, waystones and
 * respawn points. Unknown mobs are reported by the reference check and count as passive here.
 */
function checkCircleSpawns(
  zone: Zone,
  map: ZoneMap,
  nav: DecodedNav,
  reached: Uint8Array,
  mobs: WorldCheckInput['mobs'],
  at: (path: PropertyKey[], message: string) => void,
): void {
  const towns = zone.areas.filter((area) => area.kind === 'town');
  const startTown = towns.find((town) =>
    pointIn(town.rect, zone.spawn_point.x, zone.spawn_point.z),
  );
  const stones = [
    ...(zone.waystones ?? []).map((w) => ({ label: `waystone "${w.id}"`, x: w.x, z: w.z })),
    ...(zone.respawn_points ?? []).map((p) => ({
      label: `respawn point "${p.id}"`,
      x: p.point.x,
      z: p.point.z,
    })),
  ];
  for (const { mob, center, radius, path, name } of spawnCirclesOf(zone)) {
    const centre = cellIndexAt(nav, center.x, center.z);
    if (centre < 0 || nav.blocked[centre] !== 0) {
      // The centre of a circle spawn is reported by checkZoneAgainstMap.
      if (path.includes('lair')) at([...path, 'center'], `${name} is not walkable in ${map.id}`);
      continue;
    }
    if (reached[centre] !== 1) {
      at([...path, 'center'], `${name} is not reachable from the spawn point in ${map.id}`);
      continue;
    }
    const share = reachableShare(nav, reached, center, radius);
    if (share < CIRCLE_SPAWN_MIN_WALKABLE_SHARE) {
      at(
        [...path, 'radius'],
        `${name} is only ${Math.floor(share * 100)} % walkable in ${map.id} (min ${CIRCLE_SPAWN_MIN_WALKABLE_SHARE * 100} %)`,
      );
    }
    const aggressive = mobs.get(mob)?.value.ai.type === 'aggressive';
    const kind = aggressive ? 'aggressive' : 'passive';
    for (const town of towns) {
      const min = !aggressive
        ? PASSIVE_CIRCLE_TOWN_CLEARANCE_M
        : town === startTown
          ? AGGRESSIVE_CIRCLE_START_TOWN_CLEARANCE_M
          : AGGRESSIVE_CIRCLE_TOWN_CLEARANCE_M;
      const gap = distanceToRect(town.rect, center.x, center.z) - radius;
      if (gap < min) {
        at(
          [...path, 'center'],
          `${name} (${kind}) ends ${gap.toFixed(1)} m from town "${town.id}" (min ${min} m)`,
        );
      }
    }
    const min = aggressive ? AGGRESSIVE_CIRCLE_STONE_CLEARANCE_M : PASSIVE_CIRCLE_STONE_CLEARANCE_M;
    for (const stone of stones) {
      const gap = Math.hypot(stone.x - center.x, stone.z - center.z) - radius;
      if (gap < min) {
        at(
          [...path, 'center'],
          `${name} (${kind}) ends ${gap.toFixed(1)} m from ${stone.label} (min ${min} m)`,
        );
      }
    }
  }
}

const isRoadGround = (kind: string | undefined) =>
  kind === 'dirt' || kind === 'cobble' || kind === 'bridge' || kind === 'boardwalk';

/** M6.3 rule 9: no road cell within `AGGRESSIVE_CIRCLE_ROAD_CLEARANCE_M` of an aggressive circle. */
function checkCircleRoads(
  zone: Zone,
  groundAt: (x: number, z: number) => string | undefined,
  mobs: WorldCheckInput['mobs'],
  at: (path: PropertyKey[], message: string) => void,
): void {
  for (const { mob, center, radius, path, name } of spawnCirclesOf(zone)) {
    if (mobs.get(mob)?.value.ai.type !== 'aggressive') continue;
    const reach = radius + AGGRESSIVE_CIRCLE_ROAD_CLEARANCE_M;
    let nearest = Infinity;
    let where = '';
    for (let z = Math.floor(center.z - reach); z <= center.z + reach; z++) {
      for (let x = Math.floor(center.x - reach); x <= center.x + reach; x++) {
        const d = Math.hypot(x + 0.5 - center.x, z + 0.5 - center.z);
        if (d >= reach || d >= nearest) continue;
        const kind = groundAt(x + 0.5, z + 0.5);
        if (!isRoadGround(kind)) continue;
        nearest = d;
        where = `${kind} at (${x + 0.5}, ${z + 0.5})`;
      }
    }
    if (nearest < reach) {
      at(
        [...path, 'center'],
        `${name} (aggressive) ends ${Math.max(0, nearest - radius).toFixed(1)} m from a road (${where}, min ${AGGRESSIVE_CIRCLE_ROAD_CLEARANCE_M} m)`,
      );
    }
  }
}

/** Share of the nav cells of a circle (cell centres, outside the map = blocked) that are reached. */
function reachableShare(
  nav: DecodedNav,
  reached: Uint8Array,
  center: { x: number; z: number },
  radius: number,
): number {
  let cells = 0;
  let open = 0;
  const size = nav.cellSize;
  for (let row = Math.floor((center.z - radius) / size); row * size <= center.z + radius; row++) {
    for (let col = Math.floor((center.x - radius) / size); col * size <= center.x + radius; col++) {
      const x = (col + 0.5) * size;
      const z = (row + 0.5) * size;
      if (Math.hypot(x - center.x, z - center.z) > radius) continue;
      cells++;
      const inside = col >= 0 && row >= 0 && col < nav.cols && row < nav.rows;
      if (inside && reached[row * nav.cols + col] === 1) open++;
    }
  }
  return cells === 0 ? 1 : open / cells;
}

/** Shortest distance between two rectangles (0 when they touch or overlap). */
function rectGap(a: RectLike, b: RectLike): number {
  const dx = Math.max(b.x - (a.x + a.width), 0, a.x - (b.x + b.width));
  const dz = Math.max(b.z - (a.z + a.depth), 0, a.z - (b.z + b.depth));
  return Math.sqrt(dx * dx + dz * dz);
}

/** Nearest walkable cell centre within `radius` (null when none). */
function nearestOpen(
  nav: DecodedNav,
  x: number,
  z: number,
  radius: number,
): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null;
  let bestDistance = Infinity;
  const [c0, c1, r0, r1] = cellRange(nav, {
    x: x - radius,
    z: z - radius,
    width: 2 * radius,
    depth: 2 * radius,
  });
  for (let row = r0; row <= r1; row++) {
    for (let col = c0; col <= c1; col++) {
      if (nav.blocked[row * nav.cols + col] !== 0) continue;
      const cx = (col + 0.5) * nav.cellSize;
      const cz = (row + 0.5) * nav.cellSize;
      const d = Math.hypot(cx - x, cz - z);
      if (d <= radius && d < bestDistance) {
        best = { x: cx, z: cz };
        bestDistance = d;
      }
    }
  }
  return best;
}

/**
 * M6.2 §3.3 step 6: for every quad of the height field, `s` = the largest height difference
 * along its four edges divided by the spacing; no walkable nav cell may lie in a quad with
 * `s > MAX_WALKABLE_SLOPE + 1e-6`. Reports the first offender and the count.
 */
export function checkSlopes(map: ZoneMap, nav: DecodedNav, report: (message: string) => void) {
  if (!map.height) return;
  const field = decodeHeightField(map.height);
  const { cols, rows, spacing, heights } = field;
  const h = (i: number, j: number) => heights[j * cols + i] as number;
  const cellsPerQuad = Math.round(spacing / nav.cellSize);
  // H1: whoever walks on a floor does not walk on the slope under it (a bridge over a moat).
  const floors = floorsOf(map);
  const floored = (col: number, row: number) =>
    floors.at((col + 0.5) * nav.cellSize, (row + 0.5) * nav.cellSize) !== null;
  let count = 0;
  let first = '';
  for (let j = 0; j + 1 < rows; j++) {
    for (let i = 0; i + 1 < cols; i++) {
      const s =
        Math.max(
          Math.abs(h(i + 1, j) - h(i, j)),
          Math.abs(h(i, j + 1) - h(i, j)),
          Math.abs(h(i + 1, j + 1) - h(i + 1, j)),
          Math.abs(h(i + 1, j + 1) - h(i, j + 1)),
        ) / spacing;
      if (s <= MAX_WALKABLE_SLOPE + 1e-6) continue;
      const c0 = i * cellsPerQuad;
      const r0 = j * cellsPerQuad;
      let open = false;
      for (let r = r0; r < r0 + cellsPerQuad && r < nav.rows && !open; r++) {
        for (let c = c0; c < c0 + cellsPerQuad && c < nav.cols; c++) {
          if (nav.blocked[r * nav.cols + c] === 0 && !floored(c, r)) {
            open = true;
            break;
          }
        }
      }
      if (!open) continue;
      count++;
      if (!first) first = `quad (${i * spacing}, ${j * spacing}) m, slope ${s.toFixed(3)}`;
    }
  }
  if (count > 0) {
    report(
      `${count} height quad(s) steeper than ${MAX_WALKABLE_SLOPE} contain walkable cells (first: ${first}); map-gen must block them`,
    );
  }
}
