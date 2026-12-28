/**
 * D1: colour of a member by his place in the bond, the same on the frame, on the maps and on his name in the world. None of them is a colour of
 * difficulty, of a player, a stone or a quest (`ui/nav/palette.ts`); on the maps his first letter stands beside it, so it never says it alone.
 */
const SEAT_COLORS = ['#c3a6ff', '#ff9ccb', '#d3e85e', '#8fe3ff', '#ffc49a'] as const;

export const seatColor = (seat: number): string =>
  SEAT_COLORS[seat % SEAT_COLORS.length] ?? SEAT_COLORS[0];

/** „M“ for „Miki“. */
export const initialOf = (name: string): string => ([...name][0] ?? '?').toLocaleUpperCase('cs');
