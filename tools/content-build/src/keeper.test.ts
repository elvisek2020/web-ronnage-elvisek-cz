/**
 * R2.4 (docs/milestones/R2.md §25, ADR 0092): the set of the last keeper in the real content: its pieces and numbers, one bonus for both
 * classes, and that nobody sells or drops it.
 */
import { fileURLToPath } from 'node:url';
import { WEAR_SLOTS, type ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkContent } from './index';

const CONTENT = fileURLToPath(new URL('../../../content/', import.meta.url));
let bundle: ContentBundle;

beforeAll(async () => {
  const result = await checkContent(CONTENT);
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  bundle = result.bundle;
}, 60_000);

describe('the set of the last keeper', () => {
  it('has five pieces for each class, three of them the same, all of level 20 and epic', () => {
    const set = bundle.sets!.find(({ id }) => id === 'set.last_keeper')!;
    const [warden, mage] = [set.pieces['class.warden']!, set.pieces['class.rune_mage']!];
    for (const pieces of [warden, mage]) {
      const items = pieces.map((id) => bundle.items[id]!);
      expect(items.map(({ slot }) => slot).sort()).toEqual([...WEAR_SLOTS].sort());
      for (const item of items) {
        expect(item, item.id).toMatchObject({ rarity: 'epic', req_level: 20, look: 'keeper' });
        expect(item, item.id).toMatchObject({ price: 0, enchantable: false, stackable: false });
      }
    }
    expect(warden.filter((id) => mage.includes(id))).toHaveLength(3);
    expect(set.bonus.map(({ worn }) => worn)).toEqual([2, 3, 5]);
  });

  it('is better than the best of the shop in every number, and has no weapon', () => {
    const families = Object.values(bundle.items).filter(({ look }) => look === 'keeper');
    expect(families).toHaveLength(7);
    for (const item of families) {
      const old = bundle.items[item.id.replace('keeper', 'beacon') as typeof item.id]!;
      for (const [stat, value] of Object.entries(old.stats!))
        expect(item.stats![stat as 'pdef'], `${item.id} ${stat}`).toBeGreaterThan(value);
      expect(Object.keys(item.stats!).sort()).toEqual(Object.keys(old.stats!).sort());
    }
  });

  it('is never sold and never dropped', () => {
    const goods = Object.values(bundle.shops).flatMap(({ stock }) => stock.map(({ item }) => item));
    const drops = Object.values(bundle.drop_tables).flatMap(({ groups }) =>
      groups.flatMap(({ items }) => items.map(({ item }) => item)),
    );
    expect([...goods, ...drops].filter((id) => id.startsWith('item.keeper_'))).toEqual([]);
  });

  it('is what the guardian on the top wears, all of it: his lines breathe like those of whoever has earned it', () => {
    const { person } = bundle.mobs['mob.kept_flame']!.appearance;
    const set = bundle.sets!.find(({ id }) => id === 'set.last_keeper')!;
    expect(Object.values(person!.worn).sort()).toEqual([...set.pieces[person!.class]!].sort());
  });

  it('has a painted icon for every piece', () => {
    const files = Object.keys(bundle.assets.files);
    expect(files.filter((id) => id.startsWith('asset.icon_item_keeper_'))).toHaveLength(7);
  });
});
