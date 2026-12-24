import { describe, expect, it } from 'vitest';
import type { HotbarEntry } from '@ronnage/protocol';
import { applyHotbarSets, awayFrom, dropMessages, hotbarPayload, sameEntry } from './hotbar-drag';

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
      { slot: 3, entry: attack },
      { slot: 0, entry: mark },
    ]);
    // Without room it is replaced.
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
      { slot: 2, entry: attack },
      { slot: 0, entry: blow },
    ]);
  });

  it('swaps two slots (the source may become empty)', () => {
    expect(dropMessages(bar, 4, { kind: 'slot', from: 2 })).toEqual([
      { slot: 4, entry: blow },
      { slot: 2, entry: null },
    ]);
    // The server takes an action only while it lies on the bar (M4.18): it moves before it is overwritten.
    expect(dropMessages(bar, 0, { kind: 'slot', from: 2 })).toEqual([
      { slot: 2, entry: attack },
      { slot: 0, entry: blow },
    ]);
    expect(dropMessages(bar, 0, { kind: 'slot', from: 1 })).toEqual([
      { slot: 2, entry: attack },
      { slot: 0, entry: sit },
      { slot: 1, entry: attack },
      { slot: 2, entry: blow },
    ]);
    expect(dropMessages(bar, 2, { kind: 'slot', from: 2 })).toEqual([]);
    expect(dropMessages(bar, 3, { kind: 'slot', from: 4 })).toEqual([]);
    expect(dropMessages(bar, 9, { kind: 'entry', entry: blow })).toEqual([]);
  });

  it('never has the server refuse an action of an older bar (M4.18)', () => {
    // The rule of the server (`applyHotbarSet`): an action must lie on the bar when it is set.
    const accepted = (sets: { slot: number; entry: HotbarEntry | null }[]) =>
      sets.reduce<(HotbarEntry | null)[]>((now, set) => {
        if (set.entry?.type === 'action') {
          expect(now.some((entry) => sameEntry(entry, set.entry))).toBe(true);
        }
        return applyHotbarSets(now, [set]);
      }, bar);
    for (let from = 0; from < bar.length; from += 1) {
      for (let to = 0; to < bar.length; to += 1) {
        const end = accepted(dropMessages(bar, to, { kind: 'slot', from }));
        const wanted = [...bar];
        [wanted[from], wanted[to]] = [bar[to] ?? null, bar[from] ?? null];
        expect(end).toEqual(wanted);
      }
      accepted(dropMessages(bar, from, { kind: 'entry', entry: mark }));
    }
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
