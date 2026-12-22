/**
 * Pure placement maths of the GLB prop look (M4.3, docs/milestones/M4.3.md §8.3): variant choice,
 * fitting a model's bounds to a prop's size, wall segments, house and stall decor spots and
 * metre-based UVs for the procedural textured buildings. No assets, no GPU: unit-tested.
 * Everything is derived from the prop index, so the town looks the same on every load.
 */
import type { MapProp, PropVisual } from '@ronnage/content-schema';
import type { Box3 } from 'three';
import { Float32BufferAttribute, Matrix4, Vector3, type BufferGeometry } from 'three';
import { propSize } from '../props';
import { hash01 } from '../terrain';

const VARIANT_SALT = 21;
const DECOR_SALT = 22;
const SHADE_SALT = 23;

/** Index of the variant prop `index` uses among `count` variants (deterministic). */
export function variantIndex(index: number, count: number): number {
  if (count <= 1) return 0;
  return Math.min(count - 1, Math.floor(hash01(index, 0, VARIANT_SALT) * count));
}

/** Relative brightness jitter (±amount) of prop `index`, so repeated models do not look cloned. */
export function propShade(index: number, amount: number): number {
  return 1 + (hash01(index, 1, SHADE_SALT) * 2 - 1) * amount;
}

export interface Size3 {
  width: number;
  height: number;
  depth: number;
}

/** Size of a box (x = width, y = height, z = depth). */
export function boxSize(box: Box3): Size3 {
  const size = box.getSize(new Vector3());
  return { width: size.x, height: size.y, depth: size.z };
}

const positive = (value: number) => (Number.isFinite(value) && value > 1e-6 ? value : 1);

/**
 * Per-axis scale that fits a model of size `model` to `target` (`PropVisual.fit`):
 * `height` = uniform to the target height, `footprint` = uniform so it fits width and depth,
 * `stretch` = every axis to the target.
 */
export function fitScale(fit: PropVisual['fit'], model: Size3, target: Size3): Vector3 {
  const sx = positive(target.width) / positive(model.width);
  const sy = positive(target.height) / positive(model.height);
  const sz = positive(target.depth) / positive(model.depth);
  switch (fit) {
    case 'height':
      return new Vector3(sy, sy, sy);
    case 'footprint': {
      const s = Math.min(sx, sz);
      return new Vector3(s, s, s);
    }
    case 'stretch':
      return new Vector3(sx, sy, sz);
  }
}

/**
 * Model-space matrix that moves the base centre of `bounds` to the origin and scales it by `fit`
 * to `target`. Returns the matrix and the fitted size.
 */
export function fitMatrix(
  bounds: Box3,
  fit: PropVisual['fit'],
  target: Size3,
): { matrix: Matrix4; size: Size3 } {
  const model = boxSize(bounds);
  const scale = fitScale(fit, model, target);
  const center = bounds.getCenter(new Vector3());
  const matrix = new Matrix4()
    .makeScale(scale.x, scale.y, scale.z)
    .multiply(new Matrix4().makeTranslation(-center.x, -bounds.min.y, -center.z));
  return {
    matrix,
    size: {
      width: model.width * scale.x,
      height: model.height * scale.y,
      depth: model.depth * scale.z,
    },
  };
}

/** A model counts as elongated along an axis when it is this much longer than across. */
const ELONGATED = 1.2;

/**
 * Turn (90° around +Y, or none) that lines the model's long horizontal axis up with the target's
 * (walls, gates and fences stretched along the prop width whatever way the source model was
 * modelled). Square-ish models are left as they are.
 */
export function alignLongAxis(bounds: Box3, target: Size3): Matrix4 {
  const model = boxSize(bounds);
  const modelAlongZ = model.depth > model.width * ELONGATED;
  const modelAlongX = model.width > model.depth * ELONGATED;
  const targetAlongX = target.width >= target.depth;
  if ((modelAlongZ && targetAlongX) || (modelAlongX && !targetAlongX)) {
    return new Matrix4().makeRotationY(Math.PI / 2);
  }
  return new Matrix4();
}

/**
 * `fitMatrix` after `alignLongAxis`: the matrix turns the model first, then fits the turned
 * bounds (stretch-fitted walls, gates and fences).
 */
export function alignedFitMatrix(
  bounds: Box3,
  fit: PropVisual['fit'],
  target: Size3,
): { matrix: Matrix4; size: Size3 } {
  const turn = alignLongAxis(bounds, target);
  const turned = bounds.clone().applyMatrix4(turn);
  const fitted = fitMatrix(turned, fit, target);
  return { matrix: fitted.matrix.multiply(turn), size: fitted.size };
}

/** Segments of a wall of `length` m: equal pieces close to `segmentLength`, centres along local x. */
export function wallSegments(
  length: number,
  segmentLength: number,
): { size: number; centers: number[] } {
  const total = positive(length);
  const count = Math.max(1, Math.round(total / positive(segmentLength)));
  const size = total / count;
  return {
    size,
    centers: Array.from({ length: count }, (_, i) => -total / 2 + size * (i + 0.5)),
  };
}

// --- gate -----------------------------------------------------------------------------------------

/** Width of each gate tower beside the opening (the procedural gate's posts are as wide). */
export const GATE_POST_M = 1.3;
/** Share of the gate height taken by the lintel over the opening. */
export const GATE_LINTEL_SHARE = 0.28;

/** One box-shaped piece of the gate in its local frame (bottom centre at x, y, 0). */
export interface GatePiece {
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
}

/**
 * The town gate as an open archway built from wall pieces: a tower on each side of the opening
 * (`width` stays walkable) and a lintel spanning both over the opening. Local frame: width along x.
 */
export function gatePieces(prop: MapProp): GatePiece[] {
  const { width, depth, height } = propSize(prop);
  const lintel = height * GATE_LINTEL_SHARE;
  const towerDepth = depth + 0.3;
  const x = width / 2 + GATE_POST_M / 2;
  return [
    { x: -x, y: 0, width: GATE_POST_M, height, depth: towerDepth },
    { x, y: 0, width: GATE_POST_M, height, depth: towerDepth },
    { x: 0, y: height - lintel, width: width + 0.2, height: lintel, depth },
  ];
}

// --- houses -------------------------------------------------------------------------------------

/** Same proportions as the procedural house (`props.ts`): walls take this share of the height. */
export const HOUSE_WALL_SHARE = 0.55;
export const HOUSE_OVERHANG_M = 0.4;
/** Height of the stone plinth (texture `base`). */
export const HOUSE_PLINTH_M = 0.45;

/** Shape of a house prop in its local frame (front = +z, ridge along the longer side). */
export interface HouseShape {
  width: number;
  depth: number;
  /** Wall height (eaves). */
  walls: number;
  roofHeight: number;
  /** Ridge along z (depth > width). */
  alongZ: boolean;
  /** Roof length along the ridge and span across it (with overhang). */
  length: number;
  span: number;
}

/**
 * M6.2 round 3: visual height factors of houses, picked by the house position (the map keeps its
 * sizes; walls and roof grow together), so a row of houses never reads as identical barracks.
 */
const HOUSE_HEIGHT_FACTORS = [1, 1.3, 1.14, 1.42, 1.06, 1.22] as const;

export function houseShape(prop: MapProp): HouseShape {
  const size = propSize(prop);
  const { width, depth } = size;
  const pick = Math.floor(
    hash01(Math.round(prop.x * 4), Math.round(prop.z * 4), 77) * HOUSE_HEIGHT_FACTORS.length,
  );
  const height =
    prop.model === 'house' ? size.height * (HOUSE_HEIGHT_FACTORS[pick] ?? 1) : size.height;
  const alongZ = depth > width;
  const length = Math.max(width, depth) + HOUSE_OVERHANG_M * 2;
  const span = Math.min(width, depth) + HOUSE_OVERHANG_M * 2;
  const walls = height * HOUSE_WALL_SHARE;
  const roofHeight = Math.min(height - walls, span * 0.6);
  return { width, depth, walls, roofHeight, alongZ, length, span };
}

export type HouseDecorSlot =
  'door' | 'window' | 'chimney' | 'lantern' | 'barrel' | 'crate' | 'bench' | 'wagon' | 'produce';

/**
 * Order of `PropVisual.decor` for houses (world.yaml lists door, window, chimney and, since
 * M4.3.1, the wall lantern beside the door).
 */
export const HOUSE_DECOR_SLOTS: readonly HouseDecorSlot[] = [
  'door',
  'window',
  'chimney',
  'lantern',
  // M6.2 round 3: street clutter against the house walls (5th and 6th `decor` entries).
  'barrel',
  'crate',
  // M6.2 round 4 town dressing (7th–9th): bench by the door, hand wagon by the back wall, crate
  // of produce by a side wall.
  'bench',
  'wagon',
  'produce',
];

/** Round 4: decor that stands free on the ground (placed at its centre, not pushed off a wall). */
export const HOUSE_FREE_DECOR: ReadonlySet<HouseDecorSlot> = new Set([
  'chimney',
  'wagon',
  'produce',
]);
export const BENCH_HEIGHT_M = 0.44;
export const WAGON_HEIGHT_M = 1.3;
/** Half width of the fitted wagon across its long axis (m, model 1.9 × 1.53 × 4 m). */
const WAGON_HALF_WIDTH_M = 0.81;

/**
 * One decor model on a house, local frame. Wall decor (`door`, `window`) has its back on the wall
 * plane at (x, z) and faces `yaw` (model +Z turned by yaw: direction (sin yaw, cos yaw)); `y` is
 * the bottom of the model. The chimney stands on the roof with its base at `y`.
 */
export interface DecorSpot {
  slot: HouseDecorSlot;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Target height of the model (m, uniform fit). */
  height: number;
}

export const DOOR_HEIGHT_M = 2.1;
export const WINDOW_HEIGHT_M = 1.05;
export const CHIMNEY_HEIGHT_M = 2;
/** Wall lantern (M4.3.1 §5.3): model height, centre height and gap beside the door (m). */
export const LANTERN_HEIGHT_M = 0.7;
export const LANTERN_CENTER_M = 2.1;
export const LANTERN_DOOR_GAP_M = 0.4;
/** Half width of the fitted door model (the lantern hangs this far + the gap from the centre). */
export const DOOR_HALF_WIDTH_M = 0.6;

/** Positions along a wall of `length` for `count` windows (evenly spread, away from the corners). */
function spread(length: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => -length / 2 + (length * (i + 1)) / (count + 1));
}

/**
 * Door on the front (+z), windows on the front beside the door (wide houses), on the back and on
 * both sides, and one chimney on the roof. Deterministic per prop index.
 */
export function houseDecor(prop: MapProp, index: number): DecorSpot[] {
  const shape = houseShape(prop);
  const { width, depth, walls } = shape;
  const spots: DecorSpot[] = [];
  const doorHeight = Math.min(DOOR_HEIGHT_M, walls * 0.68);
  spots.push({ slot: 'door', x: 0, y: 0, z: depth / 2, yaw: 0, height: doorHeight });

  const windowHeight = Math.min(WINDOW_HEIGHT_M, walls * 0.32);
  const windowY = Math.max(HOUSE_PLINTH_M + 0.2, walls * 0.55 - windowHeight / 2);
  if (width >= 7) {
    for (const x of [-width * 0.32, width * 0.32]) {
      spots.push({ slot: 'window', x, y: windowY, z: depth / 2, yaw: 0, height: windowHeight });
    }
  }
  const backCount = width >= 7 ? 2 : 1;
  for (const x of spread(width, backCount)) {
    spots.push({
      slot: 'window',
      x,
      y: windowY,
      z: -depth / 2,
      yaw: Math.PI,
      height: windowHeight,
    });
  }
  const sideCount = depth >= 7 ? 2 : 1;
  for (const z of spread(depth, sideCount)) {
    spots.push({
      slot: 'window',
      x: width / 2,
      y: windowY,
      z,
      yaw: Math.PI / 2,
      height: windowHeight,
    });
    spots.push({
      slot: 'window',
      x: -width / 2,
      y: windowY,
      z: -z,
      yaw: -Math.PI / 2,
      height: windowHeight,
    });
  }

  // Wall lantern beside the door (side by hash), centred ≈ 2.2 m high but under the eaves.
  const lanternHeight = Math.min(LANTERN_HEIGHT_M, walls * 0.25);
  const lanternTop = Math.min(LANTERN_CENTER_M + lanternHeight / 2, walls - 0.15);
  spots.push({
    slot: 'lantern',
    x: (hash01(index, 6, DECOR_SALT) < 0.5 ? -1 : 1) * (DOOR_HALF_WIDTH_M + LANTERN_DOOR_GAP_M),
    y: Math.max(doorHeight * 0.5, lanternTop - lanternHeight),
    z: depth / 2,
    yaw: 0,
    height: lanternHeight,
  });

  // Round 3: clutter against the walls: a barrel by a front corner, often a crate by the other
  // one and sometimes a second barrel against a side wall (deterministic per prop index).
  const corner = hash01(index, 7, DECOR_SALT) < 0.5 ? -1 : 1;
  spots.push({
    slot: 'barrel',
    x: corner * (width / 2 - 0.65),
    y: 0,
    z: depth / 2,
    yaw: hash01(index, 8, DECOR_SALT) * Math.PI * 2,
    height: BARREL_HEIGHT_M,
  });
  if (hash01(index, 9, DECOR_SALT) < 0.7) {
    spots.push({
      slot: 'crate',
      x: -corner * (width / 2 - 0.75),
      y: 0,
      z: depth / 2,
      yaw: (hash01(index, 10, DECOR_SALT) - 0.5) * 0.5,
      height: CRATE_HEIGHT_M,
    });
  }
  if (hash01(index, 11, DECOR_SALT) < 0.5) {
    spots.push({
      slot: 'barrel',
      x: corner * (width / 2),
      y: 0,
      z: -depth * 0.22,
      yaw: (Math.PI / 2) * corner,
      height: BARREL_HEIGHT_M * 0.92,
    });
  }

  // Round 4 town dressing: a bench by the door (wide houses, the side away from the lantern), a
  // hand wagon parked along the back wall and a crate of produce by a side wall.
  const lanternSide = hash01(index, 6, DECOR_SALT) < 0.5 ? -1 : 1;
  if (width >= 9 && hash01(index, 12, DECOR_SALT) < 0.65) {
    spots.push({
      slot: 'bench',
      x: -lanternSide * (DOOR_HALF_WIDTH_M + 1.75),
      y: 0,
      z: depth / 2,
      yaw: 0,
      height: BENCH_HEIGHT_M,
    });
  }
  if (hash01(index, 13, DECOR_SALT) < 0.35) {
    spots.push({
      slot: 'wagon',
      x: (hash01(index, 14, DECOR_SALT) - 0.5) * width * 0.35,
      y: 0,
      z: -depth / 2 - WAGON_HALF_WIDTH_M - 0.35,
      yaw: Math.PI / 2 + (hash01(index, 15, DECOR_SALT) - 0.5) * 0.3,
      height: WAGON_HEIGHT_M,
    });
  }
  if (hash01(index, 16, DECOR_SALT) < 0.5) {
    spots.push({
      slot: 'produce',
      x: -corner * (width / 2 + 0.6),
      y: 0,
      z: depth * 0.12,
      yaw: hash01(index, 17, DECOR_SALT) * Math.PI * 2,
      height: PRODUCE_CRATE_HEIGHT_M,
    });
  }

  // Chimney: 30 % from one gable along the ridge, a little to one side of it.
  const along = (hash01(index, 2, DECOR_SALT) < 0.5 ? -1 : 1) * shape.length * 0.28;
  const side = (hash01(index, 3, DECOR_SALT) < 0.5 ? -1 : 1) * shape.span * 0.16;
  const roofAt = walls + shape.roofHeight * (1 - Math.abs(side) / (shape.span / 2));
  spots.push({
    slot: 'chimney',
    x: shape.alongZ ? side : along,
    // Sunk into the roof so the slope never shows a gap under it.
    y: roofAt - 0.45,
    z: shape.alongZ ? along : side,
    yaw: 0,
    height: CHIMNEY_HEIGHT_M,
  });
  return spots;
}

// --- stalls -------------------------------------------------------------------------------------

export type StallDecorSlot = 'barrel' | 'crate' | 'barrel_produce' | 'crate_produce';

/**
 * Order of `PropVisual.decor` for stalls (world.yaml lists barrel, crate and, since M4.3.1, a
 * barrel of apples and a crate of produce).
 */
export const STALL_DECOR_SLOTS: readonly StallDecorSlot[] = [
  'barrel',
  'crate',
  'barrel_produce',
  'crate_produce',
];

export interface StallDecorSpot {
  slot: StallDecorSlot;
  x: number;
  /** Bottom of the model (0 = on the ground; the produce crate sits on the crate). */
  y: number;
  z: number;
  yaw: number;
  height: number;
}

export const BARREL_HEIGHT_M = 0.95;
export const CRATE_HEIGHT_M = 0.7;
export const PRODUCE_CRATE_HEIGHT_M = 0.42;

/**
 * A barrel on one side of a stall, a crate on the other, sometimes a second barrel (local frame);
 * M4.3.1: a barrel of apples (beside the crate, or in the second barrel's place) and a crate of
 * produce stacked on the crate, so the stall takes no more ground than before.
 */
export function stallDecor(prop: MapProp, index: number): StallDecorSpot[] {
  const { width, depth } = propSize(prop);
  const flip = hash01(index, 4, DECOR_SALT) < 0.5 ? -1 : 1;
  const x = width / 2 + 0.45;
  const yaw = (i: number) => hash01(index, 10 + i, DECOR_SALT) * Math.PI * 2;
  const spots: StallDecorSpot[] = [
    { slot: 'barrel', x: -x * flip, y: 0, z: -depth * 0.2, yaw: yaw(0), height: BARREL_HEIGHT_M },
    { slot: 'crate', x: x * flip, y: 0, z: depth * 0.15, yaw: yaw(1), height: CRATE_HEIGHT_M },
  ];
  const secondBarrel = hash01(index, 5, DECOR_SALT) < 0.5;
  if (secondBarrel) {
    spots.push({
      slot: 'barrel',
      x: -x * flip,
      y: 0,
      z: depth * 0.3,
      yaw: yaw(2),
      height: BARREL_HEIGHT_M * 0.9,
    });
  }
  spots.push(
    secondBarrel
      ? {
          slot: 'barrel_produce',
          x: x * flip,
          y: 0,
          z: -depth * 0.3,
          yaw: yaw(3),
          height: BARREL_HEIGHT_M * 0.9,
        }
      : {
          slot: 'barrel_produce',
          x: -x * flip,
          y: 0,
          z: depth * 0.3,
          yaw: yaw(3),
          height: BARREL_HEIGHT_M * 0.9,
        },
    {
      slot: 'crate_produce',
      x: x * flip,
      y: CRATE_HEIGHT_M,
      z: depth * 0.15,
      yaw: yaw(4),
      height: PRODUCE_CRATE_HEIGHT_M,
    },
  );
  return spots;
}

// --- well ----------------------------------------------------------------------------------------

/** Bucket beside the well (M4.3.1 §5.3): model height (m). */
export const BUCKET_HEIGHT_M = 0.4;

export interface WellDecorSpot {
  x: number;
  z: number;
  yaw: number;
  height: number;
}

/**
 * The bucket of a well whose fitted model is `fittedWidth` × `fittedDepth` (local frame): on the
 * ground against the ring, on a deterministic side. (On the ground rather than on the rim: the
 * rim height of the assembled model is not known here, a floating or sunk bucket would show.)
 */
export function wellDecor(index: number, fittedWidth: number, fittedDepth: number): WellDecorSpot {
  const angle = hash01(index, 7, DECOR_SALT) * Math.PI * 2;
  const radius = (Math.min(fittedWidth, fittedDepth) / 2) * 0.85 + BUCKET_HEIGHT_M * 0.6;
  return {
    x: Math.cos(angle) * radius,
    z: Math.sin(angle) * radius,
    yaw: hash01(index, 8, DECOR_SALT) * Math.PI * 2,
    height: BUCKET_HEIGHT_M,
  };
}

/**
 * Round 4 plaza dressing around a well (visual only, world.yaml well `decor[1..4]`): three benches
 * on a ring facing the well, four lamp posts on the diagonals (a pole with the wall lantern on
 * top) and a barrel of apples plus a crate of carrots by one post. Local frame of the well.
 */
export type WellDressingSlot = 'bench' | 'lamp' | 'barrel' | 'crate';
export const WELL_DRESSING_SLOTS: readonly WellDressingSlot[] = [
  'bench',
  'lamp',
  'barrel',
  'crate',
];
export interface WellDressingSpot {
  slot: WellDressingSlot;
  x: number;
  z: number;
  yaw: number;
  height: number;
}
export const LAMP_POST_HEIGHT_M = 3.1;
export const LAMP_HEIGHT_M = 0.6;
export function wellDressing(
  index: number,
  fittedWidth: number,
  fittedDepth: number,
): WellDressingSpot[] {
  const radius = Math.max(fittedWidth, fittedDepth) / 2;
  const a0 = hash01(index, 21, DECOR_SALT) * Math.PI * 2;
  const spots: WellDressingSpot[] = [];
  for (let k = 0; k < 3; k++) {
    const a = a0 + (k * Math.PI * 2) / 3;
    const r = radius + 2.3;
    spots.push({ slot: 'bench', x: Math.sin(a) * r, z: Math.cos(a) * r, yaw: a, height: 0.44 });
  }
  for (let k = 0; k < 4; k++) {
    const a = a0 + Math.PI / 3 + (k * Math.PI) / 2;
    const r = radius + 5.2;
    spots.push({
      slot: 'lamp',
      x: Math.sin(a) * r,
      z: Math.cos(a) * r,
      // The lantern bracket points away from the well.
      yaw: a,
      height: LAMP_POST_HEIGHT_M,
    });
    if (k === 0) {
      const t = a + 0.35;
      spots.push({
        slot: 'barrel',
        x: Math.sin(t) * (r + 0.4),
        z: Math.cos(t) * (r + 0.4),
        yaw: hash01(index, 22, DECOR_SALT) * Math.PI * 2,
        height: BARREL_HEIGHT_M,
      });
      const c = a - 0.32;
      spots.push({
        slot: 'crate',
        x: Math.sin(c) * (r + 0.5),
        z: Math.cos(c) * (r + 0.5),
        yaw: hash01(index, 23, DECOR_SALT) * Math.PI * 2,
        height: PRODUCE_CRATE_HEIGHT_M,
      });
    }
  }
  return spots;
}

// --- tree LOD -------------------------------------------------------------------------------------

/** Hysteresis of the tree LOD switch (m): far beyond `distance + this`, near again below `distance`. */
export const TREE_LOD_HYSTERESIS_M = 4;

/**
 * Whether a chunk at `distance` m from the camera draws its far trees (M4.3.1 §5.5), given the
 * previous state: near → far beyond `lodDistance + hysteresis`, far → near below `lodDistance`
 * (no flicker at the border). `lodDistance` 0 (or less) = never far.
 */
export function treeLodFar(
  wasFar: boolean,
  distance: number,
  lodDistance: number,
  hysteresis = TREE_LOD_HYSTERESIS_M,
): boolean {
  if (!(lodDistance > 0)) return false;
  return wasFar ? distance >= lodDistance : distance > lodDistance + hysteresis;
}

// --- textures on procedural boxes -----------------------------------------------------------------

/**
 * Planar UVs in metres for a non-indexed geometry: every triangle is projected on its own plane
 * (u along the horizontal tangent, v up the face; horizontal faces use x/z), divided by
 * `metresPerRepeat`. Walls show the texture upright, roof slopes along the slope.
 */
export function planarUvs(geometry: BufferGeometry, metresPerRepeat: number): BufferGeometry {
  const position = geometry.getAttribute('position');
  const uvs = new Float32Array(position.count * 2);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const normal = new Vector3();
  const u = new Vector3();
  const v = new Vector3();
  const up = new Vector3(0, 1, 0);
  const scale = 1 / positive(metresPerRepeat);
  for (let i = 0; i + 2 < position.count; i += 3) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1);
    c.fromBufferAttribute(position, i + 2);
    normal.subVectors(c, b).cross(new Vector3().subVectors(a, b)).normalize();
    if (Math.abs(normal.y) > 0.99) {
      u.set(1, 0, 0);
      v.set(0, 0, normal.y > 0 ? -1 : 1);
    } else {
      u.crossVectors(up, normal).normalize();
      v.crossVectors(normal, u).normalize();
    }
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? a : k === 1 ? b : c;
      uvs[(i + k) * 2] = p.dot(u) * scale;
      uvs[(i + k) * 2 + 1] = p.dot(v) * scale;
    }
  }
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  return geometry;
}
