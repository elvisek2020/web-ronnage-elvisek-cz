import { describe, expect, it } from 'vitest';
import type { WorldContext } from '../../host/context';
import { seenFeature } from './feature';
import { seenKeys, usedSince, usesNow } from './model';

type Log = Parameters<typeof usesNow>[0];
const TASK = {
  stages: [
    [{ id: 'a', kind: 'visit', area: 'brodec' }],
    [{ id: 'b', kind: 'use', object: 'lantern', count: 3 }],
    [{ id: 'c', kind: 'talk', npc: 'npc.x' }],
  ],
};
const logOf = (
  stage: number,
  counts: Record<string, number>,
  points: Record<string, number[]> = {},
): Log =>
  ({
    who: () => ({ active: new Map([['quest.q', { stage, counts, points }]]) }),
    task: () => TASK,
  }) as unknown as Log;
const news = (from: Log, to: Log) => usedSince(usesNow(from)!, usesNow(to)!).flatMap(seenKeys);

describe('what one sees at an object of a quest', () => {
  it('is said once for each point, and for the last one that ends the stage', () => {
    expect(news(logOf(1, {}), logOf(1, { b: 1 }))).toEqual(['quest_seen.lantern.1']);
    expect(news(logOf(1, { b: 1 }), logOf(1, { b: 1 }))).toEqual([]);
    expect(news(logOf(1, { b: 2 }), logOf(2, { b: 3 }))).toEqual(['quest_seen.lantern.3']);
    // Some logs drop the counts of a stage that is over.
    expect(news(logOf(1, { b: 2 }), logOf(2, {}))).toEqual(['quest_seen.lantern.3']);
  });

  it('H1: the words of the very place come first, whatever the order', () => {
    const one = logOf(1, { b: 1 }, { b: [2] });
    expect(news(logOf(1, {}), one)).toEqual(['quest_seen.lantern.at_3', 'quest_seen.lantern.1']);
    expect(news(one, logOf(1, { b: 2 }, { b: [2, 0] }))).toEqual([
      'quest_seen.lantern.at_1',
      'quest_seen.lantern.2',
    ]);
  });

  it('a quest that was not there before has nothing to tell, a closed log neither', () => {
    expect(usedSince([], usesNow(logOf(1, { b: 2 }))!)).toEqual([]);
    expect(usesNow({ who: () => null, task: () => null })).toBeNull();
  });
});

it('tells whoever asks which object was used, also one without words, never what was so before', () => {
  const told: string[] = [];
  let log = logOf(1, { b: 1 });
  let change = () => {};
  const store = {
    who: () => log.who(),
    task: (id: string) => log.task(id),
    subscribe: (listener: () => void) => {
      change = listener;
      return () => {};
    },
  };
  const part = seenFeature.create({
    find: () => ({ store }),
    journal: () => {},
    notice: () => told.push('notice'),
    provide: (_: unknown, { used }: { used: (heard: (objectId: string) => void) => () => void }) =>
      used((objectId) => told.push(objectId)),
    t: (key: string) => key,
  } as unknown as WorldContext);
  part.selfReady!();
  change();
  expect(told).toEqual([]);
  log = logOf(1, { b: 2 });
  change();
  expect(told).toEqual(['lantern']);
});
