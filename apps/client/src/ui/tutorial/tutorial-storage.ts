/**
 * Browser storage of the first-steps guide (docs/milestones/M4.6.md §7.9): one JSON record per
 * character under `ronnage.tutorial.v1.<characterId>`:
 *
 *   {"version": 1, "done": ["move", "run"], "dismissed": false, "restarted": true}
 *
 * `version` is the `tutorial.version` of the content (another version = no record, the guide
 * starts over). The key `ronnage.tutorial.v1.*` is the "restart for every character" marker the
 * settings button writes outside the world: a character without a record then gets the guide at
 * any level. Every access is guarded like ui/nav/nav-storage.ts: a failing storage (private mode,
 * quota, disabled) never reaches the player.
 */
import { safeGet, safeRemove, safeSet } from '../nav/nav-storage';
import type { TutorialProgress } from './tutorial-model';

/** localStorage or a test fake (same shape as `TutorialStorage` in index.ts). */
export type TutorialKeyValueStorage = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'
>;

/** Same value as `TUTORIAL_STORAGE_PREFIX` in index.ts (kept here to avoid an import cycle). */
export const TUTORIAL_PREFIX = 'ronnage.tutorial.v1';

/** Marker key: "show the guide again to every character" (`*` never occurs in a character id). */
export const TUTORIAL_RESTART_ALL_KEY = `${TUTORIAL_PREFIX}.*`;

/** Most step ids a stored record may carry (content allows 20 steps; the rest is junk). */
const MAX_STORED_STEPS = 64;
const STEP_ID = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

export function tutorialStorageKey(characterId: string): string {
  return `${TUTORIAL_PREFIX}.${characterId}`;
}

/**
 * Parses a stored record. Null when missing, broken, of another `version` or of the wrong shape;
 * unknown fields are ignored, `done` is filtered to unique snake_case ids.
 */
export function parseProgress(raw: string | null, version: number): TutorialProgress | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.version !== version) return null;
  if (!Array.isArray(record.done) || typeof record.dismissed !== 'boolean') return null;
  const done: string[] = [];
  for (const id of record.done.slice(0, MAX_STORED_STEPS)) {
    if (typeof id === 'string' && STEP_ID.test(id) && !done.includes(id)) done.push(id);
  }
  const progress: TutorialProgress = { version, done, dismissed: record.dismissed };
  if (record.restarted === true) progress.restarted = true;
  return progress;
}

/** The stored form of a record. */
export function serializeProgress(progress: TutorialProgress): string {
  const record: TutorialProgress = {
    version: progress.version,
    done: [...progress.done],
    dismissed: progress.dismissed,
  };
  if (progress.restarted === true) record.restarted = true;
  return JSON.stringify(record);
}

export function loadProgress(
  storage: TutorialKeyValueStorage | null,
  characterId: string,
  version: number,
): TutorialProgress | null {
  return parseProgress(safeGet(storage, tutorialStorageKey(characterId)), version);
}

/** False when the storage refused the write (the session keeps the record in memory). */
export function saveProgress(
  storage: TutorialKeyValueStorage | null,
  characterId: string,
  progress: TutorialProgress,
): boolean {
  return safeSet(storage, tutorialStorageKey(characterId), serializeProgress(progress));
}

export function forgetProgress(
  storage: TutorialKeyValueStorage | null,
  characterId: string,
): boolean {
  return safeRemove(storage, tutorialStorageKey(characterId));
}

/** Every key of the guide in the storage (records and the marker); [] when it cannot be listed. */
export function tutorialKeys(storage: TutorialKeyValueStorage | null): string[] {
  if (!storage) return [];
  const keys: string[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key !== null && key.startsWith(`${TUTORIAL_PREFIX}.`)) keys.push(key);
    }
  } catch {
    return keys;
  }
  return keys;
}

/** Removes every character's record, then sets the restart-all marker. */
export function restartAll(storage: TutorialKeyValueStorage | null): boolean {
  // Collect first: removing while iterating shifts the indexes of `key(i)`.
  for (const key of tutorialKeys(storage)) safeRemove(storage, key);
  return safeSet(storage, TUTORIAL_RESTART_ALL_KEY, '1');
}

export function restartAllPending(storage: TutorialKeyValueStorage | null): boolean {
  return safeGet(storage, TUTORIAL_RESTART_ALL_KEY) !== null;
}
