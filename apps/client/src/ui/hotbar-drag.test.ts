import { describe, expect, it } from 'vitest';
import type { HotbarEntry } from '@ronnage/protocol';
import {
  applyHotbarSets,
  attackLeft,
  awayFrom,
  dropMessages,
  hotbarPayload,
  sameEntry,
} from './hotbar-drag';

const attack: HotbarEntry = { type: 'action', id: 'attack' };
const sit: HotbarEntry = { type: 'action', id: 'sit' };
const blow: HotbarEntry = { type: 'skill', id: 'skill.heavy_blow' };
const mark: HotbarEntry = { type: 'skill', id: 'skill.stone_mark' };
const bar: (HotbarEntry | null)[] = [attack, sit, blow, null, null];

describe('what a drag means for the bar', () => {
  it('a slot swaps, a thing with an entry sets it, a sword is nothing', () => {
    expect(hotbarPayload({ entry: blow, fromSlot: 0 })).toEqual({ kind: 'slot', from: 0 });
    expect(hotbarPayload({ entry: blow })).toEqual({ kind: 'entry', entry: blow });
    expect(hotbarPayload({ entry: null, fromBag: 'bag:3' })).toBeNull();
  });

  it('letting go near the bar or in a gap changes nothing, well outside removes', () => {
    const rect = { left: 100, top: 500, right: 500, bottom: 550 };
    expect(awayFrom(rect, { x: 300, y: 520 })).toBe(false);
    expect(awayFrom(rect, { x: 300, y: 480 })).toBe(false);
    expect(awayFrom(rect, { x: 300, y: 475 })).toBe(true);
    expect(awayFrom(rect, { x: 520, y: 565 })).toBe(true);
    expect(awayFrom(rect, { x: 515, y: 560 })).toBe(false);
  });
});

describe('dropMessages', () => {
  it('sets an entry dropped from the book (nothing when it is already there)', () => {
    expect(dropMessages(bar, 3, { kind: 'entry', entry: mark })).toEqual([
      { slot: 3, entry: mark },
    ]);
    expect(dropMessages(bar, 2, { kind: 'entry', entry: blow })).toEqual([]);
  });

  it('an entry onto a full slot: what was there goes to the first empty one', () => {
    expect(dropMessages(bar, 0, { kind: 'entry', entry: mark })).toEqual([
      { slot: 0, entry: mark },
      { slot: 3, entry: attack },
    ]);
    // Without room it is replaced (the app says so when it was the attack).
    expect(dropMessages([attack, sit, blow], 0, { kind: 'entry', entry: mark })).toEqual([
      { slot: 0, entry: mark },
    ]);
  });

  it('an entry that is on the bar already moves instead of being there twice', () => {
    expect(dropMessages(bar, 3, { kind: 'entry', entry: blow })).toEqual([
      { slot: 3, entry: blow },
      { slot: 2, entry: null },
    ]);
    expect(dropMessages(bar, 0, { kind: 'entry', entry: blow })).toEqual([
      { slot: 0, entry: blow },
      { slot: 2, entry: attack },
    ]);
  });

  it('knows when the last attack left the bar', () => {
    expect(attackLeft([attack, blow], [null, blow])).toBe(true);
    expect(attackLeft([attack, attack], [null, attack])).toBe(false);
    expect(attackLeft([null, blow], [blow, blow])).toBe(false);
  });

  it('swaps two slots (the source may become empty)', () => {
    expect(dropMessages(bar, 4, { kind: 'slot', from: 2 })).toEqual([
      { slot: 4, entry: blow },
      { slot: 2, entry: null },
    ]);
    expect(dropMessages(bar, 0, { kind: 'slot', from: 1 })).toEqual([
      { slot: 0, entry: sit },
      { slot: 1, entry: attack },
    ]);
    expect(dropMessages(bar, 2, { kind: 'slot', from: 2 })).toEqual([]);
    expect(dropMessages(bar, 3, { kind: 'slot', from: 4 })).toEqual([]);
    expect(dropMessages(bar, 9, { kind: 'entry', entry: blow })).toEqual([]);
  });

  it('applies sets optimistically to a copy', () => {
    const next = applyHotbarSets(bar, [
      { slot: 4, entry: blow },
      { slot: 2, entry: null },
      { slot: 9, entry: sit },
    ]);
    expect(next).toEqual([attack, sit, null, null, blow]);
    expect(bar[2]).toEqual(blow);
  });

  it('compares entries by type and id', () => {
    expect(sameEntry(blow, { type: 'skill', id: 'skill.heavy_blow' })).toBe(true);
    expect(sameEntry(blow, null)).toBe(false);
    expect(sameEntry(null, null)).toBe(true);
  });
});
