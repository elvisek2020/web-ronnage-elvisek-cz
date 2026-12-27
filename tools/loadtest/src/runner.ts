/**
 * Bot run orchestration (docs/milestones/M2.md §8.2): protocol check, ramped bot starts, periodic
 * visibility samples, optional tick p99 from the server metrics, consented leave, summary.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { PROTOCOL_VERSION } from '@ronnage/protocol';
import type { CollisionGrid } from '@ronnage/shared';
import { accountLogin } from './account-login';
import { BotApi, BotFailure } from './api';
import type { LoadtestOptions } from './args';
import { Bot } from './bot';
import { botCharacterName, botClassId, botEmail, botLabel, hash32 } from './identity';
import {
  fetchMetrics,
  histogramDelta,
  histogramQuantile,
  parseGauge,
  parseHistogram,
  RSS_GAUGE,
  SEARCH_TICK_HISTOGRAM,
  TICK_HISTOGRAM,
  type Histogram,
} from './metrics';
import { randomAppearance } from './appearance';
import { GatherError, gatherPlanOf, type GatherPlan } from './gather';
import { isAutoLootBot } from './loot';
import { botGridFor, farTargetsOf, seededRandom, type BotGrid, type Point } from './nav';
import { isRunningBot } from './run';
import { isQuestBot, questWorldOf } from './quests';
import { isShopBot, shopWorldOf } from './shop';
import { isSkillBot, type SkillInfo } from './skills';
import { zoneSeaOf, type ZoneSea } from './sea';
import { collisionGridFor, isSteeringBot } from './steer';
import { summarize, type RunSummary, type VisibilitySample } from './summary';
import { spreadRegionOf } from './world-routes';

/** Visibility sample interval (M2.md §8.2: every 5 s). */
export const SAMPLE_INTERVAL_MS = 5_000;
/** Progress line interval. */
const PROGRESS_INTERVAL_MS = 30_000;

export interface RunDeps {
  content: ContentBundle;
  password: string;
  /** Progress output (stderr in the CLI). */
  log: (line: string) => void;
}

/** The run could not start at all (server unreachable, protocol mismatch). */
export class RunError extends Error {
  override name = 'RunError';
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

interface TickHistograms {
  tick: Histogram | null;
  /** M4.15: path and route search time per tick. */
  search: Histogram | null;
}

async function tickHistograms(url: string): Promise<TickHistograms> {
  const text = await fetchMetrics(url);
  return {
    tick: parseHistogram(text, TICK_HISTOGRAM),
    search: parseHistogram(text, SEARCH_TICK_HISTOGRAM),
  };
}

export async function runBots(options: LoadtestOptions, deps: RunDeps): Promise<RunSummary> {
  const { log } = deps;
  const api = new BotApi(options.baseUrl);
  let meta;
  try {
    meta = await api.meta();
  } catch (error) {
    throw new RunError(error instanceof BotFailure ? error.message : String(error));
  }
  if (meta.protocolVersion !== PROTOCOL_VERSION) {
    throw new RunError(
      `server speaks protocol v${meta.protocolVersion}, the bots v${PROTOCOL_VERSION}`,
    );
  }
  const classIds = meta.classes.map((c) => c.id);
  if (classIds.length === 0) throw new RunError('the server offers no playable classes');
  log(
    `loadtest: ${options.bots} bots against ${options.baseUrl} (server ${meta.serverVersion}, ` +
      `protocol v${PROTOCOL_VERSION}), ${options.durationS} s, one start every ${options.rampMs} ms, ` +
      `run share ${options.runShare}, steer share ${options.steerShare}, chat ${options.chatPerMinute}/min per bot` +
      (options.skillShare > 0 ? `, skill share ${options.skillShare}` : '') +
      (options.autoLootShare < 1 ? `, auto-loot share ${options.autoLootShare}` : '') +
      (options.shopShare > 0 ? `, shop share ${options.shopShare}` : '') +
      (options.questShare > 0 ? `, quest share ${options.questShare}` : '') +
      (options.lagMs > 0 ? `, simulated steering round trip ${options.lagMs} ms` : '') +
      (options.spread ? ', spreading over the twelve regions' : '') +
      (options.far ? ', walking to waystones and areas of the whole zone' : '') +
      (options.gather ? `, gathering at the waystone ${options.gather}` : ''),
  );
  // M4.1: unverified bot accounts confirm their e-mail through the dev mail sink.
  const mailSinkUrl = meta.emailVerification.required ? options.mailSinkUrl : undefined;
  if (mailSinkUrl !== undefined) {
    log(`loadtest: e-mail verification required, unverified bots read links from ${mailSinkUrl}`);
  }

  let metricsError: string | undefined;
  let metricsStart: TickHistograms = { tick: null, search: null };
  if (options.metricsUrl !== undefined) {
    try {
      metricsStart = await tickHistograms(options.metricsUrl);
    } catch (error) {
      metricsError = error instanceof Error ? error.message : String(error);
      log(`loadtest: metrics unavailable at the start: ${metricsError}`);
    }
  }

  const grids = new Map<string, BotGrid>();
  const gridFor = (zoneId: string): BotGrid => {
    let grid = grids.get(zoneId);
    if (!grid) {
      grid = botGridFor(deps.content, zoneId);
      grids.set(zoneId, grid);
    }
    return grid;
  };
  // M4.15 `--far`: waystones and area centres of the zone, computed once.
  const farByZone = new Map<string, Point[]>();
  const farTargets = (zoneId: string): readonly Point[] => {
    let targets = farByZone.get(zoneId);
    if (!targets) {
      targets = farTargetsOf(deps.content, gridFor(zoneId));
      farByZone.set(zoneId, targets);
    }
    return targets;
  };
  // M6.3 `--gather`: a wrong stone ends the run before the first login.
  const { gather } = options;
  if (gather !== undefined) {
    try {
      for (const zoneId of Object.keys(deps.content.zones)) {
        gatherPlanOf(deps.content, zoneId, gather);
      }
    } catch (error) {
      throw new RunError(error instanceof GatherError ? error.message : String(error));
    }
  }
  // M4.6: collision grids for the wall assertion of steering bots.
  const collisions = new Map<string, CollisionGrid>();
  const collisionFor = (zoneId: string): CollisionGrid => {
    let grid = collisions.get(zoneId);
    if (!grid) {
      grid = collisionGridFor(deps.content, zoneId);
      collisions.set(zoneId, grid);
    }
    return grid;
  };

  // P1: the sea for the prediction of steering bots, opened once.
  const seas = new Map<string, ZoneSea | null>();
  const seaFor = (zoneId: string): ZoneSea | null => {
    let sea = seas.get(zoneId);
    if (sea === undefined) seas.set(zoneId, (sea = zoneSeaOf(deps.content, zoneId)));
    return sea;
  };

  // M7: what the skill bots need to pick a damage skill (target and effect kinds).
  const skillCatalog: Record<string, SkillInfo> = {};
  for (const [id, skill] of Object.entries(deps.content.skills)) {
    skillCatalog[id] = {
      target: skill.target,
      effects: skill.effects.map((e) => ({ kind: e.kind })),
    };
  }

  // M6: traders, items and prices for the trading bots.
  const shopWorld = shopWorldOf(deps.content);
  const questWorld = questWorldOf(deps.content);

  const startedMs = Date.now();
  const endMs = startedMs + options.durationS * 1000;
  const prefixSeed = hash32(options.prefix);
  const bots: Bot[] = [];
  const starts: Promise<void>[] = [];
  const samples: VisibilitySample[] = [];
  let settled = false;
  // M6.3: bytes per client from the end of the ramp on.
  let trafficFrom: { atMs: number; bytes: number } | undefined;
  const receivedBytes = () => bots.reduce((sum, bot) => sum + bot.bytesReceived, 0);

  // M6.2: the server RSS is sampled with the visibility samples (peak over the run).
  let rssPeakBytes: number | undefined;
  const sampleRss = async () => {
    if (options.metricsUrl === undefined) return;
    try {
      const rss = parseGauge(await fetchMetrics(options.metricsUrl), RSS_GAUGE);
      if (rss !== null) rssPeakBytes = Math.max(rssPeakBytes ?? 0, rss);
    } catch {
      // A failed sample is not a run failure (the tick p99 reports metrics errors).
    }
  };
  void sampleRss();
  let rssTick = 0;
  const sampler = setInterval(() => {
    for (const bot of bots) {
      const sample = bot.sample(settled);
      if (sample) samples.push(sample);
    }
    if (++rssTick % 2 === 0) void sampleRss();
  }, SAMPLE_INTERVAL_MS);
  const progress = setInterval(() => {
    const joined = bots.filter((b) => b.report.joined).length;
    const sent = bots.reduce((sum, b) => sum + b.report.walk.sent, 0);
    // M4.6: steering bots send no move_to; their new intents count instead.
    const steered = bots.reduce((sum, b) => sum + (b.report.steer?.intents ?? 0), 0);
    const said = bots.reduce((sum, b) => sum + b.report.chat.sent, 0);
    log(
      `loadtest: ${((Date.now() - startedMs) / 1000).toFixed(0)} s: ${joined}/${options.bots} joined, ${sent} moves sent` +
        (options.steerShare > 0 ? `, ${steered} steer intents` : '') +
        (options.chatPerMinute > 0 ? `, ${said} chat lines sent` : ''),
    );
  }, PROGRESS_INTERVAL_MS);

  try {
    for (let index = 0; index < options.bots; index++) {
      await sleep(startedMs + index * options.rampMs - Date.now());
      const classId = botClassId(classIds, index);
      // M4.3: a separate stream, so the walk of a bot does not depend on the catalog size.
      const appearanceRandom = seededRandom(
        (prefixSeed ^ Math.imul(index + 1, 0x85ebca6b) ^ 0x4d343300) >>> 0,
      );
      const bot = new Bot({
        index,
        label: botLabel(options.prefix, index),
        login: accountLogin({
          email: botEmail(options.prefix, index),
          password: deps.password,
          characterName: botCharacterName(options.prefix, index),
          classId,
          appearance: randomAppearance(meta.appearance, classId, appearanceRandom),
          api,
          mailSinkUrl,
        }),
        baseUrl: options.baseUrl,
        wanderRadiusM: options.wanderRadiusM,
        attack: options.attack,
        loot: options.loot,
        autoLoot: isAutoLootBot(index, options.autoLootShare),
        currencyId: deps.content.balance.currency.id,
        run: isRunningBot(index, options.runShare),
        chatPerMinute: options.chatPerMinute,
        steer: isSteeringBot(index, options.steerShare),
        lagMs: options.lagMs,
        ...(isSkillBot(index, options.skillShare, classIds.length) ? { skillCatalog } : {}),
        ...(isShopBot(index, options.shopShare) ? { shopWorld } : {}),
        ...(questWorld && isQuestBot(index, options.questShare) ? { questWorld } : {}),
        ...(options.spread ? { spreadRegion: spreadRegionOf(index) } : {}),
        ...(options.far ? { farTargets } : {}),
        ...(gather === undefined
          ? {}
          : {
              gatherFor: (zoneId: string): GatherPlan => gatherPlanOf(deps.content, zoneId, gather),
            }),
        random: seededRandom((prefixSeed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0),
        gridFor,
        collisionFor,
        seaFor,
        log,
      });
      bots.push(bot);
      starts.push(bot.start());
    }
    void Promise.all(starts).then(() => {
      settled = true;
      trafficFrom = { atMs: Date.now(), bytes: receivedBytes() };
      const joined = bots.filter((b) => b.report.joined).length;
      log(
        `loadtest: ramp done after ${((Date.now() - startedMs) / 1000).toFixed(1)} s, ${joined}/${options.bots} joined`,
      );
    });
    await sleep(endMs - Date.now());
    await Promise.all(starts);
  } finally {
    clearInterval(sampler);
    clearInterval(progress);
  }

  let tickP99Ms: number | null = null;
  let tickP95Ms: number | null = null;
  let searchTickP95Ms: number | null = null;
  if (options.metricsUrl !== undefined) {
    try {
      const end = await tickHistograms(options.metricsUrl);
      if (end.tick === null) metricsError = `no ${TICK_HISTOGRAM} histogram in the metrics`;
      else {
        const delta = histogramDelta(metricsStart.tick, end.tick);
        tickP99Ms = histogramQuantile(delta, 0.99);
        tickP95Ms = histogramQuantile(delta, 0.95);
      }
      if (end.search !== null) {
        searchTickP95Ms = histogramQuantile(histogramDelta(metricsStart.search, end.search), 0.95);
      }
    } catch (error) {
      metricsError = error instanceof Error ? error.message : String(error);
    }
  }

  const joinedBots = bots.filter((bot) => bot.report.joined).length;
  const trafficS = trafficFrom ? (Date.now() - trafficFrom.atMs) / 1000 : 0;
  const bytesPerClientS =
    trafficFrom && trafficS >= 10 && joinedBots > 0
      ? (receivedBytes() - trafficFrom.bytes) / trafficS / joinedBots
      : undefined;

  await sampleRss();
  await Promise.all(bots.map((bot) => bot.stop()));
  const extra: {
    tickP99Ms: number | null;
    metricsError?: string;
    durationS: number;
    rssPeakBytes?: number;
    tickP95Ms: number | null;
    searchTickP95Ms: number | null;
    bytesPerClientS?: number;
  } = {
    tickP99Ms,
    tickP95Ms,
    searchTickP95Ms,
    durationS: (Date.now() - startedMs) / 1000,
  };
  if (metricsError !== undefined) extra.metricsError = metricsError;
  if (rssPeakBytes !== undefined) extra.rssPeakBytes = rssPeakBytes;
  if (bytesPerClientS !== undefined) extra.bytesPerClientS = bytesPerClientS;
  return summarize(
    bots.map((bot) => bot.report),
    samples,
    extra,
  );
}
