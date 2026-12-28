/**
 * Progress of the running quests (docs/milestones/M6.1.md §6 "Objective sources"): counting, stages and
 * the credit for a kill. No random numbers; everything is written into `QuestLog` at once.
 */
import type { QuestObjective, Zone } from '@ronnage/content-schema';
import { objectiveState, type QuestProgress, type QuestTask } from '@ronnage/shared';
import type { EntityId, SimContext, SimEvents } from '../../core';
import { ownAnswerOf } from '../branches';
import { hasDiscoveredWaystone } from '../discovery';
import { npcSessionOf } from '../npc';
import { crewOf, withAHand } from '../party';
import { findPlayerEntity, Player } from '../presence';
import { InZone, Position } from '../spatial';
import { isAlive } from '../vitals';
import { openLogOf, writeProgress } from './log';
import { taskOf, zoneOf } from './state';

/** `objectiveState` of everything but `deliver`, which never needs the bag here. */
const NO_BAG = () => 0;
/** Shares are sums of floats: a tenth stays a tenth. */
const SHARE_EPSILON = 1e-9;

export interface RunningQuest {
  task: QuestTask;
  progress: QuestProgress;
  objectives: readonly QuestObjective[];
}

/** A running quest with its current stage, undefined when it does not run (or the log is closed). */
export function runningQuest(
  ctx: SimContext,
  entity: EntityId,
  questId: string,
): RunningQuest | undefined {
  const progress = openLogOf(ctx.world, entity)?.active.get(questId);
  const task = taskOf(ctx.content, questId);
  return progress && task
    ? { task, progress, objectives: task.stages[progress.stage] ?? [] }
    : undefined;
}

/** Ids of the running quests now (a copy: progress replaces the map). */
export function runningIds(ctx: SimContext, entity: EntityId): string[] {
  return [...(openLogOf(ctx.world, entity)?.active.keys() ?? [])];
}

const isOpen = (objective: QuestObjective, progress: QuestProgress): boolean =>
  objective.kind !== 'deliver' && !objectiveState(objective, progress, NO_BAG).done;

/** Counts one piece of an open objective of the current stage (and the used point). */
export function advance(
  ctx: SimContext,
  entity: EntityId,
  questId: string,
  objective: QuestObjective,
  point?: number,
): void {
  const running = runningQuest(ctx, entity, questId);
  if (!running) return;
  const { progress } = running;
  const { have, need } = objectiveState(objective, progress, NO_BAG);
  const next = Math.min(need, have + 1);
  writeProgress(ctx.world, entity, questId, {
    ...progress,
    counts: { ...progress.counts, [objective.id]: next },
    points:
      point === undefined
        ? progress.points
        : {
            ...progress.points,
            [objective.id]: [...(progress.points[objective.id] ?? []), point],
          },
  });
  ctx.bus.emit('quests.progressed', {
    entity,
    questId,
    objective: objective.id,
    have: next,
    need,
  });
}

/** Whether a position lies in an area (half-open like `areaAt`; every area, not the first match). */
export function isInArea(zone: Zone, areaId: string, x: number, z: number): boolean {
  const rect = zone.areas.find((area) => area.id === areaId)?.rect;
  return (
    rect !== undefined &&
    x >= rect.x &&
    x < rect.x + rect.width &&
    z >= rect.z &&
    z < rect.z + rect.depth
  );
}

/** Whether the world fulfils an objective right now: a known stone, a place, an open conversation. */
function holdsNow(ctx: SimContext, entity: EntityId, objective: QuestObjective): boolean {
  const { world, content } = ctx;
  switch (objective.kind) {
    case 'waystone':
      return hasDiscoveredWaystone(world, content, entity, objective.waystone);
    case 'talk': {
      const session = npcSessionOf(world, entity);
      return session?.npcId === objective.npc && session.silent !== true;
    }
    case 'visit': {
      const zone = zoneOf(ctx, entity);
      const position = world.get(entity, Position);
      return (
        zone !== undefined &&
        position !== undefined &&
        isAlive(world, entity) &&
        isInArea(zone, objective.area, position.x, position.z)
      );
    }
    case 'answer':
      return ownAnswerOf(world, entity) !== null; // R3
    default:
      return false;
  }
}

/**
 * Brings a running quest up to date: counts what the world already fulfils in the current stage and
 * opens the next stages while everything is done. `counted` = the caller has just counted something
 * itself, so a finished last stage is news (`quests.ready`, once; never for a stage with `deliver`).
 */
export function settle(ctx: SimContext, entity: EntityId, questId: string, counted = false): void {
  let news = counted;
  for (;;) {
    const before = runningQuest(ctx, entity, questId);
    if (!before) return;
    for (const objective of before.objectives) {
      if (!isOpen(objective, before.progress) || !holdsNow(ctx, entity, objective)) continue;
      advance(ctx, entity, questId, objective);
      news = true;
    }
    const running = runningQuest(ctx, entity, questId);
    if (!running) return;
    const { task, progress, objectives } = running;
    if (objectives.some((objective) => isOpen(objective, progress))) return;
    if (progress.stage >= task.stages.length - 1) {
      if (news && !objectives.some((objective) => objective.kind === 'deliver')) {
        ctx.bus.emit('quests.ready', { entity, questId });
      }
      return;
    }
    const stage = progress.stage + 1;
    writeProgress(ctx.world, entity, questId, { ...progress, stage });
    ctx.bus.emit('quests.stage_changed', { entity, questId, stage });
  }
}

/** `settle` for every running quest (after a restore, when a conversation opens). */
export function settleAll(ctx: SimContext, entity: EntityId): void {
  for (const questId of runningIds(ctx, entity)) settle(ctx, entity, questId);
}

/** `settle` for the quests that wait for a place or a stone (`quests.scan`). */
export function settlePlaces(ctx: SimContext, entity: EntityId): void {
  for (const questId of runningIds(ctx, entity)) {
    const running = runningQuest(ctx, entity, questId);
    const waits = running?.objectives.some(
      (objective) =>
        (objective.kind === 'visit' || objective.kind === 'waystone') &&
        isOpen(objective, running.progress),
    );
    if (waits) settle(ctx, entity, questId);
  }
}

/** One kill for every running quest and contract it fits (in the staff test mode as well). */
function countKill(ctx: SimContext, entity: EntityId, templateId: string): void {
  for (const questId of runningIds(ctx, entity)) {
    const running = runningQuest(ctx, entity, questId);
    if (!running) continue;
    let counted = false;
    for (const objective of running.objectives) {
      if (objective.kind !== 'kill' || !isOpen(objective, running.progress)) continue;
      if (!objective.mobs.some((mob) => mob === templateId)) continue;
      advance(ctx, entity, questId, objective);
      counted = true;
    }
    if (counted) settle(ctx, entity, questId, true);
  }
}

/**
 * R2.3, `events.rewards_planned`: everybody who earned a part in an event and is here. Whoever has left gets the reward later,
 * but not the progress, like a kill that falls behind his back.
 */
export function creditEvent(ctx: SimContext, event: SimEvents['events.rewards_planned']): void {
  const { eventId, step, outcome = 'success', rewards } = event;
  for (const { characterId } of rewards) {
    const entity = findPlayerEntity(ctx.world, characterId);
    if (entity === undefined) continue;
    for (const questId of runningIds(ctx, entity)) {
      const running = runningQuest(ctx, entity, questId);
      for (const objective of running?.objectives ?? []) {
        if (!running || objective.kind !== 'event' || !isOpen(objective, running.progress))
          continue;
        if (objective.event !== eventId) continue;
        if (objective.step !== undefined && objective.step !== step) continue;
        if (objective.outcome === 'success' && outcome !== 'success') continue;
        advance(ctx, entity, questId, objective);
        settle(ctx, entity, questId, true);
      }
    }
  }
}

/** R2.4: the running quests with an open objective for this encounter. */
function encounterGoals(ctx: SimContext, entity: EntityId, encounterId: string) {
  return runningIds(ctx, entity).flatMap((questId) => {
    const running = runningQuest(ctx, entity, questId);
    return (running?.objectives ?? []).flatMap((objective) =>
      running &&
      objective.kind === 'encounter' &&
      objective.encounter === encounterId &&
      isOpen(objective, running.progress)
        ? [{ questId, objective }]
        : [],
    );
  });
}

/**
 * R2.4: may the character call the creature of this encounter: does a quest or a contract wait for it now? R3: some are open for good
 * (`free_after`), as often as it likes, for nothing: once their quest is finished, and while it runs from the fight on. Whoever has beaten both
 * shadows decides now, so that is when it wants to try one again.
 */
export function waitsForEncounter(ctx: SimContext, entity: EntityId, encounterId: string): boolean {
  const free = ctx.content.encounters?.[encounterId]?.free_after;
  const log = openLogOf(ctx.world, entity);
  if (free !== undefined && log) {
    if (log.done.has(free)) return true;
    const stage = log.active.get(free)?.stage ?? -1;
    const past = taskOf(ctx.content, free)?.stages.slice(0, stage + 1) ?? [];
    if (past.some((all) => all.some((o) => o.kind === 'encounter' && o.encounter === encounterId)))
      return true;
  }
  return encounterGoals(ctx, entity, encounterId).length > 0;
}

/**
 * R3 (module `answers`): do the stones ask this character? Its quest has come to the objective `answer`, after both fights, or is finished. A log that
 * is not read yet asks nobody.
 */
export function isAsked(ctx: SimContext, entity: EntityId): boolean {
  const questId = ctx.content.branches?.question?.quest;
  if (questId === undefined) return false;
  if (openLogOf(ctx.world, entity)?.done.has(questId)) return true;
  return (runningQuest(ctx, entity, questId)?.objectives ?? []).some(
    ({ kind }) => kind === 'answer',
  );
}

/** R2.4: a fight of its own was won: everything that waited for it counts. */
export function creditEncounter(ctx: SimContext, entity: EntityId, encounterId: string): void {
  for (const { questId, objective } of encounterGoals(ctx, entity, encounterId)) {
    advance(ctx, entity, questId, objective);
    settle(ctx, entity, questId, true);
  }
}

/** D1 (docs/milestones/D1.md §4.5): the members with a hand of every crew that dealt enough together or gave the last blow. */
function withFriends(
  ctx: SimContext,
  { mob, shares }: SimEvents['loot.kill_shares'],
  killerId: string | undefined,
  minShare: number,
): string[] {
  const crews = new Map<readonly string[], { one: string; share: number; isLast: boolean }>();
  const ids = shares.map(({ characterId }) => characterId);
  for (const id of new Set(killerId === undefined ? ids : [...ids, killerId])) {
    const crew = crewOf(ctx, mob, id);
    if (!crew) continue;
    const known = crews.get(crew) ?? { one: id, share: 0, isLast: false };
    known.share += shares.find(({ characterId }) => characterId === id)?.share ?? 0;
    known.isLast ||= id === killerId;
    crews.set(crew, known);
  }
  return [...crews.values()]
    .filter(({ share, isLast }) => isLast || share >= minShare - SHARE_EPSILON)
    .flatMap(({ one }) => withAHand(ctx, mob, one))
    .flatMap((entity) => ctx.world.get(entity, Player)?.characterId ?? []);
}

/**
 * `loot.kill_shares`: everybody with at least `credit_min_share` of the damage, and the killer,
 * whose CURRENT entity is within `credit_radius_m` of the corpse, dead or alive; ascending by
 * character id. D1: when a bond as a whole has that much or the last blow, everybody of it with a hand in the kill, however small. Returns the credited entities (M4.18: `countHunts` goes on with them).
 */
export function creditKill(ctx: SimContext, kill: SimEvents['loot.kill_shares']): EntityId[] {
  const { world, content } = ctx;
  const rules = content.quests?.rules;
  const entities: EntityId[] = [];
  if (!rules) return entities;
  const credited = new Set(
    kill.shares
      .filter(({ share }) => share >= rules.credit_min_share - SHARE_EPSILON)
      .map(({ characterId }) => characterId),
  );
  const killer =
    kill.killer !== null && world.exists(kill.killer) ? world.get(kill.killer, Player) : undefined;
  if (killer) credited.add(killer.characterId);
  for (const id of withFriends(ctx, kill, killer?.characterId, rules.credit_min_share))
    credited.add(id);
  const zoneId = world.exists(kill.mob) ? world.get(kill.mob, InZone)?.zoneId : undefined;
  for (const characterId of [...credited].sort()) {
    const entity = findPlayerEntity(world, characterId);
    const position = entity === undefined ? undefined : world.get(entity, Position);
    if (entity === undefined || !position) continue;
    if (zoneId !== undefined && world.get(entity, InZone)?.zoneId !== zoneId) continue;
    if (Math.hypot(position.x - kill.x, position.z - kill.z) > rules.credit_radius_m) continue;
    countKill(ctx, entity, kill.templateId);
    entities.push(entity);
  }
  return entities;
}
