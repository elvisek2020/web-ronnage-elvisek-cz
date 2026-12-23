/**
 * M6.3 hierarchy of the town ground (docs/modules/client-render-world.md, "Pobřeží"): dark worn setts in
 * the main streets, warm packed earth with a few stones in the lanes and along the walls, the square in
 * its own sandstone tone, gravel paths with a stone border in the gardens, and at both ends of the stone
 * bridge a broken edge of the paving with puddles. Which is where comes from the props and the ground
 * grid of the map; it is baked once into a small mask (`bakeTownGround`), so the tile shader reads one
 * texel instead of measuring streets. Pure except for the texture.
 */
import type { MapProp } from '@ronnage/content-schema';
import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  RGBAFormat,
  UnsignedByteType,
} from 'three';
import { propSize } from '../props';
import { groundTypeAt, type GroundField } from './ground-palette';
import { glslFloat as f } from './shader-chunks';
import type { PavingLine, TownPaving } from './town-paving';

/** Edge of one texel (m) and the signed distance one channel can hold (± m). */
export const MASK_TEXEL_M = 0.5;
export const MASK_RANGE_M = 4;
/** Half width of a main street (m), depth of the quay (m), of the lane along the walls (m). */
const STREET_HALF_M = 4;
const QUAY_DEPTH_M = 13.5;
const RING_M = 9.5;
/** Paving runs out this far from the ends of the stone bridge (m). */
export const BRIDGE_APRON_M = 7.5;
/** Rays from the fountain that measure the square (m). */
const SQUARE_REACH_M = 34;

export interface TownGroundMask {
  readonly x0: number;
  readonly z0: number;
  readonly cols: number;
  readonly rows: number;
  /**
   * Per texel four signed distances (128 = the edge, more = inside): lane, strip along the walls, gravel
   * path, and the square (inside the walls) or the paving before the bridge (outside).
   */
  readonly data: Uint8Array;
  readonly quayZ: number | null;
  /** Slabs before the steps of a temple. */
  readonly ways: readonly SlabWay[];
}

/** A field of slabs from (x, z) along (dx, dz), `half` wide to both sides (m). */
export interface SlabWay {
  readonly x: number;
  readonly z: number;
  readonly dx: number;
  readonly dz: number;
  readonly length: number;
  readonly half: number;
}

interface Box {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

/** Signed distance to a rectangle, > 0 inside. */
const inset = (box: Box, x: number, z: number): number => {
  const dx = Math.min(x - box.x0, box.x1 - x);
  const dz = Math.min(z - box.z0, box.z1 - z);
  return dx < 0 && dz < 0 ? -Math.hypot(dx, dz) : Math.min(dx, dz);
};

const toLine = (line: PavingLine, x: number, z: number): number => {
  const dx = line.x1 - line.x0;
  const dz = line.z1 - line.z0;
  const t = Math.min(
    Math.max(((x - line.x0) * dx + (z - line.z0) * dz) / (dx * dx + dz * dz), 0),
    1,
  );
  return Math.hypot(x - line.x0 - dx * t, z - line.z0 - dz * t);
};

/** The square: from the fountain to the nearest house fronts on every side. Pure. */
export function squareOf(paving: TownPaving, props: readonly MapProp[]): Box {
  const { x: cx, z: cz } = paving.fountain;
  const houses = props
    .filter((prop) => ['town_house', 'town_hall', 'inn', 'temple', 'smithy'].includes(prop.model))
    .map((prop) => {
      const { width, depth } = propSize(prop);
      const turned = Math.abs(Math.sin(prop.rot)) > 0.7;
      const [w, d] = turned ? [depth, width] : [width, depth];
      return { x0: prop.x - w / 2, x1: prop.x + w / 2, z0: prop.z - d / 2, z1: prop.z + d / 2 };
    });
  const reach = (dx: number, dz: number): number => {
    let out = SQUARE_REACH_M;
    for (let off = -14; off <= 14; off += 2) {
      for (let s = 6; s < out; s += 0.5) {
        const x = cx + dx * s + dz * off;
        const z = cz + dz * s + dx * off;
        if (houses.some((h) => x > h.x0 && x < h.x1 && z > h.z0 && z < h.z1)) {
          out = s;
          break;
        }
      }
    }
    return out;
  };
  return {
    x0: cx - reach(-1, 0),
    x1: cx + reach(1, 0),
    z0: cz - reach(0, -1),
    z1: cz + reach(0, 1),
  };
}

/** Mask of a walled town. Pure. */
export function bakeTownGround(
  paving: TownPaving,
  ground: GroundField,
  props: readonly MapProp[],
): TownGroundMask {
  const { rect, quayZ } = paving;
  const bridges = props.filter((prop) => prop.model === 'bridge' && prop.style === 'stone_base');
  const aprons = bridges.map((bridge) => {
    const { width, depth } = propSize(bridge);
    const turned = Math.abs(Math.sin(bridge.rot)) > 0.7;
    const long = width / 2 + BRIDGE_APRON_M;
    const half = depth / 2 + 0.4;
    const [w, d] = turned ? [half, long] : [long, half];
    return { x0: bridge.x - w, x1: bridge.x + w, z0: bridge.z - d, z1: bridge.z + d };
  });
  const x0 = Math.floor(rect.x0) - 2;
  const z0 = Math.floor(rect.z0) - 2;
  const x1 = Math.ceil(Math.max(rect.x1, ...aprons.map((box) => box.x1 + 10))) + 2;
  const z1 = Math.ceil(quayZ ?? rect.z1) + 4;
  const cols = Math.round((x1 - x0) / MASK_TEXEL_M);
  const rows = Math.round((z1 - z0) / MASK_TEXEL_M);
  const data = new Uint8Array(cols * rows * 4);
  const square = squareOf(paving, props);
  const middle = { x: (rect.x0 + rect.x1) / 2, z: ((quayZ ?? rect.z1) + rect.z0) / 2 };
  // The walls as lines: their inner side is the one towards the middle of the town.
  const walls = props
    .filter((prop) => prop.model === 'town_wall')
    .map((prop) => {
      let nx = Math.sin(prop.rot);
      let nz = Math.cos(prop.rot);
      if (nx * (middle.x - prop.x) + nz * (middle.z - prop.z) < 0) [nx, nz] = [-nx, -nz];
      return { x: prop.x, z: prop.z, nx, nz };
    })
    // Pieces of one straight wall measure the same.
    .filter(
      (wall, i, all) =>
        !all
          .slice(0, i)
          .some(
            (other) =>
              Math.abs(other.nx - wall.nx) + Math.abs(other.nz - wall.nz) < 0.02 &&
              Math.abs((other.x - wall.x) * wall.nx + (other.z - wall.z) * wall.nz) < 0.3,
          ),
    );
  const put = (index: number, metres: number) => {
    data[index] = Math.round(Math.min(Math.max(metres / MASK_RANGE_M, -1), 0.992) * 128 + 128);
  };
  const gravel = (x: number, z: number): boolean =>
    groundTypeAt(ground, Math.floor(x / ground.cellSize), Math.floor(z / ground.cellSize)) ===
    'sand';
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = x0 + (col + 0.5) * MASK_TEXEL_M;
      const z = z0 + (row + 0.5) * MASK_TEXEL_M;
      const at = (row * cols + col) * 4;
      let inside = Infinity;
      for (const wall of walls) {
        inside = Math.min(inside, (x - wall.x) * wall.nx + (z - wall.z) * wall.nz);
      }
      let street = Infinity;
      for (const line of paving.streets) street = Math.min(street, toLine(line, x, z));
      const onSquare = inset(square, x, z);
      const lane = Math.min(
        street - STREET_HALF_M,
        -onSquare,
        quayZ === null ? Infinity : quayZ - QUAY_DEPTH_M - z,
        inside,
      );
      put(at, lane);
      put(at + 1, Math.min(RING_M - inside, lane));
      put(at + 2, -MASK_RANGE_M);
      put(
        at + 3,
        inside > 0 ? onSquare : Math.max(-MASK_RANGE_M, ...aprons.map((b) => inset(b, x, z))),
      );
      if (inside < 1) continue;
      // Distance to the edge of the gravel cells around the point.
      const on = gravel(x, z);
      let edge = 3;
      for (let dz = -3; dz <= 3; dz += MASK_TEXEL_M) {
        for (let dx = -3; dx <= 3; dx += MASK_TEXEL_M) {
          const d = Math.hypot(dx, dz);
          if (d < edge && gravel(x + dx, z + dz) !== on) edge = d;
        }
      }
      put(at + 2, (on ? 1 : -1) * (edge - MASK_TEXEL_M / 2));
    }
  }
  // The slabs themselves are part of the temple (`special-buildings.ts`), nine rows after its steps.
  const ways = props
    .filter((prop) => prop.model === 'temple')
    .map((prop) => {
      const front = propSize(prop).depth / 2 + 0.5;
      const [dx, dz] = [Math.sin(prop.rot), Math.cos(prop.rot)];
      return { x: prop.x + dx * front, z: prop.z + dz * front, dx, dz, length: 6.15, half: 1.8 };
    });
  return { x0, z0, cols, rows, data, quayZ, ways };
}

export function townGroundTexture(mask: TownGroundMask): DataTexture {
  const texture = new DataTexture(mask.data, mask.cols, mask.rows, RGBAFormat, UnsignedByteType);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export const TOWN_GROUND_UNIFORM = 'uTownGround';

/** Joints of dark stone between the slabs and one row of setts around them, so the field ends clean. */
const wayGlsl = ({ x, z, dx, dz, length, half }: SlabWay): string => {
  const n = (value: number) => f(Number(value.toFixed(4)));
  return [
    '  {',
    `    vec2 twD = terrainWp - vec2(${n(x)}, ${n(z)});`,
    `    float twAlong = dot(twD, vec2(${n(dx)}, ${n(dz)}));`,
    `    float twAcross = dot(twD, vec2(${n(-dz)}, ${n(dx)}));`,
    `    float twIn = min(${n(half)} - abs(twAcross), min(twAlong, ${n(length)} - twAlong));`,
    '    if (twIn > -0.45) {',
    '      vec3 twSlab = vec3(0.4, 0.395, 0.37) * (0.84 + 0.3 * tgN);',
    '      terrainAlbedo = mix(terrainAlbedo, twSlab, smoothstep(-0.02, 0.02, twIn));',
    '      float twRun = (twAcross + twAlong) / 0.5;',
    '      float twJoint = 1.0 - smoothstep(0.02, 0.09, min(fract(twRun), 1.0 - fract(twRun)));',
    '      vec3 twSett = vec3(0.26, 0.25, 0.24) * (0.8 + 0.4 * wHash(vec2(floor(twRun), 3.0))) * (1.0 - 0.6 * twJoint);',
    '      terrainAlbedo = mix(terrainAlbedo, twSett, smoothstep(-0.4, -0.37, twIn) * (1.0 - smoothstep(-0.03, 0.0, twIn)));',
    '    }',
    '  }',
  ].join('\n');
};

/**
 * Colours the finished `terrainAlbedo` after the paving (`terrainPave`, `terrainFray`, `terrainFine`,
 * `terrainPx` from the tile shader); sets `terrainPuddle` (0–1, standing water).
 */
export function townGroundGlsl(mask: TownGroundMask): string {
  const [w, h] = [mask.cols * MASK_TEXEL_M, mask.rows * MASK_TEXEL_M];
  return [
    `vec2 tgUv = (terrainWp - vec2(${f(mask.x0)}, ${f(mask.z0)})) / vec2(${f(w)}, ${f(h)});`,
    'if (all(greaterThan(tgUv, vec2(0.0))) && all(lessThan(tgUv, vec2(1.0)))) {',
    `  vec4 tgM = (texture2D(${TOWN_GROUND_UNIFORM}, tgUv) * 255.0 - 128.0) * ${f(MASK_RANGE_M / 128)};`,
    '  float tgN = wNoise(terrainWp / 2.6 + 4.0) * 0.6 + wNoise(terrainWp / 0.8 + 9.0) * 0.4;',
    '  float tgEdge = (tgN - 0.5) * 1.4;',
    '  float tgPaved = smoothstep(0.35, 0.65, terrainPave) * terrainTown;',
    // Main streets: between the lane, the square and the quay everything paved is one of them.
    `  float tgStreet = tgPaved * (1.0 - smoothstep(-0.35, 0.35, tgM.r)) * (1.0 - smoothstep(-0.2, 0.2, tgM.a));`,
    mask.quayZ === null ? '' : `  tgStreet *= step(terrainWp.y, ${f(mask.quayZ - QUAY_DEPTH_M)});`,
    '  terrainAlbedo *= mix(vec3(1.0), vec3(0.66, 0.66, 0.69), tgStreet);',
    // The square: warm sandstone, swept.
    '  float tgSquare = tgPaved * smoothstep(-0.2, 0.2, tgM.a);',
    '  terrainAlbedo *= mix(vec3(1.0), vec3(1.14, 1.0, 0.82), tgSquare);',
    // Lanes: stones stand out of packed earth; along the walls it is earth with a few of them.
    '  float tgRing = smoothstep(-0.6, 0.8, tgM.g + tgEdge);',
    '  float tgLane = smoothstep(0.0, 0.7, tgM.r + tgEdge * 0.5);',
    '  float tgStones = smoothstep(0.56, 0.7, tgN * 0.7 + terrainFine * 0.18 + 0.2 * wNoise(terrainWp / 7.0));',
    '  float tgEarth = tgPaved * max(tgLane * mix(0.34, 0.74, smoothstep(0.4, 0.68, tgN)), tgRing * mix(0.95, 0.42, tgStones));',
    '  vec3 tgSoil = mix(vec3(0.2, 0.135, 0.078), vec3(0.37, 0.27, 0.165), clamp(wNoise(terrainWp / 3.4 + 2.0) * 0.8 + tgN * 0.4 - 0.1, 0.0, 1.0));',
    '  tgSoil *= (0.84 + 0.32 * terrainFine) * mix(1.0, 0.74, tgRing);',
    '  terrainAlbedo = mix(terrainAlbedo, tgSoil, tgEarth);',
    // Garden paths: raked gravel between two rows of set stones.
    '  float tgPath = smoothstep(-0.06, 0.06, tgM.b) * terrainTown;',
    '  if (tgM.b > -0.5) {',
    '    float tgPx = clamp(0.06 / max(terrainPx, 0.001), 0.0, 1.0);',
    '    float tgGrit = wHash(floor(terrainWp * 13.0)) * 0.6 + wHash(floor(terrainWp * 29.0)) * 0.4;',
    '    vec3 tgGravel = vec3(0.47, 0.4, 0.29) * (0.86 + 0.28 * wNoise(terrainWp / 1.9)) * mix(1.0, 0.72 + 0.56 * tgGrit, tgPx);',
    '    terrainAlbedo = mix(terrainAlbedo, tgGravel, tgPath);',
    // One row of stones: x + z runs along the border in both directions.
    '    float tgAlong = (terrainWp.x + terrainWp.y) / 0.44;',
    '    float tgKerb = (1.0 - smoothstep(0.13, 0.17, abs(tgM.b))) * terrainTown;',
    '    vec3 tgStone = vec3(0.42, 0.41, 0.38) * (0.76 + 0.42 * wHash(vec2(floor(tgAlong), 7.0)));',
    '    tgStone *= 1.0 - 0.6 * (1.0 - smoothstep(0.03, 0.12, min(fract(tgAlong), 1.0 - fract(tgAlong)))) * tgPx;',
    '    terrainAlbedo = mix(terrainAlbedo, tgStone, tgKerb);',
    '  }',
    ...mask.ways.map(wayGlsl),
    // Before the bridge: the paving breaks up into earth, puddles stand in the hollows.
    '  float tgOut = 1.0 - terrainTown;',
    '  if (tgOut > 0.5 && tgM.a > -3.9) {',
    '    float tgHollow = smoothstep(0.66, 0.74, wNoise(terrainWp / 1.7 + 3.4) * 0.75 + wNoise(terrainWp / 0.6) * 0.25);',
    `    terrainPuddle = tgHollow * smoothstep(-3.6, -2.0, tgM.a) * (1.0 - vMisc.z) * (1.0 - smoothstep(0.25, 0.5, terrainGreen));`,
    '    terrainAlbedo *= 1.0 - 0.45 * smoothstep(0.5, 0.68, wNoise(terrainWp / 1.7 + 3.4)) * smoothstep(-3.6, -2.0, tgM.a) * (1.0 - terrainPuddle);',
    '  }',
    '}',
  ]
    .filter(Boolean)
    .join('\n');
}
