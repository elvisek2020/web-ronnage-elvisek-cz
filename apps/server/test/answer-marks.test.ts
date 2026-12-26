/**
 * R3 (docs/milestones/R3.md §4.4): the answer goes into the same write as the skill points it cost, once, and comes back with them. `ZoneRoom` knows
 * nothing of it: `QuestXpMarks` carries it, `CharacterSaver` hands it to the repository.
 */
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { BRANCH_REJECT_REASONS } from '@ronnage/protocol';
import { ANSWERS_ERRORS, type Command } from '@ronnage/sim';
import type { CharacterStateUpdate, StoredAnswer } from '../src/characters/types';
import { ZoneAnswers } from '../src/features/answers/zone-answers';
import { createMetrics } from '../src/metrics';
import { CharacterSaver, type CharacterSnapshot } from '../src/rooms/character-saver';
import { QuestXpMarks } from '../src/rooms/quest-xp-marks';
import { createMemoryCharacterRepository } from '../src/persistence/memory';

const HERB = { questId: 'quest.herbs', period: '' };

async function saving() {
  const characters = createMemoryCharacterRepository();
  const created = await characters.create(
    {
      accountId: 'account-1',
      name: 'Alfa',
      nameKey: 'alfa',
      classId: 'class.warden',
      zoneId: 'zone.a',
      ...{ x: 1, z: 2, hp: 10, mp: 5 },
    },
    3,
  );
  if (!created.ok) throw new Error('not created');
  const { id, version } = created.character;
  const updates: CharacterStateUpdate[] = [];
  let failing = false;
  const saver = new CharacterSaver(
    {
      ...characters,
      saveState(update) {
        updates.push(update);
        return failing ? Promise.reject(new Error('down')) : characters.saveState(update);
      },
    },
    createMetrics(),
    pino({ level: 'silent' }),
    [],
  );
  saver.track(id, version);
  const marks = new QuestXpMarks();
  /** What `ZoneRoom.save` does with a snapshot. */
  const save = async (sp: number) => {
    const questXp = marks.unsaved();
    const snapshot: CharacterSnapshot = {
      ...{ zoneId: 'zone.a', x: 1, z: 2, heading: 0, hp: 10, mp: 5, level: 20, xp: 0, sp },
      ...(questXp.length > 0 ? { questXp } : {}),
    };
    await saver.save(id, snapshot, 'autosave', false, () => marks.confirm(questXp));
    return updates.at(-1)!;
  };
  const row = async () => {
    const { answer, answerRank, sp } = (await characters.findOwned('account-1', id))!;
    return { answer, answerRank, sp };
  };
  return { marks, save, row, fail: (on: boolean) => (failing = on) };
}

describe('the answer in the save of a character', () => {
  it('nobody who has not answered writes it', async () => {
    const { save, row } = await saving();
    const update = await save(100);
    expect(update).not.toHaveProperty('answered');
    expect(update).not.toHaveProperty('questXp');
    expect(await row()).toEqual({ answer: null, answerRank: 0, sp: 100 });
  });

  it('goes with the points, once, beside the completions', async () => {
    const { marks, save, row } = await saving();
    marks.add(HERB);
    marks.setAnswer({ answer: 'stay', rank: 2 });
    const update = await save(75);
    expect(update).toMatchObject({ sp: 75, answered: { answer: 'stay', rank: 2 } });
    expect(update.questXp).toEqual([HERB]);
    expect(await row()).toEqual({ answer: 'stay', answerRank: 2, sp: 75 });
    expect(await save(80)).not.toHaveProperty('answered');
    expect(await row()).toEqual({ answer: 'stay', answerRank: 2, sp: 80 });
    // Whoever comes back in a moment still finds it with its points.
    expect(marks.answer).toEqual({ answer: 'stay', rank: 2 });
  });

  it('a save that failed took neither, the next one takes both', async () => {
    const { marks, save, row, fail } = await saving();
    await save(100);
    marks.setAnswer({ answer: 'go', rank: 1 });
    fail(true);
    await save(100);
    expect(await row()).toEqual({ answer: null, answerRank: 0, sp: 100 });
    fail(false);
    marks.setAnswer({ answer: 'go', rank: 2 });
    await save(75);
    expect(await row()).toEqual({ answer: 'go', answerRank: 2, sp: 75 });
  });

  it('an answer given while a save runs waits for its own', () => {
    const marks = new QuestXpMarks();
    marks.setAnswer({ answer: 'stay', rank: 1 });
    const running = marks.unsaved();
    marks.setAnswer({ answer: 'stay', rank: 2 });
    marks.confirm(running);
    expect(marks.unsaved()).toEqual([{ answer: 'stay', rank: 2 }]);
    marks.confirm(marks.unsaved());
    expect(marks.unsaved()).toEqual([]);
  });
});

describe('who comes back', () => {
  const restored = (left: StoredAnswer | null, loaded: StoredAnswer | null) => {
    const commands: Command[] = [];
    const marks = new QuestXpMarks();
    if (left) marks.setAnswer(left);
    const room = { sim: { enqueue: (command: Command) => commands.push(command) } };
    const answers = new ZoneAnswers(room as never, {
      xpMarksOf: () => marks,
      saveProgress: () => undefined,
    });
    answers.stageJoin('alfa', loaded);
    answers.spawned('alfa', 7);
    return commands.map(({ payload }) => payload);
  };
  const [stay, go] = [
    { answer: 'stay', rank: 1 },
    { answer: 'go', rank: 1 },
  ] as const;

  it('has the answer of the row, or the newer one it left with a moment ago', () => {
    expect(restored(null, null)).toEqual([]);
    expect(restored(null, stay)).toEqual([{ entity: 7, ...stay }]);
    // The row was read before the last save: the points and the answer of `RecentLeave` belong together.
    expect(restored(go, stay)).toEqual([{ entity: 7, ...go }]);
    expect(restored(go, null)).toEqual([{ entity: 7, ...go }]);
  });
});

it('the simulation refuses in the order and with the names of the protocol, `db_error` comes from the server', () => {
  expect([...Object.keys(ANSWERS_ERRORS), 'db_error']).toEqual(Object.keys(BRANCH_REJECT_REASONS));
});
