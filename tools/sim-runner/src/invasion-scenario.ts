/**
 * sim-runner scenario `invasion` (M5.1, docs/milestones/M5.1.md §6.6, ADR 0033): the real content's
 * town invasion `event.ashen_raid` in its zone, with a small party of bots inside the east gate.
 *
 * - Tick 1: `spawn.populate` of the zone and the bots: 4 wardens (level 3) and 2 rune mages
 *   (level 5, so they know `skill.mending_rune`) a few metres inside the gate, 1 idle character on
 *   the market square (never acts: no contribution) and 1 "leaver" warden.
 * - Tick `startTick` (10): `events.start {eventId: 'event.ashen_raid'}`.
 * - Every `decisionTicks`: a dead bot sends `vitals.respawn`; a mage heals the most hurt fighter
 *   below `healBelowHpPct` with the mending rune when it is ready; a bot without a living target
 *   attacks the nearest living event mob within `engageRadiusM` (`combat.attack`), else walks back
 *   to its post.
 * - The leaver leaves (`presence.despawn`) once wave 2 started and it has `leaverPoints` points,
 *   and joins again (with its fake-DB inventory) `rejoinDelayTicks` after the success, well within
 *   `reward.hold_s`.
 * - Commits through the fake InventoryService `autoCommitInventory` (in-memory DB + ledger).
 *
 * The run stops (`done`) when the invasion ended, every planned reward was delivered or forfeited
 * and the leaver is back; `evaluateInvasion` then checks the acceptance: outcome `success`, the
 * rewarded characters == the eligible contributors (leaver included), nobody twice, the idle
 * character nothing, exactly one `event_reward` ledger group per rewarded character with the
 * gold of its level (M4.16). Deterministic: decisions read only the sim state (no randomness of its own).
 */
import type { ContentBundle, Invasion } from '@ronnage/content-schema';
import {
  autoAttackTargetOf,
  castingOf,
  COMBAT_COMMANDS,
  contributionsOf,
  contributionOf,
  Dead,
  EventMob,
  EVENTS_COMMANDS,
  eventRunOf,
  findPlayerEntity,
  Health,
  isMoving,
  isSkillReady,
  knownSkillsOf,
  Mana,
  MOVEMENT_COMMANDS,
  pendingEventRewards,
  Position,
  PRESENCE_COMMANDS,
  SKILLS_COMMANDS,
  VITALS_COMMANDS,
  type AttackPayload,
  type DespawnPayload,
  type EntityId,
  type EventStartPayload,
  type MoveToPayload,
  type RespawnPayload,
  type Simulation,
  type SpawnPayload,
  type UseSkillPayload,
} from '@ronnage/sim';
import { autoCommitInventory, type AutoCommitInventory } from '@ronnage/sim/testing';
import { createInventoryInvariants } from './invariants';
import { isWalkablePoint, ScenarioError, scenarioGrid, type ScenarioGrid } from './nav';
import { eventRewardFor } from '@ronnage/shared';
import {
  populateTracker,
  scenarioInvariants,
  type InvasionStats,
  type Scenario,
  type WalkersOptions,
} from './scenario';

export type { InvasionStats } from './scenario';

export const INVASION_DEFAULTS = {
  eventId: 'event.ashen_raid',
  startTick: 10,
  /** The scenario gives up after this many ticks (the CLI's default `--ticks` for `invasion`). */
  maxTicks: 12_000,
  decisionTicks: 3,
  engageRadiusM: 22,
  healBelowHpPct: 0.6,
  healSkill: 'skill.mending_rune',
  wardens: 4,
  mages: 2,
  wardenLevel: 3,
  mageLevel: 5,
  /** The leaver leaves after wave 2 started once it has at least this many points. */
  leaverPoints: 80,
  rejoinDelayTicks: 30,
  /** Bots stand this far west of the gate (inside the town), spread north–south. */
  postOffsetM: 8,
  postSpacingM: 2,
} as const;

type Role = 'warden' | 'mage' | 'idle' | 'leaver';

interface Bot {
  readonly characterId: string;
  readonly role: Role;
  readonly classId: string;
  readonly level: number;
  readonly post: { x: number; z: number };
  seq: number;
}

/** Nearest walkable point to (x, z) on a small spiral (the post of a bot). */
function walkableNear(grid: ScenarioGrid, x: number, z: number): { x: number; z: number } {
  for (let r = 0; r <= 12; r += 0.5) {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * 2 * Math.PI;
      const px = x + r * Math.cos(a);
      const pz = z + r * Math.sin(a);
      if (isWalkablePoint(grid, px, pz)) return { x: px, z: pz };
      if (r === 0) break;
    }
  }
  throw new ScenarioError(`no walkable point near (${x}, ${z})`);
}

function invasionOf(content: ContentBundle, eventId: string): Invasion {
  const invasion = content.events?.invasions.find((i) => i.id === eventId);
  if (!invasion) throw new ScenarioError(`the content bundle has no invasion ${eventId}`);
  return invasion;
}

/** Nearest living event mob within `radius` of (x, z), ties: lower id. */
function nearestEventMob(sim: Simulation, x: number, z: number, radius: number): EntityId | null {
  const { world } = sim;
  let best: EntityId | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const entity of world.query(EventMob, Position)) {
    if (world.has(entity, Dead)) continue;
    const p = world.require(entity, Position);
    const d = Math.hypot(p.x - x, p.z - z);
    if (d <= radius && d < bestD) {
      best = entity;
      bestD = d;
    }
  }
  return best;
}

/** The bot party of the scenario (defaults: `INVASION_DEFAULTS`); tests and tuning shrink it. */
export interface InvasionParty {
  wardens: number;
  mages: number;
  wardenLevel: number;
  mageLevel: number;
  /** Include the leaver (default true). */
  leaver: boolean;
}

export function createInvasionScenario(
  options: WalkersOptions,
  party: Partial<InvasionParty> = {},
): Scenario {
  const { content } = options;
  const D = { ...INVASION_DEFAULTS, ...party };
  const withLeaver = party.leaver ?? true;
  const invasion = invasionOf(content, D.eventId);
  const zoneId = invasion.zone;
  const grid = scenarioGrid(content, zoneId);
  const populate = populateTracker(zoneId);
  const gate = invasion.spawn.center;
  // Posts: a short north–south line inside the gate, west of the spawn circle.
  const postAt = (i: number) =>
    walkableNear(
      grid,
      gate.x - invasion.spawn.radius - D.postOffsetM,
      gate.z + (i - 3) * D.postSpacingM,
    );
  const bots: Bot[] = [];
  for (let i = 0; i < D.wardens; i++) {
    bots.push({
      characterId: `warden-${i}`,
      role: 'warden',
      classId: 'class.warden',
      level: D.wardenLevel,
      post: postAt(i),
      seq: 0,
    });
  }
  for (let i = 0; i < D.mages; i++) {
    const post = postAt(D.wardens + i);
    bots.push({
      characterId: `mage-${i}`,
      role: 'mage',
      classId: 'class.rune_mage',
      level: D.mageLevel,
      // Mages stand two metres behind the line.
      post: walkableNear(grid, post.x - 2, post.z),
      seq: 0,
    });
  }
  if (withLeaver) {
    bots.push({
      characterId: 'leaver-0',
      role: 'leaver',
      classId: 'class.warden',
      level: D.wardenLevel,
      post: postAt(D.wardens + D.mages),
      seq: 0,
    });
  }
  bots.push({
    characterId: 'idle-0',
    role: 'idle',
    classId: 'class.warden',
    level: D.wardenLevel,
    post: walkableNear(grid, invasion.target.x, invasion.target.z),
    seq: 0,
  });
  for (const bot of bots) {
    if (!Object.hasOwn(content.classes, bot.classId)) {
      throw new ScenarioError(`the content bundle has no class ${bot.classId}`);
    }
  }

  let service: AutoCommitInventory | undefined;
  const holder = { get: (): AutoCommitInventory | undefined => service };
  const stats: InvasionStats = {
    eventId: D.eventId,
    outcome: null,
    waves: invasion.waves.length,
    wavesCleared: 0,
    contributors: 0,
    eligible: 0,
    rewarded: 0,
    held: 0,
    forfeited: 0,
    durationTicks: 0,
    points: {},
    leaverLeft: false,
    leaverBack: false,
    problems: [],
  };
  const rules = { xpToNext: content.balance.progression.xp_to_next, items: content.items };
  let startResult: string | undefined;
  let ended = false;
  let successTick: number | null = null;
  /** Eligible characters by `contributionsOf` at the success tick. */
  let eligibleAtSuccess: string[] = [];
  const planned = new Set<string>();
  /** M4.16: gold each character must get: by its level when the raid was won. */
  const expected = new Map<string, number>();
  const levels = new Map(bots.map((bot) => [bot.characterId, bot.level]));
  const delivered: Array<{ characterId: string; currency: number; inventoryFailed: boolean }> = [];
  const forfeited: string[] = [];
  let wave2 = false;
  let leaverRejoinTick: number | null = null;

  const spawnPayload = (bot: Bot, inventory?: SpawnPayload['inventory']): SpawnPayload => ({
    characterId: bot.characterId,
    name: bot.characterId,
    classId: bot.classId,
    zoneId,
    position: { x: bot.post.x, z: bot.post.z, heading: 0 },
    progress: { level: bot.level, xp: 0, sp: 0 },
    ...(inventory ? { inventory } : {}),
  });

  /** One decision of a fighting bot (respawn, heal, attack, back to the post). */
  const decide = (sim: Simulation, bot: Bot, entity: EntityId): void => {
    const { world } = sim;
    if (world.has(entity, Dead)) {
      const payload: RespawnPayload = {};
      sim.enqueue({ type: VITALS_COMMANDS.respawn, actor: entity, payload });
      return;
    }
    if (castingOf(world, entity) !== null) return;
    const own = world.require(entity, Position);
    if (bot.role === 'mage' && heal(sim, bot, entity)) return;
    const target = autoAttackTargetOf(world, entity);
    if (target !== null && world.exists(target) && !world.has(target, Dead)) return;
    const mob = nearestEventMob(sim, own.x, own.z, D.engageRadiusM);
    if (mob !== null) {
      bot.seq = (bot.seq + 1) >>> 0;
      const payload: AttackPayload = { entityId: mob, seq: bot.seq };
      sim.enqueue({ type: COMBAT_COMMANDS.attack, actor: entity, payload });
      return;
    }
    if (!isMoving(world, entity) && Math.hypot(own.x - bot.post.x, own.z - bot.post.z) > 3) {
      bot.seq = (bot.seq + 1) >>> 0;
      const payload: MoveToPayload = { x: bot.post.x, z: bot.post.z, seq: bot.seq };
      sim.enqueue({ type: MOVEMENT_COMMANDS.moveTo, actor: entity, payload });
    }
  };

  /** A mage heals the most hurt living fighter below the threshold within range; true when cast. */
  const heal = (sim: Simulation, bot: Bot, entity: EntityId): boolean => {
    const { world, content: c, clock } = sim;
    const skill = c.skills[D.healSkill];
    if (!skill || !knownSkillsOf(sim, entity).includes(D.healSkill)) return false;
    if (!isSkillReady(world, entity, D.healSkill, clock.nowMs)) return false;
    if ((world.get(entity, Mana)?.mp ?? 0) < skill.mp_cost) return false;
    const own = world.require(entity, Position);
    let best: { entity: EntityId; pct: number } | null = null;
    for (const other of bots) {
      if (other.role === 'idle') continue;
      const e = findPlayerEntity(world, other.characterId);
      if (e === undefined || world.has(e, Dead)) continue;
      const health = world.get(e, Health);
      const p = world.get(e, Position);
      if (!health || !p || health.maxHp <= 0) continue;
      const pct = health.hp / health.maxHp;
      if (pct >= D.healBelowHpPct) continue;
      if (Math.hypot(p.x - own.x, p.z - own.z) > skill.range_m) continue;
      if (best === null || pct < best.pct) best = { entity: e, pct };
    }
    if (best === null) return false;
    bot.seq = (bot.seq + 1) >>> 0;
    const payload: UseSkillPayload = { skillId: D.healSkill, targetId: best.entity, seq: bot.seq };
    sim.enqueue({ type: SKILLS_COMMANDS.use, actor: entity, payload });
    return true;
  };

  const leaverBot = bots.find((b) => b.role === 'leaver');

  return {
    name: 'invasion',
    invariants: [...scenarioInvariants(content), ...createInventoryInvariants(holder)],

    beforeTick(sim, tick) {
      if (tick === 1) {
        service = autoCommitInventory(sim);
        populate.enqueue(sim);
        for (const bot of bots) {
          sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload: spawnPayload(bot) });
        }
        return;
      }
      if (tick === D.startTick) {
        const payload: EventStartPayload = { eventId: D.eventId };
        sim.enqueue({ type: EVENTS_COMMANDS.start, actor: null, payload });
      }
      // The leaver: away after wave 2 started with enough points, back after the success.
      if (leaverBot && !stats.leaverLeft && wave2) {
        const points = contributionOf(sim.world, leaverBot.characterId)?.points ?? 0;
        if (points >= D.leaverPoints && eventRunOf(sim.world)?.phase === 'running') {
          const payload: DespawnPayload = { characterId: leaverBot.characterId, reason: 'leave' };
          sim.enqueue({ type: PRESENCE_COMMANDS.despawn, actor: null, payload });
          stats.leaverLeft = true;
        }
      }
      if (leaverBot && leaverRejoinTick !== null && tick === leaverRejoinTick) {
        const inventory = service?.snapshotOf(leaverBot.characterId);
        sim.enqueue({
          type: PRESENCE_COMMANDS.spawn,
          actor: null,
          payload: spawnPayload(leaverBot, inventory),
        });
        stats.leaverBack = true;
      }
      if (tick % D.decisionTicks !== 0 || tick < D.startTick) return;
      for (const bot of bots) {
        if (bot.role === 'idle') continue;
        if (bot.role === 'leaver' && stats.leaverLeft) continue;
        const entity = findPlayerEntity(sim.world, bot.characterId);
        if (entity !== undefined) decide(sim, bot, entity);
      }
    },

    afterTick(sim, report) {
      populate.observe(report);
      for (const { command, result } of report.commands) {
        if (command.type === EVENTS_COMMANDS.start) startResult = result.ok ? 'ok' : result.reason;
      }
      for (const event of report.events) {
        switch (event.type) {
          case 'events.wave_started':
            if (event.payload.wave >= 2) wave2 = true;
            break;
          case 'events.ended':
            stats.outcome = event.payload.outcome;
            stats.wavesCleared = event.payload.wavesCleared;
            stats.contributors = event.payload.contributors;
            stats.eligible = event.payload.eligible;
            if (event.payload.outcome === 'success') {
              successTick = report.tick;
              eligibleAtSuccess = contributionsOf(sim.world)
                .filter((c) => c.eligible)
                .map((c) => c.characterId);
              for (const c of contributionsOf(sim.world)) stats.points[c.characterId] = c.points;
              if (stats.leaverLeft) leaverRejoinTick = report.tick + D.rejoinDelayTicks;
            }
            break;
          case 'events.rewards_planned':
            for (const { characterId } of event.payload.rewards) {
              planned.add(characterId);
              const bot = bots.find((b) => b.characterId === characterId);
              if (!bot) continue;
              const who = { level: levels.get(characterId) ?? 1, classId: bot.classId };
              expected.set(characterId, eventRewardFor(invasion.reward, who, rules).currency);
            }
            stats.held = event.payload.rewards.filter(
              (r) => findPlayerEntity(sim.world, r.characterId) === undefined,
            ).length;
            break;
          case 'progression.leveled_up': {
            const bot = bots.find(
              (b) => findPlayerEntity(sim.world, b.characterId) === event.payload.entity,
            );
            if (bot) levels.set(bot.characterId, event.payload.level);
            break;
          }
          case 'events.reward_delivered':
            delivered.push({
              characterId: event.payload.characterId,
              currency: event.payload.currency,
              inventoryFailed: event.payload.inventoryFailed,
            });
            break;
          case 'events.reward_forfeited':
            forfeited.push(event.payload.characterId);
            break;
          case 'events.phase_changed':
            if (event.payload.phase === 'ended') {
              ended = true;
              stats.durationTicks = report.tick - D.startTick;
            }
            break;
          default:
            break;
        }
      }
      stats.rewarded = delivered.length;
      stats.forfeited = forfeited.length;
    },

    done(sim) {
      if (!ended) return false;
      if (pendingEventRewards(sim.world).length > 0) return false;
      if (stats.leaverLeft && successTick !== null && !stats.leaverBack) return false;
      return true;
    },

    summary() {
      stats.problems = evaluateInvasion({
        startResult,
        outcome: stats.outcome,
        eligibleAtSuccess,
        planned: [...planned],
        delivered,
        forfeited,
        idle: bots.filter((b) => b.role === 'idle').map((b) => b.characterId),
        leaver: stats.leaverLeft ? (leaverBot?.characterId ?? null) : null,
        ledgerOf: (characterId) => service?.ledgerOf(characterId) ?? [],
        currencyOf: (characterId) => expected.get(characterId) ?? 0,
      });
      if (withLeaver && !stats.leaverLeft) {
        stats.problems.push('the leaver never left during the invasion');
      }
      return {
        scenario: 'invasion',
        zoneId,
        ...(populate.outcome !== undefined ? { populate: populate.outcome } : {}),
        invasion: { ...stats, points: { ...stats.points }, problems: [...stats.problems] },
      };
    },
  };
}

export interface InvasionEvaluationInput {
  startResult: string | undefined;
  outcome: string | null;
  eligibleAtSuccess: readonly string[];
  planned: readonly string[];
  delivered: ReadonlyArray<{ characterId: string; currency: number; inventoryFailed: boolean }>;
  forfeited: readonly string[];
  idle: readonly string[];
  leaver: string | null;
  ledgerOf: (
    characterId: string,
  ) => ReadonlyArray<{ reason: string; mutationId: number; op: string; currencyDelta: number }>;
  /** The gold this character must get (M4.16: by its level). */
  currencyOf: (characterId: string) => number;
}

/** Acceptance checks of the invasion scenario (docs/milestones/M5.1.md §6.6); empty = ok. */
export function evaluateInvasion(input: InvasionEvaluationInput): string[] {
  const problems: string[] = [];
  const sorted = (list: Iterable<string>) => [...list].sort();
  if (input.startResult !== 'ok')
    problems.push(`events.start answered ${input.startResult ?? 'nothing'}`);
  if (input.outcome !== 'success') problems.push(`outcome ${input.outcome ?? 'none'}, not success`);
  if (JSON.stringify(sorted(input.planned)) !== JSON.stringify(sorted(input.eligibleAtSuccess))) {
    problems.push(
      `planned rewards [${sorted(input.planned).join(', ')}] != eligible contributors [${sorted(input.eligibleAtSuccess).join(', ')}]`,
    );
  }
  const rewarded = input.delivered.map((d) => d.characterId);
  if (new Set(rewarded).size !== rewarded.length) problems.push('a character was rewarded twice');
  if (JSON.stringify(sorted(new Set(rewarded))) !== JSON.stringify(sorted(input.planned))) {
    problems.push(
      `rewarded [${sorted(new Set(rewarded)).join(', ')}] != planned [${sorted(input.planned).join(', ')}]`,
    );
  }
  if (input.forfeited.length > 0) problems.push(`forfeited rewards: ${input.forfeited.join(', ')}`);
  for (const idle of input.idle) {
    if (rewarded.includes(idle) || input.planned.includes(idle)) {
      problems.push(`the idle character ${idle} got a reward`);
    }
    if (input.ledgerOf(idle).some((row) => row.reason === 'event_reward')) {
      problems.push(`the idle character ${idle} has event_reward ledger rows`);
    }
  }
  if (input.leaver !== null && !rewarded.includes(input.leaver)) {
    problems.push(`the leaver ${input.leaver} was not rewarded after its rejoin`);
  }
  for (const reward of input.delivered) {
    const rows = input.ledgerOf(reward.characterId).filter((row) => row.reason === 'event_reward');
    const groups = new Set(rows.map((row) => row.mutationId));
    const currency = rows
      .filter((row) => row.op === 'currency')
      .reduce((sum, row) => sum + row.currencyDelta, 0);
    const expected = reward.inventoryFailed ? 0 : input.currencyOf(reward.characterId);
    if (groups.size !== (reward.inventoryFailed ? 0 : 1)) {
      problems.push(`${reward.characterId}: ${groups.size} event_reward ledger groups`);
    }
    if (currency !== expected || reward.currency !== expected) {
      problems.push(
        `${reward.characterId}: event_reward currency ${currency}, expected ${expected}`,
      );
    }
  }
  return problems;
}

/** One summary line (CLI). */
export function formatInvasionStats(stats: InvasionStats, tickMs: number): string {
  const seconds = Math.round((stats.durationTicks * tickMs) / 100) / 10;
  return (
    `invasion: ${stats.outcome ?? 'none'} waves ${stats.wavesCleared}/${stats.waves} ` +
    `contributors ${stats.contributors} rewarded ${stats.rewarded} held ${stats.held} ` +
    `forfeited ${stats.forfeited} duration ${seconds}s`
  );
}
