/**
 * M6 (docs/milestones/M6.md §11): the workplace of a person: anvil and weapon rack of a smith, bench and
 * dummy of an armourer, the innkeeper's table with mugs. Decoration only, no collision and no pick, so
 * nothing of it stands in front of the person or farther than an arm's length and a bit; a piece whose
 * place the map already uses (a wall, a well, a stall) is left out.
 *
 * Every model is vertex coloured without a texture, so the pieces of one person are one merged mesh.
 */
import type { NpcGuideEntry, NpcKit, NpcRole } from '@ronnage/content-schema';
import type { CollisionGrid } from '@ronnage/shared';
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  MathUtils,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
  type BufferAttribute,
} from 'three';
import type { AssetRegistry, LoadedModel } from './assets/asset-registry';
import { DEFAULT_CAMERA_RIG } from './camera-rig';
import { patchShadeFill } from './figures/shade-fill';
import { isShape, shapeParts } from './npc-kit-shapes';
import { angleDelta } from './smoothing';
import { templateParts, type TemplatePart } from './world/model-instances';

/** One piece in the person's own space: +x to the left hand, +z ahead (m); `turn` in degrees. */
export interface KitPiece {
  /** A model of content/assets.yaml or `shape:<name>` (npc-kit-shapes.ts). */
  readonly asset: string;
  readonly x: number;
  readonly z: number;
  /** Stands on another piece at this height. */
  readonly y?: number;
  readonly turn?: number;
  readonly scale?: number;
  /** Multiplies the colours of the model (a loud piece steps back behind the person). */
  readonly tone?: string;
}

/** The middle of a piece and four points around it must be free ground (m). */
const CLEAR_M = [
  [0, 0],
  [0.4, 0],
  [-0.4, 0],
  [0, 0.4],
  [0, -0.4],
] as const;

const TABLE_TOP = 0.81;
const BENCH_TOP = 0.89;
/** Weak warm light of the workplaces at night: the goods are told apart, the paving stays dark. */
const KIT_NIGHT_FILL = 0.4;

/**
 * Drawn for a camera on the right-hand side of the person (−x): what is high or stands beside is on
 * the left. `mirrored` turns it round for the others, so nobody's workplace stands before them.
 */
export const KIT_PIECES: Readonly<Record<Exclude<NpcKit, 'none'>, readonly KitPiece[]>> = {
  smithy: [
    { asset: 'asset.kit_anvil', x: 1.15, z: -0.05, turn: 25 },
    { asset: 'asset.kit_weapon_stand', x: -0.85, z: -1.1, turn: 8 },
    { asset: 'asset.kit_whetstone', x: 0.75, z: -1.2, turn: -30, scale: 0.85 },
  ],
  armoury: [
    { asset: 'asset.kit_workbench', x: -0.4, z: -1.2, scale: 0.9 },
    { asset: 'shape:shield', x: 0.05, z: -1.3, y: BENCH_TOP * 0.9, turn: -14 },
    { asset: 'shape:leather', x: -0.85, z: -1.15, y: BENCH_TOP * 0.9, turn: 8 },
    // Behind the bench: beside the person it looked like a second one.
    { asset: 'asset.kit_dummy', x: 0.5, z: -1.7, turn: -24, scale: 0.85, tone: '#a89a86' },
  ],
  herbs: [
    { asset: 'asset.kit_workbench', x: -0.25, z: -1.2, scale: 0.85 },
    // In the front row for the camera, larger than life: the goods must be told from 22 m.
    { asset: 'shape:bottle_red', x: -0.78, z: -1.12, y: BENCH_TOP * 0.85 },
    { asset: 'shape:bottle_blue', x: -0.45, z: -1.3, y: BENCH_TOP * 0.85, scale: 1.1 },
    { asset: 'shape:bottle_green', x: -0.18, z: -1.08, y: BENCH_TOP * 0.85, scale: 0.9 },
    { asset: 'shape:bottle_amber', x: 0.08, z: -1.32, y: BENCH_TOP * 0.85 },
    { asset: 'shape:bottle_red', x: 0.32, z: -1.12, y: BENCH_TOP * 0.85, scale: 0.8 },
    { asset: 'asset.kit_cauldron', x: 1.2, z: -0.5, turn: 40, scale: 0.85 },
    { asset: 'asset.kit_bag', x: -1.3, z: -0.55, turn: 60, scale: 0.75 },
  ],
  inn: [
    { asset: 'asset.kit_table_large', x: -0.45, z: -1.15, scale: 0.8 },
    { asset: 'asset.kit_mug', x: -0.95, z: -0.95, y: TABLE_TOP * 0.8, turn: 40 },
    { asset: 'asset.kit_mug', x: -0.7, z: -1.15, y: TABLE_TOP * 0.8, turn: -70 },
    { asset: 'asset.kit_mug', x: 0.1, z: -1, y: TABLE_TOP * 0.8, turn: 160 },
    { asset: 'asset.kit_barrel_holder', x: 1.35, z: -0.8, turn: -30, scale: 0.75 },
  ],
  wagon: [
    { asset: 'asset.kit_table_large', x: 0, z: -1.15, scale: 0.8 },
    { asset: 'asset.crate_produce', x: -0.55, z: -1.15, y: TABLE_TOP * 0.8, turn: 8 },
    { asset: 'asset.crate_carrots', x: 0.5, z: -1.15, y: TABLE_TOP * 0.8, turn: -6 },
    { asset: 'asset.barrel_apples', x: 1.4, z: -0.55, scale: 0.85 },
    { asset: 'asset.kit_bag', x: -1.35, z: -0.6, turn: 30, scale: 0.75 },
  ],
  lore: [
    // The open chronicle and scrolls on a table, the lectern beside it, a sack of goods.
    { asset: 'asset.kit_table_large', x: -0.15, z: -1.2, scale: 0.72 },
    { asset: 'shape:book_open', x: -0.5, z: -1.15, y: TABLE_TOP * 0.72, turn: 10 },
    { asset: 'shape:scrolls', x: 0.4, z: -1.15, y: TABLE_TOP * 0.72, turn: -14 },
    { asset: 'asset.kit_book_stand', x: 1.25, z: -0.55, turn: -35, scale: 0.9 },
    { asset: 'asset.kit_book_stack', x: 1.15, z: -1.3, turn: 15 },
    { asset: 'asset.kit_bag', x: -1.35, z: -0.6, turn: 30, scale: 0.75 },
  ],
};

/** The pieces of a kit as they stand with a person whose left is towards the camera (or not). Pure. */
export const kitPieces = (kit: Exclude<NpcKit, 'none'>, mirrored: boolean): readonly KitPiece[] =>
  mirrored
    ? KIT_PIECES[kit].map((piece) => ({ ...piece, x: -piece.x, turn: -(piece.turn ?? 0) }))
    : KIT_PIECES[kit];

export function kitAssetIds(kit: NpcKit): string[] {
  if (kit === 'none') return [];
  const ids = new Set(KIT_PIECES[kit].map(({ asset }) => asset));
  return [...ids].filter((id) => !isShape(id));
}

/** What a market stall this close to a tradesman carries (m, between the middles). */
const STALL_NEAR_M = 5;
const STALL_GOODS: Partial<Record<NpcRole, string>> = {
  weaponsmith: 'shape:ingots',
  quartermaster: 'shape:ingots',
  armourer: 'shape:leather',
};

/**
 * Goods on the crate of a market stall beside a smith or an armourer in place of the fruit, null = the
 * stall stays a grocer's. Only the look: the map and its collisions do not change. Pure.
 */
export function stallGoods(
  people: readonly Pick<NpcGuideEntry, 'x' | 'z' | 'role'>[],
  x: number,
  z: number,
): string | null {
  let best: string | null = null;
  let near = STALL_NEAR_M;
  for (const person of people) {
    const goods = STALL_GOODS[person.role];
    const distance = Math.hypot(person.x - x, person.z - z);
    if (goods === undefined || distance > near) continue;
    best = goods;
    near = distance;
  }
  return best;
}

export interface KitPlace {
  readonly x: number;
  readonly z: number;
  /** Home heading of the person (0 = +z). */
  readonly heading: number;
  /** M6.5: a keeper; the chest beside him (`chestPlace`) takes the room of a piece. */
  readonly chest?: true;
  readonly kit?: NpcKit;
}

/** World place of a piece. Pure, tested. */
export function piecePlace(place: KitPlace, piece: Pick<KitPiece, 'x' | 'z'>) {
  const sin = Math.sin(place.heading);
  const cos = Math.cos(place.heading);
  return {
    x: place.x + piece.x * cos + piece.z * sin,
    z: place.z - piece.x * sin + piece.z * cos,
  };
}

/** Middle of the chest beside a keeper (m); behind the front row where a wagon stands there. */
const CHEST_X_M = 1.35;
const CHEST_Z_M = -0.1;
const CHEST_BACK_Z_M = -0.6;
/** No piece nearer than this to the chest (m, between the middles). */
const CHEST_ROOM_M = 0.8;
/** The room of the chest among the pieces: nothing is drawn, `render/chests.ts` does that. */
const CHEST_SPOT = 'shape:chest_spot';

/**
 * M6.5: where the chest of a keeper stands, on the side of the workplace that is turned from the default camera; `side` = 1 on
 * the left hand (+x), else -1. The places of all ten keepers are free ground of the map (test). Pure.
 */
export function chestPlace(keeper: Omit<KitPlace, 'chest'>): {
  x: number;
  z: number;
  side: 1 | -1;
} {
  const side = angleDelta(DEFAULT_CAMERA_RIG.yaw, keeper.heading) < 0 ? 1 : -1;
  const z = keeper.kit === 'wagon' ? CHEST_BACK_Z_M : CHEST_Z_M;
  return { ...piecePlace(keeper, { x: side * CHEST_X_M, z }), side };
}

/** Pieces that stand on free ground; what lies on a table goes with the table. Pure, tested. */
export function freePieces(
  pieces: readonly KitPiece[],
  place: KitPlace,
  blocked: (x: number, z: number) => boolean,
): KitPiece[] {
  const free = (piece: KitPiece) =>
    CLEAR_M.every(([x, z]) => {
      const at = piecePlace(place, { x: piece.x + x, z: piece.z + z });
      return !blocked(at.x, at.z);
    });
  const chest = place.chest ? chestPlace(place) : null;
  const besideChest = (piece: KitPiece) => {
    const at = piecePlace(place, piece);
    return chest === null || Math.hypot(at.x - chest.x, at.z - chest.z) >= CHEST_ROOM_M;
  };
  const standing = pieces.filter(
    (piece) => piece.y === undefined && free(piece) && besideChest(piece),
  );
  const lying = pieces.filter(
    (piece) =>
      piece.y !== undefined &&
      standing.some((base) => Math.hypot(base.x - piece.x, base.z - piece.z) < 1.1),
  );
  const room = chest && {
    asset: CHEST_SPOT,
    x: chest.side * CHEST_X_M,
    z: place.kit === 'wagon' ? CHEST_BACK_Z_M : CHEST_Z_M,
  };
  return [...standing, ...lying, ...(room ? [room] : [])];
}

/** Blocked cells of the zone's map; nothing is blocked without a grid. */
export function blockedAt(grid: CollisionGrid | null): (x: number, z: number) => boolean {
  if (!grid) return () => false;
  return (x, z) => {
    const col = Math.floor(x / grid.cellSize);
    const row = Math.floor(z / grid.cellSize);
    if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) return true;
    return grid.blocked[row * grid.cols + col] === 1;
  };
}

const UP = new Vector3(0, 1, 0);

/** The merged workplace of one person in world space, null when nothing of it can stand there. */
export async function buildKit(
  kit: NpcKit,
  place: KitPlace,
  registry: AssetRegistry,
  heightAt: (x: number, z: number) => number,
  blocked: (x: number, z: number) => boolean,
  mirrored = false,
): Promise<Mesh | null> {
  if (kit === 'none') return null;
  const pieces = freePieces(kitPieces(kit, mirrored), place, blocked).filter(
    ({ asset }) => asset !== CHEST_SPOT,
  );
  const models = new Map<string, readonly TemplatePart[]>();
  await Promise.all(
    [...new Set(pieces.map(({ asset }) => asset))].map(async (id) => {
      if (isShape(id)) {
        models.set(id, shapeParts(id));
        return;
      }
      // A piece that fails to load is simply missing.
      const model: LoadedModel | null = await registry.model(id).catch(() => null);
      if (model) models.set(id, templateParts(model.scene));
    }),
  );
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const matrix = new Matrix4();
  const point = new Vector3();
  const tone = new Color();
  const shade = new Color();
  for (const piece of pieces) {
    const model = models.get(piece.asset);
    if (!model) continue;
    const at = piecePlace(place, piece);
    const scale = piece.scale ?? 1;
    const base = new Matrix4().compose(
      new Vector3(at.x, heightAt(at.x, at.z) + (piece.y ?? 0), at.z),
      new Quaternion().setFromAxisAngle(UP, place.heading + MathUtils.degToRad(piece.turn ?? 0)),
      new Vector3(scale, scale, scale),
    );
    shade.set(piece.tone ?? '#ffffff');
    for (const part of model) {
      matrix.multiplyMatrices(base, part.matrix);
      const { geometry } = part;
      const positions = geometry.getAttribute('position') as BufferAttribute;
      const normals = geometry.getAttribute('normal') as BufferAttribute;
      const colors = geometry.getAttribute('color') as BufferAttribute | undefined;
      const offset = position.length / 3;
      for (let i = 0; i < positions.count; i += 1) {
        point.fromBufferAttribute(positions, i).applyMatrix4(matrix);
        position.push(point.x - place.x, point.y, point.z - place.z);
        point.fromBufferAttribute(normals, i).transformDirection(matrix);
        normal.push(point.x, point.y, point.z);
        if (colors) tone.fromBufferAttribute(colors, i);
        else tone.set('#8a6a45');
        tone.multiply(shade);
        color.push(tone.r, tone.g, tone.b);
      }
      const corners = geometry.index?.count ?? positions.count;
      for (let i = 0; i < corners; i += 1) index.push(offset + (geometry.index?.getX(i) ?? i));
    }
  }
  if (index.length === 0) return null;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  const material = new MeshLambertMaterial({ name: 'npc_kit', vertexColors: true });
  patchShadeFill(material, KIT_NIGHT_FILL);
  const mesh = new Mesh(geometry, material);
  mesh.name = `npc-kit:${kit}`;
  mesh.position.set(place.x, 0, place.z);
  mesh.receiveShadow = true;
  return mesh;
}

export function disposeKit(mesh: Mesh): void {
  mesh.removeFromParent();
  mesh.geometry.dispose();
  (mesh.material as MeshLambertMaterial).dispose();
}
