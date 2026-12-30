/**
 * H1 (docs/modules/client-castle-life.md „Mapy“): the ground plan of the castle Strážov on the maps, out of the plan both sides build from
 * (`castle.ts` of @ronnage/shared): garden, court, the thick walls with the way on them, rooms with their doors and what stands in them, stairs and the tower. Its moat is
 * water of the map like any other. The boxes are pure and
 * in metres; the quick raster of the minimap (`ui/nav/raster-spec.ts`) fills them, the atlas adds shadow and ink. A map without floors has no castle.
 */
import type { MapFloor, ZoneScene } from '@ronnage/content-schema';
import {
  CASTLE,
  CASTLE_BRIDGE,
  CASTLE_FLOORS,
  CASTLE_FURNITURE,
  CASTLE_GARDEN,
  CASTLE_SOLIDS,
  CASTLE_TOWER,
  CASTLE_WARD_SOLIDS,
  type CastleRect,
} from '@ronnage/shared';

/** What lies over what: later ones cover the earlier. */
export const CASTLE_PAINT_ORDER = [
  'garden',
  'court',
  'ward_wall',
  'house',
  'wall',
  'walk',
  'room',
  'bridge',
  'stairs',
  'furniture',
  'tower',
  'well',
  'tree',
] as const;
export type CastlePaint = (typeof CASTLE_PAINT_ORDER)[number];

export interface CastleBox extends CastleRect {
  readonly paint: CastlePaint;
  /** Of stairs: along which axis one climbs. */
  readonly axis?: 'x' | 'z';
}

const ofFloor = ({ x, z, width, depth }: MapFloor): CastleRect => ({
  ...{ x0: x, z0: z, x1: x + width, z1: z + depth },
});
/** A step or two over the ground is a threshold, no stairs. */
const STAIRS_M = 1.5;
const WARD_HOUSES: ReadonlySet<string> = new Set(['stables', 'smithy', 'dovecote']);
const OWN_PAINT: Readonly<Record<string, CastlePaint>> = { well: 'well', lime_tree: 'tree' };

function floorPaint(floor: MapFloor): CastlePaint {
  if (floor === CASTLE_BRIDGE) return 'bridge';
  if (floor.ramp && Math.abs(floor.ramp.to - floor.y) > STAIRS_M) return 'stairs';
  if (floor.room !== undefined) return 'room';
  if (floor.y >= CASTLE.court + CASTLE.tower - 0.1) return 'tower';
  return floor.y > CASTLE.court + STAIRS_M ? 'walk' : 'room';
}

/** Everything of the castle a map shows, in the order it is painted; empty without a castle in the scene. Pure. */
export function castleBoxes(scene: Pick<ZoneScene, 'floors'>): CastleBox[] {
  const has = scene.floors?.some(({ x, z }) => x === CASTLE_BRIDGE.x && z === CASTLE_BRIDGE.z);
  if (!has) return [];
  const { x, z, halfX, halfZ } = CASTLE;
  const boxes: CastleBox[] = [
    { paint: 'garden', ...CASTLE_GARDEN },
    { paint: 'court', x0: x - halfX, z0: z - halfZ, x1: x + halfX, z1: z + halfZ },
    ...CASTLE_WARD_SOLIDS.map(({ id, x0, z0, x1, z1 }): CastleBox => ({
      ...{ x0, z0, x1, z1 },
      paint: WARD_HOUSES.has(id) ? 'house' : 'ward_wall',
    })),
    // The waystone has a mark of its own on every map.
    ...CASTLE_SOLIDS.filter(({ id }) => id !== 'waystone').map(
      ({ id, x0, z0, x1, z1 }): CastleBox => ({
        ...{ x0, z0, x1, z1 },
        paint: OWN_PAINT[id] ?? 'wall',
      }),
    ),
    ...CASTLE_FURNITURE.map(({ x0, z0, x1, z1 }): CastleBox => ({
      ...{ x0, z0, x1, z1 },
      paint: 'furniture',
    })),
    ...CASTLE_FLOORS.map((floor): CastleBox => ({
      ...ofFloor(floor),
      paint: floorPaint(floor),
      ...(floor.ramp ? { axis: floor.ramp.axis } : {}),
    })),
  ];
  const rank = ({ paint }: CastleBox) => CASTLE_PAINT_ORDER.indexOf(paint);
  return boxes.sort((a, b) => rank(a) - rank(b));
}

/** The box beside which the name of the castle stands (`atlasDrawings`). */
export const CASTLE_SIGN = {
  ...{ x: CASTLE.x, z: CASTLE.z, halfX: CASTLE.halfX + 5, halfZ: CASTLE.halfZ + 5 },
} as const;

const INK = 'rgba(38, 24, 14, 0.88)';
const FILL: Readonly<Record<CastlePaint, string>> = {
  garden: '#8aa05c',
  court: '#cdbf9f',
  ward_wall: '#a99d86',
  house: '#8d7a66',
  wall: '#8b8374',
  walk: '#e4dac2',
  room: '#f0dfb6',
  bridge: '#d6c8a8',
  stairs: '#d9ccb0',
  furniture: '#c39a62',
  tower: '#f3ead2',
  well: '#8fd0da',
  tree: '#6f8a48',
};
/** Outlined before anything is filled, so that parts of one thing run into each other without a line between them. */
const INKED: ReadonlySet<CastlePaint> = new Set(['wall', 'house', 'ward_wall', 'bridge']);
const LINE_M = 0.55;
/** One line of a hatch per so many metres of stairs. */
const TREAD_M = 1.1;

/** Draws the plan on the painted base (`k` = px per metre). */
export function drawCastle(
  ctx: CanvasRenderingContext2D,
  boxes: readonly CastleBox[],
  k: number,
): void {
  if (boxes.length === 0) return;
  ctx.save();
  ctx.scale(k, k);
  const fill = ({ x0, z0, x1, z1 }: CastleRect, style: string, grow = 0, shift = 0) => {
    ctx.fillStyle = style;
    ctx.fillRect(x0 - grow + shift, z0 - grow + shift, x1 - x0 + 2 * grow, z1 - z0 + 2 * grow);
  };
  for (const paint of CASTLE_PAINT_ORDER) {
    const own = boxes.filter((box) => box.paint === paint);
    if (paint === 'wall') for (const box of own) fill(box, 'rgba(30, 20, 12, 0.32)', 0, 1.8);
    if (INKED.has(paint)) for (const box of own) fill(box, INK, LINE_M);
    for (const box of own) {
      if (paint === 'well' || paint === 'tree') {
        const r = paint === 'tree' ? 3.2 : (box.x1 - box.x0) / 2;
        ctx.beginPath();
        ctx.arc((box.x0 + box.x1) / 2, (box.z0 + box.z1) / 2, r, 0, Math.PI * 2);
        ctx.fillStyle = FILL[paint];
        ctx.fill();
        ctx.lineWidth = LINE_M;
        ctx.strokeStyle = INK;
        ctx.stroke();
        continue;
      }
      fill(box, FILL[paint]);
      if (paint === 'stairs') treads(ctx, box);
    }
  }
  // Its top stands over everything round it.
  const { body } = CASTLE_TOWER;
  ctx.lineWidth = LINE_M * 1.6;
  ctx.strokeStyle = INK;
  ctx.strokeRect(body.x0, body.z0, body.x1 - body.x0, body.z1 - body.z0);
  ctx.restore();
}

function treads(ctx: CanvasRenderingContext2D, { axis, x0, z0, x1, z1 }: CastleBox): void {
  const [from, to] = axis === 'x' ? [x0, x1] : [z0, z1];
  ctx.beginPath();
  for (let at = from + TREAD_M / 2; at < to; at += TREAD_M) {
    if (axis === 'x') {
      ctx.moveTo(at, z0);
      ctx.lineTo(at, z1);
    } else {
      ctx.moveTo(x0, at);
      ctx.lineTo(x1, at);
    }
  }
  ctx.lineWidth = 0.3;
  ctx.strokeStyle = 'rgba(38, 24, 14, 0.6)';
  ctx.stroke();
}
