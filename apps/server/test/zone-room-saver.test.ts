import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import type { SaveCharacterResult } from '../src/characters/types';
import { createMetrics } from '../src/metrics';
import { CharacterSaver, type CharacterSnapshot } from '../src/rooms/character-saver';
import { counterValue, FakeCharacters } from './support-room';

const at = (x: number): CharacterSnapshot => ({
  zoneId: 'zone.a',
  x,
  z: 0,
  heading: 0,
  hp: 1,
  mp: 1,
  level: 3,
  xp: 40 + x,
  sp: 7,
});

function setup() {
  const characters = new FakeCharacters();
  const metrics = createMetrics();
  const saver = new CharacterSaver(characters, metrics, pino({ level: 'silent' }));
  return { characters, metrics, saver };
}

describe('CharacterSaver', () => {
  it('serialises saves of one character and chains the versions', async () => {
    const { characters, saver } = setup();
    const record = characters.add({ version: 5 });
    saver.track(record.id, record.version);

    const first = saver.save(record.id, at(1), 'autosave', false);
    const second = saver.save(record.id, at(2), 'leave', true);
    expect(saver.isSaving(record.id)).toBe(true);
    await Promise.all([first, second]);

    expect(characters.saves.map((s) => [s.x, s.expectedVersion, s.leftWorld])).toEqual([
      [1, 5, false],
      [2, 6, true],
    ]);
    expect(characters.records.get(record.id)).toMatchObject({ x: 2, version: 7 });
    // M4: level/XP/SP travel with every save.
    expect(characters.saves.map((s) => [s.level, s.xp, s.sp])).toEqual([
      [3, 41, 7],
      [3, 42, 7],
    ]);
    expect(characters.records.get(record.id)).toMatchObject({ level: 3, xp: 42, sp: 7 });
    expect(saver.isSaving(record.id)).toBe(false);
  });

  it('keeps a newer written version when a character re-enters with a stale record', async () => {
    const { characters, saver } = setup();
    const record = characters.add({ version: 1 });
    saver.track(record.id, 1);
    const leaving = saver.save(record.id, at(1), 'leave', true);
    saver.track(record.id, 1); // rejoin loaded before the leave save finished
    await leaving;
    await saver.save(record.id, at(2), 'autosave', false);
    expect(characters.saves.map((s) => s.expectedVersion)).toEqual([1, 2]);
  });

  it('goes on after a save that got through while its answer was lost, whichever save comes next', async () => {
    for (const next of ['autosave', 'leave'] as const) {
      const { characters, metrics, saver } = setup();
      const record = characters.add({ version: 5 });
      saver.track(record.id, record.version);
      const saveState = characters.saveState.bind(characters);
      characters.saveState = async (update) => {
        await saveState(update);
        throw new Error('Query read timeout');
      };
      await saver.save(record.id, at(1), 'autosave', false);
      characters.saveState = saveState;
      await expect(saver.save(record.id, at(2), next, false)).resolves.toBe(7);
      await expect(saver.save(record.id, at(3), 'autosave', false)).resolves.toBe(8);
      expect(characters.records.get(record.id)).toMatchObject({ x: 3, version: 8 });
      expect(await counterValue(metrics.characterSaves, { result: 'conflict' })).toBe(0);
    }
  });

  it('a version somebody else wrote stays a conflict, also after an answered error', async () => {
    const { characters, saver } = setup();
    const record = characters.add({ version: 5 });
    saver.track(record.id, record.version);
    characters.saveMode = 'throw';
    await saver.save(record.id, at(1), 'autosave', false);
    characters.saveMode = 'ok';
    // Two ahead: more than one lost write of this room can explain.
    characters.records.set(record.id, { ...record, version: 7 });
    await saver.save(record.id, at(2), 'autosave', false);
    await saver.save(record.id, at(3), 'autosave', false);
    expect(characters.saves.map(({ expectedVersion }) => expectedVersion)).toEqual([5, 5, 6, 6]);
    expect(characters.records.get(record.id)).toMatchObject({ x: record.x, version: 7 });
  });

  it('counts conflicts and repository errors without rejecting', async () => {
    const { characters, metrics, saver } = setup();
    const record = characters.add();
    saver.track(record.id, record.version);

    characters.saveMode = 'conflict';
    // A failed save resolves with the unchanged expected version.
    await expect(saver.save(record.id, at(1), 'leave', true)).resolves.toBe(record.version);
    characters.saveMode = 'throw';
    await expect(saver.save(record.id, at(1), 'autosave', false)).resolves.toBe(record.version);
    characters.saveMode = 'ok';
    await expect(saver.save(record.id, at(1), 'shutdown', true)).resolves.toBe(record.version + 1);

    const saves = metrics.characterSaves;
    expect(await counterValue(saves, { trigger: 'leave', result: 'conflict' })).toBe(1);
    expect(await counterValue(saves, { trigger: 'autosave', result: 'error' })).toBe(1);
    expect(await counterValue(saves, { trigger: 'shutdown', result: 'ok' })).toBe(1);
  });

  it('tries the last save of a leaving character again when the database does not answer', async () => {
    const { characters, metrics } = setup();
    const saver = new CharacterSaver(characters, metrics, pino({ level: 'silent' }), [1, 1, 1]);
    const record = characters.add({ version: 5 });
    saver.track(record.id, record.version);
    const store = characters.saveState.bind(characters);
    let down = 0;
    let calls = 0;
    characters.saveState = (update) => {
      calls++;
      return down-- > 0 ? Promise.reject(new Error('timeout exceeded')) : store(update);
    };
    // Three failures, then the database is back: the player keeps everything, counted as one good save.
    down = 3;
    expect(await saver.save(record.id, at(9), 'leave', true)).toBe(6);
    expect(calls).toBe(4);
    expect(characters.records.get(record.id)).toMatchObject({ x: 9, version: 6 });
    expect(await counterValue(metrics.characterSaves, { trigger: 'leave', result: 'ok' })).toBe(1);
    // An autosave waits for the next one instead, and a database that stays away ends as an error.
    down = 1;
    calls = 0;
    expect(await saver.save(record.id, at(10), 'autosave', false)).toBe(6);
    expect(calls).toBe(1);
    down = 99;
    calls = 0;
    expect(await saver.save(record.id, at(11), 'shutdown', true)).toBe(6);
    expect(calls).toBe(4);
    expect(await counterValue(metrics.characterSaves, { result: 'error' })).toBe(2);
  });

  describe('a leave the database does not answer for longer than all the tries', () => {
    const later = () => new Promise((resolve) => setTimeout(resolve, 40));
    const away = () => {
      const { characters, metrics } = setup();
      const saver = new CharacterSaver(characters, metrics, pino({ level: 'silent' }), [1, 1, 1]);
      const record = characters.add({ version: 5 });
      saver.track(record.id, record.version);
      characters.saveMode = 'throw';
      let isDone = false;
      const leaving = saver.save(record.id, at(9), 'leave', true).finally(() => (isDone = true));
      saver.release(record.id);
      return { characters, metrics, saver, record, leaving, isDone: () => isDone };
    };

    it('is stored once the database is back, and counted as failed before that', async () => {
      const { characters, metrics, record, leaving, isDone } = away();
      await later();
      expect(isDone()).toBe(false);
      expect(characters.saves.length).toBeGreaterThan(4);
      characters.saveMode = 'ok';
      expect(await leaving).toBe(6);
      expect(characters.records.get(record.id)).toMatchObject({ x: 9, version: 6 });
      const count = (result: string) =>
        counterValue(metrics.characterSaves, { trigger: 'leave', result });
      expect([await count('error'), await count('ok')]).toEqual([1, 1]);
    });

    it('gives way to the character that came back and to the end of the room', async () => {
      const back = away();
      await later();
      back.saver.track(back.record.id, 5);
      await back.leaving;
      back.characters.saveMode = 'ok';
      expect(await back.saver.save(back.record.id, at(12), 'autosave', false)).toBe(6);
      expect(back.characters.records.get(back.record.id)).toMatchObject({ x: 12, version: 6 });

      const end = away();
      await later();
      end.saver.stop();
      expect(await end.leaving).toBe(5);
      const tries = end.characters.saves.length;
      await later();
      expect(end.characters.saves).toHaveLength(tries);
    });

    it('ends when somebody else wrote the row', async () => {
      const { characters, record, leaving } = away();
      await later();
      characters.records.set(record.id, { ...record, version: 8 });
      characters.saveMode = 'ok';
      await leaving;
      expect(characters.records.get(record.id)).toMatchObject({ x: record.x, version: 8 });
    });
  });

  it('maps not_found to the error result', async () => {
    const { metrics, saver } = setup();
    saver.track('00000000-0000-4000-8000-000000000000', 1);
    await saver.save('00000000-0000-4000-8000-000000000000', at(1), 'leave', true);
    expect(await counterValue(metrics.characterSaves, { result: 'error' })).toBe(1);
  });

  it('settle() waits for every queued save', async () => {
    const { characters, saver } = setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const record = characters.add();
    const original = characters.saveState.bind(characters);
    characters.saveState = async (update): Promise<SaveCharacterResult> => {
      await gate;
      return original(update);
    };
    saver.track(record.id, record.version);
    void saver.save(record.id, at(9), 'shutdown', true);

    let settled = false;
    const settling = saver.settle().then(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    release();
    await settling;
    expect(characters.records.get(record.id)?.x).toBe(9);
  });

  it('forgets a released character once its saves finished', async () => {
    const { characters, saver } = setup();
    const record = characters.add({ version: 4 });
    saver.track(record.id, 4);
    const pending = saver.save(record.id, at(1), 'leave', true);
    saver.release(record.id);
    await pending;
    // A fresh slot starts from the version loaded on the next join.
    saver.track(record.id, 5);
    await saver.save(record.id, at(2), 'leave', true);
    expect(characters.saves.map((s) => s.expectedVersion)).toEqual([4, 5]);
  });
});
