/**
 * M6.3: the plan of a walled town on the world atlas (docs/modules/client-world-map.md): every house as a
 * small roof in the colour its model has in the world, the ring of the walls with round towers and gates,
 * the temple and the town hall a little larger, and signs for the lighthouse and the windmill. The ops are
 * pure and in metres (tested); `drawAtlasTown` puts them on the base canvas once. At map scale a real wall
 * would be thinner than a pixel, so walls, towers and signs are drawn wider than they are.
 */
import type { MapProp, WorldGuideArea, ZoneScene } from '@ronnage/content-schema';
import { propSize } from '../../render/props';
import { planTownBuildings, planTownSectors } from '../../render/town/town-plan';
import { COPPER } from '../../render/town/town-palette';
import type { AtlasDrawing } from './atlas-model';
import { CASTLE_SIGN, castleBoxes } from './castle-paint';

export type AtlasTownOp =
  | {
      readonly kind: 'roof';
      readonly x: number;
      readonly z: number;
      readonly width: number;
      readonly depth: number;
      readonly rot: number;
      readonly tint: number;
      /** Landmarks have a pale edge and a golden point. */
      readonly landmark: boolean;
    }
  | {
      readonly kind: 'wall';
      readonly x0: number;
      readonly z0: number;
      readonly x1: number;
      readonly z1: number;
    }
  | { readonly kind: 'tower'; readonly x: number; readonly z: number; readonly tint: number }
  | { readonly kind: 'gate'; readonly x: number; readonly z: number; readonly rot: number }
  | {
      readonly kind: 'lighthouse' | 'windmill' | 'fountain';
      readonly x: number;
      readonly z: number;
    };

/** Roofs of the buildings with their own model (`special-buildings.ts`). */
const OWN_ROOF: Readonly<Partial<Record<MapProp['model'], number>>> = {
  temple: 0x5f9aa8,
  town_hall: 0x64788c,
  inn: 0xb5674f,
  smithy: 0x7d6c5b,
};
const LANDMARKS: ReadonlySet<MapProp['model']> = new Set(['temple', 'town_hall']);
/** Landmarks and plain houses are drawn this much larger than they are. */
const LANDMARK_GROW = 1.28;
const HOUSE_GROW = 1.06;
const WALL_M = 4;
const TOWER_R_M = 4.6;
const SLATE = 0x66788a;

/** Everything of the walled town (and its lighthouse and mill) to draw; empty without a wall. Pure. */
export function atlasTownOps(scene: ZoneScene): AtlasTownOp[] {
  if (!scene.props.some((prop) => prop.model === 'town_wall')) return [];
  const ops: AtlasTownOp[] = [];
  const later: AtlasTownOp[] = [];
  for (const prop of scene.props) {
    const { x, z, rot } = prop;
    switch (prop.model) {
      case 'town_wall': {
        const half = propSize(prop).width / 2 + 0.2;
        const [dx, dz] = [Math.cos(rot) * half, -Math.sin(rot) * half];
        ops.push({ kind: 'wall', x0: x - dx, z0: z - dz, x1: x + dx, z1: z + dz });
        break;
      }
      case 'round_tower':
        later.push({ kind: 'tower', x, z, tint: SLATE });
        break;
      case 'town_gate':
        later.push({ kind: 'gate', x, z, rot });
        break;
      case 'lighthouse':
      case 'windmill':
      case 'fountain':
        later.push({ kind: prop.model, x, z });
        break;
      default:
    }
  }
  const houses: Extract<AtlasTownOp, { kind: 'roof' }>[] = [];
  for (const [prop, plan] of planTownBuildings(planTownSectors(scene.props))) {
    if (!plan.roof || !ROOFED.has(prop.model)) continue;
    const landmark = LANDMARKS.has(prop.model);
    const grow = landmark ? LANDMARK_GROW : HOUSE_GROW;
    houses.push({
      kind: 'roof',
      x: prop.x,
      z: prop.z,
      width: plan.width * grow,
      depth: plan.depth * grow,
      rot: prop.rot,
      tint: OWN_ROOF[prop.model] ?? plan.roof.tint,
      landmark,
    });
  }
  // Landmarks last: they lie over their neighbours.
  houses.sort((a, b) => Number(a.landmark) - Number(b.landmark) || a.z - b.z);
  return [...houses, ...ops, ...later];
}

const inside = ({ rect }: WorldGuideArea, p: { readonly x: number; readonly z: number }) =>
  p.x >= rect.x && p.x < rect.x + rect.width && p.z >= rect.z && p.z < rect.z + rect.depth;

/** The signs of the plan and the box they take on the map (m, `drawAtlasTown`). */
const SIGN_BOXES: Readonly<
  Partial<Record<MapProp['model'], { dz: number; halfX: number; halfZ: number }>>
> = {
  windmill: { dz: 0, halfX: 9, halfZ: 7 },
  lighthouse: { dz: -4, halfX: 12, halfZ: 13 },
};
/** So many houses in a landmark area make it a suburb. */
const SUBURB_HOUSES = 4;

/**
 * M6.3: the areas the plan itself shows, by id: the walled town (its ring of walls), a landmark with a
 * windmill or a lighthouse and a suburb (the box of its houses), and the castle (H1). Their names stand beside the
 * drawing at every zoom (`atlasLabels`). Empty without a walled town and a castle. Pure.
 */
export function atlasDrawings(
  scene: Pick<ZoneScene, 'floors' | 'props'>,
  areas: readonly WorldGuideArea[],
): Map<string, AtlasDrawing> {
  const drawings = new Map<string, AtlasDrawing>();
  const strazov = castleBoxes(scene).length > 0 && areas.find((area) => inside(area, CASTLE_SIGN));
  if (strazov) drawings.set(strazov.id, CASTLE_SIGN);
  if (!scene.props.some((prop) => prop.model === 'town_wall')) return drawings;
  const walls = scene.props.filter(
    (prop) => prop.model === 'town_wall' || prop.model === 'round_tower',
  );
  const ring = boxOf(walls);
  if (!ring) return drawings;
  for (const area of areas) {
    if (area.kind === 'town' && inside(area, ring)) {
      // With the piers: a name on the south side stands in the open water.
      const piers = scene.props.filter(
        (prop) =>
          prop.model === 'dock' && inside(area, prop) && Math.abs(prop.x - ring.x) < ring.halfX,
      );
      drawings.set(area.id, boxOf([...walls, ...piers]) ?? ring);
      continue;
    }
    if (area.kind !== 'landmark') continue;
    const props = scene.props.filter((prop) => inside(area, prop));
    const sign = props.find((prop) => SIGN_BOXES[prop.model] !== undefined);
    const box = sign && SIGN_BOXES[sign.model];
    if (sign && box) {
      drawings.set(area.id, { ...box, x: sign.x, z: sign.z + box.dz });
      continue;
    }
    const houses = props.filter((prop) => prop.model === 'town_house');
    const suburb = houses.length >= SUBURB_HOUSES ? boxOf(houses) : null;
    if (suburb) drawings.set(area.id, suburb);
  }
  return drawings;
}

/** Box around props (upright bounds of each); null without any. */
function boxOf(props: readonly MapProp[]): AtlasDrawing | null {
  if (props.length === 0) return null;
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const prop of props) {
    const { width, depth } = propSize(prop);
    const [c, s] = [Math.abs(Math.cos(prop.rot)), Math.abs(Math.sin(prop.rot))];
    const halfX = (width * c + depth * s) / 2;
    const halfZ = (width * s + depth * c) / 2;
    x0 = Math.min(x0, prop.x - halfX);
    x1 = Math.max(x1, prop.x + halfX);
    z0 = Math.min(z0, prop.z - halfZ);
    z1 = Math.max(z1, prop.z + halfZ);
  }
  return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, halfX: (x1 - x0) / 2, halfZ: (z1 - z0) / 2 };
}

const ROOFED: ReadonlySet<MapProp['model']> = new Set([
  'town_house',
  'town_hall',
  'temple',
  'inn',
  'smithy',
  'warehouse',
  'shed',
]);

/**
 * Map pigment of a colour of the town kit: the kit's tints are muted because textures and sun lift them,
 * on paper they need that strength themselves.
 */
const css = (tint: number, light = 1): string => {
  const rgb = [16, 8, 0].map((shift) => (tint >> shift) & 255);
  const grey = rgb.reduce((sum, value) => sum + value, 0) / 3;
  const pigment = rgb.map((value) =>
    Math.round(Math.min(Math.max((grey + (value - grey) * 1.75) * 1.12 * light, 0), 255)),
  );
  return `rgb(${pigment.join(' ')})`;
};
const INK = 'rgba(38, 24, 14, 0.88)';
const STONE = '#d8cfbb';
const GOLD = '#f2c14e';

/** Draws the town on the painted base (`k` = px per metre). */
export function drawAtlasTown(
  ctx: CanvasRenderingContext2D,
  ops: readonly AtlasTownOp[],
  k: number,
): void {
  ctx.save();
  ctx.scale(k, k);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const disc = (x: number, z: number, r: number, fill: string, line = INK, width = 0.9) => {
    ctx.beginPath();
    ctx.arc(x, z, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = width;
    ctx.strokeStyle = line;
    ctx.stroke();
  };
  const walls = ops.filter((op) => op.kind === 'wall');
  const strokeWalls = (width: number, style: string, shift = 0) => {
    ctx.beginPath();
    for (const wall of walls) {
      ctx.moveTo(wall.x0 + shift, wall.z0 + shift);
      ctx.lineTo(wall.x1 + shift, wall.z1 + shift);
    }
    ctx.lineWidth = width;
    ctx.strokeStyle = style;
    ctx.stroke();
  };
  let walled = false;
  for (const op of ops) {
    if (op.kind === 'roof') {
      ctx.save();
      ctx.translate(op.x + 1.3, op.z + 1.3);
      ctx.rotate(-op.rot);
      ctx.fillStyle = 'rgba(30, 20, 12, 0.4)';
      ctx.fillRect(-op.width / 2, -op.depth / 2, op.width, op.depth);
      ctx.restore();
      ctx.save();
      ctx.translate(op.x, op.z);
      ctx.rotate(-op.rot);
      const [w, d] = [op.width, op.depth];
      ctx.fillStyle = css(op.tint, 1.22);
      ctx.fillRect(-w / 2, -d / 2, w, d);
      // The side away from the light (north west), in the frame of the turned roof.
      const long = w >= d;
      const away = long ? Math.cos(op.rot) - Math.sin(op.rot) : Math.sin(op.rot) + Math.cos(op.rot);
      ctx.fillStyle = css(op.tint, 0.84);
      if (long) ctx.fillRect(-w / 2, away >= 0 ? 0 : -d / 2, w, d / 2);
      else ctx.fillRect(away >= 0 ? 0 : -w / 2, -d / 2, w / 2, d);
      ctx.lineWidth = op.landmark ? 1.5 : 1;
      ctx.strokeStyle = INK;
      ctx.strokeRect(-w / 2, -d / 2, w, d);
      if (op.landmark) {
        ctx.lineWidth = 0.7;
        ctx.strokeStyle = 'rgba(255, 244, 214, 0.9)';
        ctx.strokeRect(-w / 2 + 1.1, -d / 2 + 1.1, w - 2.2, d - 2.2);
      }
      ctx.restore();
      if (op.landmark) disc(op.x, op.z, 1.9, GOLD);
      continue;
    }
    if (!walled) {
      walled = true;
      strokeWalls(WALL_M + 2.2, 'rgba(30, 20, 12, 0.3)', 1.6);
      strokeWalls(WALL_M + 1.8, INK);
      strokeWalls(WALL_M, STONE);
      strokeWalls(1, 'rgba(120, 104, 80, 0.75)');
    }
    if (op.kind === 'tower') {
      disc(op.x + 1.4, op.z + 1.4, TOWER_R_M, 'rgba(30, 20, 12, 0.35)', 'rgba(0, 0, 0, 0)');
      disc(op.x, op.z, TOWER_R_M, STONE, INK, 1.2);
      disc(op.x, op.z, TOWER_R_M * 0.62, css(op.tint, 1.1), INK, 0.7);
    } else if (op.kind === 'gate') {
      ctx.save();
      ctx.translate(op.x, op.z);
      ctx.rotate(-op.rot);
      ctx.fillStyle = css(0xa8523c, 1.1);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.1;
      ctx.fillRect(-5, -3.6, 10, 7.2);
      ctx.strokeRect(-5, -3.6, 10, 7.2);
      ctx.fillStyle = '#4a3423';
      ctx.fillRect(-1.6, -3.6, 3.2, 7.2);
      ctx.restore();
      for (const side of [-1, 1]) {
        const [dx, dz] = [Math.cos(op.rot) * 6 * side, -Math.sin(op.rot) * 6 * side];
        disc(op.x + dx, op.z + dz, 3, css(SLATE, 1.1), INK, 1);
      }
    } else if (op.kind === 'fountain') {
      disc(op.x, op.z, 3, '#8fd0da', INK, 0.9);
    } else if (op.kind === 'windmill') {
      disc(op.x, op.z, 4.6, '#efe6d2', INK, 1.2);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (const a of [0.6, 0.6 + Math.PI / 2]) {
        ctx.moveTo(op.x - Math.cos(a) * 9, op.z - Math.sin(a) * 9);
        ctx.lineTo(op.x + Math.cos(a) * 9, op.z + Math.sin(a) * 9);
      }
      ctx.stroke();
      disc(op.x, op.z, 1.6, css(COPPER));
    } else if (op.kind === 'lighthouse') {
      lighthouse(ctx, op.x, op.z);
    }
  }
  ctx.restore();
}

/** An upright striped tower with its rays: a sign, larger than the building. */
function lighthouse(ctx: CanvasRenderingContext2D, x: number, z: number): void {
  const foot = z + 7;
  const top = z - 13;
  ctx.strokeStyle = 'rgba(255, 214, 110, 0.95)';
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  for (const [dx, dz] of [
    [-1, -0.42],
    [-1, 0.1],
    [1, -0.42],
    [1, 0.1],
  ] as const) {
    ctx.moveTo(x + dx * 5.5, top + dz * 5.5);
    ctx.lineTo(x + dx * 14, top + dz * 14);
  }
  ctx.stroke();
  const half = (t: number) => 3.6 - 1.4 * t;
  for (let k = 0; k < 4; k++) {
    const [a, b] = [k / 4, (k + 1) / 4];
    const [ya, yb] = [foot + (top - foot) * a, foot + (top - foot) * b];
    ctx.fillStyle = k % 2 === 0 ? '#f6f0e2' : '#b23a2e';
    ctx.beginPath();
    ctx.moveTo(x - half(a), ya);
    ctx.lineTo(x + half(a), ya);
    ctx.lineTo(x + half(b), yb);
    ctx.lineTo(x - half(b), yb);
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x - half(0), foot);
  ctx.lineTo(x + half(0), foot);
  ctx.lineTo(x + half(1), top);
  ctx.lineTo(x - half(1), top);
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, top - 1.6, 2.7, 0, Math.PI * 2);
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.stroke();
}
