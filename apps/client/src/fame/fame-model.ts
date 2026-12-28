/**
 * M4.19 (ADR 0065, docs/modules/client-fame.md): what the window „Síň slávy“ shows of the server's answer.
 * Pure.
 */
import type { HallOfFameBoard, HallOfFameResponse, HallOfFameRow } from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';

export interface FameLine {
  readonly rank: number;
  readonly name: string;
  readonly classId: string;
  /** The result of this board. */
  readonly result: string;
  /** Beside the result: the level on the boards of counts, „nejvyšší úroveň“ at the top of the levels. */
  readonly side: string | null;
  /** Percents of the way to the next level (board `level`), null elsewhere and on the highest level. */
  readonly xpPct: number | null;
  readonly own: boolean;
}

export interface FamePage {
  readonly lines: readonly FameLine[];
  /** The own character when it is not among the lines. */
  readonly below: FameLine | null;
  /** The sentence under the list: the own place, or why there is none. */
  readonly note: string;
  /** Nobody is on this board yet. */
  readonly empty: boolean;
}

export function famePage(
  answer: HallOfFameResponse,
  board: HallOfFameBoard,
  t: Translate,
  /** G1: a guest reads the names, but only a player with an account is written down. */
  guest = false,
): FamePage {
  const { own, total } = answer;
  const mine = own?.[board] ?? null;
  const line = (row: HallOfFameRow, isOwn: boolean): FameLine => {
    const top = row.xpPct === 100;
    return {
      rank: row.rank,
      name: row.name,
      classId: row.classId,
      result:
        board === 'level'
          ? t('ui.fame.level_value', { level: row.level })
          : t(`ui.fame.${board}_value`, { count: row[board] }),
      side:
        board !== 'level'
          ? t('ui.fame.level', { level: row.level })
          : top
            ? t('ui.fame.max_level')
            : null,
      xpPct: board === 'level' && !top ? row.xpPct : null,
      own: isOwn,
    };
  };
  // Names of living characters are unique.
  const lines = answer.boards[board].map((row) => line(row, row.name === mine?.name));
  const below = mine && !lines.some((entry) => entry.own) ? line(mine, true) : null;

  let note: string;
  if (guest) note = t('ui.guest.fame');
  else if (!own) note = t('ui.fame.own_none');
  else if (!mine) note = t(board === 'level' ? 'ui.fame.own_none' : `ui.fame.own_none_${board}`);
  else if (total === 1) note = t('ui.fame.alone');
  else note = t('ui.fame.own_rank', { rank: mine.rank, total });
  return { lines, below, note, empty: lines.length === 0 };
}
