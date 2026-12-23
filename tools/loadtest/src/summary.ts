/** Summary math and the verdict of a bot run (docs/milestones/M2.md §8.2). Pure. */
import {
  CHAT_ASSERT_MAX_PER_MINUTE,
  addChatCounters,
  chatRejectedTotal,
  emptyChatCounters,
  type ChatCounters,
} from './chat';
import type { CombatCounters } from './combat';
import type { GatherCounters } from './gather';
import { addLootCounters, emptyLootCounters, type LootCounters, type LootGains } from './loot';
import { addQuestCounters, emptyQuestCounters, questProblems, type QuestCounters } from './quests';
import { addShopCounters, emptyShopCounters, shopProblems, type ShopCounters } from './shop';
import { addSkillCounters, emptySkillCounters, type SkillCounters } from './skills';
import { addSpeedCounters, emptySpeedCounters, type SpeedCounters } from './run';
import {
  addSteerCounters,
  desyncStats,
  emptySteerCounters,
  type SteerCounters,
  type SteerDesyncStats,
} from './steer';
import { emptyWalkCounters, type WalkCounters } from './walk';
import type { SpreadCounters, SpreadRegion } from './world-routes';

/** What one bot reports at the end of the run. */
export interface BotReport {
  label: string;
  joined: boolean;
  /** Why the bot could not join (HTTP step, join rejection, bundle mismatch…). */
  failure?: string;
  walk: WalkCounters;
  /** Combat counters (M3): attacks, kills, deaths, respawns, `combat_rejected` by reason. */
  combat: CombatCounters;
  /** M4.5: every received `path` (walks, attack approaches, re-timed) by speed class. */
  speeds: SpeedCounters;
  /** M4.5: the bot runs (`--run` share). */
  running: boolean;
  /** M4.6: steering counters, present only for steering bots (`--steer` share). */
  steer?: SteerCounters;
  /** M4.7: `--chat` lines sent, echoed, heard and refused. */
  chat: ChatCounters;
  /** M5: `--loot` pickups, gains, rejections and inventory revision tracking. */
  loot: LootCounters;
  /** M4.10: the bot keeps the automatic loot pickup on (`--auto-loot` share). */
  autoLoot: boolean;
  /** M7: skill counters, present only for skill bots (`--skills` share). */
  skills?: SkillCounters;
  /** M6: trade counters, present only for trading bots (`--shop` share). */
  shop?: ShopCounters;
  /** M6.1: quest counters, present only for questing bots (`--quests` share). */
  quests?: QuestCounters;
  /** M6.2: road route counters, present only for spreading bots (`--spread`). */
  spread?: SpreadCounters;
  /** M6.3: travel counters, present only for gathering bots (`--gather`). */
  gather?: GatherCounters;
  /** `error` messages from the server by code. */
  errors: Record<string, number>;
  /** Connection drops (the SDK may have reconnected afterwards). */
  drops: number;
  /** The room left without a consented leave (kicked, reconnection failed…). */
  unexpectedLeave: boolean;
}

/** One sample of a joined bot: players in its view vs. all players in the zone. */
export interface VisibilitySample {
  visible: number;
  total: number;
  /** Taken after every bot had finished joining (or failing). */
  steady: boolean;
}

export interface Distribution {
  samples: number;
  min: number | null;
  median: number | null;
  max: number | null;
}

export interface RunSummary {
  bots: number;
  joined: number;
  failed: number;
  /** Failure reasons with counts. */
  failures: Record<string, number>;
  /** Summed walk counters (M4.15: also long walks: `routes`, `legs`, how they ended). */
  moves: WalkCounters;
  /** Summed combat counters of all bots (not part of the verdict). */
  combat: CombatCounters;
  /** M4.5: summed path speeds; `other` > 0 fails `--assert-aoi`. */
  speeds: SpeedCounters;
  /** M4.5: bots that run (`--run` share). */
  running: number;
  /**
   * M4.6: summed steering counters of the steering bots; `acks` = steer acks, `expired` = intents
   * the server ended for lack of heartbeats, `wallViolations` > 0 fails the run; `desync` = the
   * prediction error percentiles (the raw samples are not kept in the summary).
   */
  steer: Omit<SteerCounters, 'desyncErrors'> & {
    bots: number;
    expired: number;
    desync: SteerDesyncStats;
  };
  /** M4.7: summed chat counters; any rejection fails a run with `--chat` ≤ 6. */
  chat: ChatCounters;
  /** M5: summed loot counters; revision gaps and `failed` pickups fail a `--loot` run. */
  loot: LootCounters;
  /** M4.10: bots that keep the automatic loot pickup on (`--auto-loot` share). */
  autoLootBots: number;
  /** M7: summed skill counters of the skill bots (not part of the verdict). */
  skills: SkillCounters & { bots: number };
  /** M6 `--shop`: summed counters of the trading bots, present only when there were some. */
  shop?: ShopCounters & { bots: number };
  /** M6.1 `--quests`: summed counters of the questing bots, present only when there were some. */
  quests?: QuestCounters & { bots: number };
  errors: Record<string, number>;
  drops: number;
  unexpectedLeaves: number;
  /** Steady-state samples only (after the ramp). */
  visible: Distribution;
  total: Distribution;
  /** Tick p99 over the run in ms (null: no metrics, no observations or the fetch failed). */
  tickP99Ms: number | null;
  /** M4.15: tick p95 and p95 of the path search time per tick (ms; only with `--metrics-url`). */
  tickP95Ms?: number | null;
  searchTickP95Ms?: number | null;
  metricsError?: string;
  /** M6.2: highest server RSS seen during the run (bytes; only with `--metrics-url`). */
  rssPeakBytes?: number;
  /** M6.2 `--spread`: bots per region and how many reached the end of their road. */
  spread?: {
    bots: number;
    arrived: number;
    reached: number;
    skipped: number;
    restarts: number;
    regions: Partial<Record<SpreadRegion, { bots: number; arrived: number }>>;
  };
  /** M6.3 `--gather`: bots that reached the stone, journeys started and refusals by reason. */
  gather?: { bots: number; arrived: number; travels: number; refused: Record<string, number> };
  /** M6.3: traffic to one client after the ramp (state patches and messages), bytes per second. */
  bytesPerClientS?: number;
  durationS: number;
}

/** Median of the values (mean of the two middle ones for an even count); null when empty. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

export function distribution(values: readonly number[]): Distribution {
  if (values.length === 0) return { samples: 0, min: null, median: null, max: null };
  return {
    samples: values.length,
    min: Math.min(...values),
    median: median(values),
    max: Math.max(...values),
  };
}

function addCounts(
  into: Record<string, number>,
  from: Readonly<Record<string, number | undefined>>,
) {
  for (const [key, value] of Object.entries(from)) {
    if (value) into[key] = (into[key] ?? 0) + value;
  }
}

export function summarize(
  reports: readonly BotReport[],
  samples: readonly VisibilitySample[],
  extra: {
    tickP99Ms: number | null;
    metricsError?: string;
    durationS: number;
    rssPeakBytes?: number;
    tickP95Ms?: number | null;
    searchTickP95Ms?: number | null;
    bytesPerClientS?: number;
  },
): RunSummary {
  const failures: Record<string, number> = {};
  const errors: Record<string, number> = {};
  const moves = emptyWalkCounters();
  const combat: CombatCounters = {
    attacks: 0,
    started: 0,
    stopped: 0,
    kills: 0,
    deaths: 0,
    respawns: 0,
    rejected: {},
  };
  const speeds = emptySpeedCounters();
  const steer = emptySteerCounters();
  let steering = 0;
  const chat = emptyChatCounters();
  const loot = emptyLootCounters();
  const skills = emptySkillCounters();
  let skillBots = 0;
  let running = 0;
  let autoLootBots = 0;
  let drops = 0;
  let unexpectedLeaves = 0;
  for (const report of reports) {
    addSpeedCounters(speeds, report.speeds);
    addChatCounters(chat, report.chat);
    addLootCounters(loot, report.loot);
    if (report.running) running++;
    if (report.autoLoot) autoLootBots++;
    if (report.skills) {
      skillBots++;
      addSkillCounters(skills, report.skills);
    }
    if (report.steer) {
      steering++;
      addSteerCounters(steer, report.steer);
    }
    if (!report.joined)
      failures[report.failure ?? 'unknown'] = (failures[report.failure ?? 'unknown'] ?? 0) + 1;
    addCounts(errors, report.errors);
    addCounts(moves.rejected, report.walk.rejected);
    addCounts(moves.routeEnded, report.walk.routeEnded);
    moves.routes += report.walk.routes;
    moves.legs += report.walk.legs;
    moves.routesArrived += report.walk.routesArrived;
    moves.routesStuck += report.walk.routesStuck;
    moves.sent += report.walk.sent;
    moves.paths += report.walk.paths;
    moves.partial += report.walk.partial;
    moves.unanswered += report.walk.unanswered;
    combat.attacks += report.combat.attacks;
    combat.started += report.combat.started;
    combat.stopped += report.combat.stopped;
    combat.kills += report.combat.kills;
    combat.deaths += report.combat.deaths;
    combat.respawns += report.combat.respawns;
    addCounts(combat.rejected, report.combat.rejected);
    drops += report.drops;
    if (report.unexpectedLeave) unexpectedLeaves++;
  }
  const steady = samples.filter((s) => s.steady);
  const joined = reports.filter((r) => r.joined).length;
  const summary: RunSummary = {
    bots: reports.length,
    joined,
    failed: reports.length - joined,
    failures,
    moves,
    combat,
    speeds,
    running,
    steer: (({ desyncErrors, ...rest }) => ({
      ...rest,
      bots: steering,
      expired: steer.ended.expired ?? 0,
      desync: desyncStats(desyncErrors, steer.desyncSnaps),
    }))(steer),
    chat,
    loot,
    autoLootBots,
    skills: { ...skills, bots: skillBots },
    errors,
    drops,
    unexpectedLeaves,
    visible: distribution(steady.map((s) => s.visible)),
    total: distribution(steady.map((s) => s.total)),
    tickP99Ms: extra.tickP99Ms,
    durationS: extra.durationS,
  };
  if (extra.metricsError !== undefined) summary.metricsError = extra.metricsError;
  if (extra.rssPeakBytes !== undefined) summary.rssPeakBytes = extra.rssPeakBytes;
  if (extra.tickP95Ms !== undefined) summary.tickP95Ms = extra.tickP95Ms;
  if (extra.searchTickP95Ms !== undefined) summary.searchTickP95Ms = extra.searchTickP95Ms;
  if (extra.bytesPerClientS !== undefined) summary.bytesPerClientS = extra.bytesPerClientS;
  const gathering = reports.flatMap((r) => r.gather ?? []);
  if (gathering.length > 0) {
    const refused: Record<string, number> = {};
    for (const counters of gathering) addCounts(refused, counters.refused);
    summary.gather = {
      bots: gathering.length,
      arrived: gathering.filter(({ arrived }) => arrived).length,
      travels: gathering.reduce((sum, { travels }) => sum + travels, 0),
      refused,
    };
  }
  const questers = reports.flatMap((r) => r.quests ?? []);
  if (questers.length > 0) {
    const quests = emptyQuestCounters();
    for (const counters of questers) addQuestCounters(quests, counters);
    summary.quests = { ...quests, bots: questers.length };
  }
  const traders = reports.flatMap((r) => r.shop ?? []);
  if (traders.length > 0) {
    const shop = emptyShopCounters();
    for (const counters of traders) addShopCounters(shop, counters);
    summary.shop = { ...shop, bots: traders.length };
  }
  // M6.2 `--spread`: present only when some bot spread.
  const spreading = reports.filter((r) => r.spread !== undefined);
  if (spreading.length > 0) {
    const spread: NonNullable<RunSummary['spread']> = {
      bots: spreading.length,
      arrived: 0,
      reached: 0,
      skipped: 0,
      restarts: 0,
      regions: {},
    };
    for (const report of spreading) {
      const counters = report.spread as SpreadCounters;
      const region = (spread.regions[counters.region] ??= { bots: 0, arrived: 0 });
      region.bots++;
      if (counters.arrived) {
        region.arrived++;
        spread.arrived++;
      }
      spread.reached += counters.reached;
      spread.skipped += counters.skipped;
      spread.restarts += counters.restarts;
    }
    summary.spread = spread;
  }
  return summary;
}

export interface VerdictOptions {
  assertAoi: boolean;
  maxTickP99Ms?: number;
  /** M4.6: p95 limit of the steering prediction error (m); absent = not checked. */
  maxDesyncM?: number;
  /** M4.7 `--chat`: up to `CHAT_ASSERT_MAX_PER_MINUTE` every `chat_rejected` is a failure. */
  chatPerMinute?: number;
  /** M5 `--loot`: revision gaps, `failed` pickups and inventory rejections are failures. */
  loot?: boolean;
  /** M4.15 `--far`: refused clicks, legs planned too late and stops on the way are failures. */
  far?: boolean;
}

/** M4.15 `--far`: `move_rejected` reasons that must not happen on reachable targets of the zone. */
const FAR_REJECTIONS = ['busy', 'too_far', 'detour', 'unreachable'] as const;

/** Reasons the run failed (empty = success, exit 0). */
export function verdict(summary: RunSummary, options: VerdictOptions): string[] {
  const problems: string[] = [];
  if (summary.failed > 0) problems.push(`${summary.failed}/${summary.bots} bots did not join`);
  const errorCount = Object.values(summary.errors).reduce((a, b) => a + b, 0);
  if (errorCount > 0) problems.push(`${errorCount} error message(s) from the server`);
  if (summary.drops > 0) problems.push(`${summary.drops} connection drop(s)`);
  if (summary.unexpectedLeaves > 0)
    problems.push(`${summary.unexpectedLeaves} unexpected leave(s)`);
  // M4.6: a steering position inside a wall is always a failure.
  if (summary.steer.wallViolations > 0) {
    problems.push(
      `steering: ${summary.steer.wallViolations} position(s) inside walls (${summary.steer.wallExamples.join('; ')})`,
    );
  }
  // M4.6 (README acceptance): the steering bots' prediction stays within maxDesyncM (p95).
  if (options.maxDesyncM !== undefined && summary.steer.bots > 0 && summary.steer.acks > 0) {
    const { desync } = summary.steer;
    if (desync.p95 === null) {
      problems.push('steering: no prediction error could be compared with a steer_ack');
    } else if (!(desync.p95 < options.maxDesyncM)) {
      problems.push(
        `steering: prediction error p95 ${desync.p95.toFixed(3)} m is not below ${options.maxDesyncM} m`,
      );
    }
  }
  if (options.assertAoi) {
    const { median: visible } = summary.visible;
    const { median: total } = summary.total;
    if (visible === null || total === null) {
      problems.push('AOI: no visibility samples after the ramp (run longer)');
    } else if (!(visible < total)) {
      problems.push(`AOI: median visible ${visible} is not below the median total ${total}`);
    }
    // M4.5: every path runs at the walking or the running speed (no third speed, no stale factor).
    if (summary.speeds.other > 0) {
      problems.push(
        `paths: ${summary.speeds.other} path(s) neither at walk nor run speed (${summary.speeds.otherSpeeds.join(', ')} m/s)`,
      );
    }
    // M4.6: steering has no paths; its acks must not move faster than the bot's speed.
    if (summary.steer.tooFast > 0) {
      problems.push(
        `steering: ${summary.steer.tooFast} ack interval(s) faster than the bot's speed (max ${summary.steer.maxSpeedMps.toFixed(3)} m/s)`,
      );
    }
  }
  const chatRejected = chatRejectedTotal(summary.chat);
  if (
    options.chatPerMinute !== undefined &&
    options.chatPerMinute > 0 &&
    options.chatPerMinute <= CHAT_ASSERT_MAX_PER_MINUTE &&
    chatRejected > 0
  ) {
    problems.push(
      `chat: ${chatRejected} line(s) rejected at --chat ${options.chatPerMinute} (${counts(summary.chat.rejected)})`,
    );
  }
  // M5: the inventory protocol must never skip a revision, and the InventoryService must not fail.
  if (summary.loot.gaps > 0) {
    problems.push(`inventory: ${summary.loot.gaps} revision gap(s) in inventory_delta`);
  }
  if (options.loot === true) {
    const failed = (summary.loot.rejected.failed ?? 0) + (summary.loot.rejected.busy ?? 0);
    if (failed > 0) {
      problems.push(`loot: ${failed} pickup(s) failed or busy (${counts(summary.loot.rejected)})`);
    }
    const inventoryRejected = Object.values(summary.loot.inventoryRejected).reduce(
      (a, b) => a + b,
      0,
    );
    if (inventoryRejected > 0) {
      problems.push(
        `inventory: ${inventoryRejected} unexpected inventory_rejected (${counts(summary.loot.inventoryRejected)})`,
      );
    }
  }
  if (options.far === true) {
    const { moves } = summary;
    const refused = FAR_REJECTIONS.filter((reason) => (moves.rejected[reason] ?? 0) > 0);
    if (refused.length > 0) {
      problems.push(
        `long walks: refused ${refused.map((r) => `${r} ${moves.rejected[r]}`).join(', ')}`,
      );
    }
    if (moves.routes === 0) problems.push('long walks: none started');
    if ((moves.routeEnded.interrupted ?? 0) > 0) {
      problems.push(`long walks: ${moves.routeEnded.interrupted} interrupted (leg not planned)`);
    }
    if (moves.routesStuck > 0) {
      problems.push(`long walks: ${moves.routesStuck} stopped before their destination`);
    }
  }
  if (summary.gather && summary.gather.arrived < summary.gather.bots) {
    const { arrived, bots } = summary.gather;
    problems.push(`gather: only ${arrived}/${bots} bots reached the waystone`);
  }
  if (summary.shop) problems.push(...shopProblems(summary.shop));
  if (summary.quests) problems.push(...questProblems(summary.quests));
  if (options.maxTickP99Ms !== undefined) {
    if (summary.tickP99Ms === null) {
      problems.push(
        `tick p99 unavailable${summary.metricsError ? ` (${summary.metricsError})` : ''}`,
      );
    } else if (summary.tickP99Ms > options.maxTickP99Ms) {
      problems.push(`tick p99 ${summary.tickP99Ms.toFixed(1)} ms > ${options.maxTickP99Ms} ms`);
    }
  }
  return problems;
}

const counts = (record: Readonly<Record<string, number>>): string => {
  const entries = Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return entries.length === 0 ? 'none' : entries.map(([k, v]) => `${k} ${v}`).join(', ');
};

const dist = (d: Distribution): string =>
  d.samples === 0 ? 'no samples' : `min ${d.min} / median ${d.median} / max ${d.max}`;

const gains = (g: LootGains): string =>
  `${g.picked} picked (${g.items} item(s), ${g.currency} money)`;

const metres = (value: number | null): string => (value === null ? 'n/a' : `${value.toFixed(3)} m`);

/** Human-readable summary lines (no credentials, no tokens). */
export function formatSummary(summary: RunSummary): string[] {
  const rejectedTotal = Object.values(summary.moves.rejected).reduce((a, b) => a + b, 0);
  const lines = [
    `bots: ${summary.joined}/${summary.bots} joined` +
      (summary.failed > 0 ? ` (failed: ${counts(summary.failures)})` : ''),
    `moves: ${summary.moves.sent} sent, ${summary.moves.paths} paths (${summary.moves.partial} partial), ` +
      `${rejectedTotal} rejected` +
      (rejectedTotal > 0 ? ` (${counts(summary.moves.rejected)})` : '') +
      `, detour ${summary.moves.rejected.detour ?? 0}, ${summary.moves.unanswered} unanswered`,
    ...(summary.moves.routes > 0
      ? [
          `long walks: ${summary.moves.routes} started, ${summary.moves.legs} next legs, ` +
            `${summary.moves.routesArrived} arrived, ${summary.moves.routesStuck} stuck, ` +
            `given up ${counts(summary.moves.routeEnded)}`,
        ]
      : []),
    `combat: ${summary.combat.attacks} attacks (${summary.combat.started} started), ` +
      `${summary.combat.kills} kills, ${summary.combat.deaths} deaths, ` +
      `${summary.combat.respawns} respawns, rejected ${counts(summary.combat.rejected)}`,
    `path speeds: walk ${summary.speeds.walk}, run ${summary.speeds.run}, other ${summary.speeds.other}` +
      (summary.speeds.other > 0 ? ` (${summary.speeds.otherSpeeds.join(', ')} m/s)` : '') +
      `, re-timed ${summary.speeds.retimed}; ${summary.running}/${summary.bots} bots run`,
    ...(summary.chat.sent > 0 || summary.chat.received > 0 || chatRejectedTotal(summary.chat) > 0
      ? [
          `chat: ${summary.chat.sent} sent, ${summary.chat.echoed} echoed, ${summary.chat.received} received, ` +
            `rejected ${counts(summary.chat.rejected)}`,
        ]
      : []),
    ...(summary.loot.sent > 0 ||
    summary.loot.picked > 0 ||
    Object.keys(summary.loot.autoRejected).length > 0
      ? [
          `loot: ${summary.loot.sent} pickups sent, ${summary.loot.picked} picked up ` +
            `(${summary.loot.items} item(s), ${summary.loot.currency} money), ` +
            `rejected ${counts(summary.loot.rejected)}, ${summary.loot.unanswered} unanswered; ` +
            `inventory ${summary.loot.inventories} full / ${summary.loot.deltas} deltas, ${summary.loot.gaps} gaps`,
          // M4.10: automatic vs. manual gains.
          `loot paths: auto ${gains(summary.loot.auto)}, manual ${gains(summary.loot.manual)}; ` +
            `auto rejected ${counts(summary.loot.autoRejected)}, ` +
            `busy during auto pickup ${summary.loot.busyWithAuto}; ` +
            `${summary.autoLootBots}/${summary.bots} bots auto-loot`,
        ]
      : []),
    ...(summary.skills.bots > 0
      ? [
          `skills: ${summary.skills.bots}/${summary.bots} bots, ${summary.skills.uses} uses ` +
            `(${summary.skills.approaches} walks into range), ` +
            `${summary.skills.hits} hits (${summary.skills.misses} missed), casts completed ` +
            `${summary.skills.castsCompleted} / interrupted ${summary.skills.castsInterrupted}, ` +
            `rejected ${counts(summary.skills.rejected)}`,
        ]
      : []),
    ...(summary.quests
      ? [
          `quests: ${summary.quests.bots}/${summary.bots} bots, ${summary.quests.trips} visits, ` +
            `${summary.quests.accepted} accepted, ${summary.quests.completed} handed in, ` +
            `${summary.quests.abandoned} abandoned, ${summary.quests.progressed} progress updates, ` +
            `rejected ${counts(summary.quests.rejected)}, NPC rejected ` +
            `${counts(summary.quests.npcRejected)}, ${summary.quests.unanswered} unanswered`,
        ]
      : []),
    ...(summary.shop
      ? [
          `shop: ${summary.shop.bots}/${summary.bots} bots, ${summary.shop.trips} trips, ` +
            `${summary.shop.opened} shops opened, ${summary.shop.sold} sales, ` +
            `${summary.shop.bought} purchases, ${summary.shop.boughtBack} buy-backs, ` +
            `rejected ${counts(summary.shop.shopRejected)}, NPC rejected ` +
            `${counts(summary.shop.npcRejected)}, closed ${counts(summary.shop.closed)}, ` +
            `${summary.shop.unanswered} unanswered`,
        ]
      : []),
    `errors: ${counts(summary.errors)}; drops ${summary.drops}; unexpected leaves ${summary.unexpectedLeaves}`,
    `visible players per bot: ${dist(summary.visible)} vs. total ${dist(summary.total)} (${summary.visible.samples} samples after the ramp)`,
  ];
  // M4.6: only runs with steering bots print the steering line.
  if (summary.steer.bots > 0) {
    const { steer } = summary;
    lines.splice(
      4,
      0,
      `steering: ${steer.bots}/${summary.bots} bots, ${steer.intents} intents, ` +
        `${steer.heartbeats} heartbeats, ${steer.releases} releases, ${steer.acks} acks, ` +
        `ended ${counts(steer.ended)} (expired ${steer.expired}), rejected ${counts(steer.rejected)}, ` +
        `wall violations ${steer.wallViolations} (${steer.slowed} slowed intervals), ` +
        `max speed ${steer.maxSpeedMps.toFixed(2)} m/s`,
      `steering prediction: ${steer.desync.compared} acks compared, ` +
        `p50 ${metres(steer.desync.p50)} / p95 ${metres(steer.desync.p95)} / ` +
        `p99 ${metres(steer.desync.p99)} / max ${metres(steer.desync.max)}, ` +
        `non-zero ${(steer.desync.nonZero * 100).toFixed(1)} %, snaps ${steer.desync.snaps}`,
    );
  }
  if (summary.spread) {
    const regions = Object.entries(summary.spread.regions)
      .map(([id, r]) => `${id} ${r.arrived}/${r.bots}`)
      .join(', ');
    lines.push(
      `spread: ${summary.spread.arrived}/${summary.spread.bots} bots reached their region ` +
        `(${regions}); waypoints reached ${summary.spread.reached}, skipped ${summary.spread.skipped}, ` +
        `restarts after a death ${summary.spread.restarts}`,
    );
  }
  if (summary.gather) {
    const { gather } = summary;
    lines.push(
      `gather: ${gather.arrived}/${gather.bots} bots reached the waystone, ${gather.travels} journeys, ` +
        `refused ${counts(gather.refused)}`,
    );
  }
  if (summary.bytesPerClientS !== undefined) {
    lines.push(`traffic to one client: ${(summary.bytesPerClientS / 1024).toFixed(1)} KiB/s`);
  }
  if (summary.rssPeakBytes !== undefined) {
    lines.push(`server RSS peak: ${(summary.rssPeakBytes / (1024 * 1024)).toFixed(0)} MiB`);
  }
  if (summary.tickP99Ms !== null) {
    const p95 = summary.tickP95Ms;
    const search = summary.searchTickP95Ms;
    lines.push(
      `tick p99: ${summary.tickP99Ms.toFixed(2)} ms` +
        (typeof p95 === 'number' ? `, p95: ${p95.toFixed(2)} ms` : '') +
        (typeof search === 'number' ? `, path search per tick p95: ${search.toFixed(2)} ms` : ''),
    );
  }
  if (summary.tickP99Ms === null && summary.metricsError)
    lines.push(`tick p99: unavailable (${summary.metricsError})`);
  lines.push(`duration: ${summary.durationS.toFixed(1)} s`);
  return lines;
}
