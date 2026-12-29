import { describe, expect, it } from 'vitest';
import { parseThumb, ThumbStore, thumbKey } from './thumb-store';

const ROW = ['skill.a', null, 'skill.b'];
const memory = (record: string | null = null) => {
  const held = { record };
  return Object.assign(held, {
    getItem: () => held.record,
    setItem: (_: string, value: string) => void (held.record = value),
  });
};

describe('the choice under the thumb', () => {
  it('has a row for every first button of an answer, and is there after a reload', () => {
    const storage = memory();
    const store = new ThumbStore(storage, thumbKey('one'));
    expect(store.of(null)).toBeNull();
    store.put(null, ROW);
    store.put('skill.c', ['skill.c', null, null]);
    const again = new ThumbStore(storage, thumbKey('one'));
    expect(again.of(null)).toEqual(ROW);
    expect(again.of('skill.c')).toEqual(['skill.c', null, null]);
    expect(again.of('toString')).toBeNull();
    expect(JSON.parse(storage.record ?? '')).toEqual({
      v: 1,
      by: { '': ROW, 'skill.c': ['skill.c', null, null] },
    });
  });

  it('broken and foreign records count as nothing, a broken row is left out', () => {
    for (const raw of [null, '', '7', 'null', '{"v":2,"by":{}}', '{"v":1}', '{"v":1,"by":null}'])
      expect(parseThumb(raw)).toBeNull();
    const by = {
      '': ROW,
      short: ['skill.a'],
      odd: ['skill.a', 7, null],
      long: ['x'.repeat(99), null, null],
    };
    expect(parseThumb(JSON.stringify({ v: 1, by }))).toEqual({ '': ROW });
    expect(new ThumbStore(memory('{'), 'k').of(null)).toBeNull();
  });

  it('works without a storage and with a full one', () => {
    const full = {
      getItem: (): string | null => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    for (const storage of [null, full]) {
      const store = new ThumbStore(storage, 'k');
      store.put(null, ROW);
      expect(store.of(null)).toEqual(ROW);
    }
  });
});
