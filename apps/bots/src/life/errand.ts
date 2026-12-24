/**
 * M4.19: what a bot of the life does next for its quests: hand in, go on, or ask for a new one. The
 * conversation itself (accept, hand in) is the `QuestController` of the kit. Pure.
 */
import type { QuestHint } from '@ronnage/content-schema';
import { hintToward } from '@ronnage/content-schema';
import type { QuestEntry, QuestLogMessage } from '@ronnage/protocol';
import {
  acceptedTodayOf,
  isReady,
  npcMark,
  objectiveState,
  questTaskOf,
  type QuestWho,
} from '@ronnage/shared';
import type { Bag } from './gear';
import type { Ground, LifeWorld, Person } from './world';
import { distance } from './world';

export type QuestStep =
  /** Something waits at the person: a reward or a new quest. */
  | { kind: 'visit'; person: Person }
  | { kind: 'talk'; person: Person }
  /** Hunt there; `only` = these creatures count (null = any of the ground). */
  | { kind: 'hunt'; ground: Ground; only: ReadonlySet<string> | null; objective: string }
  | { kind: 'reach'; x: number; z: number }
  | { kind: 'use'; objectId: string; x: number; z: number };

/** With this many running quests a bot asks for no other. */
const ENOUGH_QUESTS = 3;

export interface QuestSelf {
  x: number;
  z: number;
  level: number;
  classId: string;
}

export const bagCount =
  (bag: Bag) =>
  (itemId: string): number => {
    let count = 0;
    for (const row of bag.values()) {
      if (row.itemId === itemId && row.slot.startsWith('bag:')) count += row.qty;
    }
    return count;
  };

/** The log after `quest_update` (an entry changed or went away). */
export function withEntry(
  log: QuestLogMessage,
  questId: string,
  entry: QuestEntry | null,
): QuestLogMessage {
  const known = log.active.some((active) => active.questId === questId);
  const active = known
    ? log.active.flatMap((old) => (old.questId === questId ? (entry ? [entry] : []) : [old]))
    : [...log.active, ...(entry ? [entry] : [])];
  return { ...log, active };
}

/** Items the running quests ask for: not for sale. */
export function wantedItems(log: QuestLogMessage | null, world: LifeWorld): ReadonlySet<string> {
  const wanted = new Set<string>();
  if (!world.quests) return wanted;
  for (const { questId } of log?.active ?? []) {
    for (const objective of questTaskOf(world.quests, questId)?.stages.flat() ?? []) {
      if (objective.kind === 'deliver') wanted.add(objective.item);
    }
  }
  return wanted;
}

function whoOf(log: QuestLogMessage, own: QuestSelf): QuestWho {
  const who = {
    level: own.level,
    classId: own.classId,
    done: new Set(log.done),
    active: new Map(
      log.active.map((entry) => [entry.questId, { ...entry, points: entry.points ?? {} }]),
    ),
    day: log.day,
    doneToday: new Set(log.doneToday),
    acceptedToday: 0,
  };
  return { ...who, acceptedToday: acceptedTodayOf(who) };
}

/**
 * All sensible steps, best first: rewards, running quests in the order of acceptance, then the nearest
 * person with something new. The caller takes the first one it may walk to.
 */
export function questSteps(
  world: LifeWorld,
  log: QuestLogMessage | null,
  bag: Bag,
  own: QuestSelf,
): QuestStep[] {
  const { quests } = world;
  if (!quests || !log?.available) return [];
  const who = whoOf(log, own);
  const count = bagCount(bag);
  const person = (npcId: string) => world.people.find((npc) => npc.npcId === npcId);
  const ready: QuestStep[] = [];
  const running: QuestStep[] = [];
  for (const entry of log.active) {
    const task = questTaskOf(quests, entry.questId);
    if (!task) continue;
    const progress = { ...entry, points: entry.points ?? {} };
    if (isReady(task, progress, count)) {
      const taker = person(task.turnIn);
      if (taker) ready.push({ kind: 'visit', person: taker });
      continue;
    }
    for (const objective of task.stages[entry.stage] ?? []) {
      if (objectiveState(objective, progress, count).done) continue;
      const all = quests.hints[entry.questId]?.[objective.id] ?? [];
      const used = new Set(entry.points?.[objective.id] ?? []);
      const open: QuestHint[] =
        objective.kind === 'use' ? all.filter((_, index) => !used.has(index)) : all;
      const hint = hintToward(
        open.filter((candidate) => candidate.zone === world.zoneId),
        own,
      );
      if (!hint) continue;
      switch (objective.kind) {
        case 'talk': {
          const npc = person(objective.npc);
          if (npc) running.push({ kind: 'talk', person: npc });
          break;
        }
        case 'kill':
        case 'deliver':
          running.push({
            kind: 'hunt',
            ground: groundOf(hint, world),
            only: objective.kind === 'kill' ? new Set(objective.mobs) : null,
            objective: `${entry.questId}:${objective.id}`,
          });
          break;
        case 'use':
          running.push({ kind: 'use', objectId: objective.object, x: hint.x, z: hint.z });
          break;
        default: {
          const { x, z } = middleOf(hint);
          running.push({ kind: 'reach', x, z });
        }
      }
    }
  }
  const offers =
    log.active.length >= ENOUGH_QUESTS
      ? []
      : world.people
          .filter(({ npcId }) => {
            const kind = npcMark(npcId, quests, who, count)?.kind;
            return kind === 'main' || kind === 'side' || kind === 'daily';
          })
          .sort((a, b) => distance(a, own) - distance(b, own))
          .map((npc): QuestStep => ({ kind: 'visit', person: npc }));
  return [...ready, ...running, ...offers];
}

const middleOf = (hint: QuestHint) =>
  hint.shape === 'rect'
    ? { x: hint.x + hint.width / 2, z: hint.z + hint.depth / 2 }
    : { x: hint.x, z: hint.z };

function groundOf(hint: QuestHint, world: LifeWorld): Ground {
  const at = middleOf(hint);
  const [halfW, halfD] =
    hint.shape === 'rect'
      ? [hint.width / 2, hint.depth / 2]
      : hint.shape === 'circle'
        ? [hint.radius, hint.radius]
        : [4, 4];
  return { ...at, halfW, halfD, level: null, danger: 0, region: world.regionAt(at) };
}
