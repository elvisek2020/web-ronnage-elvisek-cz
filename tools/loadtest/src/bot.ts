/**
 * One bot (docs/milestones/M2.md §8.2, M3.md §8): account + character over the HTTP API, then a
 * zone connection with @colyseus/sdk through the public `/ws` prefix, walking with WalkController
 * and fighting/respawning with CombatController. M4.6: a steering bot (`--steer`) moves with
 * SteerController (`steer` + heartbeats) instead of clicking and checks every sampled position and
 * every `steer_ack` against the zone's collision grid; it also predicts its own steering with the
 * browser client's `SteerPredictor` and records the error against every `steer_ack` (`--lag`
 * delays its steering traffic like `?lag=` in the client). M4.7: with `--chat` the bot says lines in
 * Okolí through ChatController. M5: with `--loot` the bot picks up drops after its kills through
 * LootController and tracks its inventory revision. M7: with `--skills` the bot uses its first
 * known damage skill on its auto-attack target through SkillController. M6: with `--shop` the bot
 * talks to the nearest trader and trades about once a minute through ShopController. M6.1: with `--quests`
 * it visits a quest giver about once a minute through QuestController. `start` never throws:
 * failures end up in `report`. M4.19: how the bot gets its access token and character is the caller's
 * business (`BotConfig.login`): `accountLogin` of the load tool, the internal API in `apps/bots`.
 */
import { Client, type Room } from '@colyseus/sdk';
import {
  COLYSEUS_PATH_PREFIX,
  PROTOCOL_VERSION,
  ZONE_ROOM_NAME,
  playerKey,
  type AutoAttackMessage,
  type CastEndMessage,
  type CastMessage,
  type ChatMessage,
  type ChatRejectedMessage,
  type CombatEventsMessage,
  type CombatRejectedMessage,
  type CooldownsMessage,
  type DiedMessage,
  type EffectsMessage,
  type ErrorMessage,
  type GroundMarkEndMessage,
  type GroundMarkMessage,
  type HazardStateMessage,
  type InventoryDeltaMessage,
  type InventoryMessage,
  type InventoryRejectedMessage,
  type LootRejectedMessage,
  type MoveRejectedMessage,
  type NpcClosedMessage,
  type NpcDialogueMessage,
  type NpcRejectedMessage,
  type PathMessage,
  type RouteEndedMessage,
  type RunStateMessage,
  type SelfMessage,
  type ShopBuybackListMessage,
  type ShopOpenMessage,
  type ShopRejectedMessage,
  type QuestCompletedMessage,
  type QuestLogMessage,
  type QuestRejectedMessage,
  type QuestUpdateMessage,
  type ServerMessageType,
  type SkillApproachMessage,
  type SkillRejectedMessage,
  type SkillsMessage,
  type SteerAckMessage,
  type TravelRejectedMessage,
  type TravelStateMessage,
  type WalkersMessage,
  type WalkerStateMessage,
  type WelcomeMessage,
  type ZoneStateView,
} from '@ronnage/protocol';
import { SteerPredictor, wadingSpeedMps, type CollisionGrid } from '@ronnage/shared';
import { BotFailure } from './failure';
import { ChatController, emptyChatCounters } from './chat';
import { CombatController, type VisibleMob } from './combat';
import { GATHER_RADIUS_M, GatherController, type GatherPlan } from './gather';
import { hurtsAt, StepOff, type HurtingGround } from './hazards';
import { wadeStepIn, type ZoneSea } from './sea';
import { emptyLootCounters, LootController } from './loot';
import {
  pickFarTarget,
  pickWalkTarget,
  seededRandom,
  type BotGrid,
  type Point,
  type Random,
} from './nav';
import { countPathSpeed, emptySpeedCounters } from './run';
import { QuestController, type QuestWorld } from './quests';
import { ShopController, type ShopWorld } from './shop';
import { SkillController, type SkillInfo } from './skills';
import { isWallViolation, STEER_TIMING, SteerController, steerSpeedLimit } from './steer';
import type { BotReport, VisibilitySample } from './summary';
import { emptyWalkCounters, WalkController } from './walk';
import { SpreadRoute, spreadPicker, type SpreadRegion } from './world-routes';

export interface BotConfig {
  index: number;
  label: string;
  /** M4.19: access token and character for the join; a `BotFailure` ends up in the report. */
  login: () => Promise<{ accessToken: string; characterId: string }>;
  /** M4.19: join option `contentHash` (`apps/bots` always sends it). */
  contentHash?: string;
  baseUrl: string;
  wanderRadiusM: number;
  /** `--attack`: attack the nearest visible mob now and then (M3). */
  attack: boolean;
  /** M5 `--loot`: pick up drops after own kills. */
  loot?: boolean;
  /**
   * M4.10 `--auto-loot` share: this bot keeps the server's automatic pickup on (default true);
   * false = `set_auto_loot {on: false}` after every `self`.
   */
  autoLoot?: boolean;
  /** M5: `balance.currency.id` (tells money from items in `inventory_delta.gained`). */
  currencyId?: string;
  /** M4.5 `--run` share: this bot runs (`set_run` after every `self`, `run: true` in `move_to`). */
  run: boolean;
  /** M4.7 `--chat`: Okolí lines per minute (0 = silent). */
  chatPerMinute: number;
  /** M4.6 `--steer` share: this bot steers (`steer` with heartbeats) instead of clicking. */
  steer: boolean;
  /** M4.6 `--lag`: simulated round trip (ms) of the steering traffic, 0 = none. */
  lagMs?: number;
  /**
   * M7 `--skills` share: skills of the content bundle (target, effect kinds) when this bot uses
   * its first known damage skill on its auto-attack target; undefined = it never uses skills.
   */
  skillCatalog?: Readonly<Record<string, SkillInfo>>;
  /**
   * M6.2 `--spread`: the region this clicking bot runs to first (road waypoints, then the usual
   * wandering); undefined = it wanders around the spawn. Steering bots ignore it.
   */
  spreadRegion?: SpreadRegion;
  /**
   * M4.15 `--far`: destinations of the zone (waystones, area centres) this clicking bot picks from
   * instead of wandering; undefined = off.
   */
  farTargets?: (zoneId: string) => readonly Point[];
  /** M6.3 `--gather`: the stone this clicking bot travels to and wanders around; undefined = off. */
  gatherFor?: (zoneId: string) => GatherPlan;
  /** M6 `--shop` share: what this trading bot knows of the world; undefined = it never trades. */
  shopWorld?: ShopWorld;
  /** M6.1 `--quests` share: quests and people for this questing bot; undefined = it takes none. */
  questWorld?: QuestWorld;
  random: Random;
  /**
   * M4.19: next destination of this clicking bot instead of wandering (it wins over `--far`); null =
   * wander from here.
   */
  destination?: (from: Point) => Point | null;
  /**
   * M4.19: asked in every step of a living bot: a point = drop everything and run there, 'wait' = it is on
   * its way, null = live as usual.
   */
  recall?: (own: Point) => Point | 'wait' | null;
  /** M4.19: rare creatures are for people (`MobState.rare`); the load tool attacks them like any other. */
  leaveRare?: boolean;
  /** R2.2: templates it never attacks (creatures that are people); undefined = it does not care (the load tool). */
  leaveMobs?: ReadonlySet<string>;
  /**
   * M4.18 + M4.19: ground that hurts in a zone: this clicking bot walks off it at once and attacks nothing that
   * stands on it, and (R2.1) it leaves marks on the ground; undefined = it does not mind (the load tool).
   */
  hazardsFor?: (zoneId: string) => HurtingGround | null;
  /** P1: the sea of a zone, for the prediction of a steering bot; undefined = it does not know that water slows. */
  seaFor?: (zoneId: string) => ZoneSea | null;
  /** M4.19: the character died; `hazard` = of burning ground. */
  onDied?: (hazard: string | null) => void;
  /** M4.19: the connection ended without `stop()`; `error` is the code of the last `error` message. */
  onLost?: (error: number | null) => void;
  /** M4.19: false = a dropped connection ends at once, the caller starts a new bot (default: the SDK tries). */
  reconnect?: boolean;
  /** Navigation grid of a zone (throws when the bundle does not know it). */
  gridFor: (zoneId: string) => BotGrid;
  /** M4.6: collision grid of a zone for the wall assertion of steering bots. */
  collisionFor: (zoneId: string) => CollisionGrid;
  log: (line: string) => void;
}

/** How often a bot checks whether to walk (ms). */
export const BOT_TICK_MS = 250;
const JOIN_TIMEOUT_MS = 10_000;
const READY_TIMEOUT_MS = 5_000;
const LEAVE_TIMEOUT_MS = 5_000;
/** Numbers of the walks that are not the walker's: a recall, a step off burning ground. */
const RECALL_SEQ = 0x4000_0000;

/**
 * Every S→C message type and whether the bot uses it (`handled`: an own `onMessage` in `listen`)
 * or not (`ignored`: registered as a no-op so the SDK does not warn "onMessage() not registered").
 * `satisfies` makes a new protocol message a type error until it is listed here.
 */
export const BOT_SERVER_MESSAGES = {
  welcome: 'handled',
  self: 'handled',
  path: 'handled',
  move_rejected: 'handled',
  run_state: 'handled',
  combat_events: 'handled',
  vitals: 'ignored',
  auto_attack: 'handled',
  combat_rejected: 'handled',
  died: 'handled',
  xp_gain: 'ignored',
  level_up: 'ignored',
  progress: 'ignored',
  stats: 'ignored',
  system_msg: 'ignored',
  error: 'handled',
  // M4.7: chat status, block list and GM/social answers (bots never block, report or use /gm)
  chat_message: 'handled',
  chat_rejected: 'handled',
  chat_status: 'ignored',
  gm_result: 'ignored',
  block_list: 'ignored',
  social_result: 'ignored',
  steer_ack: 'handled',
  // M4.8: seated state and refused sit (bots never sit)
  sit_state: 'ignored',
  sit_rejected: 'ignored',
  // M5: inventory and loot (LootController)
  inventory: 'handled',
  inventory_delta: 'handled',
  inventory_rejected: 'handled',
  loot_rejected: 'handled',
  // P1.2: maintenance countdown/cancel/close notices (the zone closes the connection itself)
  server_notice: 'ignored',
  // M7: skills, cooldowns, refusals and casts (SkillController of `--skills` bots)
  skills: 'handled',
  cooldowns: 'handled',
  skill_rejected: 'handled',
  cast: 'handled',
  cast_end: 'handled',
  // M7: effect icons and the action bar (bots never edit their bar)
  effects: 'handled',
  hotbar: 'ignored',
  hotbar_rejected: 'ignored',
  // M5.1 events lite (bots just fight; the event messages are ignored).
  event_state: 'ignored',
  event_progress: 'ignored',
  event_reward: 'ignored',
  event_aftermath: 'ignored',
  // M4.10 admin menu answer (bots are never staff).
  gm_who: 'ignored',
  // M6.2 waystones (bots never travel; a `--spread` bot may still discover stones on its road).
  discoveries: 'ignored',
  discovery_found: 'ignored',
  // M6.3: `--gather` bots travel by waystone.
  travel_state: 'handled',
  travel_rejected: 'handled',
  // M4.12 admin tools answers (bots are never staff).
  gm_player: 'ignored',
  gm_bug_reports: 'ignored',
  gm_bug_report: 'ignored',
  gm_announcements: 'ignored',
  gm_maintenance_history: 'ignored',
  // M4.15: staff test mode and long walks (`--far`).
  super_state: 'ignored',
  route_ended: 'handled',
  // M6: dialogue and shops (ShopController of `--shop` bots)
  npc_dialogue: 'handled',
  npc_closed: 'handled',
  npc_rejected: 'handled',
  shop_open: 'handled',
  shop_buyback_list: 'handled',
  shop_rejected: 'handled',
  // M6.1: quests (QuestController of `--quests` bots)
  quest_log: 'handled',
  quest_update: 'handled',
  quest_completed: 'handled',
  quest_rejected: 'handled',
  quest_use_state: 'ignored',
  skill_approach: 'handled', // M4.16
  server_perf: 'ignored',
  // M4.18: burning ground (StepOff of bots with `hazardsFor`) and rare hunts (bots have none).
  hazard_state: 'handled',
  rare_sighting: 'ignored',
  gm_bots: 'ignored', // M4.19
  gm_bots_reports: 'ignored',
  gm_map: 'ignored', // atlas of staff
  gm_guests: 'ignored', // G1
  // U1
  gm_accounts: 'ignored',
  gm_account: 'ignored',
  gm_account_items: 'ignored',
  // M6.5
  chest_open: 'ignored',
  chest_delta: 'ignored',
  chest_rejected: 'ignored',
  // P1: they say the time of the world, i.e. of the sea.
  walkers: 'handled',
  walker_state: 'handled',
  // R2.1: marks on the ground (StepOff, too) and the shield.
  ground_mark: 'handled',
  ground_mark_end: 'handled',
  shield_state: 'ignored',
  blinked: 'ignored',
  // R2.4: no bot starts one
  encounter_state: 'ignored',
  encounter_rejected: 'ignored',
  encounter_fighters: 'ignored',
  // R3: no bot has an answer
  branch_state: 'ignored',
  branch_rejected: 'ignored',
  buckles: 'ignored',
  buckle_rejected: 'ignored',
  // P1: no current carries a bot and nothing lies on the sand for one.
  tide_carry: 'ignored',
  finds: 'ignored',
  find_found: 'ignored',
  lamps: 'ignored', // P3: no lamp for them
  // D1: no bot goes with anybody
  party_state: 'ignored',
  party_invited: 'ignored',
  party_list: 'ignored',
  party_called: 'ignored',
  party_loot: 'ignored',
  party_rejected: 'ignored',
  // D2: nobody goes with a bot
  companion_state: 'ignored',
  companion_body: 'ignored',
  companion_brought: 'ignored',
  companion_food: 'ignored',
  companion_pebble: 'ignored',
  companion_rejected: 'ignored',
} as const satisfies Record<ServerMessageType, 'handled' | 'ignored'>;

/** Server messages a bot does not use; registered as no-ops so the SDK does not warn. */
const IGNORED_MESSAGES = (Object.keys(BOT_SERVER_MESSAGES) as ServerMessageType[]).filter(
  (type) => BOT_SERVER_MESSAGES[type] === 'ignored',
);

function timeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new BotFailure(`${what}: timeout after ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function describeJoinError(error: unknown): string {
  if (error instanceof BotFailure) return error.message;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'number' || typeof code === 'string') return `join: rejected ${code}`;
  return `join: ${error instanceof Error ? error.message : String(error)}`;
}

export class Bot {
  readonly report: BotReport;
  private room: Room | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private welcome: WelcomeMessage | undefined;
  private self: number | undefined;
  private walker: WalkController | undefined;
  private combat: CombatController | undefined;
  /** M4.6: steering bots only. */
  private steerer: SteerController | undefined;
  private steerTimer: ReturnType<typeof setInterval> | undefined;
  private collision: CollisionGrid | undefined;
  /** M4.6: the bot's own prediction of its steering (same code as the browser client). */
  private predictor: SteerPredictor | undefined;
  private predictedAtMs = 0;
  /** P1: null = its zone has no tide, or it does not steer. */
  private sea: ZoneSea | null = null;
  /** The prediction must restart from the state position (spawn, respawn, path, takeover). */
  private predictorStale = true;
  /** Server run state (`run_state`); until the first one the bot's own run flag. */
  private runOn = false;
  private runLocked = false;
  private chat: ChatController | undefined;
  /** M5: created in the constructor (inventory messages may arrive before `ready`). */
  private readonly looter: LootController;
  /** M7: skill bots only (created at construction, fed before the join completes). */
  private readonly skills: SkillController | undefined;
  /** M6.2 `--spread`: the road route of this bot (clicking bots only). */
  private spread: SpreadRoute | undefined;
  /** M6.3 `--gather`: clicking bots only. */
  private gatherer: GatherController | undefined;
  /** M6.3: bytes the server sent on the connection (state patches and messages). */
  private receivedBytes = 0;
  /** M6: trading bots only; the inventory that came before `ready` is kept for it. */
  private shopper: ShopController | undefined;
  /** M6.1 `--quests` bots only (the log may arrive before the join completes). */
  private quester: QuestController | undefined;
  private lastQuestLog: QuestLogMessage | undefined;
  private lastInventory: InventoryMessage | undefined;
  private zoneId = '';
  private stopping = false;
  /** M4.19: code of the last `error` message. */
  private lastError: number | null = null;
  /** M4.19: close code or HTTP status of a refused join (`report.failure` is the text). */
  failureCode: number | string | null = null;
  private recalls = 0;
  /** M4.19: only with `hazardsFor`. */
  private readonly stepOff: StepOff;

  constructor(private readonly config: BotConfig) {
    this.stepOff = new StepOff(null, null, seededRandom(config.index));
    this.runOn = config.run;
    this.looter = new LootController(
      config.loot === true,
      config.currencyId,
      config.autoLoot !== false,
    );
    this.skills = config.skillCatalog ? new SkillController(config.skillCatalog) : undefined;
    this.report = {
      label: config.label,
      joined: false,
      walk: emptyWalkCounters(),
      combat: {
        attacks: 0,
        started: 0,
        stopped: 0,
        kills: 0,
        deaths: 0,
        respawns: 0,
        rejected: {},
      },
      speeds: emptySpeedCounters(),
      chat: emptyChatCounters(),
      loot: emptyLootCounters(),
      autoLoot: config.autoLoot !== false,
      running: config.run,
      ...(this.skills ? { skills: this.skills.counters } : {}),
      errors: {},
      drops: 0,
      unexpectedLeave: false,
    };
  }

  async start(): Promise<void> {
    const { config } = this;
    try {
      const { accessToken, characterId } = await config.login();
      if (this.stopping) return;
      const client = new Client(`${config.baseUrl}${COLYSEUS_PATH_PREFIX}`);
      let room: Room;
      try {
        room = await timeout(
          client.joinOrCreate(ZONE_ROOM_NAME, {
            protocolVersion: PROTOCOL_VERSION,
            accessToken,
            characterId,
            ...(config.contentHash === undefined ? {} : { contentHash: config.contentHash }),
          }),
          JOIN_TIMEOUT_MS,
          'join',
        );
      } catch (error) {
        this.failureCode = (error as { code?: number | string } | null)?.code ?? null;
        throw new BotFailure(describeJoinError(error));
      }
      this.room = room;
      if (config.reconnect === false) room.reconnection.enabled = false;
      this.listen(room);
      if (this.stopping) {
        await this.leaveRoom();
        return;
      }
      const { zoneId } = await this.ready();
      const grid = config.gridFor(zoneId);
      this.sea = config.steer ? (config.seaFor?.(zoneId) ?? null) : null;
      if (!config.steer && config.hazardsFor) {
        this.stepOff.ground = config.hazardsFor(zoneId);
        this.stepOff.grid = grid;
      }
      const far = config.farTargets?.(zoneId);
      const plan = config.steer ? undefined : config.gatherFor?.(zoneId);
      const gatherer = plan && new GatherController(plan);
      if (gatherer) {
        this.gatherer = gatherer;
        this.report.gather = gatherer.counters;
      }
      const wander = (from: Point) =>
        config.destination?.(from) ??
        (plan && gatherer
          ? (gatherer.next(from) ??
            pickWalkTarget(grid, plan.at, config.random, { radiusM: GATHER_RADIUS_M }))
          : far
            ? pickFarTarget(far, from, config.random)
            : pickWalkTarget(grid, from, config.random, { radiusM: config.wanderRadiusM }));
      // M6.2 `--spread`: the road to the bot's region first, then the usual wandering.
      if (config.spreadRegion !== undefined && !config.steer) {
        this.spread = new SpreadRoute(config.spreadRegion);
        this.report.spread = this.spread.counters;
      }
      this.walker = new WalkController(
        config.random,
        this.spread ? spreadPicker(this.spread, wander) : wander,
        Date.now(),
      );
      this.report.walk = this.walker.counters;
      this.combat = new CombatController(config.random, { attack: config.attack }, Date.now());
      this.report.combat = this.combat.counters;
      if (config.steer) {
        this.collision = config.collisionFor(zoneId);
        this.steerer = new SteerController(config.random, Date.now(), config.run);
        this.report.steer = this.steerer.counters;
      }
      this.chat = new ChatController(config.random, config.chatPerMinute, Date.now(), config.index);
      this.report.chat = this.chat.counters;
      this.report.loot = this.looter.counters;
      this.zoneId = zoneId;
      if (config.shopWorld && !config.steer) {
        this.shopper = new ShopController(config.shopWorld, config.random, Date.now(), (x, z) =>
          pickWalkTarget(grid, { x, z }, config.random, { radiusM: 8, minDistanceM: 0 }),
        );
        this.report.shop = this.shopper.counters;
        if (this.lastInventory) this.shopper.onInventory(this.lastInventory);
      }
      if (config.questWorld && !config.steer) {
        this.quester = new QuestController(config.questWorld, config.random, Date.now(), (x, z) =>
          pickWalkTarget(grid, { x, z }, config.random, { radiusM: 8, minDistanceM: 0 }),
        );
        this.report.quests = this.quester.counters;
        if (this.lastInventory) this.quester.onInventory(this.lastInventory);
        if (this.lastQuestLog) this.quester.onLog(this.lastQuestLog);
      }
      this.report.joined = true;
      if (!this.stopping) {
        this.timer = setInterval(() => this.step(), BOT_TICK_MS);
        if (this.steerer)
          this.steerTimer = setInterval(() => this.steerStep(), STEER_TIMING.tickMs);
      }
    } catch (error) {
      this.report.failure =
        error instanceof BotFailure
          ? error.message
          : error instanceof Error
            ? error.message
            : String(error);
      config.log(`${config.label}: ${this.report.failure}`);
      await this.leaveRoom();
    }
  }

  private listen(room: Room): void {
    this.countBytes(room);
    room.onMessage('welcome', (message: WelcomeMessage) => {
      this.welcome = message;
    });
    room.onMessage('self', (message: SelfMessage) => {
      this.self = message.entityId;
      this.predictorStale = true;
      this.shopper?.abort(Date.now());
      this.quester?.abort(Date.now());
      // M4.5: the run intent is not persisted; send it after every spawn, takeover, reconnect.
      if (this.config.run) room.send('set_run', { run: true });
      // M4.10: the auto-loot preference is not persisted either (default on: nothing to send).
      if (this.config.autoLoot === false) room.send('set_auto_loot', { on: false });
    });
    room.onMessage('path', (message: PathMessage) => {
      if (this.welcome) {
        countPathSpeed(
          this.report.speeds,
          message,
          this.welcome.playerSpeedMps,
          // The server's run factor (not the local bundle's): a running path is exactly
          // playerSpeedMps * runFactor of the server that planned it.
          this.welcome.runFactor,
        );
      }
      this.walker?.onPath(Date.now(), message);
    });
    room.onMessage('move_rejected', (message: MoveRejectedMessage) => {
      // M4.6: a steering bot never sends move_to, so every refusal answers a `steer`.
      if (this.steerer) {
        this.inbound(() => {
          this.predictorStale = true;
          this.steerer?.onRejected(Date.now(), message.seq, message.reason);
        });
      } else if (this.walker) this.walker.onRejected(Date.now(), message.seq, message.reason);
      else
        this.report.walk.rejected[message.reason] =
          (this.report.walk.rejected[message.reason] ?? 0) + 1;
    });
    room.onMessage('route_ended', (message: RouteEndedMessage) => {
      this.walker?.onRouteEnded(message.reason);
    });
    // M4.15: a mob's web roots the bot without damage: standing still is expected.
    room.onMessage('effects', (message: EffectsMessage) => {
      if (message.entity === this.self && message.list.some((effect) => effect.root === true)) {
        this.walker?.forgetGoal();
      }
    });
    room.onMessage('hazard_state', (message: HazardStateMessage) =>
      this.stepOff.onState(message.hazard),
    );
    room.onMessage('ground_mark', (message: GroundMarkMessage) =>
      this.stepOff.onMark(Date.now(), message),
    );
    for (const type of ['walkers', 'walker_state'] as const) {
      room.onMessage(type, ({ worldMs }: WalkersMessage | WalkerStateMessage) =>
        this.stepOff.clock.hear(worldMs, Date.now()),
      );
    }
    room.onMessage('ground_mark_end', ({ id }: GroundMarkEndMessage) => this.stepOff.onMarkEnd(id));
    room.onMessage('travel_state', (message: TravelStateMessage) => {
      if (message.to === null && message.reason !== undefined) this.gatherer?.onEnded(Date.now());
    });
    room.onMessage('travel_rejected', (message: TravelRejectedMessage) => {
      this.gatherer?.onRejected(Date.now(), message.reason);
    });
    room.onMessage('died', (message: DiedMessage) => {
      this.config.onDied?.(message.hazard ?? null);
      this.spread?.restart();
      this.walker?.forgetGoal();
      this.shopper?.abort(Date.now());
      this.quester?.abort(Date.now());
      if (this.combat) this.combat.onDied(Date.now());
      else this.report.combat.deaths++;
    });
    room.onMessage('auto_attack', (message: AutoAttackMessage) => {
      this.combat?.onAutoAttack(Date.now(), message.target);
    });
    room.onMessage('combat_rejected', (message: CombatRejectedMessage) => {
      if (this.combat) this.combat.onRejected(Date.now(), message.action, message.reason);
      else
        this.report.combat.rejected[message.reason] =
          (this.report.combat.rejected[message.reason] ?? 0) + 1;
    });
    room.onMessage('combat_events', (message: CombatEventsMessage) => {
      if (this.self === undefined) return;
      for (const event of message.events) {
        if (event.src !== this.self) continue;
        if (event.killed) {
          this.combat?.onKill();
          this.looter.onKill(Date.now());
        }
        // M7: hits of the chosen skill are counted.
        if (
          event.skill !== undefined &&
          event.skill === this.skills?.skill &&
          event.heal !== true
        ) {
          this.skills.onHit(event.miss);
        }
      }
    });
    room.onMessage('inventory', (message: InventoryMessage) => {
      this.looter.onInventory(message.revision);
      this.lastInventory = message;
      this.shopper?.onInventory(message);
      this.quester?.onInventory(message);
    });
    room.onMessage('inventory_delta', (message: InventoryDeltaMessage) => {
      this.looter.onDelta(message);
      this.shopper?.onDelta(message);
      this.quester?.onDelta(message);
    });
    // A bot that trades and quests: only the controller on a visit reacts.
    room.onMessage('npc_dialogue', (message: NpcDialogueMessage) => {
      this.shopper?.onDialogue(message);
      this.quester?.onDialogue();
    });
    room.onMessage('npc_closed', (message: NpcClosedMessage) => {
      this.shopper?.onClosed(Date.now(), message.reason);
      this.quester?.onClosed(Date.now());
    });
    room.onMessage('npc_rejected', (message: NpcRejectedMessage) => {
      this.shopper?.onNpcRejected(Date.now(), message.reason);
      this.quester?.onNpcRejected(Date.now(), message.reason);
    });
    room.onMessage('quest_log', (message: QuestLogMessage) => {
      this.lastQuestLog = message;
      this.quester?.onLog(message);
    });
    room.onMessage('quest_update', (message: QuestUpdateMessage) =>
      this.quester?.onUpdate(message),
    );
    room.onMessage('quest_completed', (message: QuestCompletedMessage) =>
      this.quester?.onCompleted(message),
    );
    room.onMessage('quest_rejected', (message: QuestRejectedMessage) =>
      this.quester?.onRejected(Date.now(), message),
    );
    room.onMessage('shop_open', (message: ShopOpenMessage) => this.shopper?.onShopOpen(message));
    room.onMessage('shop_buyback_list', (message: ShopBuybackListMessage) =>
      this.shopper?.onBuybackList(message),
    );
    room.onMessage('shop_rejected', (message: ShopRejectedMessage) =>
      this.shopper?.onShopRejected(Date.now(), message.reason),
    );
    room.onMessage('loot_rejected', (message: LootRejectedMessage) => {
      this.looter.onLootRejected(message.reason, message.auto === true);
    });
    room.onMessage('inventory_rejected', (message: InventoryRejectedMessage) => {
      this.looter.onInventoryRejected(message.reason);
    });
    room.onMessage('skills', (message: SkillsMessage) => this.skills?.onSkills(message.known));
    room.onMessage('cooldowns', (message: CooldownsMessage) =>
      this.skills?.onCooldowns(Date.now(), message),
    );
    room.onMessage('skill_approach', (message: SkillApproachMessage) =>
      this.skills?.onApproach(Date.now(), message),
    );
    room.onMessage('skill_rejected', (message: SkillRejectedMessage) =>
      this.skills?.onRejected(Date.now(), message.reason),
    );
    room.onMessage('cast', (message: CastMessage) =>
      this.skills?.onCast(Date.now(), message.castMs),
    );
    room.onMessage('cast_end', (message: CastEndMessage) => this.skills?.onCastEnd(message));
    room.onMessage('steer_ack', (message: SteerAckMessage) =>
      this.inbound(() => this.onSteerAck(message)),
    );
    room.onMessage('run_state', (message: RunStateMessage) =>
      this.inbound(() => this.onRunState(message)),
    );
    room.onMessage('chat_message', (message: ChatMessage) => {
      const own = this.self !== undefined && message.fromEntityId === this.self;
      if (this.chat) this.chat.onMessage(own);
      else if (own) this.report.chat.echoed++;
      else this.report.chat.received++;
    });
    room.onMessage('chat_rejected', (message: ChatRejectedMessage) => {
      if (this.chat) this.chat.onRejected(message.reason);
      else
        this.report.chat.rejected[message.reason] =
          (this.report.chat.rejected[message.reason] ?? 0) + 1;
    });
    room.onMessage('error', (message: ErrorMessage) => {
      this.lastError = message.code;
      const key = String(message.code);
      this.report.errors[key] = (this.report.errors[key] ?? 0) + 1;
    });
    for (const type of IGNORED_MESSAGES) room.onMessage(type, () => undefined);
    room.onDrop(() => {
      this.report.drops++;
    });
    room.onLeave(() => {
      const lost = !this.stopping;
      if (lost) this.report.unexpectedLeave = true;
      this.clearTimer();
      if (lost) this.config.onLost?.(this.lastError);
    });
  }

  /** M6.3: sizes of the frames the server sends (a reconnected socket is not counted again). */
  private countBytes(room: Room): void {
    const connection = room.connection as
      { events: { onmessage?: (event: MessageEvent) => void } } | undefined;
    const events = connection?.events;
    const handle = events?.onmessage;
    if (!events || !handle) return;
    events.onmessage = (event) => {
      const data: unknown = event.data;
      if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
        this.receivedBytes += data.byteLength;
      }
      handle(event);
    };
  }

  private async ready(): Promise<{ zoneId: string }> {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (this.welcome === undefined || this.self === undefined) {
      if (Date.now() >= deadline) throw new BotFailure('no welcome/self after the join');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return { zoneId: this.welcome.zone.id };
  }

  private get state(): ZoneStateView | undefined {
    return this.room?.state as ZoneStateView | undefined;
  }

  private mobs(): VisibleMob[] {
    const list: VisibleMob[] = [];
    const hazards = this.stepOff.ground;
    this.state?.mobs?.forEach(({ id, templateId, x, z, dead, rare }) => {
      if (rare && this.config.leaveRare === true) return;
      if (this.config.leaveMobs?.has(templateId)) return;
      if (hazards && hurtsAt(hazards, x, z)) return;
      list.push({ id, x, z, dead });
    });
    return list;
  }

  private step(): void {
    const room = this.room;
    if (!room || !this.walker || this.self === undefined) return;
    const own = this.state?.players?.get(playerKey(this.self));
    const now = Date.now();
    // M4.7: chatting goes on while dead or fighting.
    const line = this.chat?.tick(now);
    if (line) room.send('chat', { channel: 'say', text: line });
    // M4.15: the state patch of a death may arrive before `died`.
    if (own?.dead) this.walker.forgetGoal();
    // M4.19: off burning ground first. Then the crowd that moved on: nothing else before the bot is back in it.
    const alive = own && !own.dead ? own : null;
    const elsewhere = alive && (this.stepOff.tick(now, alive) ?? this.config.recall?.(alive));
    if (elsewhere) {
      if (elsewhere === 'wait') return;
      this.shopper?.abort(now);
      this.quester?.abort(now);
      this.walker.forgetGoal();
      // Far from the numbers of the walker: its answers stay its own.
      room.send('move_to', {
        x: elsewhere.x,
        z: elsewhere.z,
        seq: RECALL_SEQ + ++this.recalls,
        run: true,
      });
      return;
    }
    // M6: a shopping trip comes before fights, loot and wandering (never starts during a fight).
    if (this.shopper && own) {
      const free =
        !own.dead &&
        this.combat?.busy !== true &&
        !this.looter.busy &&
        this.quester?.busy !== true &&
        this.skills?.holding(now) !== true;
      const send = this.shopper.tick(now, this.zoneId, own, free);
      if (send) room.send(send.type, send.payload);
      if (this.shopper.busy) return;
    }
    // M6.1: likewise a visit at a quest giver.
    if (this.quester && own) {
      const free =
        !own.dead &&
        this.combat?.busy !== true &&
        !this.looter.busy &&
        this.skills?.holding(now) !== true;
      const send = this.quester.tick(now, this.zoneId, own, free);
      if (send) room.send(send.type, send.payload);
      if (this.quester.busy) return;
    }
    // M4.16: the server walks the character to use a skill; anything of our own would end it.
    if (own?.dead !== true && this.skills?.approaching(now) === true) return;
    if (this.combat) {
      const action = this.combat.tick(
        now,
        own ? { x: own.x, z: own.z, dead: own.dead } : undefined,
        this.mobs(),
      );
      if (action?.type === 'respawn' || action?.type === 'attack') {
        this.predictorStale = true;
        this.walker.forgetGoal();
      }
      if (action?.type === 'respawn') room.send('respawn', {});
      else if (action?.type === 'attack') room.send('attack', { entityId: action.entityId });
      // M7: a skill bot uses its damage skill on its auto-attack target when ready.
      const use = this.skills?.tick(now, own?.dead ? null : this.combat.target);
      if (use) room.send('skill_use', use);
      // Dead or auto-attacking: no walking (move_to would cancel the attack / be `immobile`).
      if (this.combat.busy) return;
    }
    // M7: casting (or waiting for the answer to a skill_use): no walking or loot approach.
    if (this.skills?.holding(now) === true) return;
    // M5: pick up the drops of an own kill; walking waits for the answer (approach path).
    if (this.looter.tick(now, own?.dead === true)) {
      this.predictorStale = true;
      room.send('loot_pickup_nearest', {});
    }
    if (this.looter.busy) return;
    // M4.6: steering bots move in steerStep, never with move_to.
    if (this.steerer) return;
    // M6.3 `--gather`: stand still for the channel of the waystone.
    if (this.gatherer) {
      const to = this.gatherer.tick(now, own);
      if (to !== null) room.send('waystone_travel', { to });
      if (this.gatherer.holding(now)) return;
    }
    const request = this.walker.tick(
      now,
      own ? { x: own.x, z: own.z, moving: own.moving } : undefined,
    );
    if (request) room.send('move_to', this.config.run ? { ...request, run: true } : request);
  }

  /**
   * M4.6: one steering decision (every STEER_TIMING.tickMs): the wall assertion on the sampled
   * own position, then a new intent, a heartbeat or a release (dead or fighting = blocked).
   */
  private steerStep(): void {
    const room = this.room;
    const steerer = this.steerer;
    if (!room || !steerer || this.self === undefined) return;
    const own = this.state?.players?.get(playerKey(this.self));
    if (own && this.collision && isWallViolation(this.collision, own.x, own.z)) {
      steerer.recordWallViolation('state', own.x, own.z);
    }
    const blocked =
      !own ||
      own.dead ||
      this.combat?.busy === true ||
      this.looter.busy ||
      this.skills?.holding(Date.now()) === true;
    this.advancePredictor();
    const before = steerer.currentSeq;
    const wasHolding = steerer.state === 'hold';
    const message = steerer.tick(Date.now(), blocked);
    if (!message) return;
    // A new intent (not a heartbeat): the prediction starts it at once, like a key press.
    const isNew = !(wasHolding && steerer.state === 'hold' && before === message.seq);
    if (isNew) this.predictIntent(message.seq, message.angle, own);
    this.outbound(() => room.send('steer', message));
  }

  /** Steering bots with `--lag`: half of the round trip before a `steer` leaves. */
  private outbound(send: () => void): void {
    const half = (this.config.lagMs ?? 0) / 2;
    if (half > 0) setTimeout(send, half);
    else send();
  }

  /** Steering bots with `--lag`: half of the round trip before a steering message is handled. */
  private inbound(handle: () => void): void {
    const half = (this.config.lagMs ?? 0) / 2;
    if (half > 0 && this.steerer) setTimeout(handle, half);
    else handle();
  }

  /** Exact server speed of the bot's steering (ADR 0016: run factor unless combat-locked). */
  private steerSpeedMps(): number {
    const welcome = this.welcome;
    if (!welcome) return 0;
    return this.runOn && !this.runLocked
      ? welcome.playerSpeedMps * welcome.runFactor
      : welcome.playerSpeedMps;
  }

  /** P1: like the client, by the content and the clock of the server. */
  private speedInWater(x: number, z: number, dryMps: number): number {
    const { sea, self, welcome } = this;
    const level = self === undefined ? 1 : this.state?.players?.get(playerKey(self))?.level;
    const worldMs = this.stepOff.clock.worldMs(Date.now());
    if (!sea || !welcome || worldMs === null) return dryMps;
    const { playerSpeedMps: walkMps, runFactor } = welcome;
    const step = wadeStepIn(sea, worldMs, { x, z }, level ?? 1, walkMps);
    return wadingSpeedMps(dryMps, { walkMps, runFactor, effects: 1 }, step);
  }

  private advancePredictor(): void {
    const now = Date.now();
    if (this.predictor) this.predictor.advance(now - this.predictedAtMs);
    this.predictedAtMs = now;
  }

  /** M4.6: the bot just decided a new intent; its prediction follows it from now on. */
  private predictIntent(
    seq: number,
    angle: number | null,
    own: { x: number; z: number } | undefined,
  ): void {
    const welcome = this.welcome;
    if (!welcome || !this.collision) return;
    if (!this.predictor) {
      this.predictor = new SteerPredictor({
        grid: this.collision,
        tickMs: 1000 / welcome.tickRateHz,
        speedAt: (x, z, dryMps) => this.speedInWater(x, z, dryMps),
      });
    }
    if (angle !== null && this.predictorStale && own) {
      // Standing still since a spawn/respawn/path: the (16-bit quantised) state position.
      this.predictor.reset(own.x, own.z);
      this.predictorStale = false;
    }
    this.predictor.setIntent(seq, angle, this.steerSpeedMps());
    this.predictor.advance(0);
  }

  /** M4.6: the server's run state; a lockout change re-times the predicted steps. */
  private onRunState(message: RunStateMessage): void {
    const before = this.steerSpeedMps();
    this.runOn = message.run;
    this.runLocked = message.locked;
    const after = this.steerSpeedMps();
    if (this.predictor && after !== before) {
      this.advancePredictor();
      this.predictor.setSpeed(after);
    }
  }

  /** M4.6: speed and exact wall check of an authoritative steering position. */
  private onSteerAck(ack: SteerAckMessage): void {
    const steerer = this.steerer;
    const welcome = this.welcome;
    if (!steerer || !welcome) return;
    const tickMs = 1000 / welcome.tickRateHz;
    const speed = this.config.run
      ? welcome.playerSpeedMps * welcome.runFactor
      : welcome.playerSpeedMps;
    steerer.onAck(Date.now(), ack, tickMs, steerSpeedLimit(speed, tickMs), speed);
    if (this.predictor && !this.predictorStale) {
      this.advancePredictor();
      const result = this.predictor.reconcile(ack);
      steerer.recordReconcile(result.error, result.snapped);
      // Ended by the server for another reason than the bot's own release: a path (superseded)
      // or death moved the character; restart from the state position next time.
      if (result.ended && ack.ended !== undefined && ack.ended !== 'released') {
        this.predictorStale = true;
      }
    }
    if (this.collision && isWallViolation(this.collision, ack.x, ack.z, 0)) {
      steerer.recordWallViolation('ack', ack.x, ack.z);
    }
  }

  /** M6.3: bytes received from the server so far. */
  get bytesReceived(): number {
    return this.receivedBytes;
  }

  /** Players in this bot's view vs. all players in the zone; null until joined. */
  sample(steady: boolean): VisibilitySample | null {
    const state = this.state;
    if (!this.report.joined || this.stopping || !state?.players) return null;
    return { visible: state.players.size, total: state.playerCount, steady };
  }

  private clearTimer(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    if (this.steerTimer !== undefined) clearInterval(this.steerTimer);
    this.steerTimer = undefined;
  }

  private async leaveRoom(): Promise<void> {
    this.stopping = true;
    this.clearTimer();
    const room = this.room;
    if (!room) return;
    try {
      await timeout(room.leave(true), LEAVE_TIMEOUT_MS, 'leave');
    } catch {
      // the summary already has what matters; a slow close must not hang the run
    }
  }

  /** Consented leave at the end of the run. */
  async stop(): Promise<void> {
    await this.leaveRoom();
  }
}
