/**
 * The abuse the shared chest would open (ADR 0083, the duty of ADR 0050): a character is made, sold out into the shared chest and
 * deleted, again and again. Over the real content, with the model of economy.ts: the level from which a character may put
 * things there has to keep that below honest hunting, whatever later happens to starter kits and early quests.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ClassId, ContentBundle } from '@ronnage/content-schema';
import { sellUnitPrice } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { goldPerHour, goldPerLevel } from './economy';
import { paceOf } from './quest-economy';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const CLASSES = ['class.warden', 'class.rune_mage'] as const satisfies readonly ClassId[];
/** Of what the same class earns by hunting at level 6. */
const MOST = 0.8;
/** One kill with the way to the next one, and one quest there and back: a hurry, half the minutes of M6.1.md §12.1. */
const KILL_S = 18;
const QUEST_S = 90;

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
}, 120_000);

const saleOf = (id: string, qty = 1): number => {
  const item = content.items[id];
  return item ? qty * sellUnitPrice(item, content.balance.shop) : 0;
};

/** Gold and hours of a character that is made, played to `level` and sold out. */
function startingOver(classId: ClassId, level: number): { gold: number; hours: number } {
  const quests = (content.quests?.quests ?? []).filter(
    ({ min_level, classes }) => min_level < level && (!classes || classes.includes(classId)),
  );
  const kit = content.classes[classId]!.starting_items.reduce((sum, id) => sum + saleOf(id), 0);
  const hunted = Array.from({ length: level - 1 }, (_, i) => goldPerLevel(content, i + 1));
  const rewards = quests.map(({ rewards: { currency = 0, items = [], choice = [] } }) => {
    // Of a choice the dearest piece.
    const best = Math.max(0, ...choice.map((id) => saleOf(String(id))));
    return currency + best + items.reduce((sum, { item, qty }) => sum + saleOf(item, qty), 0);
  });
  const kills = paceOf(content, quests, classId)
    .slice(0, level - 1)
    .reduce((sum, { questKills, extraKills }) => sum + questKills + extraKills, 0);
  return {
    gold: [kit, ...hunted, ...rewards].reduce((sum, gold) => sum + gold, 0),
    hours: (kills * KILL_S + quests.length * QUEST_S) / 3600,
  };
}

describe('starting over', () => {
  it.each(CLASSES)('%s: earns less an hour than hunting', (classId) => {
    const level = content.balance.chest!.shared_put_min_level;
    const { gold, hours } = startingOver(classId, level);
    const perHour = gold / hours;
    const honest = goldPerHour(content, classId, 6);
    const text = `${gold.toFixed(0)} gold in ${(60 * hours).toFixed(0)} min = ${perHour.toFixed(0)}/h of ${honest.toFixed(0)}`;
    expect(perHour, text).toBeLessThan(MOST * honest);
  });
});
