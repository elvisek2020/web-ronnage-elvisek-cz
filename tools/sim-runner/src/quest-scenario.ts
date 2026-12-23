/**
 * sim-runner scenario `quests` (docs/milestones/M6.1.md §15): new characters of both classes play the
 * first chapter of the story from the market square to its end (`quest-player.ts`); the first
 * `SIMULTANEOUS` start together, the others follow one by one. Every third one also takes the side
 * quests and contracts of the people it meets. Every fourth one loses its connection right behind each of
 * its hand-ins and comes back a moment later.
 *
 * The scenario plays the part of the room and the DB with the rules of §7.3: a completion becomes a row
 * when its transaction commits, `unpaid` until a saved level contains its XP; a returning character gets
 * its rows only after every running transaction of its own settled. The invariant `quest_paid_once` and
 * the check of the levels at the end prove that XP, gold and pieces come exactly once.
 */
import { isContractId } from '@ronnage/content-schema';
import { addXp, type InventorySnapshot } from '@ronnage/shared';
import {
  findPlayerEntity,
  LOCOMOTION_COMMANDS,
  pendingMutations,
  Player,
  Position,
  PRESENCE_COMMANDS,
  progressOf,
  questKeyOf,
  questLogOf,
  QUESTS_COMMANDS,
  type EntityId,
  type QuestCompletion,
  type QuestRestorePayload,
  type QuestRow,
  type Simulation,
  type SpawnPayload,
} from '@ronnage/sim';
import { autoCommitInventory, type AutoCommitInventory } from '@ronnage/sim/testing';
import { createInventoryInvariants } from './invariants';
import { starterInventory } from './loot-scenario';
import { reachableFrom, ScenarioError, scenarioGrid } from './nav';
import { createQuestInvariants } from './quest-invariants';
import { isStoryDone, playStep, type QuestMapping, type QuestPlayer } from './quest-player';
import {
  pickScenarioZone,
  populateTracker,
  scenarioInvariants,
  type QuestStats,
  type Scenario,
  type WalkersOptions,
} from './scenario';

export const QUEST_DEFAULTS = {
  walkers: 40,
  /** 90 simulated minutes at 10 Hz; the run stops when everybody is done. */
  ticks: 54_000,
  /** Characters that start in the same moment; then one every `startEveryTicks`. */
  simultaneous: 8,
  startEveryTicks: 100,
  decisionTicks: 5,
  /** Ticks between a transaction and its commit. */
  commitDelayTicks: 2,
  curiousEvery: 3,
  dropEvery: 4,
  awayTicks: 15,
  /** Nothing happened to a character for this long: it is stuck. */
  stuckTicks: 6_000,
  minFinished: 0.9,
  /** The contract day of the run (its offer in Lipovec suits levels 2 and 3). */
  day: '2026-12-22',
} as const;

interface DoneRow extends QuestCompletion {
  /** A saved level contains its XP (`character_quest_done.xp_applied`). */
  applied: boolean;
}

/** One character with everything the room and the DB hold about it. */
interface Character extends QuestPlayer {
  startTick: number;
  nextTick: number;
  /** Tick of its return after a lost connection. */
  backAt: number | null;
  /** Spawned, but its rows are not read yet. */
  loading: boolean;
  finishedTick: number | null;
  activeTick: number;
  /** Running rows as saved at the last leave. */
  rows: QuestRow[];
  done: DoneRow[];
  /** Completions whose XP the current entity holds, unsaved (§7.3 rule 1). */
  unsaved: Set<string>;
  progress: { level: number; xp: number; sp: number };
  position: { x: number; z: number; heading: number };
  /** XP by source, to check the level at the end. */
  xp: { quests: number; other: number };
  kills: number;
  questKills: number;
}

const bump = (record: Record<string, number>, key: string): void => {
  record[key] = (record[key] ?? 0) + 1;
};

export function createQuestScenario(options: WalkersOptions): Scenario {
  const { content } = options;
  const count = options.walkers ?? QUEST_DEFAULTS.walkers;
  const { quests } = content;
  if (!quests) throw new ScenarioError('the content bundle has no quests');
  const first = quests.chapters.find((chapter) => chapter.order === 1);
  if (!first) throw new ScenarioError('the story has no first chapter');
  const zoneId = pickScenarioZone(content);
  const zone = content.zones[zoneId];
  if (!zone) throw new ScenarioError(`unknown zone ${zoneId}`);
  const classIds = Object.keys(content.classes).sort();
  const grid = scenarioGrid(content, zoneId);
  const story = quests.quests.filter((quest) => quest.chapter === first.id);
  const map: QuestMapping = {
    content,
    zone,
    grid,
    reachable: reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z),
    chapters: new Set([first.id]),
    people: new Set(story.flatMap((quest) => [quest.giver, quest.turn_in ?? quest.giver])),
  };

  const characters: Character[] = Array.from({ length: count }, (_, index) => {
    const startTick =
      1 + Math.max(0, index - QUEST_DEFAULTS.simultaneous + 1) * QUEST_DEFAULTS.startEveryTicks;
    return {
      index,
      characterId: `reader-${index}`,
      classId: classIds[index % classIds.length] as string,
      curious: index % QUEST_DEFAULTS.curiousEvery === 2,
      seq: 0,
      startTick,
      nextTick: startTick + 2 + (index % QUEST_DEFAULTS.decisionTicks),
      backAt: null,
      loading: false,
      finishedTick: null,
      activeTick: startTick,
      rows: [],
      done: [],
      unsaved: new Set(),
      progress: { level: 1, xp: 0, sp: 0 },
      position: { ...zone.spawn_point, heading: 0 },
      xp: { quests: 0, other: 0 },
      kills: 0,
      questKills: 0,
    };
  });
  const byId = new Map(characters.map((character) => [character.characterId, character]));

  const populate = populateTracker(zoneId);
  let service: AutoCommitInventory | undefined;
  const spawnFailures: Record<string, number> = {};
  const counts = { accepted: 0, completed: 0, contracts: 0, ready: 0, drops: 0, deaths: 0 };
  const rejected: Record<string, number> = {};
  const failed: Record<string, number> = {};
  const useEnds: Record<string, number> = {};
  const finishTicks: Record<string, number[]> = {};
  const problems: string[] = [];
  let spawned = 0;
  let lastTick = 0;

  const spawn = (sim: Simulation, who: Character): void => {
    const inventory: InventorySnapshot | undefined =
      service?.snapshotOf(who.characterId) ?? starterInventory(content, who.classId, who.index);
    const payload: SpawnPayload = {
      characterId: who.characterId,
      name: `Čtenář ${who.index}`,
      classId: who.classId,
      zoneId,
      position: who.position,
      progress: who.progress,
      ...(inventory ? { inventory } : {}),
    };
    sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload });
    who.loading = true;
  };

  /** Reads the rows, once every transaction of the character settled (`runExclusive`, §7.3 rule 2). */
  const load = (sim: Simulation, who: Character, entity: EntityId): void => {
    if (pendingMutations(sim.world).some((m) => m.characterId === who.characterId)) return;
    who.loading = false;
    const isDone = (row: QuestRow) =>
      who.done.some((done) => done.questId === row.questId && done.period === row.period);
    const payload: QuestRestorePayload = {
      entity,
      active: who.rows.filter((row) => !isDone(row)),
      done: who.done.filter((row) => !isContractId(row.questId)).map((row) => row.questId),
      doneToday: who.done
        .filter((row) => isContractId(row.questId))
        .map(({ questId, period }) => ({ questId, period })),
      unpaid: who.done
        .filter((row) => !row.applied)
        .map(({ questId, period, xp, sp }) => ({ questId, period, xp, sp })),
    };
    sim.enqueue({ type: QUESTS_COMMANDS.restore, actor: null, payload });
    sim.enqueue({ type: LOCOMOTION_COMMANDS.setRun, actor: entity, payload: { run: true } });
  };

  /** The connection is gone: one save of level, XP marks, place and running quests. */
  const drop = (sim: Simulation, who: Character, entity: EntityId, tick: number): void => {
    const progress = progressOf(sim.world, content, entity);
    const log = questLogOf(sim.world, entity);
    if (!progress || !log) return;
    counts.drops++;
    who.progress = { level: progress.level, xp: progress.xp, sp: progress.sp };
    who.position = { ...sim.world.require(entity, Position) };
    for (const row of who.done) {
      if (who.unsaved.has(questKeyOf(row.questId, row.period))) row.applied = true;
    }
    who.unsaved.clear();
    who.rows = [...log.active].map(([questId, { stage, counts: done, points, period }]) => ({
      questId,
      period,
      stage,
      counts: { ...done },
      points: Object.fromEntries(Object.entries(points).map(([id, used]) => [id, [...used]])),
    }));
    sim.enqueue({
      type: PRESENCE_COMMANDS.despawn,
      actor: null,
      payload: { characterId: who.characterId, reason: 'leave' },
    });
    who.backAt = tick + QUEST_DEFAULTS.awayTicks;
  };

  const characterOf = (sim: Simulation, entity: EntityId): Character | undefined =>
    sim.world.exists(entity)
      ? byId.get(sim.world.get(entity, Player)?.characterId ?? '')
      : undefined;

  const stats = (): QuestStats => {
    const finished = characters.filter((who) => who.finishedTick !== null);
    const minutes = finished
      .map((who) => ((who.finishedTick as number) - who.startTick) / 600)
      .sort((a, b) => a - b);
    const at = (q: number) => minutes[Math.floor(q * (minutes.length - 1))] ?? 0;
    const extra = finished.map((who) => who.kills - who.questKills);
    return {
      characters: count,
      finished: finished.length,
      minutes: { p50: at(0.5), p90: at(0.9), max: at(1) },
      quests: Object.fromEntries(
        Object.entries(finishTicks).map(([id, ticks]) => [
          id,
          ticks.reduce((sum, tick) => sum + tick, 0) / ticks.length / 600,
        ]),
      ),
      ...counts,
      kills: characters.reduce((sum, who) => sum + who.kills, 0),
      extraKills: extra.reduce((sum, n) => sum + n, 0) / Math.max(1, extra.length),
      rejected: { ...rejected },
      failed: { ...failed },
      useEnds: { ...useEnds },
      problems: [...problems],
    };
  };

  /** Everything a character got: levels from its XP, one ledger row set per completion. */
  const checkEnd = (sim: Simulation, who: Character): void => {
    const { balance } = content;
    const entity = findPlayerEntity(sim.world, who.characterId);
    const now = entity === undefined ? who.progress : progressOf(sim.world, content, entity);
    const total = who.xp.quests + who.xp.other;
    const { xp_to_next: table } = balance.progression;
    const expected = addXp(1, 0, total, table, balance.xp_curve.max_level);
    if (now?.level !== expected.level || now.xp !== expected.xp) {
      problems.push(
        `${who.characterId}: level ${now?.level}/${now?.xp} instead of ${expected.level}/${expected.xp}`,
      );
    }
    const rewards = (service?.ledgerOf(who.characterId) ?? []).filter(
      (row) => row.reason === 'quest_reward' && row.op === 'currency',
    );
    const refs = new Set(rewards.map((row) => row.sourceRef));
    if (refs.size !== rewards.length || refs.size !== who.done.length) {
      problems.push(
        `${who.characterId}: ${who.done.length} completions, ${rewards.length} payments`,
      );
    }
  };

  return {
    name: 'quests',
    invariants: [
      ...scenarioInvariants(content),
      ...createInventoryInvariants({ get: () => service }),
      ...createQuestInvariants(content),
    ],

    beforeTick(sim, tick) {
      lastTick = tick;
      if (tick === 1) {
        service = autoCommitInventory(sim, { delayTicks: QUEST_DEFAULTS.commitDelayTicks });
        populate.enqueue(sim);
        const payload = { day: QUEST_DEFAULTS.day };
        sim.enqueue({ type: QUESTS_COMMANDS.dayChanged, actor: null, payload });
      }
      for (const who of characters) {
        if (tick < who.startTick || who.finishedTick !== null) continue;
        if (tick === who.startTick || who.backAt === tick) {
          who.backAt = null;
          spawn(sim, who);
          continue;
        }
        if (who.backAt !== null) continue;
        const entity = findPlayerEntity(sim.world, who.characterId);
        if (entity === undefined) continue;
        if (who.loading) {
          load(sim, who, entity);
          continue;
        }
        if (tick < who.nextTick) continue;
        who.nextTick = tick + QUEST_DEFAULTS.decisionTicks;
        playStep(sim, map, who, entity);
      }
    },

    afterTick(sim, report) {
      populate.observe(report);
      const { tick } = report;
      for (const { command, result } of report.commands) {
        if (command.type === PRESENCE_COMMANDS.spawn) {
          if (result.ok) spawned++;
          else bump(spawnFailures, result.reason);
        }
        if (command.type.startsWith('quests.') && !result.ok) bump(rejected, result.reason);
        if (command.type === QUESTS_COMMANDS.turnIn && result.ok && command.actor !== null) {
          const who = characterOf(sim, command.actor);
          // The line breaks while the reward is on its way to the DB.
          if (who && who.index % QUEST_DEFAULTS.dropEvery === 1) {
            drop(sim, who, command.actor, tick);
          }
        }
      }
      /** Kills of this tick that counted for a quest of the killer. */
      const counted = new Set<EntityId>();
      for (const { type, payload } of report.events) {
        switch (type) {
          case 'quests.progressed':
            counted.add(payload.entity);
            break;
          case 'quests.accepted':
            counts.accepted++;
            break;
          case 'quests.ready':
            counts.ready++;
            break;
          case 'quests.use_ended':
            bump(useEnds, payload.reason);
            break;
          case 'quests.turn_in_failed':
            bump(failed, payload.reason);
            break;
          case 'inventory.committed': {
            const { quest, characterId } = payload.mutation;
            if (quest) byId.get(characterId)?.done.push({ ...quest, applied: false });
            break;
          }
          case 'quests.xp_granted': {
            const who = byId.get(payload.characterId);
            if (!who) break;
            who.unsaved.add(questKeyOf(payload.questId, payload.period));
            who.xp.quests += payload.xp;
            counts.completed++;
            if (isContractId(payload.questId)) counts.contracts++;
            (finishTicks[payload.questId] ??= []).push(tick - who.startTick);
            const { active: _active, ...log } = questLogOf(sim.world, payload.entity)!;
            if (who.finishedTick === null && isStoryDone(map, log.done)) who.finishedTick = tick;
            break;
          }
          case 'progression.xp_gained': {
            const who = characterOf(sim, payload.entity);
            if (who && payload.source !== null) who.xp.other += payload.xp;
            break;
          }
          case 'discovery.found': {
            const who = characterOf(sim, payload.entity);
            if (who) who.xp.other += payload.xp;
            break;
          }
          case 'vitals.died':
            if (characterOf(sim, payload.entity)) counts.deaths++;
            break;
          default:
            break;
        }
        if ('entity' in payload && typeof payload.entity === 'number') {
          const who =
            type === 'progression.xp_gained' || type.startsWith('quests.')
              ? characterOf(sim, payload.entity)
              : undefined;
          if (who) who.activeTick = tick;
        }
      }
      for (const { type, payload } of report.events) {
        if (type !== 'spawn.mob_killed' || payload.killer === null) continue;
        const who = characterOf(sim, payload.killer);
        if (!who) continue;
        who.kills++;
        if (counted.has(payload.killer)) who.questKills++;
      }
      for (const who of characters) {
        if (who.finishedTick !== null || tick - who.activeTick <= QUEST_DEFAULTS.stuckTicks)
          continue;
        const entity = findPlayerEntity(sim.world, who.characterId);
        const log = entity === undefined ? undefined : questLogOf(sim.world, entity);
        const at = entity === undefined ? undefined : sim.world.get(entity, Position);
        problems.push(
          `${who.characterId} is stuck at (${at?.x.toFixed(0)}, ${at?.z.toFixed(0)}) with ` +
            `${[...(log?.active.keys() ?? [])].join(', ') || 'nothing'}`,
        );
        who.activeTick = tick;
      }
    },

    done(sim) {
      if (characters.some((who) => who.finishedTick === null)) return false;
      // The last completions settle first.
      if (pendingMutations(sim.world).length > 0) return false;
      if (characters.some((who) => who.backAt !== null || who.loading)) return false;
      for (const who of characters) checkEnd(sim, who);
      return true;
    },

    summary: () => ({
      scenario: 'quests',
      zoneId,
      ...(populate.outcome !== undefined ? { populate: populate.outcome } : {}),
      walkers: count,
      spawned: Math.min(spawned, count),
      spawnFailures: { ...spawnFailures },
      quests: { ...stats(), ticks: lastTick },
    }),
  };
}

/** One paragraph of quest statistics for the CLI. */
export function formatQuestStats(stats: QuestStats): string {
  const reasons = (record: Readonly<Record<string, number>>): string =>
    Object.entries(record)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([reason, n]) => `${reason} ${n}`)
      .join(', ') || 'none';
  const { minutes } = stats;
  const quests = Object.entries(stats.quests)
    .sort(([, a], [, b]) => a - b)
    .map(([id, value]) => `${id.replace(/^quest\./, '')} ${value.toFixed(1)}`)
    .join(', ');
  return (
    `chapter finished by ${stats.finished}/${stats.characters} in ` +
    `${minutes.p50.toFixed(0)} min (p90 ${minutes.p90.toFixed(0)}, max ${minutes.max.toFixed(0)}), ` +
    `accepted ${stats.accepted}, completed ${stats.completed} (contracts ${stats.contracts}), ` +
    `lost connections ${stats.drops}, deaths ${stats.deaths}, kills ${stats.kills}, ` +
    `outside quests ${stats.extraKills.toFixed(1)} per finisher; refused (${reasons(stats.rejected)}), ` +
    `failed hand-ins (${reasons(stats.failed)}), objects (${reasons(stats.useEnds)}); ` +
    `mean minute of each completion: ${quests}`
  );
}

/** The run fails when too few finish, somebody is stuck or a reward did not come exactly once. */
export function evaluateQuests(stats: QuestStats): string[] {
  const problems = [...stats.problems];
  if (stats.finished < stats.characters * QUEST_DEFAULTS.minFinished) {
    problems.push(`only ${stats.finished} of ${stats.characters} finished the chapter`);
  }
  const lost = stats.failed['failed'] ?? 0;
  if (lost > 0) problems.push(`${lost} hand-ins failed in the DB`);
  return problems;
}
