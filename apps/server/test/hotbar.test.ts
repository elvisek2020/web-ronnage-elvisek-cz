import type { ContentBundle } from '@ronnage/content-schema';
import { HOTBAR_REJECT_REASONS, SKILL_PROTOCOL_LIMITS } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { hotbarRowsOf } from '../src/characters/hotbars';
import { createMemoryHotbarRepository } from '../src/persistence/memory-hotbars';
import {
  applyHotbarSet,
  defaultHotbar,
  hotbarMessageOf,
  hotbarRejectedMessage,
  hotbarSlotCount,
  isClassSkill,
  isUsableItem,
  resolveHotbar,
} from '../src/rooms/hotbar';
import { TEST_BALANCE, TEST_CLASS } from './fixtures';

const WARDEN = 'class.test_warden';
const MAGE = 'class.test_mage';

/**
 * Just what the hotbar helpers read: classes with skill lists, skill ids, the slot count and
 * (M4.10) items with or without a `use` effect.
 */
function content(slots = 5): Pick<ContentBundle, 'classes' | 'skills' | 'balance' | 'items'> {
  const skill = { id: 'x' } as unknown as ContentBundle['skills'][string];
  const item = (use: boolean) =>
    ({
      id: 'x',
      ...(use ? { use: { kind: 'restore_hp', amount: 40 } } : {}),
    }) as unknown as ContentBundle['items'][string];
  return {
    items: {
      'item.test_draught': item(true),
      'item.test_tonic': item(true),
      'item.test_blade': item(false),
    },
    classes: {
      [WARDEN]: {
        ...TEST_CLASS,
        id: WARDEN,
        // `skill.gone` is listed but no longer exists in the content.
        skills: ['skill.strike', 'skill.gone', 'skill.guard', 'skill.shout', 'skill.mend'],
      },
      [MAGE]: { ...TEST_CLASS, id: MAGE, skills: ['skill.spark'] },
    },
    skills: {
      'skill.strike': skill,
      'skill.guard': skill,
      'skill.shout': skill,
      'skill.mend': skill,
      'skill.spark': skill,
    },
    balance: { ...TEST_BALANCE, skills: { ...TEST_BALANCE.skills, hotbar_slots: slots } },
  };
}

const ATTACK = { type: 'action', id: 'attack' } as const;
const SIT = { type: 'action', id: 'sit' } as const;
const skill = (id: string) => ({ type: 'skill' as const, id });
const item = (id: string) => ({ type: 'item' as const, id });

const HEALING = { type: 'draught', id: 'healing' } as const;
const MANA = { type: 'draught', id: 'mana' } as const;
/** A bar as it was stored before M4.18: the attack on slot 1. */
const OLD_BAR = [
  ATTACK,
  skill('skill.strike'),
  skill('skill.guard'),
  skill('skill.shout'),
  skill('skill.mend'),
];

describe('defaultHotbar (M4.18)', () => {
  it('is the existing class skills in book order, no attack and no sitting', () => {
    expect(defaultHotbar(WARDEN, content())).toEqual([...OLD_BAR.slice(1), null]);
    expect(hotbarSlotCount(content())).toBe(5);
  });

  it('pads with empty slots and follows hotbar_slots', () => {
    expect(defaultHotbar(MAGE, content())).toEqual([skill('skill.spark'), null, null, null, null]);
    expect(defaultHotbar(WARDEN, content(2))).toEqual(OLD_BAR.slice(1, 3));
    expect(defaultHotbar('class.unknown', content(4))).toEqual([null, null, null, null]);
    expect(defaultHotbar(WARDEN, content(8))).toHaveLength(8);
  });
});

describe('M4.9: ten slots (balance.skills.hotbar_slots 10, keys 1–9, 0)', () => {
  const ten = () => content(10);

  it('the default bar has the skills on 1–5, the best draughts on 7 and 8, the rest empty', () => {
    expect(hotbarSlotCount(ten())).toBe(10);
    expect(defaultHotbar(WARDEN, ten())).toEqual([
      ...OLD_BAR.slice(1),
      null,
      null,
      HEALING,
      MANA,
      null,
      null,
    ]);
  });

  it('accepts slot 9 and refuses slot 10', () => {
    const bar = defaultHotbar(WARDEN, ten());
    const set = applyHotbarSet(bar, { slot: 9, entry: skill('skill.mend') }, WARDEN, ten());
    expect(set.ok && set.slots).toHaveLength(10);
    expect(set.ok && set.slots[9]).toEqual(skill('skill.mend'));
    expect(applyHotbarSet(bar, { slot: 10, entry: ATTACK }, WARDEN, ten())).toEqual({
      ok: false,
      reason: 'slot_out_of_range',
    });
    expect(applyHotbarSet(bar, { slot: 11, entry: null }, WARDEN, ten())).toEqual({
      ok: false,
      reason: 'slot_out_of_range',
    });
  });

  it('a stored 5-slot bar (M7) resolves to 10 slots with slots 5–9 empty (not refilled)', () => {
    const stored = hotbarRowsOf([SIT, ATTACK, null, skill('skill.mend'), skill('skill.guard')]);
    expect(resolveHotbar(stored, WARDEN, ten())).toEqual([
      SIT,
      ATTACK,
      null,
      skill('skill.mend'),
      skill('skill.guard'),
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('round-trips a full 10-slot bar through rows', () => {
    const bar = defaultHotbar(WARDEN, ten());
    const rows = hotbarRowsOf(bar);
    expect(rows.map((row) => row.slot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(resolveHotbar(rows, WARDEN, ten())).toEqual(bar);
  });
});

describe('isClassSkill', () => {
  it('needs an existing skill of the class (the level is not checked)', () => {
    expect(isClassSkill(WARDEN, 'skill.mend', content())).toBe(true);
    expect(isClassSkill(WARDEN, 'skill.spark', content())).toBe(false);
    expect(isClassSkill(WARDEN, 'skill.gone', content())).toBe(false);
    expect(isClassSkill('class.unknown', 'skill.spark', content())).toBe(false);
    expect(isClassSkill('constructor', 'skill.spark', content())).toBe(false);
  });
});

describe('resolveHotbar', () => {
  it('gives the default bar when nothing is stored', () => {
    expect(resolveHotbar([], WARDEN, content())).toEqual(defaultHotbar(WARDEN, content()));
  });

  it('reads stored rows; empty/missing/unknown/foreign rows are empty slots', () => {
    const rows = [
      { slot: 0, type: 'skill' as const, ref: 'skill.mend' },
      { slot: 1, type: 'empty' as const, ref: '' },
      { slot: 2, type: 'action' as const, ref: 'sit' },
      { slot: 3, type: 'skill' as const, ref: 'skill.spark' }, // another class's skill
      // slot 4 missing
      { slot: 5, type: 'action' as const, ref: 'attack' }, // beyond the bar: ignored
    ];
    expect(resolveHotbar(rows, WARDEN, content())).toEqual([
      skill('skill.mend'),
      null,
      SIT,
      null,
      null,
    ]);
    expect(
      resolveHotbar(
        [
          { slot: 0, type: 'action', ref: 'dance' },
          { slot: 1, type: 'skill', ref: 'skill.gone' },
          { slot: -1, type: 'action', ref: 'attack' },
          { slot: 1.5, type: 'action', ref: 'attack' },
        ],
        WARDEN,
        content(),
      ),
    ).toEqual([null, null, null, null, null]);
  });

  it('M4.10: reads usable item rows; unknown or no longer usable items are empty slots', () => {
    const rows = [
      { slot: 0, type: 'item' as const, ref: 'item.test_draught' },
      { slot: 1, type: 'item' as const, ref: 'item.test_blade' }, // not usable (any more)
      { slot: 2, type: 'item' as const, ref: 'item.gone' }, // removed from the content
      { slot: 3, type: 'item' as const, ref: 'constructor' },
      { slot: 4, type: 'item' as const, ref: 'item.test_tonic' },
    ];
    expect(resolveHotbar(rows, WARDEN, content())).toEqual([
      item('item.test_draught'),
      null,
      null,
      null,
      item('item.test_tonic'),
    ]);
  });

  it('M4.10: works for any hotbar_slots (a 10-slot bar keeps an item in the last slot)', () => {
    const rows = [
      { slot: 9, type: 'item' as const, ref: 'item.test_draught' },
      { slot: 0, type: 'action' as const, ref: 'attack' },
    ];
    const bar = resolveHotbar(rows, WARDEN, content(10));
    expect(bar).toHaveLength(10);
    expect(bar[0]).toEqual(ATTACK);
    expect(bar[9]).toEqual(item('item.test_draught'));
    // The same rows on a 5-slot bar: the item beyond the bar is ignored.
    expect(resolveHotbar(rows, WARDEN, content(5))).toEqual([ATTACK, null, null, null, null]);
  });

  it('keeps a bar of only cleared slots (not the default)', () => {
    const rows = hotbarRowsOf([null, null, null, null, null]);
    expect(resolveHotbar(rows, WARDEN, content())).toEqual([null, null, null, null, null]);
  });
});

describe('applyHotbarSet', () => {
  const bar = OLD_BAR;

  it('M4.18: attack and sit cannot be put on the bar, one that lies there may move and go', () => {
    const now = defaultHotbar(WARDEN, content());
    for (const entry of [ATTACK, SIT]) {
      expect(applyHotbarSet(now, { slot: 4, entry }, WARDEN, content())).toEqual({
        ok: false,
        reason: 'basic_action',
      });
    }
    expect(applyHotbarSet(bar, { slot: 4, entry: SIT }, WARDEN, content()).ok).toBe(false);
    // A swap of two slots is two messages.
    const first = applyHotbarSet(bar, { slot: 1, entry: ATTACK }, WARDEN, content());
    const second =
      first.ok &&
      applyHotbarSet(first.slots, { slot: 0, entry: OLD_BAR[1] ?? null }, WARDEN, content());
    expect(second && second.ok && second.slots.slice(0, 2)).toEqual([OLD_BAR[1], ATTACK]);
    expect(HOTBAR_REJECT_REASONS.basic_action.i18nKey).toBe('error.hotbar_basic_action');
  });

  it('M4.18: the best draught is an entry of its own and survives the table', () => {
    const set = applyHotbarSet(bar, { slot: 4, entry: HEALING }, WARDEN, content());
    expect(set.ok && set.slots[4]).toEqual(HEALING);
    const rows = hotbarRowsOf([HEALING, MANA, ATTACK]);
    expect(rows.map(({ type, ref }) => `${type}:${ref}`)).toEqual([
      'action:draught_healing',
      'action:draught_mana',
      'action:attack',
    ]);
    expect(resolveHotbar(rows, WARDEN, content(3))).toEqual([HEALING, MANA, ATTACK]);
  });

  it('puts an action or a class skill into a slot and clears with null', () => {
    const set = applyHotbarSet(bar, { slot: 4, entry: ATTACK }, WARDEN, content());
    expect(set).toEqual({ ok: true, slots: [ATTACK, bar[1], bar[2], bar[3], ATTACK] });
    const cleared = applyHotbarSet(bar, { slot: 0, entry: null }, WARDEN, content());
    expect(cleared.ok && cleared.slots[0]).toBeNull();
    // A not yet learned skill of the class is allowed (shown locked by the client).
    const mend = applyHotbarSet(bar, { slot: 2, entry: skill('skill.mend') }, WARDEN, content());
    expect(mend.ok && mend.slots[2]).toEqual(skill('skill.mend'));
    // The input bar is never modified.
    expect(bar[0]).toEqual(ATTACK);
    expect(bar).toHaveLength(5);
  });

  it('refuses slots beyond the bar and skills outside the class', () => {
    expect(applyHotbarSet(bar, { slot: 5, entry: ATTACK }, WARDEN, content())).toEqual({
      ok: false,
      reason: 'slot_out_of_range',
    });
    expect(
      applyHotbarSet(bar, { slot: 2, entry: skill('skill.spark') }, WARDEN, content()),
    ).toEqual({ ok: false, reason: 'not_class_skill' });
    expect(
      applyHotbarSet(bar, { slot: 2, entry: skill('skill.unknown') }, WARDEN, content()),
    ).toEqual({ ok: false, reason: 'not_class_skill' });
  });
});

describe('M4.10 items on the bar (ADR 0036)', () => {
  const bar = OLD_BAR;

  it('isUsableItem needs an existing item with a use effect', () => {
    expect(isUsableItem('item.test_draught', content())).toBe(true);
    expect(isUsableItem('item.test_blade', content())).toBe(false);
    expect(isUsableItem('item.unknown', content())).toBe(false);
    expect(isUsableItem('constructor', content())).toBe(false);
  });

  it('puts a usable item into a slot (also twice, also into the last slot of a 10-slot bar)', () => {
    const set = applyHotbarSet(
      bar,
      { slot: 3, entry: item('item.test_draught') },
      WARDEN,
      content(),
    );
    expect(set).toEqual({
      ok: true,
      slots: [ATTACK, bar[1], bar[2], item('item.test_draught'), bar[4]],
    });
    const twice = set.ok
      ? applyHotbarSet(set.slots, { slot: 4, entry: item('item.test_draught') }, WARDEN, content())
      : set;
    expect(twice.ok && twice.slots.slice(3)).toEqual([
      item('item.test_draught'),
      item('item.test_draught'),
    ]);
    const wide = defaultHotbar(WARDEN, content(10));
    const last = applyHotbarSet(
      wide,
      { slot: 9, entry: item('item.test_tonic') },
      WARDEN,
      content(10),
    );
    expect(last.ok && last.slots[9]).toEqual(item('item.test_tonic'));
  });

  it('refuses an unknown item (invalid) and an item without use (not_usable)', () => {
    expect(
      applyHotbarSet(bar, { slot: 2, entry: item('item.unknown') }, WARDEN, content()),
    ).toEqual({ ok: false, reason: 'invalid' });
    expect(
      applyHotbarSet(bar, { slot: 2, entry: item('item.test_blade') }, WARDEN, content()),
    ).toEqual({ ok: false, reason: 'not_usable' });
    // The slot range is checked first.
    expect(
      applyHotbarSet(bar, { slot: 5, entry: item('item.test_blade') }, WARDEN, content()),
    ).toEqual({ ok: false, reason: 'slot_out_of_range' });
  });

  it('stores item rows with the item id as ref and resolves them back', () => {
    const rows = hotbarRowsOf([item('item.test_draught'), null]);
    expect(rows).toEqual([
      { slot: 0, type: 'item', ref: 'item.test_draught' },
      { slot: 1, type: 'empty', ref: '' },
    ]);
    expect(resolveHotbar(rows, WARDEN, content(2))).toEqual([item('item.test_draught'), null]);
  });
});

describe('hotbar messages and rows', () => {
  it('copies the slots into hotbar', () => {
    const slots = [ATTACK, null];
    const message = hotbarMessageOf(slots);
    expect(message).toEqual({ slots: [ATTACK, null] });
    expect(message.slots[0]).not.toBe(slots[0]);
  });

  it('builds hotbar_rejected with the reason key', () => {
    for (const reason of Object.keys(
      HOTBAR_REJECT_REASONS,
    ) as (keyof typeof HOTBAR_REJECT_REASONS)[]) {
      expect(hotbarRejectedMessage(3, reason)).toEqual({
        slot: 3,
        reason,
        i18nKey: HOTBAR_REJECT_REASONS[reason].i18nKey,
      });
    }
  });

  it('writes one row per slot, nulls as empty, and refuses impossible bars', () => {
    expect(hotbarRowsOf([ATTACK, null, skill('skill.guard')])).toEqual([
      { slot: 0, type: 'action', ref: 'attack' },
      { slot: 1, type: 'empty', ref: '' },
      { slot: 2, type: 'skill', ref: 'skill.guard' },
    ]);
    expect(() => hotbarRowsOf([])).toThrow();
    expect(() =>
      hotbarRowsOf(Array.from({ length: SKILL_PROTOCOL_LIMITS.maxHotbarSlots + 1 }, () => null)),
    ).toThrow();
  });
});

describe('memory hotbar repository', () => {
  it('round-trips whole bars, replaces them and can fail', async () => {
    const repo = createMemoryHotbarRepository();
    expect(await repo.load('c1')).toEqual([]);
    await repo.save('c1', [ATTACK, null]);
    expect(await repo.load('c1')).toEqual([
      { slot: 0, type: 'action', ref: 'attack' },
      { slot: 1, type: 'empty', ref: '' },
    ]);
    await repo.save('c1', [skill('skill.guard')]);
    expect(await repo.load('c1')).toEqual([{ slot: 0, type: 'skill', ref: 'skill.guard' }]);
    expect(await repo.load('c2')).toEqual([]);

    repo.failSaves = true;
    await expect(repo.save('c1', [SIT])).rejects.toThrow('database unavailable');
    expect(await repo.load('c1')).toEqual([{ slot: 0, type: 'skill', ref: 'skill.guard' }]);
    repo.failLoads = true;
    await expect(repo.load('c1')).rejects.toThrow('database unavailable');
    expect(repo.saves).toHaveLength(3);
    await expect(createMemoryHotbarRepository().save('c1', [])).rejects.toThrow();
  });
});
