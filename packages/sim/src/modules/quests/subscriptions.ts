import type { EntityId, EventBus, SimContext } from '../../core';
import { registerDialogueFacts, registerQuestsDone } from '../npc';
import { fightOn, registerEncounterNeed } from '../encounters';
import { hastenChain } from '../events';
import { isBot, Player } from '../presence';
import { registerPortalGate } from '../travel';
import { QuestLog, QuestUse } from './components';
import { CLOSED_LOG, openLogOf } from './log';
import { huntKill } from './hunt';
import { thankHelpers } from './lamp-thanks';
import { creditEncounter, creditEvent, creditKill, settleAll, waitsForEncounter } from './progress';
import { questsStateOf, taskOf } from './state';
import { turnInCommitted, turnInFailed, turnInReloaded } from './turn-in';
import type { SimQuestUseEndReason } from './types';
import { dropUnneededUse, interruptUse, isPulling } from './use';

/**
 * M6.1.md §6. A player that enters gets a closed log (`quests.restore` opens it). Kills come from
 * `loot.kill_shares`, talks from `npc.talked`, the outcome of a hand-in from `inventory`. A channel at
 * an object ends like a waystone channel (`travel/subscriptions.ts`), and also when one starts.
 */
export function subscribeQuests(bus: EventBus, ctx: SimContext): void {
  const { world, content } = ctx;
  if (!content.quests) return;

  registerDialogueFacts(world, (_ctx, entity) => {
    const log = openLogOf(world, entity);
    return log ? { questsDone: log.done, questsActive: log.active } : {};
  });
  // P4: where a person stands may hang on a finished quest.
  registerQuestsDone(
    world,
    (entity, questId) => openLogOf(world, entity)?.done.has(questId) === true,
  );
  // R2.4: a portal opens with its quest and never shuts again; a log that is not read yet opens nothing.
  registerPortalGate(world, (_ctx, entity, questId) => {
    const log = openLogOf(world, entity);
    return (
      log !== undefined &&
      !isBot(world, entity) &&
      (log.active.has(questId) || log.done.has(questId))
    );
  });
  registerEncounterNeed(world, waitsForEncounter);
  bus.on('encounters.ended', ({ entity, encounterId, result }) => {
    if (result === 'won') creditEncounter(ctx, entity, encounterId);
  });
  bus.on('presence.player_entered', ({ entity }) => {
    if (world.exists(entity)) world.add(entity, QuestLog, CLOSED_LOG);
  });
  bus.on('loot.kill_shares', (kill) => {
    const credited = creditKill(ctx, kill);
    huntKill(ctx, kill, credited);
    thankHelpers(ctx, kill, credited);
  });
  // R2.3: a part in an event, and whoever wants one does not wait for the whole pause.
  bus.on('events.rewards_planned', (event) => creditEvent(ctx, event));
  bus.on('quests.accepted', ({ entity, questId }) => {
    const player = world.get(entity, Player);
    if (!player || player.bot) return;
    // The day of the contracts also for a side quest: in turns the two would call the event again and again.
    const { day } = questsStateOf(world);
    for (const objective of taskOf(content, questId)?.stages.flat() ?? []) {
      if (objective.kind === 'event') hastenChain(ctx, objective.event, player.characterId, day);
    }
  });
  // A step that ends takes its objects with it.
  bus.on('events.phase_changed', ({ step, phase }) => {
    if (step === undefined || phase === 'announced') return;
    for (const entity of world.query(QuestUse)) dropUnneededUse(ctx, entity);
  });
  bus.on('npc.talked', ({ entity }) => settleAll(ctx, entity));
  // R3: the answer is given (or read from the database); a lent one is none.
  bus.on('branches.changed', ({ entity }) => settleAll(ctx, entity));
  bus.on('inventory.committed', ({ mutation }) => turnInCommitted(ctx, mutation));
  bus.on('inventory.mutation_failed', ({ mutation, reason }) => {
    turnInFailed(ctx, mutation, reason);
  });
  bus.on('inventory.reloaded', ({ entity }) => turnInReloaded(ctx, entity));

  const end = (reason: Exclude<SimQuestUseEndReason, 'done'>) => (event: { entity: EntityId }) => {
    interruptUse(ctx, event.entity, reason);
  };
  const attacked = (event: { entity: EntityId }) => {
    if (!isPulling(ctx, event.entity)) end('attacked')(event);
  };
  // HN: a mark took the rope out of his hands; with the fight the ropes are gone.
  bus.on('encounters.told', ({ entity, news }) => {
    if (news !== 'slipped' || !isPulling(ctx, entity)) return;
    end('attacked')({ entity });
    fightOn(ctx, entity);
  });
  bus.on('encounters.ended', ({ entity }) => {
    if (isPulling(ctx, entity)) end('cancelled')({ entity });
  });
  bus.on('movement.started', end('moved'));
  bus.on('movement.steer_intent', end('moved'));
  bus.on('movement.stop_requested', end('moved'));
  bus.on('combat.auto_attack_started', end('action'));
  bus.on('skills.approach_started', end('action'));
  bus.on('skills.cast_started', end('action'));
  bus.on('skills.used', end('action'));
  bus.on('travel.started', end('action'));
  // The last hit ends it as `died`.
  bus.on('vitals.damaged', ({ entity, hp }) => {
    if (hp > 0) attacked({ entity });
  });
  bus.on('combat.attack_resolved', ({ dst }) => attacked({ entity: dst }));
  bus.on('skills.hit', ({ dst }) => attacked({ entity: dst }));
  bus.on('effects.applied', ({ entity, source, kind }) => {
    if ((kind === 'debuff' || kind === 'dot') && source !== entity) attacked({ entity });
  });
  bus.on('vitals.died', end('died'));
  bus.on('rest.sit_changed', ({ entity, sitting }) => {
    if (sitting) interruptUse(ctx, entity, 'sat');
  });
  bus.on('gm.teleported', end('cancelled'));
  bus.on('movement.teleported', end('cancelled')); // M4.17: `travel.jump`
}
