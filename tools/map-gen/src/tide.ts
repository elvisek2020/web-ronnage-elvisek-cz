/**
 * P1 painter of Odlivové mělčiny (docs/milestones/T1.md §7.1, ADR 0095). It only turns open sea into land (./tide-shape), so no ground of the
 * coast changes: a few cells of the beach close under the first link of the chain, that is all. Called by ./south behind the
 * painters of the coast, its heights by ./south-heights. **No cell ever changes with the water**: what the tide does
 * follows from the compiled heights (`map.tide`).
 *
 * Its props are the last ones of the map, so no older prop changes its number.
 */
import { MAP_CELL_SIZE_M } from '@ronnage/content-schema';
import { CHAIN_LINK } from '@ronnage/shared';
import { BIOME_INDEX, expand, GROUND_INDEX, lerp, smoothstep, type Canvas } from './canvas';
import { inPropFrame } from './decks';
import { HEIGHT_SPACING_M } from './height-grid';
import { rect, signRotationDeg } from './layout';
import { build } from './place-building';
import { campfire, place } from './place-prop';
import type { PropSpec } from './prop-spec';
import { fbm, hashInts, valueNoise } from './random';
import { facingDeg, round2, type SouthCtx } from './south-canvas';
import { ZONE_WIDTH_M } from './south-layout';
import {
  BOAT_SIZES,
  BRODEC,
  BRODEC_PIER,
  TIDE_BOATS,
  TIDE_FIRE,
  TIDE_GOODS,
  TIDE_HOUSES,
  TIDE_HULLS,
  TIDE_LAMPS,
  TIDE_SHEDS,
  TIDE_SHELF,
  TIDE_SIGNPOSTS,
  TIDE_STONE,
  TIDE_Z0,
} from './tide-layout';
import { KASPAR_HOME, TIDE_QUEST_POINTS, TIDE_SPAWN_CIRCLES, TIDE_STONE_POINTS } from './tide-plan';
import { BREATH, CHAIN_LINKS, type TideShape } from './tide-shape';
import { dressVigilCamps } from './vigil-camps';
import { hullHalf } from './west';

const G = GROUND_INDEX;
/** Biomes are painted in blocks of so many metres (./south-land `paintBiomes`). */
const BIOME_M = 8;
/** The south of this line belongs to the tide, the sea included; north of it only the shoals do. */
const TIDE_LAND_Z = 1536;
/** The sea bed beside the shoals: never higher, or a wet stripe would run round them at low water (m). */
const BED_TOP_M = -0.9;
/** Level of the old waterline (./south-heights `SHORE_M`): the shoal begins there, so there is no step at the beach. */
const BEACH_M = -0.85;
const BEACH_BLEND_M = 6;

const { bed, deck, edgesFrom, footing, height: deckM, levelFrom } = BRODEC_PIER;
/** All of the pier that stands over the water. */
const PIER = { ...expand(deck, footing), x0: edgesFrom };

/** Level of a height sample: the new land where it lies, else the old bed, which only rises towards it. `seaM` = metres from the old shore. */
export function tideBed(tide: TideShape, h: number, x: number, z: number, seaM: number): number {
  if (seaM <= 0) return h;
  // Samples a step beside the middle carry the planks and the footing of the edges.
  const beside = Math.abs(z - (deck.z0 + deck.z1) / 2);
  if (x >= levelFrom && x <= deck.x1 && beside <= HEIGHT_SPACING_M) return deckM;
  const { height, surface } = tide.at(x, z);
  if (surface === 'sea') {
    // The bed falls away right beside the timber, or slabs of ground would show past it.
    if (x > edgesFrom && x <= deck.x1 + 4 && beside <= 2 * HEIGHT_SPACING_M) return bed;
    return Math.max(h, Math.min(height, BED_TOP_M));
  }
  return lerp(BEACH_M, height, smoothstep(seaM / BEACH_BLEND_M));
}

/** Ground and biome; the pier waits for `openPier`. */
export function paintTide(ctx: SouthCtx, tide: TideShape): void {
  const { canvas, seed } = ctx;
  const tufts = hashInts(seed, 1069);
  const depth = canvas.rows * MAP_CELL_SIZE_M;
  for (let z0 = TIDE_Z0; z0 < depth; z0 += BIOME_M) {
    for (let x0 = 0; x0 < ZONE_WIDTH_M; x0 += BIOME_M) {
      const block = rect(x0, z0, x0 + BIOME_M, z0 + BIOME_M);
      let land = 0;
      // Far from the shoals the whole block is sea: over half a block the noise shifts their edge by less than that.
      if (tide.inside(x0 + BIOME_M / 2, z0 + BIOME_M / 2) > -32)
        canvas.forRect(block, (index, x, z) => {
          if (canvas.ground[index] !== G.water) return;
          const { bank, height, surface } = tide.at(x, z);
          if (surface === 'sea' || surface === 'breath') return;
          land++;
          canvas.blocked[index] = 0;
          if (surface === 'gully') canvas.ground[index] = G.gully;
          else if (surface === 'shoal') canvas.ground[index] = G.tideflat;
          else {
            const green =
              bank === 'brodec'
                ? height > 0.7
                : surface === 'bank' && height > 1.05 && fbm(tufts, x, z, 12) > 0.44;
            canvas.ground[index] = green ? G.grass : G.sand;
          }
        });
      const cells = (BIOME_M / MAP_CELL_SIZE_M) ** 2;
      if (z0 >= TIDE_LAND_Z || land > cells / 2)
        canvas.forRect(block, (index) => {
          canvas.biome[index] = BIOME_INDEX.tide_flats;
        });
    }
  }
  const { a, b, x: sx, z: sz } = BRODEC.square;
  canvas.forRect(rect(sx - a, sz - b, sx + a, sz + b), (index, x, z) => {
    if (Math.hypot((x - sx) / a, (z - sz) / b) < 1) canvas.ground[index] = G.dirt;
  });
  // Trodden from the square to the pier.
  const way = (deck.z0 + deck.z1) / 2;
  canvas.forRect(rect(sx + a - 3, way - 3, deck.x0, way + 3), (index, x, z) => {
    if (Math.abs(z - way) < 0.9 + 1.4 * valueNoise(tufts, x, z, 4)) canvas.ground[index] = G.dirt;
  });
}

/** Closes a turned rectangle of cells, `half` metres across and along. */
function solid(
  ctx: SouthCtx,
  at: Pick<PropSpec, 'x' | 'z' | 'rotationDeg'>,
  [across, along]: readonly [number, number],
): void {
  const reach = Math.hypot(across, along);
  ctx.canvas.forCircle(at.x, at.z, reach, (index, x, z) => {
    const { u, v } = inPropFrame(at, x, z);
    if (Math.abs(u) <= across && Math.abs(v) <= along) build(ctx, index);
  });
}

/**
 * What stands there without a prop, because the client draws it from the numbers of the zone: standing links of the chain, the stone, the
 * mast of the bell, the shelf. As sizes of props, for the generator and the audit of what is closed (./solid-testing).
 */
export const TIDE_STANDS: readonly (Required<Pick<PropSpec, 'width' | 'depth'>> &
  Pick<PropSpec, 'x' | 'z' | 'rotationDeg'>)[] = [
  ...CHAIN_LINKS.filter(({ pose }) => pose === 'stands').map(({ heading, x, z }) => ({
    ...{ x, z, rotationDeg: round2((-heading * 180) / Math.PI) },
    ...{ width: 2 * CHAIN_LINK.solidHalfWideM, depth: 2 * CHAIN_LINK.solidHalfM },
  })),
  { x: TIDE_STONE.x, z: TIDE_STONE.z, width: 2 * TIDE_STONE.radius, depth: 2 * TIDE_STONE.radius },
  ...[-1, 1].map((side) => ({
    ...{ x: BRODEC.mast.x + side * BRODEC.mast.spread, z: BRODEC.mast.z },
    ...{ width: 2 * BRODEC.mast.radius, depth: 2 * BRODEC.mast.radius },
  })),
  {
    ...{ x: TIDE_SHELF.x, z: TIDE_SHELF.z },
    ...{ width: 2 * TIDE_SHELF.solid[0], depth: 2 * TIDE_SHELF.solid[1] },
  },
];

/** Everything that stands on the new land; `ctx.props` are its own props. */
export function dressTide(ctx: SouthCtx): void {
  const { canvas, props } = ctx;
  for (const thing of TIDE_STANDS) solid(ctx, thing, [thing.width / 2, thing.depth / 2]);
  for (const [model, height, list] of [
    ['house', 5, TIDE_HOUSES],
    ['shed', 3, TIDE_SHEDS],
  ] as const) {
    for (const [x, z, rotationDeg, width, depth] of list) {
      const prop: PropSpec = { model, x, z, rotationDeg, width, depth, height };
      solid(ctx, prop, [width / 2, depth / 2]);
      props.push(prop);
    }
  }
  for (const [x, z, rotationDeg, style] of TIDE_BOATS) {
    const { solid: half, ...size } = BOAT_SIZES[style];
    const prop: PropSpec = { model: 'boat', style, x, z, rotationDeg, ...size };
    if (half) solid(ctx, prop, half);
    props.push(prop);
  }
  for (const [x, z, rotationDeg] of TIDE_HULLS) {
    const hull: PropSpec = {
      model: 'shipwreck',
      x,
      z,
      rotationDeg,
      width: 8,
      depth: 22,
      height: 7,
    };
    canvas.forCircle(x, z, 12, (index, cx, cz) => {
      const { u, v } = inPropFrame(hull, cx, cz);
      if (Math.abs(u) <= hullHalf(v)) build(ctx, index);
    });
    props.push(hull);
  }
  for (const { x, z } of TIDE_LAMPS)
    if (ctx.isFree(x, z, 0.4)) props.push({ model: 'lamp_post', x, z });
  for (const [model, x, z, turn, style] of TIDE_GOODS) place(ctx, model, x, z, turn, style);
  campfire(ctx, TIDE_FIRE.x, TIDE_FIRE.z);
  dressPier(props);
  for (const { at, boards } of TIDE_SIGNPOSTS)
    for (const { labelKey, toward } of boards) {
      const rotationDeg = round2(signRotationDeg(at, toward));
      props.push({ model: 'signpost', ...at, rotationDeg, labelKey });
    }
  dressVigilCamps(ctx);
}

/** The deck and its timber edges, as at the piers of Kotvín (./south `pierWalls`). */
function dressPier(props: PropSpec[]): void {
  const [length, width] = [deck.x1 - deck.x0, deck.z1 - deck.z0];
  const z = (deck.z0 + deck.z1) / 2;
  props.push({
    ...{ model: 'dock', style: 'timber', x: (deck.x0 + deck.x1) / 2, z, rotationDeg: 90 },
    ...{ width, depth: length, height: 0.1 },
  });
  const edge = footing + 0.1;
  const wall = (x: number, at: number, long: number, dx: number, dz: number) =>
    props.push({
      ...{ model: 'quay_wall', style: 'timber', x, z: at, rotationDeg: facingDeg(dx, dz) },
      ...{ width: long, depth: edge, height: 3.5 },
    });
  const half = (deck.x1 - edgesFrom) / 2;
  for (const part of [0.5, 1.5]) {
    wall(edgesFrom + part * half, deck.z0 - edge / 2, half, 0, -1);
    wall(edgesFrom + part * half, deck.z1 + edge / 2, half, 0, 1);
  }
  wall(deck.x1 + edge / 2, z, width + 2 * edge, 1, 0);
}

/** After the slope rule, which would close the deck between the mound and the deep water: planks between two closed edges. */
export function openPier({ canvas }: Pick<SouthCtx, 'canvas'>): void {
  canvas.paint(PIER, 'cobble', 1); // as at Kotvín: planks are never closed (content-build)
  canvas.paint(deck, 'boardwalk', 0);
}

/** Share of the circle of a group that must be open ground one can reach. */
const MIN_OPEN_SHARE = 0.7;

/** Everything one must reach, and everybody of ./tide-plan. */
export function verifyTide(canvas: Canvas, reached: Uint8Array): string[] {
  const problems: string[] = [];
  let open = 0;
  let lost = 0;
  canvas.forRect(rect(0, TIDE_Z0, ZONE_WIDTH_M, canvas.rows * MAP_CELL_SIZE_M), (index) => {
    const ground = canvas.ground[index];
    if (canvas.blocked[index] || (ground !== G.tideflat && ground !== G.gully)) return;
    open++;
    if (!reached[index]) lost++;
  });
  if (open === 0) problems.push('tide: no shoals');
  if (lost > 0) problems.push(`tide: ${lost} cells of the shoals nobody reaches`);
  if (!canvas.blocked[canvas.indexAt(BREATH.x, BREATH.z)]) problems.push('tide: Nádech is open');
  const isReached = (x: number, z: number) => reached[canvas.indexAt(x, z)] === 1;
  const spots = Object.entries({ ...TIDE_QUEST_POINTS, kaspar: [KASPAR_HOME] });
  for (const [id, points] of spots)
    for (const { x, z } of points)
      if (!isReached(x, z)) problems.push(`tide: ${id} (${x}, ${z}) is not reachable`);
  for (const [id, points] of Object.entries(TIDE_STONE_POINTS))
    for (const { x, z } of points)
      if (!isReached(x, z + TIDE_STONE.radius + 0.7))
        problems.push(`tide: nobody can stand beside ${id}`);
  for (const { at, mob, radius } of TIDE_SPAWN_CIRCLES) {
    let [cells, walk] = [0, 0];
    canvas.forCircle(at.x, at.z, radius, (index) => {
      cells++;
      walk += reached[index] === 1 ? 1 : 0;
    });
    if (!isReached(at.x, at.z) || walk / cells < MIN_OPEN_SHARE)
      problems.push(`tide: ${mob} (${at.x}, ${at.z}) has no room`);
  }
  return problems;
}
