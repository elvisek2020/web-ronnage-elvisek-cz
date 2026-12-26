import { GearSetsSchema, type ItemCatalogEntry } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { TEST_ITEM_CATALOG } from './item-catalog';
import {
  actionsOf,
  compareItems,
  gearSetChanges,
  gearSetChangeText,
  gearSetOfItem,
  gearSetText,
  primaryAction,
  requirementsOf,
  signedNumber,
  statLines,
  tooltipOf,
  wornGearSets,
} from './tooltip-model';

function item(id: string): ItemCatalogEntry {
  const entry = TEST_ITEM_CATALOG.items[id];
  if (!entry) throw new Error(id);
  return entry;
}

const club = item('item.test_club');
const cap = item('item.test_cap');
const draught = item('item.test_draught');
const heavyClub: ItemCatalogEntry = {
  ...club,
  id: 'item.heavy_club',
  stats: { patk: 5, pdef: 2, atk_speed_pct: -10 },
};

const context = {
  catalog: TEST_ITEM_CATALOG,
  classId: 'class.warden',
  level: 1,
  className: (id: string) => `name(${id})`,
};

describe('signedNumber', () => {
  it('signs positive and negative values', () => {
    expect(signedNumber(8)).toBe('+8');
    expect(signedNumber(-5)).toBe('\u22125');
    expect(signedNumber(0)).toBe('0');
  });
});

describe('statLines', () => {
  it('lists the non-zero bonuses in display order', () => {
    expect(statLines(heavyClub)).toEqual([
      {
        stat: 'patk',
        labelKey: 'ui.inventory.stat.patk',
        value: { i18nKey: 'ui.inventory.stat_value', params: { value: '+5' } },
      },
      {
        stat: 'pdef',
        labelKey: 'ui.inventory.stat.pdef',
        value: { i18nKey: 'ui.inventory.stat_value', params: { value: '+2' } },
      },
      {
        stat: 'atk_speed_pct',
        labelKey: 'ui.inventory.stat.atk_speed_pct',
        value: { i18nKey: 'ui.inventory.stat_value_pct', params: { value: '\u221210' } },
      },
    ]);
    expect(statLines(draught)).toEqual([]);
  });
});

describe('compareItems', () => {
  it('shows gains with ▲ and losses with ▼, leaving unchanged stats out', () => {
    const comparison = compareItems(heavyClub, club);
    expect(comparison.nothing).toBe(false);
    expect(comparison.lines.map((line) => [line.stat, line.direction, line.value.params])).toEqual([
      ['patk', 'down', { value: '3' }],
      ['pdef', 'up', { value: '2' }],
      ['atk_speed_pct', 'down', { value: '10 %' }],
    ]);
    expect(compareItems(club, club).lines).toEqual([]);
  });

  it('shows every bonus as a gain when nothing is equipped', () => {
    const comparison = compareItems(club, null);
    expect(comparison.nothing).toBe(true);
    expect(comparison.lines).toEqual([
      {
        stat: 'patk',
        labelKey: 'ui.inventory.stat.patk',
        direction: 'up',
        value: { i18nKey: 'ui.inventory.compare_up', params: { value: '8' } },
      },
    ]);
  });
});

describe('requirements and actions', () => {
  it('checks level and class against the own character', () => {
    expect(requirementsOf(club, context)).toEqual([
      { i18nKey: 'ui.inventory.req_level', params: { level: 2 }, met: false },
      { i18nKey: 'ui.inventory.req_class', params: { classes: 'name(class.warden)' }, met: true },
    ]);
    expect(
      requirementsOf(club, { ...context, classId: 'class.rune_mage', level: 5 }).map((r) => r.met),
    ).toEqual([true, false]);
    expect(requirementsOf(club, { ...context, level: null })[0]?.met).toBe(false);
    expect(requirementsOf(cap, context)).toEqual([]);
  });

  it('offers equip/unequip/use and always destroy', () => {
    expect(actionsOf(club, false)).toEqual(['equip', 'destroy']);
    expect(actionsOf(club, true)).toEqual(['unequip', 'destroy']);
    expect(actionsOf(draught, false)).toEqual(['use', 'destroy']);
    expect(primaryAction(club, false)).toBe('equip');
    expect(primaryAction(club, true)).toBe('unequip');
    expect(primaryAction(draught, false)).toBe('use');
    expect(primaryAction({ ...draught, use: null }, false)).toBeNull();
  });
});

describe('tooltipOf', () => {
  it('builds the whole view of a bag item with a comparison', () => {
    const view = tooltipOf({ item: heavyClub, qty: 1, equipped: false, current: club }, context);
    expect(view).toMatchObject({
      itemId: 'item.heavy_club',
      nameKey: 'item.test_club.name',
      color: '#62c556',
      rarityKey: 'ui.inventory.rarity.uncommon',
      typeKey: 'ui.inventory.type.weapon',
      slotKey: 'ui.inventory.slot.right_hand',
      qty: null,
      equipped: false,
      use: null,
      usable: false,
      actions: ['equip', 'destroy'],
    });
    expect(view.comparison?.lines).toHaveLength(3);
  });

  it('has no comparison for equipped items and consumables, and shows the stack and effect', () => {
    expect(
      tooltipOf({ item: club, qty: 1, equipped: true, current: null }, context).comparison,
    ).toBeNull();
    const potion = tooltipOf({ item: draught, qty: 4, equipped: false, current: null }, context);
    expect(potion.comparison).toBeNull();
    expect(potion.slotKey).toBeNull();
    expect(potion.qty).toEqual({ i18nKey: 'ui.inventory.qty', params: { qty: 4 } });
    expect(potion.use).toEqual({ i18nKey: 'ui.inventory.use_hp', params: { amount: 60 } });
    expect(potion.usable).toBe(true);
  });
});

describe('sets of clothes (R2.4)', () => {
  const WARDEN = 'class.warden';
  const MAGE = 'class.rune_mage';
  const sets = GearSetsSchema.parse([
    {
      id: 'set.test',
      name_key: 'set.test.name',
      pieces: {
        [WARDEN]: ['item.helm', 'item.legs', 'item.boots'],
        [MAGE]: ['item.cowl', 'item.legs', 'item.boots'],
      },
      bonus: [
        { worn: 2, stats: { max_hp: 20 } },
        { worn: 3, by_class: { [WARDEN]: { patk: 3 }, [MAGE]: { matk: 5, max_mp: 30 } } },
      ],
    },
  ]);
  const t = (key: string, params?: object) =>
    params ? `${key}(${Object.values(params).join('|')})` : key;
  const piece = (id: string, slot: ItemCatalogEntry['slot'], classes: string[] | null = null) => ({
    ...cap,
    ...{ id: `item.${id}`, slot, classes },
  });
  const helm = piece('helm', 'head', [WARDEN]);
  const states = (view: ReturnType<typeof gearSetOfItem>) =>
    view?.lines.map(({ worn, active }) => [worn, active]);

  it('says how many are worn and which lines count, to the class that looks', () => {
    const gear = { sets, worn: ['item.legs', 'item.boots', 'item.club'] };
    const mine = gearSetOfItem('item.legs', WARDEN, gear);
    expect(mine).toMatchObject({ nameKey: 'set.test.name', worn: 2, of: 3 });
    expect(states(mine)).toEqual([
      [2, true],
      [3, false],
    ]);
    expect(mine!.lines[1]!.stats.map(({ stat }) => stat)).toEqual(['patk']);
    const hers = gearSetOfItem('item.legs', MAGE, gear);
    expect(hers!.lines[1]!.stats.map(({ stat }) => stat)).toEqual(['matk', 'max_mp']);
    // A piece of the other class speaks of the lines of that class.
    expect(gearSetOfItem('item.helm', MAGE, gear)!.lines[1]!.stats[0]!.stat).toBe('patk');
    expect(gearSetOfItem('item.club', WARDEN, gear)).toBeNull();
    expect(gearSetText(hers!, t)).toBe(
      [
        'ui.gear_set.worn(set.test.name|2|3)',
        'ui.gear_set.line_on(2|ui.inventory.stat.max_hp ui.inventory.stat_value(+20))',
        'ui.gear_set.line_off(3|ui.inventory.stat.matk ui.inventory.stat_value(+5), ui.inventory.stat.max_mp ui.inventory.stat_value(+30))',
      ].join('\n'),
    );
  });

  it('lists worn sets for the window, none without a piece', () => {
    expect(wornGearSets({ sets, worn: ['item.cowl'] })).toMatchObject([{ worn: 1, of: 3 }]);
    expect(wornGearSets({ sets, worn: ['item.club'] })).toEqual([]);
    expect(wornGearSets({ sets: [], worn: ['item.cowl'] })).toEqual([]);
  });

  it('tells what a swap starts and ends', () => {
    const worn = ['item.legs', 'item.boots'];
    expect(gearSetChanges(helm, null, { sets, worn })).toMatchObject([
      { direction: 'up', worn: 3, stats: [{ stat: 'patk' }] },
    ]);
    const lost = gearSetChanges(cap, helm, { sets, worn: [...worn, 'item.helm'] });
    expect(lost).toMatchObject([{ direction: 'down', worn: 3 }]);
    expect(gearSetChangeText(lost[0]!, t)).toBe(
      'ui.gear_set.loses(3|ui.inventory.stat.patk ui.inventory.stat_value(+3))',
    );
    const boots = piece('other_boots', 'feet');
    const both = gearSetChanges(boots, piece('boots', 'feet'), { sets, worn });
    expect(both.map(({ direction, worn: from }) => [direction, from])).toEqual([['down', 2]]);
    // The same piece again, and things without a place on the body, change nothing.
    expect(gearSetChanges(helm, helm, { sets, worn: [...worn, 'item.helm'] })).toEqual([]);
    expect(gearSetChanges(draught, null, { sets, worn })).toEqual([]);
  });

  it('is part of a tooltip; a piece nobody here may wear promises no bonus', () => {
    const gear = { sets, worn: ['item.legs', 'item.boots'] };
    const input = { item: helm, qty: 1, equipped: false, current: null };
    expect(tooltipOf(input, { ...context, level: 5, gear })).toMatchObject({
      set: { worn: 2 },
      setChanges: [{ direction: 'up' }],
    });
    expect(tooltipOf(input, { ...context, classId: MAGE, gear }).setChanges).toEqual([]);
    expect(tooltipOf({ ...input, equipped: true }, { ...context, gear }).setChanges).toEqual([]);
    expect(tooltipOf(input, context)).toMatchObject({ set: null, setChanges: [] });
  });
});
