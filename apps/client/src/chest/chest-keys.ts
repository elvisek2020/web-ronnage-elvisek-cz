/**
 * M6.5 (docs/modules/client-chest.md): arrow keys among the things of the chest and the bag that stand side by side. Like in the
 * bag of the trade window (`shop/bag-grid.ts`), but both sides have a neighbour: `over` = to the other side. Pure.
 */
import { nextCell, type GridKey } from '../shop/bag-grid';

export function gridStep(
  occupied: readonly number[],
  at: number,
  key: GridKey,
  columns: number,
  side: 'chest' | 'bag',
): number | 'over' | null {
  const row = (index: number) => Math.floor(index / columns);
  if (key === 'ArrowRight' && side === 'chest') {
    return occupied.find((index) => index > at && row(index) === row(at)) ?? 'over';
  }
  const next = nextCell(occupied, at, key, columns);
  if (next !== 'leave') return next;
  // Left from the first thing of a row: the chest has nothing beside it, so it goes on in the row above.
  return side === 'bag' ? 'over' : (occupied.filter((index) => index < at).at(-1) ?? null);
}
