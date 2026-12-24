import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from './errors';
import {
  HOTBAR_ITEM_ID_MAX_LENGTH,
  HOTBAR_ITEM_REJECT_REASONS,
  HotbarDraughtEntrySchema,
  HotbarItemEntrySchema,
  HotbarItemRefSchema,
} from './hotbar-items';
import { parseClientMessage } from './parse';
import { HOTBAR_REJECT_REASONS, HotbarEntrySchema, type HotbarMessage } from './skills';

/** M4.10 (docs/milestones/M4.10.md §3.2, ADR 0036): item entries on the action bar (protocol v10). */
describe('hotbar item entry', () => {
  it('accepts item template ids', () => {
    for (const id of ['item.small_draught', 'item.a', 'item.tonic_2']) {
      expect(HotbarItemRefSchema.safeParse(id).success).toBe(true);
      expect(HotbarEntrySchema.parse({ type: 'item', id })).toEqual({ type: 'item', id });
    }
    const longest = `item.${'a'.repeat(HOTBAR_ITEM_ID_MAX_LENGTH - 5)}`;
    expect(HotbarItemRefSchema.safeParse(longest).success).toBe(true);
  });

  it.each([
    ['currency id', 'currency.gold'],
    ['skill id', 'skill.spark'],
    ['instance uuid', '6f1c2a4e-3b5d-4c7e-9f10-2a3b4c5d6e7f'],
    ['upper case', 'item.Draught'],
    ['double underscore', 'item.a__b'],
    ['empty', ''],
    ['too long', `item.${'a'.repeat(HOTBAR_ITEM_ID_MAX_LENGTH)}`],
  ])('refuses %s', (_label, id) => {
    expect(HotbarItemRefSchema.safeParse(id).success).toBe(false);
    expect(HotbarEntrySchema.safeParse({ type: 'item', id }).success).toBe(false);
  });

  it('is strict and sits at the END of the entry union', () => {
    expect(HotbarItemEntrySchema.safeParse({ type: 'item', id: 'item.a', qty: 2 }).success).toBe(
      false,
    );
    expect(HotbarEntrySchema.options.at(-2)).toBe(HotbarItemEntrySchema);
    expect(HotbarEntrySchema.options.at(-1)).toBe(HotbarDraughtEntrySchema); // M4.18
    expect(HotbarEntrySchema.safeParse({ type: 'draught', id: 'mana' }).success).toBe(true);
    expect(HotbarEntrySchema.safeParse({ type: 'draught', id: 'bread' }).success).toBe(false);
    // The older variants are unchanged.
    expect(HotbarEntrySchema.parse({ type: 'action', id: 'sit' })).toEqual({
      type: 'action',
      id: 'sit',
    });
    expect(HotbarEntrySchema.safeParse({ type: 'skill', id: 'item.a' }).success).toBe(false);
  });

  it('travels in hotbar_set and hotbar', () => {
    expect(
      parseClientMessage('hotbar_set', {
        slot: 9,
        entry: { type: 'item', id: 'item.small_draught' },
      }),
    ).toEqual({
      ok: true,
      type: 'hotbar_set',
      data: { slot: 9, entry: { type: 'item', id: 'item.small_draught' } },
    });
    const bad = parseClientMessage('hotbar_set', { slot: 0, entry: { type: 'item', id: 'x' } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toEqual(ERROR_CODES.invalid_message);
    const bar: HotbarMessage = {
      slots: [{ type: 'action', id: 'attack' }, { type: 'item', id: 'item.small_draught' }, null],
    };
    expect(bar.slots[1]).toEqual({ type: 'item', id: 'item.small_draught' });
  });

  it('adds its reject reasons at the END of HOTBAR_REJECT_REASONS', () => {
    expect(HOTBAR_ITEM_REJECT_REASONS).toEqual({
      not_usable: { i18nKey: 'error.hotbar_not_usable' },
      basic_action: { i18nKey: 'error.hotbar_basic_action' }, // M4.18
    });
    expect(HOTBAR_REJECT_REASONS.not_usable).toEqual(HOTBAR_ITEM_REJECT_REASONS.not_usable);
    expect(Object.keys(HOTBAR_REJECT_REASONS).slice(-2)).toEqual(['not_usable', 'basic_action']);
    // An unknown item id is `invalid` (no new reason for it).
    expect(HOTBAR_REJECT_REASONS.invalid.i18nKey).toBe('error.invalid_message');
  });
});
