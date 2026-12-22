import { describe, expect, it } from 'vitest';
import type { HotbarEntry } from '@ronnage/protocol';
import {
  applyHotbarSets,
  decodeDragPayload,
  dropMessages,
  encodeDragPayload,
  sameEntry,
} from './hotbar-drag';

const attack: HotbarEntry = { type: 'action', id: 'attack' };
const sit: HotbarEntry = { type: 'action', id: 'sit' };
const blow: HotbarEntry = { type: 'skill', id: 'skill.heavy_blow' };
const bar: (HotbarEntry | null)[] = [attack, sit, blow, null, null];

describe('hotbar drag payloads', () => {
  it('round-trips and validates payloads', () => {
    const entry = encodeDragPayload({ kind: 'entry', entry: blow });
    expect(decodeDragPayload(entry, 5)).toEqual({ kind: 'entry', entry: blow });
    expect(decodeDragPayload(encodeDragPayload({ kind: 'slot', from: 2 }), 5)).toEqual({
      kind: 'slot',
      from: 2,
    });
    expect(decodeDragPayload(JSON.stringify({ kind: 'slot', from: 5 }), 5)).toBeNull();
    expect(
      decodeDragPayload(JSON.stringify({ kind: 'entry', entry: { type: 'x' } }), 5),
    ).toBeNull();
    expect(decodeDragPayload('{not json', 5)).toBeNull();
    expect(decodeDragPayload('', 5)).toBeNull();
    expect(decodeDragPayload(null, 5)).toBeNull();
    expect(decodeDragPayload('x'.repeat(300), 5)).toBeNull();
  });
});

describe('dropMessages', () => {
  it('sets an entry dropped from the book (nothing when it is already there)', () => {
    expect(dropMessages(bar, 3, { kind: 'entry', entry: blow })).toEqual([
      { slot: 3, entry: blow },
    ]);
    expect(dropMessages(bar, 2, { kind: 'entry', entry: blow })).toEqual([]);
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
