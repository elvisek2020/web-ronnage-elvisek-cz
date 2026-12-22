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
  resolveHotbar,
} from '../src/rooms/hotbar';
import { TEST_BALANCE, TEST_CLASS } from './fixtures';

const WARDEN = 'class.test_warden';
const MAGE = 'class.test_mage';

/** Just what the hotbar helpers read: classes with skill lists, skill ids, the slot count. */
function content(slots = 5): Pick<ContentBundle, 'classes' | 'skills' | 'balance'> {
  const skill = { id: 'x' } as unknown as ContentBundle['skills'][string];
  return {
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

describe('defaultHotbar', () => {
  it('is attack, sit, then the first existing class skills (ADR 0032 §2)', () => {
    expect(defaultHotbar(WARDEN, content())).toEqual([
      ATTACK,
      SIT,
      skill('skill.strike'),
      skill('skill.guard'),
      skill('skill.shout'),
    ]);
    expect(hotbarSlotCount(content())).toBe(5);
  });

  it('pads with empty slots and follows hotbar_slots', () => {
    expect(defaultHotbar(MAGE, content())).toEqual([ATTACK, SIT, skill('skill.spark'), null, null]);
    expect(defaultHotbar(MAGE, content(2))).toEqual([ATTACK, SIT]);
    expect(defaultHotbar('class.unknown', content(4))).toEqual([ATTACK, SIT, null, null]);
    expect(defaultHotbar(WARDEN, content(8))).toHaveLength(8);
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

  it('keeps a bar of only cleared slots (not the default)', () => {
    const rows = hotbarRowsOf([null, null, null, null, null]);
    expect(resolveHotbar(rows, WARDEN, content())).toEqual([null, null, null, null, null]);
  });
});

describe('applyHotbarSet', () => {
  const bar = defaultHotbar(WARDEN, content());

  it('puts an action or a class skill into a slot and clears with null', () => {
    const set = applyHotbarSet(bar, { slot: 4, entry: ATTACK }, WARDEN, content());
    expect(set).toEqual({ ok: true, slots: [ATTACK, SIT, bar[2], bar[3], ATTACK] });
    const cleared = applyHotbarSet(bar, { slot: 0, entry: null }, WARDEN, content());
    expect(cleared.ok && cleared.slots[0]).toBeNull();
    // A not yet learned skill of the class is allowed (shown locked by the client).
    const mend = applyHotbarSet(bar, { slot: 2, entry: skill('skill.mend') }, WARDEN, content());
    expect(mend.ok && mend.slots[2]).toEqual(skill('skill.mend'));
    // The input bar is never modified.
    expect(bar).toEqual(defaultHotbar(WARDEN, content()));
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
