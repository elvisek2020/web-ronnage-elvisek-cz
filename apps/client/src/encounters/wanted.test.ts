import type { QuestObjective } from '@ronnage/content-schema';
import type { QuestProgress } from '@ronnage/shared';
import { expect, it } from 'vitest';
import { isOver, isWanted, waitsForThings, type LogView } from './wanted';

const FIGHT: QuestObjective = { id: 'b', kind: 'encounter', encounter: 'encounter.flame' };
const VISIT: QuestObjective = { id: 'a', kind: 'visit', area: 'top' };
const log = (stage: number, counts: Record<string, number> = {}, done: string[] = []): LogView => ({
  who: () => ({
    active: new Map([['quest.last', { stage, counts } as QuestProgress]]),
    done: new Set(done),
  }),
  task: (id) => (id === 'quest.last' ? { stages: [[VISIT], [FIGHT]] } : null),
});

it('the fire calls only in the stage that asks for it, until it is won (R2.4)', () => {
  expect(isWanted(log(0), 'encounter.flame')).toBe(false);
  expect(isWanted(log(1), 'encounter.flame')).toBe(true);
  expect(isWanted(log(1), 'encounter.other')).toBe(false);
  expect(isWanted(log(1, { b: 1 }), 'encounter.flame')).toBe(false);
});

it('and never while the log is closed', () => {
  expect(isWanted(null, 'encounter.flame')).toBe(false);
  expect(isWanted({ ...log(1), who: () => null }, 'encounter.flame')).toBe(false);
});

it('he was let go once the objective is behind the character, for good', () => {
  expect(isOver(log(1), 'encounter.flame')).toBe(false);
  expect(isOver(log(1, { b: 1 }), 'encounter.flame')).toBe(true);
  expect(isOver(log(2), 'encounter.flame')).toBe(true);
  expect(isOver({ ...log(0), who: () => null }, 'encounter.flame')).toBe(false);
  const done = { active: new Map(), done: new Set(['quest.last']) };
  expect(isOver({ ...log(0), who: () => done }, 'encounter.flame')).toBe(true);
});

it('the fire waits for the things only in the stage behind the fight', () => {
  const LAY: QuestObjective = { id: 'c', kind: 'use', object: 'bowl', count: 1 };
  const at = (stage: number, counts: Record<string, number> = {}): LogView => ({
    ...log(stage, counts),
    task: () => ({ stages: [[LAY], [FIGHT], [LAY], [VISIT]] }),
  });
  expect([0, 1, 2, 3].map((stage) => waitsForThings(at(stage), 'encounter.flame'))).toEqual([
    false,
    false,
    true,
    false,
  ]);
  expect(waitsForThings(at(2), 'encounter.other')).toBe(false);
  expect(waitsForThings(at(2, { c: 1 }), 'encounter.flame')).toBe(false);
  expect(waitsForThings(null, 'encounter.flame')).toBe(false);
});
