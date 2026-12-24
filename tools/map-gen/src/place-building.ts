/** Buildings of the coast on the canvas (M6.3 ./south, shared with ./west and ./east since M6.4). */
import { facingDeg, type SouthCtx } from './south-canvas';
import { buildingSize, FRONT_DIR, type TownBuilding } from './south-town';

/** Blocks a cell of a footprint and marks it as built. */
export function build(ctx: SouthCtx, index: number): void {
  ctx.canvas.blocked[index] = 1;
  ctx.built[index] = 1;
}

export function placeBuilding(ctx: SouthCtx, building: TownBuilding): void {
  const { area, front, model, height, style, storeys } = building;
  ctx.canvas.forRect(area, (index) => build(ctx, index));
  const [dx, dz] = FRONT_DIR[front];
  ctx.props.push({
    model,
    x: (area.x0 + area.x1) / 2,
    z: (area.z0 + area.z1) / 2,
    rotationDeg: facingDeg(dx, dz),
    ...buildingSize(building),
    height,
    ...(style ? { style } : {}),
    ...(storeys ? { storeys } : {}),
  });
}
