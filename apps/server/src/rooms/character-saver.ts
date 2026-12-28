import type { CharacterRepository, SaveCharacterResult } from '../characters/types';
import type { QuestRowKey } from '../characters/quests';
import type { Logger } from '../logger';
import type { ServerMetrics } from '../metrics';
import { isAnswerMark, type ProgressMark } from './quest-xp-marks';

/** `ronnage_character_saves_total{trigger}` label values. */
export type SaveTrigger =
  | 'leave'
  | 'autosave'
  | 'shutdown'
  /** M6.1: a hand-in paid XP; started in `afterStep`, never inside a progression event. */
  | 'quest';
type SaveResultLabel = 'ok' | 'conflict' | 'error';
type SaveOutcome = SaveCharacterResult | { ok: false; reason: 'error'; error: unknown };

/**
 * Pauses before the further tries of a save that has no later one (`leave`, `shutdown`): a database that does not
 * answer for some seconds must not cost a leaving player the last minute (24 December: 46 characters). A `shutdown`
 * ends with them; a `leave` goes on with the last pause until the database answers, the character comes back or the
 * room ends. The promise of the save waits with it, so `RecentLeave` keeps the state of who left all that time and a
 * character that comes back never starts from the old row.
 */
export const SAVE_RETRY_DELAYS_MS: readonly number[] = [500, 1_500, 3_000];

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The part of a character the zone room persists (M3: HP/MP; M4: level, XP, SP). */
export interface CharacterSnapshot {
  readonly zoneId: string;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly hp: number;
  readonly mp: number;
  /** M4: level, XP inside the level and SP (`progressOf`, the record's as a fallback). */
  readonly level: number;
  readonly xp: number;
  readonly sp: number;
  /**
   * M6.1 (M6.1.md §7.3 rule 1): the completions whose XP is inside `level`/`xp`/`sp` and not yet marked
   * in the DB, read in the same synchronous call as those numbers. R3: the answer and its rank travel among them, because a rank
   * belongs to the `sp` it cost (`QuestXpMarks`).
   */
  readonly questXp?: readonly ProgressMark[];
}

interface SaveSlot {
  /** Last version read (onAuth) or written by this room; the next save expects it. */
  version: number;
  /**
   * A write that expected this version ended with an error: it may have reached the database all the same (a timeout, a connection that broke after the
   * commit), and then the row is one version ahead.
   */
  unanswered: boolean;
  /** Saves queued or running for the character. */
  pending: number;
  /** Tail of the per-character save queue: saves of one character never overlap. */
  chain: Promise<void>;
  /** The character left the room; drop the slot once its queue is empty. */
  released: boolean;
}

/**
 * Persists character state for one zone room through `CharacterRepository.saveState` with
 * optimistic locking (`expectedVersion`). Saves of one character are serialised, so the version
 * written by one save is the version expected by the next one (leave right after an autosave, a
 * rejoin while the leave save is still running). The last save of a character (leave, shutdown)
 * that failed with an error is tried again (`SAVE_RETRY_DELAYS_MS`, a leave for as long as it takes); a conflict is not, unless it is our own earlier write whose answer
 * was lost (`unanswered`). Never throws: conflicts and repository errors
 * are logged and counted in `characterSaves{trigger,result}`.
 */
export class CharacterSaver {
  private readonly slots = new Map<string, SaveSlot>();
  private readonly inFlight = new Set<Promise<void>>();
  private stopped = false;

  constructor(
    private readonly repository: CharacterRepository,
    private readonly metrics: ServerMetrics,
    private readonly log: Logger,
    private readonly retryDelaysMs: readonly number[] = SAVE_RETRY_DELAYS_MS,
  ) {}

  /**
   * A character (re)enters the room with the version loaded in onAuth. A version this room
   * already wrote wins when it is newer (the record may have been loaded before a save finished).
   */
  track(characterId: string, loadedVersion: number): void {
    const slot = this.slots.get(characterId);
    if (slot) {
      if (loadedVersion > slot.version) {
        slot.version = loadedVersion;
        slot.unanswered = false;
      }
      slot.released = false;
      return;
    }
    this.slots.set(characterId, {
      version: loadedVersion,
      unanswered: false,
      pending: 0,
      chain: Promise.resolve(),
      released: false,
    });
  }

  /** True while a save of the character is queued or running (autosave skips it). */
  isSaving(characterId: string): boolean {
    return (this.slots.get(characterId)?.pending ?? 0) > 0;
  }

  /**
   * Queues a save; resolves when it finished (successfully or not) with the character's record
   * version as this room knows it afterwards (the written version, or the expected one on failure).
   * M6.1: `onStored` runs once when the snapshot was committed, before the promise resolves (the
   * XP marks of the hand-ins it carried). `onTried` runs once, after the first tries (`SAVE_RETRY_DELAYS_MS`) whatever came of them: a
   * `leave` may go on much longer, and nobody else should wait for that.
   */
  save(
    characterId: string,
    snapshot: CharacterSnapshot,
    trigger: SaveTrigger,
    leftWorld: boolean,
    onStored?: () => void,
    onTried?: () => void,
  ): Promise<number> {
    let slot = this.slots.get(characterId);
    if (!slot) {
      // Not tracked (should not happen): save against version 0 so the conflict is visible.
      this.log.error({ characterId, trigger }, 'save of an untracked character');
      this.track(characterId, 0);
      slot = this.slots.get(characterId)!;
    }
    const current = slot;
    current.pending++;
    const run = async (): Promise<void> => {
      let outcome = await this.write(characterId, current, snapshot, leftWorld);
      const isLast = trigger === 'leave' || trigger === 'shutdown';
      for (const delayMs of isLast ? this.retryDelaysMs : []) {
        if (outcome.ok || outcome.reason !== 'error') break;
        this.log.warn({ characterId, trigger, delayMs }, 'character save failed, trying again');
        await pause(delayMs);
        outcome = await this.write(characterId, current, snapshot, leftWorld);
      }
      const settled = (): void => {
        this.metrics.characterSaves.inc({ trigger, result: resultLabel(outcome) });
        if (outcome.ok) {
          current.version = outcome.version;
          current.unanswered = false;
          onStored?.();
          return;
        }
        this.log.error(
          {
            characterId,
            trigger,
            expectedVersion: current.version,
            reason: outcome.reason,
            err: 'error' in outcome ? outcome.error : undefined,
          },
          'character save failed',
        );
      };
      try {
        settled();
      } finally {
        onTried?.();
      }
      const delayMs = this.retryDelaysMs.at(-1);
      if (trigger !== 'leave' || delayMs === undefined || !isUnanswered(outcome)) return;
      // Not when the character is (back) in the room, whose next autosave is newer, nor when a later save waits behind this one.
      const goesOn = (): boolean => !this.stopped && current.released && current.pending === 1;
      // Told once above; the tries that follow are quiet until one of them is answered.
      while (goesOn()) {
        await pause(delayMs);
        if (!goesOn()) return;
        outcome = await this.write(characterId, current, snapshot, leftWorld);
        if (!isUnanswered(outcome)) return settled();
      }
    };
    const promise: Promise<void> = current.chain.then(run).finally(() => {
      current.pending--;
      this.inFlight.delete(promise);
      if (current.pending === 0 && current.released && this.slots.get(characterId) === current) {
        this.slots.delete(characterId);
      }
    });
    current.chain = promise;
    this.inFlight.add(promise);
    return promise.then(() => current.version);
  }

  /** The character is no longer in the room: forget its slot once its queued saves finished. */
  release(characterId: string): void {
    const slot = this.slots.get(characterId);
    if (!slot) return;
    slot.released = true;
    if (slot.pending === 0) this.slots.delete(characterId);
  }

  /** The room ends: a leave the database still does not answer is given up, another room may load the character now. */
  stop(): void {
    this.stopped = true;
  }

  /** Waits for every queued save (room disposal). */
  async settle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight]);
  }

  /**
   * One try. Nobody but this room writes the state of a character that is in it, and of several writes that expect one version only one gets through and
   * adds one: a conflict after a write without an answer is that very write. Without a second look the character would never be saved again.
   */
  private async write(
    characterId: string,
    slot: SaveSlot,
    snapshot: CharacterSnapshot,
    leftWorld: boolean,
  ): Promise<SaveOutcome> {
    let outcome = await this.writeAt(characterId, slot.version, snapshot, leftWorld);
    if (!outcome.ok && outcome.reason === 'version_conflict' && slot.unanswered) {
      slot.version++;
      slot.unanswered = false;
      outcome = await this.writeAt(characterId, slot.version, snapshot, leftWorld);
    }
    if (!outcome.ok && outcome.reason === 'error') slot.unanswered = true;
    return outcome;
  }

  private async writeAt(
    characterId: string,
    expectedVersion: number,
    snapshot: CharacterSnapshot,
    leftWorld: boolean,
  ): Promise<SaveOutcome> {
    const { questXp: marks = [], ...numbers } = snapshot;
    const answered = marks.find(isAnswerMark);
    const questXp = marks.filter((mark): mark is QuestRowKey => !isAnswerMark(mark));
    try {
      return await this.repository.saveState({
        characterId,
        expectedVersion,
        ...numbers,
        ...(questXp.length > 0 ? { questXp } : {}),
        ...(answered ? { answered } : {}),
        leftWorld,
      });
    } catch (error) {
      return { ok: false, reason: 'error', error };
    }
  }
}

const isUnanswered = (outcome: SaveOutcome): boolean => !outcome.ok && outcome.reason === 'error';

function resultLabel(outcome: SaveOutcome): SaveResultLabel {
  if (outcome.ok) return 'ok';
  return outcome.reason === 'version_conflict' ? 'conflict' : 'error';
}
