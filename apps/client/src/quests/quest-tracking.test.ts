import { PROTOCOL_LIMITS } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { fitsLimit } from '../account-settings/sections';
import {
  MAX_TRACKED,
  parseTracking,
  QuestTracking,
  trackedOrder,
  trackingKey,
} from './quest-tracking';

const memory = (value: string | null = null) => {
  const store = { value };
  return {
    store,
    getItem: () => store.value,
    setItem: (_key: string, next: string) => (store.value = next),
  };
};

describe('tracked quests in the browser (M6.1)', () => {
  it('reads only what it wrote', () => {
    for (const broken of [null, '', '{', '[]', '{"v":2,"tracked":[]}', '{"v":1,"tracked":7}']) {
      expect(parseTracking(broken)).toBeNull();
    }
    expect(
      parseTracking('{"v":1,"tracked":["a",1,"a","b","c","d","e","f","g","h"],"folded":1}'),
    ).toEqual({
      tracked: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
      folded: false,
      picked: null,
    });
    expect(parseTracking('{"v":1,"tracked":["a"],"picked":"b"}')).toMatchObject({ picked: null });
  });

  it('starts a new browser with the running quests, an emptied list stays empty', () => {
    const storage = memory();
    const tracking = new QuestTracking(storage, trackingKey('x'));
    const running = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    tracking.sync(running);
    expect(tracking.tracked).toEqual(running.slice(0, MAX_TRACKED));
    for (const id of running) tracking.remove(id);
    const later = new QuestTracking(storage, trackingKey('x'));
    later.sync(['a', 'b']);
    expect(later.tracked).toEqual([]);
  });

  it('a full tracker fits into its section of the account, also with the longest ids', () => {
    const storage = memory();
    const tracking = new QuestTracking(storage, 'k');
    const ids = Array.from({ length: MAX_TRACKED }, (_, index) =>
      `quest.${index}`.padEnd(PROTOCOL_LIMITS.maxContentRefLength, 'x'),
    );
    for (const id of ids) expect(tracking.add(id)).toBe(true);
    expect(tracking.add('quest.more')).toBe(false);
    tracking.pick(ids[0] ?? null);
    const record = storage.store.value ?? '';
    expect(parseTracking(record)).toEqual({ tracked: ids, folded: false, picked: ids[0] });
    expect(fitsLimit('tracking', new TextEncoder().encode(record).length)).toBe(true);
  });

  it('shows the picked one, what is ready, the story and the rest', () => {
    const order = (picked: string | null) =>
      trackedOrder(
        ['side', 'story', 'ready', 'more'],
        picked,
        (id) => id === 'ready',
        (id) => id === 'story',
      );
    expect(order(null)).toEqual(['ready', 'story', 'side', 'more']);
    expect(order('more')).toEqual(['more', 'ready', 'story', 'side']);
  });

  it('forgets the pick with its quest', () => {
    const tracking = new QuestTracking(null, 'k');
    tracking.add('a');
    tracking.pick('gone');
    expect(tracking.picked).toBeNull();
    tracking.pick('a');
    tracking.remove('a');
    expect(tracking.picked).toBeNull();
  });

  it('works without a storage and with one that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('off');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    for (const storage of [null, broken]) {
      const tracking = new QuestTracking(storage, 'k');
      expect(tracking.add('a')).toBe(true);
      tracking.setFolded(true);
      expect(tracking).toMatchObject({ tracked: ['a'], folded: true });
    }
  });
});
