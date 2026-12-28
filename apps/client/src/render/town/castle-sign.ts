/**
 * H1 (docs/modules/client-castle.md): the sign of the watchers of Strážov, nine lights: eight small ones in a ring and the ninth, Černá Hláska, in the
 * middle. On the shield over the gate, on flags, chairs and banners; never the anchor of Kotvín.
 */
import type { KitWriter, Paint, V3 } from './kit-writer';

/** The colours of the castle: wine red and old linen. */
export const CASTLE_RED = 0x8c2f2a;
export const CASTLE_LINEN = 0xd8c8a4;
/** The same red as cloth in the light of a fire: brighter, and it would be a fire itself. */
export const CASTLE_WINE = 0x642320;
export const CASTLE_GOLD = 0xe0b24e;

/** One light: a flame of four corners, `high` metres tall, foot at (x, y). */
function light(w: KitWriter, x: number, y: number, z: number, high: number, p: Paint): void {
  const half = high * 0.3;
  const flame: V3[] = [
    [x, y - high * 0.42, z],
    [x + half, y - high * 0.08, z],
    [x, y + high * 0.58, z],
    [x - half, y - high * 0.08, z],
  ];
  w.poly(flame, p);
}

/** The sign flat in the plane z, facing +z, `size` metres across. */
export function nineLights(
  w: KitWriter,
  ...[x, y, z, size, p]: readonly [number, number, number, number, Paint]
): void {
  w.detail(() => {
    light(w, x, y, z, size * 0.38, p);
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) / 8) * Math.PI * 2;
      light(w, x + Math.sin(a) * size * 0.4, y + Math.cos(a) * size * 0.4, z, size * 0.19, p);
    }
  });
}
