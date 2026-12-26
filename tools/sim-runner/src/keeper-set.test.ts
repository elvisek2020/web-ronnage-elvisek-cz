/**
 * R2.4 (docs/milestones/R2.md §25, §27.4): what the set of the last keeper is worth, over the real content: the table of the design, and that no
 * model of prices or tempo takes it for gear of a shop.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ClassId, ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { boughtSet, GEAR_TIERS, statsWith, tierSet, wearable } from './economy';

let content: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
}, 120_000);

const WARDEN: ClassId = 'class.warden';
const MAGE: ClassId = 'class.rune_mage';
/** The best weapon and off-hand of today, sold by nobody either. */
const inHands = (classId: ClassId) =>
  Object.values(content.items).filter(
    ({ id, slot }) =>
      (id.startsWith('item.ninth_voice_') && wearable(content.items[id]!, classId)) ||
      (slot === 'left_hand' &&
        id.startsWith('item.beacon_') &&
        wearable(content.items[id]!, classId)),
  );
const clothes = (classId: ClassId, family: 'beacon' | 'keeper') =>
  Object.values(content.items).filter((item) => item.look === family && wearable(item, classId));
const at20 = (classId: ClassId, family: 'beacon' | 'keeper') =>
  statsWith(content, classId, 20, [...inHands(classId), ...clothes(classId, family)]);

describe('the set of the last keeper', () => {
  it('gives what the design says at level 20, bonuses included', () => {
    const [before, after] = [at20(WARDEN, 'beacon'), at20(WARDEN, 'keeper')];
    expect([before.maxHp, after.maxHp]).toEqual([617, 661]);
    expect([before.pdef, after.pdef]).toEqual([147, 163]);
    expect([before.patk, after.patk]).toEqual([103, 106]);
    const [old, now] = [at20(MAGE, 'beacon'), at20(MAGE, 'keeper')];
    expect([old.maxHp, now.maxHp]).toEqual([290, 316]);
    expect([old.matk, now.matk]).toEqual([152, 160]);
  });

  it('adds its bonuses for two, three and five pieces, all lines together', () => {
    for (const classId of [WARDEN, MAGE]) {
      const order = clothes(classId, 'keeper');
      const plain = { ...content, sets: [] };
      const extra = [1, 2, 3, 4, 5].map((count) => {
        const pieces = order.slice(0, count);
        const [bare, full] = [plain, content].map((one) => statsWith(one, classId, 20, pieces));
        return [full!.maxHp - bare!.maxHp, full!.pdef - bare!.pdef, full!.mdef - bare!.mdef];
      });
      expect(extra).toEqual([
        [0, 0, 0],
        [20, 0, 0],
        [20, 6, 6],
        [20, 6, 6],
        [20, 6, 6],
      ]);
    }
  });

  it('is no gear of a shop for any model of prices, tempo and fights', () => {
    for (const classId of [WARDEN, MAGE]) {
      const bought = boughtSet(content, classId, content.balance.xp_curve.max_level);
      const tiers = GEAR_TIERS.flatMap((tier) => tierSet(content, tier, classId));
      for (const item of [...bought, ...tiers]) expect(item.look).not.toBe('keeper');
    }
  });
});
