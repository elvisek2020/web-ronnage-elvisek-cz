/**
 * D1 (docs/modules/client-party.md): somebody of the own bond on the maps: a disc in the colour of his frame with his first letter, on the rim of the minimap
 * with a point towards him, and „Sem!“ as a disc with „!“. Only for looking (ADR 0061). DOM glue, not unit-tested.
 */
import { OUTLINE_COLOR } from './palette';

/** Where a friend is, or where he called „Sem!“ (feature `party`). */
export interface FriendPlace {
  /** Stays the same while he is in the bond. */
  readonly key: string;
  readonly color: string;
  /** His first letter, „!“ for a call. */
  readonly sign: string;
  /** His name, for the atlas and the compass. */
  readonly label: string;
  readonly x: number;
  readonly z: number;
  /** His entity: in sight the dot of the state is he. */
  readonly entity: number | null;
  /** He lies on the ground, or his connection is gone. */
  readonly faded: boolean;
}

/** Radius of the disc in sizes of a dot. */
export const FRIEND_SIZE = 1.9;

export function drawFriendMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  { color, sign, toward }: { color: string; sign: string; toward?: number | undefined },
): void {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.fillStyle = color;
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 3;
  const disc = () => {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
  };
  if (toward !== undefined) {
    const at = (angle: number, reach: number) =>
      [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach] as const;
    ctx.beginPath();
    ctx.moveTo(...at(toward - 0.62, radius));
    ctx.lineTo(...at(toward, radius * 1.65));
    ctx.lineTo(...at(toward + 0.62, radius));
    ctx.closePath();
    ctx.stroke();
    disc();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(...at(toward - 0.62, radius));
    ctx.lineTo(...at(toward, radius * 1.65));
    ctx.lineTo(...at(toward + 0.62, radius));
    ctx.closePath();
    ctx.fill();
  } else {
    disc();
    ctx.stroke();
  }
  disc();
  ctx.fill();
  ctx.fillStyle = '#14110c';
  ctx.font = `800 ${Math.round(radius * 1.45)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(sign, x, y + radius * 0.08);
  ctx.restore();
}
