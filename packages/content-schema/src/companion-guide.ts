/**
 * D2: what the client needs of the companions, baked in as `__COMPANION_GUIDE__` (apps/client/vite.config.ts); null while they sleep. Pure, type-only imports, no
 * I/O (vite.config.ts imports it by path like guide.ts).
 */
import type { Companion, CompanionLine, CompanionRules } from './companions';

export interface CompanionGuide {
  talk: CompanionRules['talk'];
  /** The pebble rests so long (s): the frame may say it. */
  pebbleEveryS: number;
  /** K1: words to food of one kind at most so often (s); absent = he throws none. */
  foodWordsEveryS?: number;
  companions: {
    id: string;
    /** The person of `__NPC_GUIDE__`: name, look, home. */
    npc: string;
    nameKey: string;
    quest: string;
    /** `keepsake` of the content: whose end puts his toy into his bag. */
    keepsake?: string;
    lines: CompanionLine[];
  }[];
}

export function companionGuideOf(source: {
  balance?: { companions?: CompanionRules | undefined } | undefined;
  companions?: Readonly<Record<string, Companion>> | undefined;
}): CompanionGuide | null {
  const rules = source.balance?.companions;
  const all = Object.values(source.companions ?? {});
  if (!rules?.enabled || all.length === 0) return null;
  return {
    talk: rules.talk,
    pebbleEveryS: rules.pebble.every_s,
    ...(rules.food ? { foodWordsEveryS: rules.food.words_every_s } : {}),
    companions: all
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map(({ id, keepsake, lines, person, quest }) => ({
        id,
        npc: person.id,
        nameKey: person.name_key,
        quest: quest.id,
        ...(keepsake !== undefined ? { keepsake } : {}),
        lines,
      })),
  };
}
