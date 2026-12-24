/**
 * M6.1 (docs/milestones/M6.1.md §8): shape checks of the quest owner messages. Like
 * `npc-messages.ts`: a malformed message never crashes the client, lists are capped by
 * `QUEST_LIMITS`, the texts of refusals always come from the protocol table, an unknown reason falls
 * back to a known one (`failed`, `cancelled`).
 */
import {
  QUEST_CHANGES,
  QUEST_LIMITS,
  QUEST_REJECT_REASONS,
  QUEST_USE_END_REASONS,
  type QuestAction,
  type QuestChange,
  type QuestCompletedMessage,
  type QuestEntry,
  type QuestLogMessage,
  type QuestRejectReason,
  type QuestRejectedMessage,
  type QuestUpdateMessage,
  type QuestUseEndReason,
  type QuestUseStateMessage,
  type RareSightingMessage,
} from '@ronnage/protocol';

/** Objectives of one quest and points of one object on the wire (ids `a` to `h`, eight points). */
const MAX_OBJECTIVES = 32;
const MAX_POINTS = 8;
const MAX_REWARD_ITEMS = 16;
const ACTIONS: readonly QuestAction[] = ['accept', 'turn_in', 'abandon', 'use'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= QUEST_LIMITS.maxIdLength;
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const count = (value: unknown): number => (isCount(value) ? value : 0);
/** Contract day, '' = none or not readable. */
const day = (value: unknown): string => (typeof value === 'string' && DAY.test(value) ? value : '');

const idsOf = (value: unknown, max: number): string[] =>
  Array.isArray(value) ? [...new Set(value.slice(-max).filter(isId))] : [];

/** Record of objective id → value; entries that do not parse are left out. */
function perObjective<T>(value: unknown, parse: (raw: unknown) => T | null): Record<string, T> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, MAX_OBJECTIVES)
      .flatMap(([id, raw]) => {
        const parsed = parse(raw);
        return parsed === null || !isId(id) ? [] : [[id, parsed] as const];
      }),
  );
}

export function toQuestEntry(value: unknown): QuestEntry | null {
  if (!isRecord(value) || !isId(value.questId) || !isCount(value.stage)) return null;
  const points = perObjective(value.points, (raw) =>
    Array.isArray(raw) ? raw.slice(0, MAX_POINTS).filter(isCount) : null,
  );
  const hunt = perObjective(value.hunt, (raw) => (isCount(raw) ? raw : null)); // M4.18
  return {
    questId: value.questId,
    period: day(value.period),
    stage: value.stage,
    counts: perObjective(value.counts, (raw) => (isCount(raw) ? raw : null)),
    ...(Object.keys(points).length > 0 ? { points } : {}),
    ...(Object.keys(hunt).length > 0 ? { hunt } : {}),
    ...(value.coming === true ? { coming: true as const } : {}),
  };
}

export function toQuestLog(value: unknown): QuestLogMessage | null {
  if (!isRecord(value) || typeof value.available !== 'boolean') return null;
  const active = Array.isArray(value.active)
    ? value.active.slice(0, QUEST_LIMITS.maxActive).flatMap((raw) => toQuestEntry(raw) ?? [])
    : [];
  return {
    available: value.available,
    day: day(value.day),
    resetInS: count(value.resetInS),
    acceptedToday: count(value.acceptedToday),
    active,
    done: idsOf(value.done, QUEST_LIMITS.maxDone),
    doneToday: idsOf(value.doneToday, QUEST_LIMITS.maxDoneToday),
  };
}

export function toQuestUpdate(value: unknown): QuestUpdateMessage | null {
  if (!isRecord(value) || !isId(value.questId)) return null;
  const { questId, change } = value;
  if (!(QUEST_CHANGES as readonly unknown[]).includes(change)) return null;
  const entry = change === 'abandoned' ? null : toQuestEntry(value.entry);
  if (change !== 'abandoned' && entry?.questId !== questId) return null;
  return { change: change as QuestChange, questId, entry };
}

export function toQuestCompleted(value: unknown): QuestCompletedMessage | null {
  if (!isRecord(value) || !isId(value.questId)) return null;
  const items = Array.isArray(value.items) ? value.items.slice(0, MAX_REWARD_ITEMS) : [];
  return {
    questId: value.questId,
    period: day(value.period),
    xp: count(value.xp),
    sp: count(value.sp),
    currency: count(value.currency),
    items: items.flatMap((raw: unknown) =>
      isRecord(raw) && isId(raw.itemId) && count(raw.qty) > 0
        ? [{ itemId: raw.itemId, qty: count(raw.qty) }]
        : [],
    ),
    next: isId(value.next) ? value.next : null,
  };
}

/** Reasons whose text needs a number; without it the plain refusal is said. */
const NEEDS: Partial<Record<QuestRejectReason, 'level' | 'slots'>> = {
  level_too_low: 'level',
  bag_full: 'slots',
};

export function toQuestRejected(value: unknown): QuestRejectedMessage | null {
  if (!isRecord(value)) return null;
  const { action, questId, reason } = value;
  if (!(ACTIONS as readonly unknown[]).includes(action)) return null;
  const known: QuestRejectReason =
    typeof reason === 'string' && Object.hasOwn(QUEST_REJECT_REASONS, reason)
      ? (reason as QuestRejectReason)
      : 'failed';
  const params = isRecord(value.params) ? value.params : {};
  const need = NEEDS[known];
  const number = need === undefined ? 0 : count(params[need]);
  const textOf = need !== undefined && number === 0 ? 'failed' : known;
  return {
    action: action as QuestAction,
    ...(isId(questId) ? { questId } : {}),
    reason: known,
    i18nKey: QUEST_REJECT_REASONS[textOf].i18nKey,
    ...(need !== undefined && number > 0 ? { params: { [need]: number } } : {}),
  };
}

export function toQuestUseState(value: unknown): QuestUseStateMessage | null {
  if (!isRecord(value)) return null;
  const { objectId, reason } = value;
  if (objectId !== null && !isId(objectId)) return null;
  if (objectId !== null) {
    return { objectId, castMs: count(value.castMs), remainingMs: count(value.remainingMs) };
  }
  const known = (QUEST_USE_END_REASONS as readonly unknown[]).includes(reason);
  return {
    objectId: null,
    castMs: 0,
    remainingMs: 0,
    reason: known ? (reason as QuestUseEndReason) : 'cancelled',
  };
}

/** M4.18: `rare_sighting`. */
export function toRareSighting(value: unknown): RareSightingMessage | null {
  if (!isRecord(value) || !isCount(value.entity)) return null;
  const { mobId, at } = value;
  if (typeof mobId !== 'string' || !/^mob\.[a-z0-9_]{1,60}$/.test(mobId)) return null;
  if (at === null) return { mobId, entity: value.entity, at };
  if (!isRecord(at) || !Number.isFinite(at.x) || !Number.isFinite(at.z)) return null;
  return { mobId, entity: value.entity, at: { x: at.x as number, z: at.z as number } };
}
