/**
 * M5.1 events lite (ADR 0033, docs/milestones/M5.1.md §3): town invasion and XP boost. Protocol v9
 * additions (unreleased v9, no further bump): S->C `event_state` (whole zone), `event_progress` and
 * `event_reward` (owner only), the three GM commands (`GmCommandSchema` in chat.ts imports
 * `EVENT_GM_COMMAND_SCHEMAS`), the chat `system_msg` keys of announcements and `MobStateView.eventMob`.
 *
 * There is no new C->S message: players never start, stop or join an event, they just fight.
 * Operators use the GM commands or the `events` CLI (DB request queue, polled by the server).
 */
import { z } from 'zod';

/**
 * Event kinds. `xp_boost` covers both the scheduled weekend boost and a manual GM/CLI boost; `chain` (R2.3) is one step of a
 * chain of events, it may run beside an invasion.
 */
export const EVENT_KINDS = ['invasion', 'xp_boost', 'chain'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/**
 * Phase of an event:
 * - `announced` – invasion only: announced, the first wave comes at `endsAt` (countdown);
 * - `running`   – invasion: waves are coming, `endsAt` = time limit; xp_boost: the boost is on
 *                 (`endsAt` = end of the window or of the manual boost, absent = until `off`);
 * - `success`   – invasion: every wave defeated (rewards are being delivered); shown for
 *                 `result_s`, then `ended`;
 * - `failure`   – invasion: the time ran out (remaining event mobs vanished); shown for
 *                 `result_s`, then `ended`;
 * - `ended`     – nothing running any more (stopped by GM/CLI, maintenance, after the result, or
 *                 the xp boost ended). The client hides the banner / badge.
 */
export const EVENT_PHASES = ['announced', 'running', 'success', 'failure', 'ended'] as const;
export type EventPhase = (typeof EVENT_PHASES)[number];

/**
 * Final outcome of an invasion run (`event_state.outcome` on `success`/`failure`/`ended`, DB
 * `event_run.outcome`): `stopped` = GM or CLI stop, `aborted` = maintenance drain, SIGTERM or a
 * server restart (no rewards for either).
 */
export const EVENT_OUTCOMES = ['success', 'failure', 'stopped', 'aborted'] as const;
export type EventOutcome = (typeof EVENT_OUTCOMES)[number];

/** Who started an event or boost (metrics label, DB `started_by` prefix). */
export const EVENT_START_SOURCES = ['schedule', 'gm', 'cli'] as const;
export type EventStartSource = (typeof EVENT_START_SOURCES)[number];

/** Source of the effective XP factor (`event_state.xpSource`). */
export const XP_BOOST_SOURCES = ['schedule', 'manual'] as const;
export type XpBoostSource = (typeof XP_BOOST_SOURCES)[number];

/** `event_state.id` of the XP boost (invasions use their content id `event.<name>`). */
export const XP_BOOST_EVENT_ID = 'xp_boost';
/** i18n key of the XP boost name (banner, Deník). */
export const XP_BOOST_NAME_KEY = 'event.xp_boost.name';

/** Wire bounds (gameplay bounds live in content/events.yaml). */
export const EVENT_LIMITS = {
  /** Highest XP factor a message or GM command may carry (content `xp_boost.max_factor` ≤ this). */
  maxXpFactor: 10,
  /** Most waves of one invasion (content-build checks). */
  maxWaves: 20,
  /** Most different reward items of one `event_reward`. */
  maxRewardItems: 8,
  /** R2.3: points of the object of a step (`CHAIN_LIMITS.maxPoints` of the content). */
  maxPoints: 8,
  /** R2.3: ids of steps and aftermaths. */
  maxStepIdLength: 32,
  /**
   * `event_progress` goes to an owner at most this often (ms) and only when the share changed by
   * at least `progressMinDelta` or `eligible` flipped (server rule, docs/milestones/M5.1.md §6.4).
   */
  progressIntervalMs: 2000,
  progressMinDelta: 0.005,
  /** `event_state` re-broadcasts of `mobsLeft` alone at most this often (ms). */
  mobsLeftIntervalMs: 1000,
} as const;

/** Content id of an event (`event.ashen_raid`). */
export const EventIdSchema = z
  .string()
  .max(64)
  .regex(/^event\.[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must look like "event.some_name"');

const EpochMs = z.number().int().nonnegative();
/** R2.3: id of a step or an aftermath of a chain. */
export const EventStepIdSchema = z
  .string()
  .max(EVENT_LIMITS.maxStepIdLength)
  .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/);
const XpFactor = z.number().min(1).max(EVENT_LIMITS.maxXpFactor);

/**
 * S->C `event_state` (protocol v9): sent to EVERY client of the zone (not AOI-filtered) whenever an
 * event changes phase, a wave starts, `mobsLeft` changes (throttled) or the XP boost changes, and
 * to each client right after `self` (spawn, takeover, reconnection) for every active event (invasion
 * not `ended`, XP boost with factor > 1). The client keeps one state per `kind`.
 */
export const EventStateSchema = z.strictObject({
  /** `event.<name>` for invasions and chains, `xp_boost` (`XP_BOOST_EVENT_ID`) for the boost. */
  id: z.string().min(1).max(64),
  kind: z.enum(EVENT_KINDS),
  /** i18n key of the event name (content `name_key`, `XP_BOOST_NAME_KEY` for the boost). */
  nameKey: z.string().min(1).max(64),
  phase: z.enum(EVENT_PHASES),
  /** Invasion: 1-based number of the wave that spawned last (0 while announced). */
  wave: z.number().int().nonnegative().max(EVENT_LIMITS.maxWaves).optional(),
  /** Invasion: total number of waves. */
  waves: z.number().int().positive().max(EVENT_LIMITS.maxWaves).optional(),
  /** Invasion: living event mobs right now (running only). */
  mobsLeft: z.number().int().nonnegative().optional(),
  /**
   * Epoch ms (server clock) of the next deadline: `announced` → first wave, invasion `running` →
   * time limit, xp_boost `running` → end of the boost (absent = open-ended).
   */
  endsAt: EpochMs.optional(),
  /**
   * `endsAt` minus the server clock when the message was built (≥ 0). The client counts down from
   * the moment it received the message (skew-proof, like `server_notice.remainingMs`).
   */
  remainingMs: EpochMs.optional(),
  /** xp_boost: the effective factor (e.g. 2); invasions never carry it. */
  xpFactor: XpFactor.optional(),
  /** xp_boost: where the effective factor comes from. */
  xpSource: z.enum(XP_BOOST_SOURCES).optional(),
  /** Invasion `success`/`failure`/`ended`: the run's outcome (absent for an xp_boost). */
  outcome: z.enum(EVENT_OUTCOMES).optional(),
  /**
   * R2.3, `chain` only, all of them optional. The step the state is about: its words, place and object are in the client's
   * `__EVENT_GUIDE__`. In `success` and `failure` it is the step that has just ended.
   */
  step: EventStepIdSchema.optional(),
  /** Running and after it: how much the step asks for and how much is done (fires, waves; a hunt is 1). */
  need: z.number().int().positive().max(EVENT_LIMITS.maxWaves).optional(),
  done: z.number().int().nonnegative().max(EVENT_LIMITS.maxWaves).optional(),
  /** `douse`: indices of the points that are out, ascending. */
  out: z
    .array(
      z
        .number()
        .int()
        .nonnegative()
        .max(EVENT_LIMITS.maxPoints - 1),
    )
    .max(EVENT_LIMITS.maxPoints)
    .optional(),
  /**
   * `defend`: creatures standing at the target. With `need` of them the step is lost in `remainingMs`; absent = nobody there.
   */
  threat: z
    .strictObject({
      count: z.number().int().positive(),
      need: z.number().int().positive(),
      remainingMs: EpochMs.optional(),
    })
    .optional(),
});
export type EventStateMessage = z.output<typeof EventStateSchema>;

/**
 * S->C `event_progress` (owner only, invasion `running`/`success`): the own contribution. Sent at
 * most every `EVENT_LIMITS.progressIntervalMs`, only to characters with points > 0, and once more
 * with the final numbers when the run succeeds.
 */
export const EventProgressSchema = z.strictObject({
  id: EventIdSchema,
  /** Own points / all points of the run, 0..1 (rounded to 3 decimals). */
  share: z.number().min(0).max(1),
  /** Own points ≥ the reward threshold (`reward.min_share` of all points, at least 1 point). */
  eligible: z.boolean(),
});
export type EventProgressMessage = z.output<typeof EventProgressSchema>;

/** One rewarded item stack. */
export const EventRewardItemSchema = z.strictObject({
  itemId: z.string().min(1).max(64),
  qty: z.number().int().positive().max(9_999),
});
export type EventRewardItem = z.output<typeof EventRewardItemSchema>;

/**
 * S->C `event_reward` (owner only): the reward of a successful invasion, sent once per character
 * and run when it was delivered (XP granted, currency and items committed through the
 * InventoryService with ledger reason `event_reward`). The inventory itself changes through the
 * usual `inventory_delta` (reason `event_reward`).
 */
export const EventRewardSchema = z.strictObject({
  id: EventIdSchema,
  nameKey: z.string().min(1).max(64),
  xp: z.number().int().nonnegative(),
  sp: z.number().int().nonnegative(),
  currency: z.number().int().nonnegative(),
  items: z.array(EventRewardItemSchema).max(EVENT_LIMITS.maxRewardItems),
  /** The rolled item did not fit into the bag and was lost (currency and XP still came). */
  itemsForfeited: z.boolean().optional(),
  /**
   * The currency/items were committed while the character was away and it did not come back
   * within the invasion's `hold_s`: no XP/SP was granted (`xp` and `sp` are 0). Additive in v9.
   */
  xpForfeited: z.boolean().optional(),
  /** R2.3: a step of a chain was lost, this is the part of the reward it still pays. */
  partial: z.literal(true).optional(),
});
export type EventRewardMessage = z.output<typeof EventRewardSchema>;

/** Client-side checks of received messages (null = ignore the message). */
export function parseEventState(value: unknown): EventStateMessage | null {
  const parsed = EventStateSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
export function parseEventProgress(value: unknown): EventProgressMessage | null {
  const parsed = EventProgressSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
export function parseEventReward(value: unknown): EventRewardMessage | null {
  const parsed = EventRewardSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** M5.1 S->C messages; `ServerMessages` lists them at the END (server-messages.ts). */
export interface EventsServerMessages {
  event_state: EventStateMessage;
  event_progress: EventProgressMessage;
  event_reward: EventRewardMessage;
}

/**
 * i18n keys the server sends as `system_msg` (chat Systém channel + Deník where noted) for event
 * announcements, to every client of the zone. Params:
 * - `announced {name, seconds}`, `started {name}`, `wave {name, wave, waves}`, `success {name}`,
 *   `failure {name}`, `stopped {name}`;
 * - `xpBoostOn {factor}`, `xpBoostOff {}`.
 * `name` is ALWAYS an i18n key (the event's `name_key`, never free text): the client translates
 * every param listed in `EVENT_SYSTEM_KEY_PARAMS` first, then formats the message
 * (docs/milestones/M5.1.md §3.5).
 */
export const EVENT_SYSTEM_KEYS = {
  announced: 'notice.event.announced',
  started: 'notice.event.started',
  wave: 'notice.event.wave',
  success: 'notice.event.success',
  failure: 'notice.event.failure',
  stopped: 'notice.event.stopped',
  xpBoostOn: 'notice.event.xp_boost_on',
  xpBoostOff: 'notice.event.xp_boost_off',
} as const;

/** System-message params whose value is an i18n key the client must translate first. */
export const EVENT_SYSTEM_KEY_PARAMS: readonly string[] = ['name'];

/** Every i18n key the protocol of M5.1 references (content-build requires them). */
export const EVENT_PROTOCOL_I18N_KEYS: readonly string[] = [
  ...Object.values(EVENT_SYSTEM_KEYS),
  XP_BOOST_NAME_KEY,
];

// --- GM commands (chat.ts `GmCommandSchema` includes these variants) ---------------------------

/**
 * `/gm event start <id>` (`event.` prefix optional when typed; the client adds it): start an
 * invasion or a chain (R2.3) of this zone now (with its announce countdown). `/gm event stop [id]`: end the running
 * one (no rewards). `/gm event xp <factor|off>`: manual XP boost override (factor 1..content
 * `xp_boost.max_factor`, one decimal; `null` = off, back to the schedule).
 */
export const EVENT_GM_COMMAND_SCHEMAS = [
  z.strictObject({ cmd: z.literal('event_start'), eventId: EventIdSchema }),
  /** R2.3: `eventId` picks the run; without it the invasion ends, or the chain when no invasion runs. */
  z.strictObject({ cmd: z.literal('event_stop'), eventId: EventIdSchema.optional() }),
  z.strictObject({ cmd: z.literal('event_xp'), factor: XpFactor.nullable() }),
] as const;

export const EVENT_GM_COMMAND_NAMES = ['event_start', 'event_stop', 'event_xp'] as const;
export type EventGmCommandName = (typeof EVENT_GM_COMMAND_NAMES)[number];

/**
 * Extra `GM_REJECT_REASONS` of the event commands:
 * - `unknown_event`     – no invasion with that id for this zone (`params.name` = typed id);
 * - `event_running`     – start while another invasion is announced/running/showing its result;
 * - `no_event`          – stop while nothing runs;
 * - `invalid_factor`    – factor above content `xp_boost.max_factor` (`params.max`);
 * - `events_disabled`   – the content has no `events` part;
 * - `server_closed`     – start while the zone is closed or draining for maintenance (P1.2).
 */
export const EVENT_GM_REJECT_REASONS = {
  unknown_event: { i18nKey: 'ui.gm.result.unknown_event' },
  event_running: { i18nKey: 'ui.gm.result.event_running' },
  no_event: { i18nKey: 'ui.gm.result.no_event' },
  invalid_factor: { i18nKey: 'ui.gm.result.invalid_factor' },
  events_disabled: { i18nKey: 'ui.gm.result.events_disabled' },
  server_closed: { i18nKey: 'ui.gm.result.server_closed' },
} as const satisfies Record<string, { i18nKey: string }>;

/**
 * Success keys of the event commands. `event_xp` uses `xp_set {factor}` or `xp_off {}`; the server
 * puts the right one into `gm_result.i18nKey` (`GM_SUCCESS_KEYS.event_xp` is `xp_set`).
 */
export const EVENT_GM_SUCCESS_KEYS = {
  event_start: 'ui.gm.result.event_started',
  event_stop: 'ui.gm.result.event_stopped',
  event_xp: 'ui.gm.result.event_xp_set',
} as const satisfies Record<EventGmCommandName, string>;
export const EVENT_GM_XP_OFF_KEY = 'ui.gm.result.event_xp_off';
