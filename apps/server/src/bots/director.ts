/**
 * M4.19 (ADR 0064, docs/milestones/M4.19.md §2–§4): the plan of the server's bots (see `BotsDirector`).
 *
 * One clock for everything: `settle(nowMs)` brings the state to `now` (end of the life, steps and the end of
 * a load test) and tells the listeners when the plan changed. Every question asks it first, so nothing
 * depends on a room that ticks. All state is in memory; the database gets the wish and the reports, a write
 * that failed is tried again.
 */
import type { BotsContent, ContentBundle } from '@ronnage/content-schema';
import {
  BOTS_LIMITS,
  type BotsLoadOutcome,
  type BotsLoadPlace,
  type BotsLoadStep,
  PROTOCOL_VERSION,
} from '@ronnage/protocol';
import {
  BOTS_API_LIMITS,
  type BotsPlan,
  type BotsSyncRequest,
  type BotsSyncResponse,
} from '@ronnage/protocol/bots-service';
import { characterNameKey } from '@ronnage/shared';
import type { AccessTokenService } from '../auth/types';
import { CharacterDeletionGate } from '../characters/presence-gate';
import type { CharacterSaveBarrier } from '../characters/save-barrier';
import { localParts } from '../events/schedule';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import { BOT_PLAN_MODES } from '../metrics/bot-metrics';
import { LoadGuard, PROCESS_METERS, type StepMeters, StepRecorder } from './load-recorder';
import { hasWrittenName, newBotCharacter, newBotInput, writtenBotNames } from './roster';
import type {
  BotProfile,
  BotRepository,
  BotsAnchor,
  BotsChangeOutcome,
  BotsDirector,
  BotsLifeWish,
  ZoneBotsView,
} from './types';

export interface BotsDirectorDeps {
  readonly repository: BotRepository;
  readonly tokens: Pick<AccessTokenService, 'issueBot'>;
  /** The whole bundle (classes, zones, appearance, names) and its part `bots`. */
  readonly content: ContentBundle;
  readonly rules: BotsContent;
  readonly zoneId: string;
  /** What a compatible service was built from. */
  readonly contentHash: string;
  readonly serverVersion: string;
  /** Time a tick may take (ms). */
  readonly budgetMs: number;
  readonly metrics: ServerMetrics;
  readonly logger: Logger;
  /** Wall clock (epoch ms). */
  readonly now: () => number;
  /** Tests: what a load test measures this process with. */
  readonly meters?: StepMeters;
  /** Who is in the world, and who may not come in while its character is retired (ADR 0042). */
  readonly gate?: CharacterDeletionGate;
  /** The last save of a character that just left. */
  readonly saves?: Pick<CharacterSaveBarrier, 'waitFor'>;
  /** Tests: waiting without a real clock. */
  readonly pause?: (ms: number) => Promise<void>;
}

/** After the clock or the admin lowered the life, the bots leave one by one; who is still here then, goes. */
export const LEAVE_GRACE_MS = 5 * 60_000;
/**
 * A person who left keeps the place for this long, a bot gets it only then: who drops and comes back, or looks at
 * another character, moves nobody. A place for a person who comes is made at once.
 */
export const PLACE_KEPT_MS = 3 * 60_000;
/** The bots that start again must be out of the world, and their service must know; together under 10 s (the panel waits). */
const RESET_WAIT = { stepMs: 100, steps: 60, saveMs: 2000 } as const;
/** A load test ends when its character is out of the world for this long (a reload is shorter). */
export const ANCHOR_AWAY_MS = 30_000;
/** Shortest measurement of an unfinished step that is worth a row. */
const MIN_PARTIAL_MS = 10_000;
const ERROR_WINDOW_MS = 10 * 60_000;
const ERROR_BUCKET_MS = 60_000;
/** Distinct reasons kept per minute; the rest is `other`. */
const MAX_REASONS = 20;
const SENT_REASONS = 5;
const RETRY_MS = 10_000;

interface LoadStep {
  readonly place: BotsLoadPlace;
  readonly count: number;
  readonly ms: number;
}

interface LoadRun {
  readonly id: string;
  readonly anchor: BotsAnchor;
  readonly steps: readonly LoadStep[];
  readonly startedAtMs: number;
  readonly guard: LoadGuard;
  index: number;
  stepAtMs: number;
  recorder: StepRecorder;
  done: BotsLoadStep[];
  anchorSeenAtMs: number;
}

/** `hours` null = always; `from` above `to` = over midnight. Whole hours of the wall clock. */
export function isAwake(wish: Pick<BotsLifeWish, 'hours'>, nowMs: number, zone: string): boolean {
  if (wish.hours === null) return true;
  const { from, to } = wish.hours;
  const { hour } = localParts(nowMs, zone);
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** Steps of a test over `count` bots and `minutes`; shares are rounded up. */
export function loadStepsOf(
  rules: BotsContent['load'],
  count: number,
  minutes: number,
): LoadStep[] {
  return rules.steps.map((step) => ({
    place: step.place,
    count: Math.min(BOTS_LIMITS.maxBots, Math.ceil(step.bots * count)),
    ms: step.time * minutes * 60_000,
  }));
}

const OFF: BotsPlan = { mode: 'off', count: 0 };

export function createBotsDirector(deps: BotsDirectorDeps): BotsDirector {
  const { repository, rules, metrics, now } = deps;
  const log = deps.logger.child({ component: 'bots' });
  const meters = deps.meters ?? PROCESS_METERS;
  const gate = deps.gate ?? new CharacterDeletionGate();
  const pause = deps.pause ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  let life: BotsLifeWish = {
    on: false,
    count: rules.life.defaults.count,
    hours: { ...rules.life.defaults.hours },
    regions: [],
    endsAt: null,
  };
  let load: LoadRun | null = null;
  /** `startLoad` waits for the database; `cancelled` by a stop meanwhile. */
  let starting: { cancelled: boolean } | null = null;
  let stopped = false;
  /** The bots are starting again (`reset`): nobody is wanted until it is done. */
  let resetting = false;

  const bySlot = new Map<number, BotProfile>();
  const slots = new Map<string, number>();
  /** Characters bots of this process had before they started again. */
  const retired = new Set<string>();
  let service: {
    atMs: number;
    version: string;
    compatible: boolean;
    joining: number;
  } | null = null;
  let view: ZoneBotsView | null = null;
  /**
   * The most people of the last `PLACE_KEPT_MS` as a staircase: every entry is higher than the next one, `atMs`
   * = when there were last that many. The first one counts.
   */
  const crowd: { people: number; atMs: number }[] = [];

  /** Bots above the plan may stay until then (only after a gradual change). */
  let graceUntilMs = 0;
  /**
   * The life was switched off without a hurry (automatic end, „Vypnout“): until then the plan stays `life`
   * with nobody wanted, so the service lets them go one by one. `off` would mean all at once.
   */
  let fadeUntilMs = 0;
  let said = { mode: 'off', count: 0, step: '' };
  const listeners = new Set<(change: 'plan' | 'report') => void>();

  /** Failures by minute and reason. */
  let failures: { atMs: number; reasons: Map<string, number> }[] = [];

  // --- database ------------------------------------------------------------------------------

  /** Writes run one after another. */
  let writes: Promise<unknown> = Promise.resolve();
  /** What the database still has to learn, by name. */
  const owed = new Map<string, () => Promise<void>>();
  let retryAtMs = 0;

  const inOrder = <T>(task: () => Promise<T>): Promise<T> => {
    const run = writes.then(task);
    writes = run.catch(() => {});
    return run;
  };

  /** Must reach the database, now or later; the newest task of a name wins. Never rejects. */
  function owe(name: string, task: () => Promise<void>): Promise<void> {
    owed.set(name, task);
    return inOrder(async () => {
      if (owed.get(name) !== task) return;
      try {
        await task();
        if (owed.get(name) === task) owed.delete(name);
      } catch (err) {
        log.error({ err: loggableError(err), what: name }, 'bots: write failed, will try again');
      }
    });
  }

  function retryOwed(nowMs: number): void {
    if (owed.size === 0 || nowMs < retryAtMs) return;
    retryAtMs = nowMs + RETRY_MS;
    for (const [name, task] of [...owed]) void owe(name, task);
  }

  // --- the plan ------------------------------------------------------------------------------

  function sawPeople(people: number, nowMs: number): void {
    while ((crowd.at(-1)?.people ?? Infinity) <= people) crowd.pop();
    crowd.push({ people, atMs: nowMs });
  }

  /** Places that belong to people: those who are here, and for a while those who were. */
  function placesOfPeople(nowMs: number): number {
    while (crowd.length > 1 && nowMs - (crowd[0]?.atMs ?? 0) >= PLACE_KEPT_MS) crowd.shift();
    return crowd[0]?.people ?? 0;
  }

  /** People come first, the bots fill what is left of the wanted number. */
  const lifeCount = (nowMs: number): number =>
    life.on && isAwake(life, nowMs, rules.timezone)
      ? Math.max(0, Math.min(BOTS_LIMITS.maxBots, life.count - placesOfPeople(nowMs)))
      : 0;

  function currentPlan(nowMs: number): BotsPlan {
    if (stopped || resetting) return OFF;
    const step = load?.steps[load.index];
    if (step) {
      const anchor = step.place === 'gathered' && view?.anchor ? { ...view.anchor } : null;
      return { mode: 'load', count: step.count, place: step.place, anchor };
    }
    if (!life.on && nowMs >= fadeUntilMs) return OFF;
    return { mode: 'life', count: lifeCount(nowMs), regions: [...life.regions] };
  }

  /** Compares the plan with the last one told; `gradual` = nobody has to run. */
  function announce(nowMs: number, gradual: boolean): void {
    const plan = currentPlan(nowMs);
    const step = load ? `${load.id}:${load.index}` : '';
    const { mode, count } = plan;
    if (mode === said.mode && count === said.count && step === said.step) return;
    if (!gradual || mode === 'load' || said.mode === 'load') graceUntilMs = 0;
    else if (count < said.count) graceUntilMs = nowMs + LEAVE_GRACE_MS;
    said = { mode, count, step };
    metrics.bots.wanted.set(count);
    for (const known of BOT_PLAN_MODES)
      metrics.bots.mode.set({ mode: known }, known === mode ? 1 : 0);
    log.info({ mode, count, step: load?.index }, 'bots: plan changed');
    tell('plan');
  }

  function tell(change: 'plan' | 'report'): void {
    for (const listener of [...listeners]) {
      try {
        listener(change);
      } catch (err) {
        log.error({ err: loggableError(err) }, 'bots: listener failed');
      }
    }
  }

  /** Brings everything to `nowMs`. */
  function settle(nowMs: number): void {
    if (life.on && life.endsAt !== null && life.endsAt.getTime() <= nowMs) {
      life = { ...life, on: false, endsAt: null };
      fadeUntilMs = nowMs + LEAVE_GRACE_MS;
      saveLife('clock', nowMs);
    }
    while (load) {
      const step = load.steps[load.index];
      if (!step || nowMs < load.stepAtMs + step.ms) break;
      const endedAtMs = load.stepAtMs + step.ms;
      if (load.index === load.steps.length - 1) {
        void endLoad('finished', nowMs);
        break;
      }
      const run = load;
      run.done.push(run.recorder.finish(nowMs));
      run.index++;
      run.stepAtMs = endedAtMs;
      run.recorder = recorderOf(run.steps, run.index, nowMs);
      const steps = [...run.done];
      void owe(`steps:${run.id}`, () => repository.saveSteps(run.id, steps));
    }
    announce(nowMs, true);
    retryOwed(nowMs);
  }

  const saveLife = (by: string, nowMs: number): void => {
    const wish = life;
    void owe('life', () => repository.saveLife(wish, by, new Date(nowMs)));
  };

  // --- load test -----------------------------------------------------------------------------

  function recorderOf(steps: readonly LoadStep[], index: number, nowMs: number): StepRecorder {
    const step = steps[index] ?? { place: 'none' as const, count: 0, ms: 0 };
    return new StepRecorder(
      {
        place: step.place,
        count: step.count,
        startedAtMs: nowMs,
        // At least half of a short step is measured.
        settleMs: Math.min(rules.load.settle_s * 1000, step.ms / 2),
      },
      meters,
    );
  }

  /** The plan changes at once, the report is stored after it. */
  function endLoad(outcome: BotsLoadOutcome, nowMs: number): Promise<void> {
    const run = load;
    if (!run) return Promise.resolve();
    load = null;
    run.guard.stop();
    // The step the server could not carry is what the test was for, however short it was.
    const always = outcome === 'finished' || outcome === 'guard';
    if (always || run.recorder.measuredMs(nowMs) >= MIN_PARTIAL_MS) {
      run.done.push(run.recorder.finish(nowMs));
    } else {
      run.recorder.dispose();
    }
    metrics.bots.loadRuns.inc({ outcome });
    log.info({ run: run.id, outcome, steps: run.done.length }, 'bots: load test ended');
    announce(nowMs, false);
    owed.delete(`steps:${run.id}`);
    return owe(`end:${run.id}`, async () => {
      await repository.endRun(run.id, outcome, run.done, new Date(nowMs));
      tell('report');
    });
  }

  // --- service -------------------------------------------------------------------------------

  const silentFor = (nowMs: number): number => (service ? nowMs - service.atMs : Infinity);

  function serviceState(nowMs: number): 'none' | 'ok' | 'silent' | 'outdated' {
    if (!service) return 'none';
    if (silentFor(nowMs) >= BOTS_API_LIMITS.silentAfterMs) return 'silent';
    return service.compatible ? 'ok' : 'outdated';
  }

  function failed(reason: string, count: number, nowMs: number): void {
    load?.recorder.failed(count);
    failures = failures.filter(({ atMs }) => nowMs - atMs < ERROR_WINDOW_MS);
    let bucket = failures.at(-1);
    if (!bucket || nowMs - bucket.atMs >= ERROR_BUCKET_MS) {
      bucket = { atMs: nowMs, reasons: new Map() };
      failures.push(bucket);
    }
    const { reasons } = bucket;
    const key = reasons.has(reason) || reasons.size < MAX_REASONS ? reason : 'other';
    reasons.set(key, (reasons.get(key) ?? 0) + count);
  }

  function recentErrors(nowMs: number): { reason: string; count: number }[] {
    const total = new Map<string, number>();
    for (const { atMs, reasons } of failures) {
      if (nowMs - atMs >= ERROR_WINDOW_MS) continue;
      for (const [reason, count] of reasons) total.set(reason, (total.get(reason) ?? 0) + count);
    }
    return [...total]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count || (a.reason < b.reason ? -1 : 1))
      .slice(0, SENT_REASONS);
  }

  // --- slots ---------------------------------------------------------------------------------

  const remember = (profile: BotProfile): void => {
    bySlot.set(profile.slot, profile);
    slots.set(profile.characterId, profile.slot);
  };
  /** The slot has (or may have) another character now; the old one was a bot all the same. */
  const forget = (profile: BotProfile): void => {
    bySlot.delete(profile.slot);
    slots.delete(profile.characterId);
    retired.add(profile.characterId);
  };
  /** Tries the written names in order; null = every one of them is taken. */
  async function renamed(profile: BotProfile): Promise<BotProfile | null> {
    for (const to of writtenBotNames(deps.content, rules.roster, profile.slot)) {
      const outcome = await repository.rename(profile, to);
      if (outcome === 'renamed') return { ...profile, name: to.name };
      if (outcome === 'gone') return null;
    }
    return null;
  }
  /**
   * Reads the slots. A bot this process does not know yet cannot be in the world (`admits` refuses it), so
   * one without a written name gets it here, before it is remembered. A bot that has one is left alone, so
   * nothing happens at the next start. A failure costs nobody the bot: it keeps its name until then.
   */
  const readProfiles = async (): Promise<void> => {
    let changed = 0;
    let kept = 0;
    let failure: unknown = null;
    for (const profile of await repository.profiles()) {
      if (bySlot.has(profile.slot)) continue;
      let known = profile;
      if (rules.roster.names && !hasWrittenName(rules.roster, profile.name)) {
        try {
          const next = failure === null ? await renamed(profile) : null;
          if (next) {
            known = next;
            changed++;
          } else kept++;
        } catch (err) {
          failure = err;
          kept++;
        }
      }
      remember(known);
    }
    if (failure !== null) {
      log.error({ err: loggableError(failure), changed, kept }, 'bots: renaming failed');
    } else if (changed + kept > 0) {
      log.info({ changed, kept }, 'bots: names from the list');
    }
  };

  /** One creation or reading of the slots at a time; a slot known meanwhile is only returned. */
  let creations: Promise<unknown> = Promise.resolve();
  const inCreations = <T>(task: () => Promise<T>): Promise<T> => {
    const run = creations.then(task);
    creations = run.catch(() => {});
    return run;
  };
  function profileOf(slot: number): Promise<BotProfile> {
    const known = bySlot.get(slot);
    if (known) return Promise.resolve(known);
    return inCreations(async () => {
      for (let attempt = 0; ; attempt++) {
        const ready = bySlot.get(slot);
        if (ready) return ready;
        const input = newBotInput(deps.content, rules.roster, slot, attempt);
        if (input === null) throw new Error(`bots: no free name for slot ${slot}`);
        if (input === 'skip') continue;
        const created = await repository.create(input, new Date(now()));
        if (created.ok) {
          remember(created.profile);
          log.info({ slot, characterId: created.profile.characterId }, 'bots: new traveller');
          return created.profile;
        }
        // Written by a start that could not read it back: the database knows the slot, we do not.
        if (created.reason === 'slot_taken') await readProfiles();
      }
    });
  }

  // --- starting again ------------------------------------------------------------------------

  /** Every bot is out of the world and saved, and the service was told that nobody is wanted. */
  async function everybodyLeft(
    profiles: readonly BotProfile[],
    lastCall: typeof service,
  ): Promise<boolean> {
    const isHere = () => profiles.some(({ characterId }) => gate.isPresent(characterId));
    // A service that has not heard it would send them all back at once instead of one by one. Any call after `lastCall` was told, also one in the
    // same millisecond: by the clock it looked like one from before, and everybody waited for the next.
    const isTold = () => service !== lastCall || serviceState(now()) !== 'ok';
    for (let step = 0; step < RESET_WAIT.steps && (isHere() || !isTold()); step++) {
      await pause(RESET_WAIT.stepMs);
    }
    if (isHere()) return false;
    const { saves } = deps;
    if (saves) {
      await Promise.all(
        profiles.map(({ accountId }) => saves.waitFor(accountId, RESET_WAIT.saveMs)),
      );
    }
    return true;
  }

  /** Null = somebody is (again) in the world, nothing was changed. */
  async function restartAll(profiles: readonly BotProfile[]): Promise<BotProfile[] | null> {
    const { content } = deps;
    const marks: ((committed: boolean) => void)[] = [];
    let done = false;
    try {
      const renewed = await repository.restart(
        profiles.map((profile) => ({
          profile,
          character: newBotCharacter(content, rules.roster, profile.slot, {
            name: profile.name,
            nameKey: characterNameKey(profile.name),
          }),
        })),
        (characterId) => {
          const finish = gate.tryBeginDelete(characterId);
          if (finish) marks.push(finish);
          return finish !== null;
        },
      );
      done = renewed !== null;
      return renewed;
    } finally {
      for (const finish of marks) finish(done);
    }
  }

  /** Changes of the wish by staff in order: only the last one counts. */
  let wishes = 0;
  /** `setLife` calls that wait for the database. */
  let wishesOnTheWay = 0;

  const director: BotsDirector = {
    async start() {
      const read = async () => {
        // A retry may come after the first test already started.
        const closed = load || starting ? 0 : await repository.closeOpenRuns(new Date(now()));
        if (closed > 0) {
          metrics.bots.loadRuns.inc({ outcome: 'restart' });
          log.warn('bots: a load test was running when the server ended');
        }
        await inCreations(readProfiles);
        const stored = await repository.life();
        // Somebody may have decided while the database was away.
        if (stored && wishes === 0) life = stored;
      };
      await owe('start', read);
      settle(now());
      log.info({ slots: bySlot.size, life: life.on, most: life.count }, 'bots: director ready');
    },

    async stop() {
      if (load) await endLoad('closed', now());
      stopped = true;
      if (starting) starting.cancelled = true;
      announce(now(), false);
      await writes;
    },

    sync(request: BotsSyncRequest): BotsSyncResponse {
      const nowMs = now();
      const compatible =
        request.protocolVersion === PROTOCOL_VERSION && request.contentHash === deps.contentHash;
      if (service?.version !== request.version || service.compatible !== compatible) {
        log.info({ version: request.version, compatible }, 'bots: service calls');
      }
      service = {
        atMs: nowMs,
        version: request.version,
        compatible,
        joining: request.bots.filter((bot) => bot.state === 'joining').length,
      };
      for (const { reason, count } of request.errors) failed(reason, count, nowMs);
      settle(nowMs);
      return {
        compatible,
        pollMs: BOTS_API_LIMITS.pollMs,
        plan: compatible ? currentPlan(nowMs) : OFF,
      };
    },

    async session(slot) {
      if (stopped || view?.closed) return { ok: false, error: 'closed' };
      if (service?.compatible === false || slot >= director.plan().count) {
        return { ok: false, error: 'not_wanted' };
      }
      const { accountId, characterId, name, classId } = await profileOf(slot);
      const { token, expiresInS } = await deps.tokens.issueBot(
        accountId,
        BOTS_API_LIMITS.accessTokenTtlS,
      );
      return {
        ok: true,
        session: { accessToken: token, expiresInS, characterId, name, classId },
      };
    },

    plan() {
      const nowMs = now();
      settle(nowMs);
      return currentPlan(nowMs);
    },

    admits(characterId, present) {
      const { count } = director.plan();
      const slot = slots.get(characterId);
      const wanted =
        slot !== undefined && slot < count && present < Math.min(count, BOTS_LIMITS.maxBots);
      if (!wanted) failed('join_refused', 1, now());
      return wanted;
    },

    mayStay(characterId) {
      const nowMs = now();
      settle(nowMs);
      const slot = slots.get(characterId);
      return slot !== undefined && (slot < currentPlan(nowMs).count || nowMs < graceUntilMs);
    },

    slotOf: (characterId) => slots.get(characterId) ?? null,
    isBot: (characterId) => slots.has(characterId) || retired.has(characterId),
    anchor: () => load?.anchor ?? null,

    observe(next) {
      const nowMs = now();
      view = next;
      sawPeople(next.players, nowMs);
      const run = load;
      if (run) {
        if (next.anchor) run.anchorSeenAtMs = nowMs;
        run.recorder.sample({ nowMs, bots: next.online, players: next.players });
        void metrics.msgsIn.get().then(({ values }) => {
          run.recorder.counted(values[0]?.value ?? 0, nowMs);
        });
        const trouble = run.guard.check(nowMs);
        if (next.closed) void endLoad('closed', nowMs);
        else if (trouble) void endLoad('guard', nowMs);
        else if (silentFor(nowMs) >= BOTS_API_LIMITS.lostAfterMs)
          void endLoad('service_lost', nowMs);
        else if (nowMs - run.anchorSeenAtMs >= ANCHOR_AWAY_MS) void endLoad('anchor_left', nowMs);
      }
      settle(nowMs);
    },

    stepped(stepMs) {
      if (!load) return;
      load.recorder.tick(stepMs);
      load.guard.tick(stepMs);
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    status() {
      const nowMs = now();
      settle(nowMs);
      const plan = currentPlan(nowMs);
      const run = load;
      const step = run?.steps[run.index];
      const left = (untilMs: number) => Math.max(0, Math.round(untilMs - nowMs));
      const state = serviceState(nowMs);
      return {
        service: {
          state,
          lastContactMs: service ? Math.max(0, nowMs - service.atMs) : null,
          version: service?.version ?? null,
        },
        life: {
          on: life.on,
          count: life.count,
          hours: life.hours ? { ...life.hours } : null,
          regions: [...life.regions],
          remainingMs: life.endsAt ? left(life.endsAt.getTime()) : null,
          awake: isAwake(life, nowMs, rules.timezone),
        },
        load:
          run && step
            ? {
                anchor: run.anchor.name,
                step: run.index,
                steps: run.steps.map(({ place, count }) => ({ place, count })),
                stepRemainingMs: left(run.stepAtMs + step.ms),
                remainingMs: left(run.startedAtMs + run.steps.reduce((sum, s) => sum + s.ms, 0)),
              }
            : null,
        wanted: plan.count,
        joining: state === 'ok' ? (service?.joining ?? 0) : 0,
        kept: Math.max(0, placesOfPeople(nowMs) - (view?.players ?? 0)),
        resetting,
        errors: recentErrors(nowMs),
      };
    },

    async setLife(wish, by): Promise<BotsChangeOutcome> {
      const mine = ++wishes;
      const next: BotsLifeWish = {
        ...wish,
        regions: [...new Set(wish.regions)],
        endsAt: wish.on ? wish.endsAt : null,
      };
      // A stop that still waits to be written stays owed until a newer wish really is in the database.
      const before = owed.get('life');
      wishesOnTheWay++;
      try {
        await inOrder(async () => {
          await repository.saveLife(next, by, new Date(now()));
          if (before && owed.get('life') === before) owed.delete('life');
        });
      } catch (err) {
        log.error({ err: loggableError(err) }, 'bots: the wish was not stored');
        return { ok: false, reason: 'error' };
      } finally {
        wishesOnTheWay--;
      }
      if (mine === wishes) {
        const nowMs = now();
        if (life.on && !next.on) fadeUntilMs = nowMs + LEAVE_GRACE_MS;
        life = next;
        settle(nowMs);
      }
      return { ok: true };
    },

    async startLoad({ count, minutes }, anchor, by): Promise<BotsChangeOutcome> {
      settle(now());
      if (load || starting) return { ok: false, reason: 'bots_load_running' };
      if (resetting) return { ok: false, reason: 'bots_reset_running' };
      if (stopped || serviceState(now()) !== 'ok') {
        return { ok: false, reason: 'bots_service_offline' };
      }
      const mark = (starting = { cancelled: false });
      try {
        const run = {
          startedBy: by,
          count,
          minutes,
          serverVersion: deps.serverVersion,
          budgetMs: deps.budgetMs,
        };
        const id = await inOrder(async () => {
          const at = new Date(now());
          const first = await repository.startRun(run, at);
          if (first !== null) return first;
          // Only this process runs tests: an open row is one whose end could not be written.
          await repository.closeOpenRuns(at);
          return repository.startRun(run, at);
        });
        if (id === null) return { ok: false, reason: 'error' };
        const nowMs = now();
        const steps = loadStepsOf(rules.load, count, minutes);
        load = {
          id,
          anchor,
          steps,
          startedAtMs: nowMs,
          guard: new LoadGuard(rules.load.guard, meters.loop()),
          index: 0,
          stepAtMs: nowMs,
          recorder: recorderOf(steps, 0, nowMs),
          done: [],
          anchorSeenAtMs: nowMs,
        };
        if (mark.cancelled) {
          await endLoad('stopped', nowMs);
          return { ok: false, reason: 'bots_not_running' };
        }
        log.info({ run: id, count, minutes }, 'bots: load test started');
        announce(nowMs, false);
        return { ok: true };
      } catch (err) {
        log.error({ err: loggableError(err) }, 'bots: the load test did not start');
        return { ok: false, reason: 'error' };
      } finally {
        starting = null;
      }
    },

    async halt(what, by): Promise<BotsChangeOutcome> {
      const nowMs = now();
      let some = false;
      if (what !== 'load') {
        const wanted = life.on || wishesOnTheWay > 0;
        // Also those who were still allowed to leave slowly.
        some = wanted || (nowMs < graceUntilMs && (view?.online ?? 0) > 0);
        wishes++;
        if (wanted) {
          life = { ...life, on: false, endsAt: null };
          saveLife(by, nowMs);
        }
      }
      let ended: Promise<void> | null = null;
      if (what !== 'life') {
        if (starting) {
          starting.cancelled = true;
          some = true;
        }
        if (load) {
          some = true;
          ended = endLoad('stopped', nowMs);
        }
      }
      if (!some) return { ok: false, reason: 'bots_not_running' };
      graceUntilMs = 0;
      fadeUntilMs = 0;
      announce(nowMs, false);
      // The same number as before may hide who still lingers over it.
      tell('plan');
      await ended;
      return { ok: true };
    },

    async reset() {
      const sinceMs = now();
      settle(sinceMs);
      if (stopped) return { ok: false, reason: 'error' };
      if (resetting) return { ok: false, reason: 'bots_reset_running' };
      if (load || starting) return { ok: false, reason: 'bots_load_running' };
      resetting = true;
      // From here on every call hears that nobody is wanted.
      const lastCall = service;
      graceUntilMs = 0;
      fadeUntilMs = 0;
      announce(sinceMs, false);
      // „Nobody“ may have been said already, and somebody was still allowed to stay.
      tell('plan');
      try {
        return await inCreations(async () => {
          await readProfiles();
          const profiles = [...bySlot.values()];
          if (!(await everybodyLeft(profiles, lastCall))) {
            return { ok: false, reason: 'bots_reset_busy' } as const;
          }
          let renewed;
          try {
            renewed = await restartAll(profiles);
          } catch (err) {
            // The answer may have been lost after the change: only the database knows who they are now.
            profiles.forEach(forget);
            await readProfiles().catch(() => {});
            throw err;
          }
          if (renewed === null) return { ok: false, reason: 'bots_reset_busy' } as const;
          for (const profile of renewed) {
            const old = bySlot.get(profile.slot);
            if (old) forget(old);
            remember(profile);
          }
          log.info({ count: renewed.length }, 'bots: everybody starts again');
          return { ok: true, count: renewed.length } as const;
        });
      } catch (err) {
        log.error({ err: loggableError(err) }, 'bots: they did not start again');
        return { ok: false, reason: 'error' };
      } finally {
        resetting = false;
        announce(now(), true);
        tell('plan');
      }
    },

    reports: (limit) => repository.reports(limit),
  };
  return director;
}
