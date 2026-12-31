/**
 * What lies on the three outer circles of a phone; pure (docs/modules/client-phone.md). A place holds a skill or one of the two draughts of the
 * bar. The game puts there the one more skill that is wanted in a hurry and both draughts; what the player chose himself lies over that.
 */
import type { SkillCatalog } from '@ronnage/content-schema';
import type { HotbarDraughtKind } from '@ronnage/protocol';
import type { ActionSlotModel } from '../../action-bar';

export const OUTER_PLACES = 3;
/** A skill by its place of the bar, or a draught by its kind; null = nothing, no circle. */
export type OuterRow = readonly (string | null)[];

export const DRAUGHTS: readonly HotbarDraughtKind[] = ['healing', 'mana'];
export const isDraught = (id: string | null): id is HotbarDraughtKind =>
  DRAUGHTS.some((kind) => kind === id);

export interface OuterWish {
  /** The whole bar. */
  readonly models: readonly ActionSlotModel[];
  /** Skills that lie under the thumb already. */
  readonly under: readonly string[];
  readonly catalog: SkillCatalog | null;
  readonly isKnown: (skillId: string) => boolean;
  /** What the player put there, null at a place = he left it to the game. */
  readonly chosen: OuterRow;
}

const places = <T>(make: (place: number) => T): T[] =>
  Array.from({ length: OUTER_PLACES }, (_, place) => make(place));

/**
 * The one more skill nobody chose: what heals, else the first one that is aimed at somebody. What only makes the own blows harder waits in
 * the whole bar, it is pressed before a fight.
 */
function hurried({ models, under, catalog }: OuterWish, taken: OuterRow): string | null {
  const free = models.flatMap(({ skillId, locked }) =>
    skillId !== null && !locked && !under.includes(skillId) && !taken.includes(skillId)
      ? [skillId]
      : [],
  );
  const entry = (id: string) => catalog?.skills[id];
  const heals = free.find((id) =>
    entry(id)?.effects.some(({ kind }) => kind === 'heal' || kind === 'hot'),
  );
  return heals ?? free.find((id) => entry(id)?.target === 'enemy') ?? null;
}

/** Whether it can lie there at all: known and not under the thumb, a draught as long as the bar has its place. */
export const canLie = ({ models, under, isKnown }: OuterWish, id: string): boolean =>
  isDraught(id)
    ? models.some(({ draught, item }) => draught === id && item !== undefined)
    : isKnown(id) && !under.includes(id);

export function outerRow(wish: OuterWish): OuterRow {
  const own = places((n) => {
    const id = wish.chosen[n] ?? null;
    return id !== null && canLie(wish, id) && wish.chosen.indexOf(id) === n ? id : null;
  });
  const row = [...own];
  DRAUGHTS.forEach((kind, n) => {
    if (row[n + 1] === null && !own.includes(kind) && canLie(wish, kind)) row[n + 1] = kind;
  });
  // Without a draught for it a place takes nothing by itself: only the first one is for a skill.
  row[0] ??= hurried(wish, row);
  return row;
}

/** The choice after the player put `id` on `place` of what he sees: one that lies on another circle changes with it. */
export function withOuter(wish: OuterWish, place: number, id: string): OuterRow {
  const row = outerRow(wish);
  const from = row.indexOf(id);
  const was = row[place] ?? null;
  return places((n) => {
    if (n === place) return id;
    if (n === from) return was;
    const kept = wish.chosen[n] ?? null;
    return kept === id ? null : kept;
  });
}

const VERSION = 1;
const MAX_ID = 40;
export const outerKey = (characterId: string): string => `ronnage.phone_arc.v1.${characterId}`;
export const NOTHING_CHOSEN: OuterRow = places(() => null);

export function parseOuter(raw: string | null): OuterRow {
  try {
    const { v, row } = JSON.parse(raw ?? 'null') as { v?: unknown; row?: unknown };
    const isRow =
      v === VERSION &&
      Array.isArray(row) &&
      row.length === OUTER_PLACES &&
      row.every(
        (id) => id === null || (typeof id === 'string' && id !== '' && id.length <= MAX_ID),
      );
    return isRow ? (row as OuterRow) : NOTHING_CHOSEN;
  } catch {
    return NOTHING_CHOSEN;
  }
}
export const outerText = (row: OuterRow): string => JSON.stringify({ v: VERSION, row });
