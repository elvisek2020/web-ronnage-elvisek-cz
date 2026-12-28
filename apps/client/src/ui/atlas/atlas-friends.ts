/**
 * D1 (docs/modules/client-party.md): the own bond on the atlas: everybody with his name, above the names of the map, because he is what the player looks for.
 * Whoever is outside of the view stands at its edge with a point towards him. `atlas.ts` only calls this file.
 */
import { drawMapText, drawMark } from '../nav/draw';
import type { FriendPlace } from '../nav/friend-draw';
import { friendStyle } from '../nav/marks';
import { overlapOf, type LabelBox } from './atlas-label-layout';
import { clampToViewport } from './atlas-model';

const INSET_PX = 22;
const MARK_PX = 5;
const NAME_PX = 13;
/** From the middle of the disc to that of its name. */
const NAME_AT_PX = 21;

interface Viewport {
  readonly width: number;
  readonly height: number;
}

/** Under the disc, above it when that would leave the map or lie over another name. Pure. */
export function nameBox(
  at: { readonly sx: number; readonly sy: number },
  width: number,
  frame: Viewport,
  taken: readonly LabelBox[],
): LabelBox {
  const hw = width / 2 + 5;
  const box = (dy: number): LabelBox => ({
    x: Math.min(Math.max(at.sx, hw + 2), frame.width - hw - 2),
    y: at.sy + dy,
    hw,
    hh: NAME_PX / 2 + 3,
  });
  const under = box(NAME_AT_PX);
  const isFree =
    under.y + under.hh <= frame.height && taken.every((other) => overlapOf(under, other) === 0);
  return isFree ? under : box(-NAME_AT_PX);
}

export function drawFriends(
  ctx: CanvasRenderingContext2D,
  friends: readonly FriendPlace[],
  toScreen: (x: number, z: number) => { sx: number; sy: number },
  frame: Viewport,
  targetId: number | null,
): void {
  const taken: LabelBox[] = [];
  for (const friend of friends) {
    const real = toScreen(friend.x, friend.z);
    const at = clampToViewport(real.sx, real.sy, frame, INSET_PX);
    const isInside = at.sx === real.sx && at.sy === real.sy;
    const style = friendStyle(friend, friend.entity !== null && friend.entity === targetId);
    const toward = Math.atan2(real.sy - at.sy, real.sx - at.sx);
    drawMark(ctx, at.sx, at.sy, { ...style, ...(!isInside && { toward }) }, MARK_PX);
    ctx.save();
    ctx.font = `700 ${NAME_PX}px system-ui, sans-serif`;
    const box = nameBox(at, ctx.measureText(friend.label).width, frame, taken);
    taken.push(box);
    ctx.fillStyle = 'rgba(16, 20, 24, 0.86)';
    ctx.fillRect(box.x - box.hw, box.y - box.hh, 2 * box.hw, 2 * box.hh);
    ctx.restore();
    drawMapText(ctx, friend.label, box.x, box.y, friend.color, NAME_PX);
  }
}
