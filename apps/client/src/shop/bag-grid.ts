/**
 * M6 (docs/milestones/M6-UI.md §13): arrow keys inside the bag of the trade window. The bag may have
 * holes: Left and Right go to the neighbouring thing in reading order, Up and Down to the nearest
 * thing of the next row that has one. Pure.
 */
export type GridKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End';

/** Index of the next occupied cell; `leave` = Left from the first thing of a row (to the goods). */
export function nextCell(
  occupied: readonly number[],
  at: number,
  key: GridKey,
  columns: number,
): number | 'leave' | null {
  const first = occupied[0];
  const last = occupied.at(-1);
  if (first === undefined || last === undefined) return key === 'ArrowLeft' ? 'leave' : null;
  const row = (index: number) => Math.floor(index / columns);
  switch (key) {
    case 'Home':
      return first;
    case 'End':
      return last;
    case 'ArrowRight':
      return occupied.find((index) => index > at) ?? null;
    case 'ArrowLeft': {
      const before = occupied.filter((index) => index < at).at(-1);
      return before === undefined || row(before) !== row(at) ? 'leave' : before;
    }
    case 'ArrowUp':
    case 'ArrowDown': {
      const step = key === 'ArrowDown' ? 1 : -1;
      const beyond = occupied.filter((index) => (row(index) - row(at)) * step > 0);
      const rows = beyond.map((index) => row(index));
      const target = step > 0 ? Math.min(...rows) : Math.max(...rows);
      const column = at % columns;
      return (
        beyond
          .filter((index) => row(index) === target)
          .sort((a, b) => Math.abs((a % columns) - column) - Math.abs((b % columns) - column))[0] ??
        null
      );
    }
  }
}
