/**
 * Drizzle implementation of HotbarRepository (M7, ADR 0032, docs/milestones/M7.md §8.3).
 * Semantics are documented on the interface in characters/hotbars.ts.
 */
import { asc, eq } from 'drizzle-orm';
import {
  DEFAULT_STORED_HOTBAR,
  hotbarRowsOf,
  type HotbarRepository,
  type HotbarSlots,
  type StoredHotbar,
} from '../characters/hotbars';
import type { Db } from './db';
import { isUuid } from './pg-errors';
import { character, characterHotbar } from './schema';

export function createHotbarRepository(db: Db): HotbarRepository {
  return {
    async load(characterId: string): Promise<StoredHotbar> {
      // A malformed id can own no rows (and would make postgres reject the uuid cast).
      if (!isUuid(characterId)) return { ...DEFAULT_STORED_HOTBAR };
      // One statement: the rows and the number always belong together.
      const found = await db
        .select({
          offered: character.skillsOffered,
          row: { slot: characterHotbar.slot, type: characterHotbar.type, ref: characterHotbar.ref },
        })
        .from(character)
        .leftJoin(characterHotbar, eq(characterHotbar.characterId, character.id))
        .where(eq(character.id, characterId))
        .orderBy(asc(characterHotbar.slot));
      return {
        rows: found.flatMap(({ row }) => (row === null ? [] : [row])),
        offered: found[0]?.offered ?? DEFAULT_STORED_HOTBAR.offered,
      };
    },

    async save(characterId: string, slots: HotbarSlots, offered: number): Promise<void> {
      const rows = hotbarRowsOf(slots);
      await db.transaction(async (tx) => {
        // The character first, like every writer (docs/CONTRACTS.md); never its `version`.
        await tx
          .update(character)
          .set({ skillsOffered: offered })
          .where(eq(character.id, characterId));
        await tx.delete(characterHotbar).where(eq(characterHotbar.characterId, characterId));
        await tx.insert(characterHotbar).values(rows.map((row) => ({ characterId, ...row })));
      });
    },
  };
}
