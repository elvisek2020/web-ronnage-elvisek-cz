import { describe, expect, it } from 'vitest';
import { MemoryStorage } from './test-fixtures';
import {
  forgetProgress,
  loadProgress,
  parseProgress,
  restartAll,
  restartAllPending,
  saveProgress,
  serializeProgress,
  TUTORIAL_RESTART_ALL_KEY,
  tutorialKeys,
  tutorialStorageKey,
  type TutorialKeyValueStorage,
} from './tutorial-storage';
import { TUTORIAL_STORAGE_PREFIX } from './index';

const failing: TutorialKeyValueStorage = {
  get length(): number {
    throw new Error('denied');
  },
  key: () => {
    throw new Error('denied');
  },
  getItem: () => {
    throw new Error('denied');
  },
  setItem: () => {
    throw new Error('quota');
  },
  removeItem: () => {
    throw new Error('denied');
  },
};

describe('tutorial storage', () => {
  it('keys are per character under ronnage.tutorial.v1', () => {
    expect(TUTORIAL_STORAGE_PREFIX).toBe('ronnage.tutorial.v1');
    expect(tutorialStorageKey('c-1')).toBe('ronnage.tutorial.v1.c-1');
    expect(TUTORIAL_RESTART_ALL_KEY).toBe('ronnage.tutorial.v1.*');
  });

  it('round-trips a record', () => {
    const raw = serializeProgress({
      version: 2,
      done: ['move'],
      dismissed: false,
      restarted: true,
    });
    expect(raw).toBe('{"version":2,"done":["move"],"dismissed":false,"restarted":true}');
    expect(parseProgress(raw, 2)).toEqual({
      version: 2,
      done: ['move'],
      dismissed: false,
      restarted: true,
    });
    expect(serializeProgress({ version: 1, done: [], dismissed: true })).toBe(
      '{"version":1,"done":[],"dismissed":true}',
    );
  });

  it('drops records of another version, broken JSON and wrong shapes', () => {
    const ok = '{"version":1,"done":[],"dismissed":false}';
    expect(parseProgress(ok, 1)).not.toBeNull();
    expect(parseProgress(ok, 2)).toBeNull();
    for (const raw of [
      null,
      '',
      '{',
      'null',
      '[]',
      '"x"',
      '{"version":"1","done":[],"dismissed":false}',
      '{"version":1,"done":"move","dismissed":false}',
      '{"version":1,"done":[]}',
    ]) {
      expect(parseProgress(raw, 1)).toBeNull();
    }
  });

  it('filters junk step ids', () => {
    const raw = JSON.stringify({
      version: 1,
      done: ['move', 'move', 7, 'Bad Id', null, 'run'],
      dismissed: false,
      restarted: 'yes',
      extra: 1,
    });
    expect(parseProgress(raw, 1)).toEqual({ version: 1, done: ['move', 'run'], dismissed: false });
  });

  it('save / load / forget through a working storage', () => {
    const storage = new MemoryStorage();
    expect(saveProgress(storage, 'c1', { version: 1, done: ['move'], dismissed: false })).toBe(
      true,
    );
    expect(loadProgress(storage, 'c1', 1)?.done).toEqual(['move']);
    expect(loadProgress(storage, 'c2', 1)).toBeNull();
    expect(forgetProgress(storage, 'c1')).toBe(true);
    expect(loadProgress(storage, 'c1', 1)).toBeNull();
  });

  it('restartAll removes every record (and only those) and sets the marker', () => {
    const storage = new MemoryStorage();
    storage.setItem('ronnage.settings.v1', '{}');
    storage.setItem('ronnage.mapfog.v1.c1.zone.greenhollow', '{}');
    saveProgress(storage, 'c1', { version: 1, done: [], dismissed: true });
    saveProgress(storage, 'c2', { version: 1, done: ['move'], dismissed: false });
    expect(tutorialKeys(storage).sort()).toEqual([
      'ronnage.tutorial.v1.c1',
      'ronnage.tutorial.v1.c2',
    ]);
    expect(restartAllPending(storage)).toBe(false);
    expect(restartAll(storage)).toBe(true);
    expect([...storage.map.keys()].sort()).toEqual([
      'ronnage.mapfog.v1.c1.zone.greenhollow',
      'ronnage.settings.v1',
      TUTORIAL_RESTART_ALL_KEY,
    ]);
    expect(restartAllPending(storage)).toBe(true);
  });

  it('never throws on a failing or missing storage', () => {
    for (const storage of [failing, null]) {
      expect(loadProgress(storage, 'c1', 1)).toBeNull();
      expect(saveProgress(storage, 'c1', { version: 1, done: [], dismissed: false })).toBe(false);
      expect(forgetProgress(storage, 'c1')).toBe(false);
      expect(tutorialKeys(storage)).toEqual([]);
      expect(restartAll(storage)).toBe(false);
      expect(restartAllPending(storage)).toBe(false);
    }
  });
});
