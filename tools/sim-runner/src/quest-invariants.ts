/**
 * M6.1 invariants of the quests (docs/milestones/M6.1.md §6, ADR 0051), used by the scenario `quests`.
 * They keep state between ticks: one fresh set per run. They read only the public sim API and events.
 */
import { isContractId, type ContentBundle } from '@ronnage/content-schema';
import { objectiveState, questTaskOf, type QuestTask } from '@ronnage/shared';
import {
  Dead,
  isMoving,
  isSitting,
  PendingTurnIn,
  questKeyOf,
  QuestLog,
  QuestUse,
  steerStateOf,
} from '@ronnage/sim';
import type { Invariant } from './index';

/** A hand-in without a transaction ends at most this long after its deadline (ms). */
const TURN_IN_GRACE_MS = 1000;

const listed = (what: string, offenders: readonly string[]): string | null =>
  offenders.length === 0 ? null : `${what}: ${offenders.slice(0, 5).join('; ')}`;

/** `quest_log_valid`: known, not finished, a real stage, counts 0..need, at most `max_active`. */
function questLogValid(content: ContentBundle): Invariant {
  const tasks = new Map<string, QuestTask | null>();
  const taskOf = (id: string): QuestTask | null => {
    let task = tasks.get(id);
    if (task === undefined) {
      task = content.quests ? questTaskOf(content.quests, id) : null;
      tasks.set(id, task);
    }
    return task;
  };
  return {
    id: 'quest_log_valid',
    check({ world }) {
      const rules = content.quests?.rules;
      const offenders: string[] = [];
      for (const entity of world.query(QuestLog)) {
        const log = world.require(entity, QuestLog);
        if (rules && log.active.size > rules.max_active) {
          offenders.push(`#${entity} runs ${log.active.size} quests`);
        }
        for (const [id, progress] of log.active) {
          const task = taskOf(id);
          const finished = isContractId(id)
            ? log.doneToday.get(id) === progress.period
            : log.done.has(id);
          if (finished) offenders.push(`#${entity} runs ${id}, which is finished`);
          if (!task?.stages[progress.stage]) {
            offenders.push(`#${entity} ${id} in stage ${progress.stage}`);
            continue;
          }
          for (const objective of task.stages.flat()) {
            const count = progress.counts[objective.id] ?? 0;
            const { need } = objectiveState(objective, progress, () => 0);
            const wrong = objective.kind === 'deliver' ? count !== 0 : count > need;
            if (!Number.isSafeInteger(count) || count < 0 || wrong) {
              offenders.push(`#${entity} ${id}.${objective.id} ${count}/${need}`);
            }
          }
        }
      }
      return listed('quest log', offenders);
    },
  };
}

/** `quest_use_still`: nobody channels at an object while dead, seated, walking or steering. */
const questUseStill: Invariant = {
  id: 'quest_use_still',
  check({ world }) {
    const offenders: string[] = [];
    for (const entity of world.query(QuestUse)) {
      if (world.has(entity, Dead)) offenders.push(`#${entity} is dead`);
      if (isSitting(world, entity)) offenders.push(`#${entity} sits`);
      if (isMoving(world, entity)) offenders.push(`#${entity} walks`);
      if (steerStateOf(world, entity)?.active) offenders.push(`#${entity} steers`);
    }
    return listed('channel at an object', offenders);
  },
};

/** `quest_turn_in_bounded`: a hand-in never waits past its deadline without a transaction. */
const questTurnInBounded: Invariant = {
  id: 'quest_turn_in_bounded',
  check({ world, clock }) {
    const offenders: string[] = [];
    for (const entity of world.query(PendingTurnIn)) {
      const pending = world.require(entity, PendingTurnIn);
      if (pending.mutationId !== null) continue;
      const late = clock.nowMs - pending.deadlineMs;
      if (late > TURN_IN_GRACE_MS) offenders.push(`#${entity} ${pending.questId} ${late} ms late`);
    }
    return listed('hand-in', offenders);
  },
};

/**
 * `quest_paid_once`: the reward transaction and the XP of one completion happen at most once per
 * character, quest and period, whatever the character did in between.
 */
function questPaidOnce(): Invariant {
  const committed = new Set<string>();
  const granted = new Set<string>();
  return {
    id: 'quest_paid_once',
    check(_sim, report) {
      const offenders: string[] = [];
      const once = (seen: Set<string>, key: string, what: string): void => {
        if (seen.has(key)) offenders.push(`${what} of ${key} twice`);
        seen.add(key);
      };
      for (const { type, payload } of report.events) {
        if (type === 'inventory.committed' && payload.mutation.quest) {
          const { characterId, quest } = payload.mutation;
          once(committed, `${characterId} ${questKeyOf(quest.questId, quest.period)}`, 'reward');
        }
        if (type === 'quests.xp_granted') {
          once(
            granted,
            `${payload.characterId} ${questKeyOf(payload.questId, payload.period)}`,
            'XP',
          );
        }
      }
      return listed('completion', offenders);
    },
  };
}

/** Fresh instances. */
export function createQuestInvariants(content: ContentBundle): Invariant[] {
  return [questLogValid(content), questUseStill, questTurnInBounded, questPaidOnce()];
}
