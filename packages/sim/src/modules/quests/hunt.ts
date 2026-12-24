/**
 * M4.18 rare hunts (docs/milestones/M4.18.md §4): every credited kill of an ordinary mob on the ground of the wanted rare
 * mob brings it nearer; after `after` kills of ONE hunter it comes for sure. The count belongs to the hunter and is
 * stored with the quest. It stays full until the called mob is dead, so neither a restart nor a stranger's blow costs the
 * hunt; the hunter with credit for it starts again from nothing, the caller without credit from half. No random numbers.
 */
import { rareGroundsOf, rareHuntOf, type RareHunt } from '@ronnage/content-schema';
import { objectiveState } from '@ronnage/shared';
import type { EntityId, SimContext, SimEvents } from '../../core';
import { findPlayerEntity, Player } from '../presence';
import { InZone } from '../spatial';
import { callRare, isRareComing, livingMobOf, spawnIndexOf } from '../spawn';
import { openLogOf, writeProgress } from './log';
import { runningIds, runningQuest } from './progress';
import { questsStateOf, taskOf, zoneOf } from './state';

type Kill = Pick<SimEvents['loot.kill_shares'], 'mob' | 'templateId'>;

/** Rare mobs a player hunts now: template ids of the open hunts of its running quests, or of one (closed log = none). */
export function openHuntsOf(
  { world, content }: Pick<SimContext, 'world' | 'content'>,
  entity: EntityId,
  only?: string,
): string[] {
  const active = world.exists(entity) ? openLogOf(world, entity)?.active : undefined;
  const wanted = new Set<string>();
  for (const [questId, progress] of active ?? []) {
    if (only !== undefined && questId !== only) continue;
    for (const objective of taskOf(content, questId)?.stages[progress.stage] ?? []) {
      if (objective.kind !== 'kill' || objectiveState(objective, progress, () => 0).done) continue;
      const hunt = rareHuntOf(objective, content.zones);
      if (hunt) wanted.add(hunt.mobId);
    }
  }
  return [...wanted];
}

interface OpenHunt extends RareHunt {
  questId: string;
  objectiveId: string;
  kills: number;
}

/** The open hunts of a character with their counts. */
function countsOf(ctx: SimContext, entity: EntityId): OpenHunt[] {
  return runningIds(ctx, entity).flatMap((questId) => {
    const { progress, objectives = [] } = runningQuest(ctx, entity, questId) ?? {};
    if (!progress) return [];
    return objectives.flatMap((objective) => {
      const hunt = rareHuntOf(objective, ctx.content.zones);
      if (!hunt || objectiveState(objective, progress, () => 0).done) return [];
      const kills = Math.min(hunt.after, progress.hunt?.[objective.id] ?? 0);
      return [{ ...hunt, questId, objectiveId: objective.id, kills }];
    });
  });
}

function writeCount(
  ctx: SimContext,
  entity: EntityId,
  { questId, objectiveId, mobId }: OpenHunt,
  kills: number,
  called = false,
): void {
  const { progress } = runningQuest(ctx, entity, questId)!;
  const hunt = { ...progress.hunt, [objectiveId]: kills };
  writeProgress(ctx.world, entity, questId, { ...progress, hunt });
  ctx.bus.emit('quests.hunt_counted', { entity, questId, mobId, called });
}

const callKey = (zoneId: string, mobId: string): string => `${zoneId}|${mobId}`;
const debtKey = (characterId: string, mobId: string): string => `${characterId}|${mobId}`;
/** The called mob died without the caller: half of the way is gone, or a friend could take one after another. */
const halved = ({ after }: RareHunt): number => Math.floor(after / 2);

/** Counts one credited kill for the hunts of a character (called after the ordinary objectives). */
function countHunts(ctx: SimContext, entity: EntityId, kill: Kill, zoneId: string): void {
  const { world } = ctx;
  const hunts = countsOf(ctx, entity);
  const zone = hunts.length > 0 ? zoneOf(ctx, entity) : undefined;
  const spawn = zone ? spawnIndexOf(world, kill.mob) : null;
  if (!zone || spawn === null) return;
  const state = questsStateOf(world);
  const { characterId } = world.require(entity, Player);
  for (const hunt of hunts) {
    const ground = rareGroundsOf(zone).get(hunt.mobId)?.spawns;
    if (kill.templateId === hunt.mobId || !ground?.includes(spawn)) continue;
    // It is here or on its way: every hunter is told where (`rare_sighting`), nothing counts meanwhile.
    if (isRareComing(world, zoneId, hunt.mobId)) continue;
    if (livingMobOf(world, zoneId, hunt.mobId) !== null) continue;
    // The caller was away when somebody else took the last one.
    const owes = state.huntDebts.delete(debtKey(characterId, hunt.mobId));
    const kills = Math.min(
      hunt.after,
      (owes ? Math.min(hunt.kills, halved(hunt)) : hunt.kills) + 1,
    );
    const called = kills >= hunt.after && callRare(ctx, kill.mob, hunt.mobId, ground);
    if (called) state.huntCallers.set(callKey(zoneId, hunt.mobId), characterId);
    writeCount(ctx, entity, hunt, kills, called);
  }
}

/** A rare mob died: whoever had credit starts again, the caller who had none keeps half. */
function endHunts(
  ctx: SimContext,
  { templateId }: Kill,
  credited: readonly EntityId[],
  zoneId: string,
): void {
  const { world } = ctx;
  const { huntCallers, huntDebts } = questsStateOf(world);
  const settle = (entity: EntityId, left: (hunt: OpenHunt) => number) => {
    for (const hunt of countsOf(ctx, entity)) {
      const kills = hunt.mobId === templateId ? Math.min(hunt.kills, left(hunt)) : hunt.kills;
      if (kills !== hunt.kills) writeCount(ctx, entity, hunt, kills);
    }
  };
  for (const entity of credited) settle(entity, () => 0);
  const caller = huntCallers.get(callKey(zoneId, templateId));
  if (caller === undefined) return;
  huntCallers.delete(callKey(zoneId, templateId));
  const entity = findPlayerEntity(world, caller);
  if (entity !== undefined && credited.includes(entity)) return;
  if (entity !== undefined && openLogOf(world, entity)) settle(entity, halved);
  else huntDebts.add(debtKey(caller, templateId));
}

/** `loot.kill_shares`, after the credit for the ordinary objectives. */
export function huntKill(ctx: SimContext, kill: Kill, credited: readonly EntityId[]): void {
  const { world } = ctx;
  const zoneId = world.exists(kill.mob) ? world.get(kill.mob, InZone)?.zoneId : undefined;
  if (zoneId === undefined) return;
  for (const entity of credited) countHunts(ctx, entity, kill, zoneId);
  if (ctx.content.mobs[kill.templateId]?.rank === 'rare') endHunts(ctx, kill, credited, zoneId);
}

/** The rare mob of an open hunt of this quest was called and does not live yet (`QuestEntry.coming`). */
export function isHuntComing(
  ctx: Pick<SimContext, 'world' | 'content'>,
  entity: EntityId,
  questId: string,
): boolean {
  const zoneId = ctx.world.exists(entity) ? ctx.world.get(entity, InZone)?.zoneId : undefined;
  if (zoneId === undefined) return false;
  return openHuntsOf(ctx, entity, questId).some((mobId) => isRareComing(ctx.world, zoneId, mobId));
}
