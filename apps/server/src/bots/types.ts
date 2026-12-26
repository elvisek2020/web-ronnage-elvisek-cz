/**
 * M4.19 (ADR 0064, docs/milestones/M4.19.md §3–§6): contracts of the server's bots.
 *
 * - `BotRepository`: slots, the standing wish and the load tests (persistence/bots.ts Drizzle,
 *   persistence/memory-bots.ts with the same semantics for tests).
 * - `BotsDirector`: one per process, created by index.ts only with `BOTS_SERVICE_TOKEN` and the content
 *   part `bots`. It owns the plan: the life, the running load test, the last word of the service. The
 *   internal API (bots/api-server.ts) and the room (rooms/zone-bots.ts) both talk to it, never to each
 *   other. Without a director the feature does not exist: no listener, no join of a bot.
 */
import type {
  BotsHours,
  BotsLoadOutcome,
  BotsLoadStep,
  GmBotsMessage,
  GmBotsReport,
} from '@ronnage/protocol';
import type {
  BotsApiError,
  BotsPlan,
  BotsSessionResponse,
  BotsSyncRequest,
  BotsSyncResponse,
} from '@ronnage/protocol/bots-service';
import type { NewCharacterInput } from '../characters/types';

/** `account.password_hash` of a bot (check `account_bot_ck`): no argon2 hash, nothing verifies against it. */
export const BOT_PASSWORD_HASH = '!';
/** `account.email` of a bot is `bot-<uuid>@bots.invalid` (RFC 2606: can never receive mail). */
export const BOT_EMAIL_DOMAIN = 'bots.invalid';

/** A slot with its account and character. */
export interface BotProfile {
  readonly slot: number;
  readonly accountId: string;
  readonly characterId: string;
  readonly name: string;
  readonly classId: string;
}

/** Display form and uniqueness key of a name (`validateCharacterName`). */
export type BotName = Pick<NewCharacterInput, 'name' | 'nameKey'>;

export interface NewBotInput {
  readonly slot: number;
  /** `bot-<uuid>@bots.invalid`. */
  readonly email: string;
  readonly character: Omit<NewCharacterInput, 'accountId'>;
}

/** What a bot starts again as: its slot now, and the new character on the same account. */
export interface BotRestart {
  readonly profile: BotProfile;
  readonly character: Omit<NewCharacterInput, 'accountId'>;
}

/** The standing wish „Oživení“ as stored. */
export interface BotsLifeWish {
  readonly on: boolean;
  /**
   * The most characters in the game, people and bots together (`bot_control.life_count`; it used to be the
   * number of bots, and an older server still reads it so: never more bots than now).
   */
  readonly count: number;
  readonly hours: BotsHours | null;
  readonly regions: readonly string[];
  readonly endsAt: Date | null;
}

export interface NewLoadRun {
  readonly startedBy: string;
  readonly count: number;
  readonly minutes: number;
  readonly serverVersion: string;
  readonly budgetMs: number;
}

/** Every method may reject on a database error. */
export interface BotRepository {
  /** All slots in order; a slot whose character was deleted (never by the game) is left out. */
  profiles(): Promise<BotProfile[]>;
  /**
   * One transaction: account (`kind` bot, `BOT_PASSWORD_HASH`, `email_verified_at` = now, so the ordinary
   * verification gate lets it in and never sends anything), character, slot. `name_taken`: a living
   * character has the name, the caller tries the next variant; `slot_taken`: somebody was faster.
   */
  create(
    input: NewBotInput,
    now: Date,
  ): Promise<
    | { readonly ok: true; readonly profile: BotProfile }
    | { readonly ok: false; readonly reason: 'name_taken' | 'slot_taken' }
  >;
  /**
   * Gives the character of a bot another name and changes nothing else. Only while it still has the name of
   * `profile`, lives and belongs to a bot account with this slot, otherwise `gone`; `name_taken`: a living
   * character has the name (the unique index decides). Only for a bot that cannot be in the world.
   */
  rename(profile: BotProfile, to: BotName): Promise<'renamed' | 'name_taken' | 'gone'>;
  /**
   * The bots start again, all or none, in ONE transaction: the old character is retired like a deleted one
   * (ADR 0042: `deleted_at`, everything that has a history stays), a new one of the first level takes its name
   * and its slot. Only a living character of an account of the kind `bot` that has this slot; whatever does not
   * fit exactly is left alone and is not in the answer. `mayGo` is asked under the locks, with no await before
   * the change: false = null, nothing happened.
   */
  restart(
    bots: readonly BotRestart[],
    mayGo: (characterId: string) => boolean,
  ): Promise<BotProfile[] | null>;
  /** Null = never set. */
  life(): Promise<BotsLifeWish | null>;
  saveLife(wish: BotsLifeWish, by: string, now: Date): Promise<void>;
  /** Null when another run is open (partial unique index). */
  startRun(run: NewLoadRun, now: Date): Promise<string | null>;
  /** Stores the finished steps of the open run. */
  saveSteps(id: string, steps: readonly BotsLoadStep[]): Promise<void>;
  /**
   * Ends the open run and deletes ended runs beyond the newest `BOTS_LIMITS.keptReports`; null when it is
   * not open any more.
   */
  endRun(
    id: string,
    outcome: BotsLoadOutcome,
    steps: readonly BotsLoadStep[],
    now: Date,
  ): Promise<GmBotsReport | null>;
  /** Start of the server: ends an open run as `restart`; returns how many. */
  closeOpenRuns(now: Date): Promise<number>;
  /** Ended runs, newest first. */
  reports(limit: number): Promise<GmBotsReport[]>;
}

/** What the room tells the director once per second (`BotsDirector.observe`). */
export interface ZoneBotsView {
  /** Characters of bots in the zone (spawned, also lingering after a fight). */
  readonly online: number;
  /** Real players in the zone. */
  readonly players: number;
  /** Where the chosen character of the load test stands; null = not in the world. */
  readonly anchor: { readonly x: number; readonly z: number } | null;
  /** Joins are refused (maintenance, shutdown). */
  readonly closed: boolean;
}

/** Outcome of a change from the panel; the reasons are `BOTS_GM_REJECT_REASONS`. */
export type BotsChangeOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        | 'bots_service_offline'
        | 'bots_load_running'
        | 'bots_not_running'
        | 'bots_reset_running'
        | 'bots_reset_busy'
        | 'error';
    };

/** Who the bots of a load test gather around. */
export interface BotsAnchor {
  readonly characterId: string;
  readonly name: string;
}

export interface BotsDirector {
  /**
   * Reads the wish and the slots, gives bots without a written name one, and closes a run the last process
   * left open. Never rejects.
   */
  start(): Promise<void>;
  /** Shutdown: a running load test ends as `closed`; resolves when it is stored. */
  stop(): Promise<void>;

  // --- internal API --------------------------------------------------------------------------
  sync(request: BotsSyncRequest): BotsSyncResponse;
  /** Creates the bot of the slot on its first request (one creation at a time). */
  session(
    slot: number,
  ): Promise<
    | { readonly ok: true; readonly session: BotsSessionResponse }
    | { readonly ok: false; readonly error: BotsApiError }
  >;

  // --- room ----------------------------------------------------------------------------------
  /**
   * What should be true now. Evaluates the clock itself (hours, ends): before the first join there is no
   * room that would call `observe`, and the first one to join may be a bot.
   */
  plan(): BotsPlan;
  /**
   * The server's own cap, asked by `authenticateZoneJoin` and again in `onJoin`: the character belongs to a
   * slot of the plan and `present` (other bots in the zone) is below the wanted number, never above
   * `BOTS_LIMITS.maxBots`.
   */
  admits(characterId: string, present: number): boolean;
  /**
   * A bot in the zone may go on: the plan wants its slot, or the clock (or a lower number) sent it away a
   * short while ago and it may still leave by itself (`LEAVE_GRACE_MS`). After a stop, and whenever a load
   * test is involved, only the plan counts.
   */
  mayStay(characterId: string): boolean;
  /** Slot of a bot character; null = unknown. */
  slotOf(characterId: string): number | null;
  /** The character belongs to a bot, or did until it started again (a transaction may still end). */
  isBot(characterId: string): boolean;
  /** Character of the running load test. */
  anchor(): BotsAnchor | null;
  /** The clock of the director: hours of the life, ends, steps and the guard of the load test. */
  observe(view: ZoneBotsView): void;
  /** Length of every room step; costs nothing outside a load test. */
  stepped(stepMs: number): void;
  /** Every change of the plan or a finished report (the room dismisses, places and tells the panel). */
  subscribe(listener: (change: 'plan' | 'report') => void): () => void;

  // --- panel ---------------------------------------------------------------------------------
  /** `gm_bots` without what only the room knows. */
  status(): Omit<GmBotsMessage, 'enabled' | 'online' | 'people' | 'moving' | 'regions'>;
  setLife(wish: BotsLifeWish, by: string): Promise<BotsChangeOutcome>;
  startLoad(
    input: { readonly count: number; readonly minutes: number },
    anchor: BotsAnchor,
    by: string,
  ): Promise<BotsChangeOutcome>;
  /** The plan changes before the first await, so the bots leave in the same tick. */
  halt(what: 'life' | 'load' | 'all', by: string): Promise<BotsChangeOutcome>;
  /**
   * Everybody leaves in this tick and starts again as a new character; then the life fills the world one by one
   * as on the first day. Refused during a load test. All or nobody; `count` = how many.
   */
  reset(): Promise<
    { readonly ok: true; readonly count: number } | Extract<BotsChangeOutcome, { ok: false }>
  >;
  reports(limit: number): Promise<GmBotsReport[]>;
}
