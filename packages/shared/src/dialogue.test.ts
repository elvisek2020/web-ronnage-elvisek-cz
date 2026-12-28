import { describe, expect, it } from 'vitest';
import type { DialogueOption } from '@ronnage/content-schema';
import { conditionHolds, startNodeOf, visibleOptions, type DialogueFacts } from './dialogue';

const FACTS: DialogueFacts = { level: 5, classId: 'class.warden', firstVisit: false };
const end = (id: string, when?: DialogueOption['when']): DialogueOption => ({
  id,
  kind: 'end',
  text_key: 'a.b',
  ...(when ? { when } : {}),
});

describe('dialogue conditions (M6)', () => {
  it('needs every given field', () => {
    expect(conditionHolds(undefined, FACTS)).toBe(true);
    expect(conditionHolds({ first_visit: true }, FACTS)).toBe(false);
    expect(conditionHolds({ first_visit: true }, { ...FACTS, firstVisit: true })).toBe(true);
    expect(conditionHolds({ level_min: 5, level_max: 5 }, FACTS)).toBe(true);
    expect(conditionHolds({ level_min: 6 }, FACTS)).toBe(false);
    expect(conditionHolds({ level_max: 4 }, FACTS)).toBe(false);
    expect(conditionHolds({ class: 'class.warden', level_min: 6 }, FACTS)).toBe(false);
    expect(conditionHolds({ class: 'class.rune_mage' }, FACTS)).toBe(false);
  });

  it('asks the quest facts of M6.1 and never holds without them', () => {
    const done = { quest_done: 'quest.first' } as const;
    const active = { quest_active: 'quest.second' } as const;
    expect(conditionHolds(done, FACTS)).toBe(false);
    expect(conditionHolds(active, FACTS)).toBe(false);
    const facts: DialogueFacts = {
      ...FACTS,
      questsDone: new Set(['quest.first']),
      questsActive: new Map([['quest.second', {}]]),
    };
    expect(conditionHolds(done, facts)).toBe(true);
    expect(conditionHolds({ ...done, ...active }, facts)).toBe(true);
    expect(conditionHolds({ quest_done: 'quest.second' }, facts)).toBe(false);
    expect(conditionHolds({ quest_open: 'quest.second' }, facts)).toBe(true);
    expect(conditionHolds({ quest_open: 'quest.first' }, facts)).toBe(false);
    // While the log is not known nothing is said about it.
    expect(conditionHolds({ quest_open: 'quest.first' }, { ...facts, questsDone: undefined })).toBe(
      false,
    );
    expect(conditionHolds({ ...done, level_min: 6 }, facts)).toBe(false);
  });

  it('asks where a walker is and never holds for somebody who stands (M6.5)', () => {
    const inn = { at_stop: 'lipovec' } as const;
    expect(conditionHolds(inn, FACTS)).toBe(false);
    expect(conditionHolds(inn, { ...FACTS, atStop: 'lipovec' })).toBe(true);
    expect(conditionHolds(inn, { ...FACTS, atStop: 'road' })).toBe(false);
    expect(conditionHolds({ at_stop: 'road' }, { ...FACTS, atStop: 'road' })).toBe(true);
  });

  it('opens with the first start entry that holds', () => {
    const start = [{ when: { first_visit: true as const }, node: 'first' }, { node: 'again' }];
    expect(startNodeOf({ start }, { ...FACTS, firstVisit: true })).toBe('first');
    expect(startNodeOf({ start }, FACTS)).toBe('again');
    expect(startNodeOf({ start: start.slice(0, 1) }, FACTS)).toBeNull();
  });

  it('hides options in content order', () => {
    const node = { options: [end('a'), end('b', { level_min: 9 }), end('c')] };
    expect(visibleOptions(node, FACTS).map((option) => option.id)).toEqual(['a', 'c']);
  });
});
