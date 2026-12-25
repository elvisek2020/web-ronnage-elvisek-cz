/**
 * Quests and daily contracts (M6.1, ADR 0051): `ZoneQuests` behind the host. The XP marks and the saves that carry
 * them belong to the room (`PROGRESS_SAVES`): a wrong order there pays twice.
 */
import { QUESTS_COMMANDS } from '@ronnage/sim';
import type { StoredQuestLog } from '../../characters/quests';
import { defineServerFeature } from '../../rooms/host/room-host';
import { INVENTORY, PROGRESS_SAVES, QUEST_STORE, STORES } from '../../rooms/host/tokens';
import { loadJoinQuests, ZoneQuests } from '../../rooms/zone-quests';

export const questsFeature = defineServerFeature<StoredQuestLog>({
  id: 'quests',
  // `quest_completed` follows the `inventory_delta` of its reward.
  after: ['inventory', 'npc'],
  stores: [QUEST_STORE],
  commands: {
    quest_accept: QUESTS_COMMANDS.accept,
    quest_turn_in: QUESTS_COMMANDS.turnIn,
    quest_abandon: QUESTS_COMMANDS.abandon,
    quest_use: QUESTS_COMMANDS.use,
  },
  // A save between the character record and these rows comes from an entity that is still here or has just left: a
  // takeover keeps its log and a spawn with a `RecentLeave` reads the rows again, so the two never disagree.
  load: ({ stores, ...deps }, { character }) =>
    loadJoinQuests(deps, stores.find(QUEST_STORE), character.id),
  room(ctx) {
    const { content, sim, metrics, log, tickMs, now } = ctx;
    const { xpMarksOf, saveProgress } = ctx.use(PROGRESS_SAVES);
    const quests = new ZoneQuests(
      {
        content,
        sim,
        repository: ctx.use(STORES).get(QUEST_STORE),
        chain: ctx.use(INVENTORY),
        tickMs,
        metrics,
        log,
        now,
      },
      {
        sendToEntity: ctx.sendToEntity,
        characterIdOf: ctx.characterIdOf,
        xpMarksOf,
        saveProgress,
        playedEntities: () => [...ctx.played()].map(({ entity }) => entity),
        isBotCharacter: ctx.isBotCharacter,
      },
    );
    return {
      subscribe: () => quests.subscribe(),
      stageJoin: (characterId, rows, readAtMs) => quests.stageJoin(characterId, rows, readAtMs),
      spawned: (characterId, entity, returning) =>
        quests.restoreOnSpawn(characterId, entity, returning),
      joinState: ({ client, entity }, cause) =>
        quests.sendJoinState(client, entity, cause === 'spawn'),
      release: {
        // Not on a drop or a reconnection: the use of an object survives a short gap of the network.
        on: ['takeover', 'linger', 'drain'],
        run({ characterId, entity }, cause) {
          quests.cancelUse(entity);
          if (cause === 'linger') quests.flush(characterId, entity);
        },
      },
      left: (characterId, entity) => quests.leave(characterId, entity),
      report: (report) => quests.handleTickReport(report),
      afterStep: () => quests.afterStep(),
      autosave: () => quests.autosave(),
      settleBeforeSaves: () => quests.settled(),
      dispose: () => quests.dispose(),
    };
  },
});
