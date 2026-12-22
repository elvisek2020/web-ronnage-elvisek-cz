/**
 * Drizzle implementation of HotbarRepository (M7, ADR 0032, docs/milestones/M7.md §8.3).
 * Semantics are documented on the interface in characters/hotbars.ts.
 */
import { asc, eq } from 'drizzle-orm';
import {
  hotbarRowsOf,
  type HotbarRepository,
  type HotbarRow,
  type HotbarSlots,
} from '../characters/hotbars';
import type { Db } from './db';
import { isUuid } from './pg-errors';
import { characterHotbar } from './schema';

export function createHotbarRepository(db: Db): HotbarRepository {
  return {
    async load(characterId: string): Promise<HotbarRow[]> {
      // A malformed id can own no rows (and would make postgres reject the uuid cast).
      if (!isUuid(characterId)) return [];
      return db
        .select({
          slot: characterHotbar.slot,
          type: characterHotbar.type,
          ref: characterHotbar.ref,
        })
        .from(characterHotbar)
        .where(eq(characterHotbar.characterId, characterId))
        .orderBy(asc(characterHotbar.slot));
    },

    async save(characterId: string, slots: HotbarSlots): Promise<void> {
      const rows = hotbarRowsOf(slots);
      await db.transaction(async (tx) => {
        await tx.delete(characterHotbar).where(eq(characterHotbar.characterId, characterId));
        await tx.insert(characterHotbar).values(rows.map((row) => ({ characterId, ...row })));
      });
    },
  };
}
