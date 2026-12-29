/** Zone room connections of the E2E run (@colyseus/sdk through the public `/ws` prefix). */
import { Client, type Room } from '@colyseus/sdk';
import {
  COLYSEUS_PATH_PREFIX,
  type BlockListMessage,
  type ChatMessage,
  type ChatPayload,
  type ChatRejectedMessage,
  type ChatStatusMessage,
  type GmCommandPayload,
  type GmResultMessage,
  type GmMapMessage,
  type GmWhoMessage,
  type HazardStateMessage,
  type GmBugReportMessage,
  type GmBugReportsMessage,
  type GmPlayerMessage,
  type InventoryDeltaMessage,
  type LampsMessage,
  type InventoryMessage,
  type InventoryRejectedMessage,
  type LootRejectedMessage,
  type LootStateView,
  type ReportCategory,
  type SocialResultMessage,
  type SystemMessage,
  type TideCarryMessage,
  PROTOCOL_VERSION,
  ZONE_ROOM_NAME,
  lootKey,
  mobKey,
  playerKey,
  type AutoAttackMessage,
  type CastEndMessage,
  type CastMessage,
  type CombatEventMessage,
  type CombatEventsMessage,
  type CombatRejectedMessage,
  type CooldownsMessage,
  type DiedMessage,
  type EffectsMessage,
  type ErrorMessage,
  type EventAftermathMessage,
  type EventProgressMessage,
  type EventRewardMessage,
  type EventStateMessage,
  type HotbarEntry,
  type HotbarMessage,
  type HotbarRejectedMessage,
  type LevelUpMessage,
  type MobStateView,
  type MoveRejectedMessage,
  type PathMessage,
  type PlayerStateView,
  type ProgressMessage,
  type RouteEndedMessage,
  type RunStateMessage,
  type SitRejectedMessage,
  type SitStateMessage,
  type SkillApproachMessage,
  type SkillRejectedMessage,
  type SkillsMessage,
  type StatsMessage,
  type SuperStateMessage,
  STEER_HEARTBEAT_MS,
  type SteerAckMessage,
  type SteerMessage,
  type VitalsMessage,
  type SelfMessage,
  type ServerNoticeMessage,
  type WelcomeMessage,
  type XpGainMessage,
  type ZoneStateView,
  // M6.2 (travel.ts): waystones and discoveries.
  type DiscoveriesMessage,
  type DiscoveryFoundMessage,
  type TravelRejectedMessage,
  type TravelStateMessage,
  // P1 (tide-scenario.ts).
  type FindFoundMessage,
  type FindsMessage,
  // M6 (npc.ts): dialogue and shops.
  type NpcClosedMessage,
  type NpcDialogueMessage,
  type NpcRejectedMessage,
  type ShopBuybackListMessage,
  type ShopOpenMessage,
  type ShopRejectedMessage,
  // M6.1 (quests.ts).
  type QuestCompletedMessage,
  type QuestLogMessage,
  type QuestRejectedMessage,
  type QuestUpdateMessage,
  type QuestUseStateMessage,
  type RareSightingMessage,
  // M6.5 (chest.ts).
  type ChestDeltaMessage,
  type ChestKind,
  type ChestLine,
  type ChestOpenMessage,
  type ChestRejectedMessage,
  // M6.5 (walkers.ts).
  type WalkerEntry,
  type WalkersMessage,
  type WalkerStateMessage,
  // R2.4 (encounters.ts).
  type EncounterFightersMessage,
  type EncounterRejectedMessage,
  type EncounterStateMessage,
  // R3 (branches.ts).
  type Answer,
  type BranchRejectedMessage,
  type BranchStateMessage,
  type GroundMarkMessage,
  // D2 (companions.ts).
  type CompanionBodyMessage,
  type CompanionOrder,
  type CompanionFoodMessage,
  type CompanionPebbleMessage,
  type CompanionRejectedMessage,
  type CompanionStateMessage,
  // D1 (party.ts).
  type PartyCallId,
  type PartyCalledMessage,
  type PartyInvitedMessage,
  type PartyListMessage,
  type PartyLootMessage,
  type PartyRejectedMessage,
  type PartyStateMessage,
} from '@ronnage/protocol';
import { E2eError, describeError, waitFor, withTimeout } from './assert';
import { TIMEOUTS } from './config';
import { applyInventoryDelta, type InventoryView } from './inventory';
import { freshCompanionLog, type CompanionLog } from './companion';
import { freshPartyLog, type PartyLog } from './party';
import { applyQuestCompleted, applyQuestUpdate, questViewOf, type QuestView } from './quest-view';

/** Join options as sent on the wire; `unknown` fields let the scenario send invalid ones on purpose. */
export type RawJoinOptions = Record<string, unknown>;

export function joinOptions(accessToken: string, characterId: string): RawJoinOptions {
  return { protocolVersion: PROTOCOL_VERSION, accessToken, characterId };
}

/**
 * P1.2: one entry of `ZoneClient.timeline`: `welcome`, `server_notice`, `error` and the leave, in
 * arrival order with the local receipt time, so a check can assert their order and timing.
 */
export type ZoneTimelineEntry =
  | { type: 'welcome'; at: number }
  | { type: 'notice'; at: number; notice: ServerNoticeMessage }
  | { type: 'error'; at: number; error: ErrorMessage }
  | { type: 'leave'; at: number; code: number };

/** One entry of `ZoneClient.chatLog` (M4.7). */
export type ChatLogEntry =
  { kind: 'message'; message: ChatMessage } | { kind: 'rejected'; message: ChatRejectedMessage };

/** One live zone connection plus everything the server told it. */
export class ZoneClient {
  welcome: WelcomeMessage | undefined;
  /** Own entity id from the latest `self` message. */
  self: number | undefined;
  readonly errors: ErrorMessage[] = [];
  /** `path` answers to this client's `move_to` (M2), in arrival order. */
  readonly paths: PathMessage[] = [];
  /** M4.15: `route_ended` (the server gave the rest of a long walk up) in arrival order. */
  readonly routeEnds: RouteEndedMessage[] = [];
  /** M4.15: `super_state` (staff test mode of the own character) in arrival order. */
  readonly superStates: SuperStateMessage[] = [];
  /** `move_rejected` answers to this client's `move_to` / `stop` (M2), in arrival order. */
  readonly moveRejections: MoveRejectedMessage[] = [];
  /** Every `combat_events` entry this client saw (M3), in arrival order. */
  readonly combatEvents: CombatEventMessage[] = [];
  /** `Date.now()` of the last `combat_events` entry with the own entity as `src` or `dst` (M4). */
  lastOwnCombatAt: number | undefined;
  /** Latest `vitals` (own exact HP/MP, M3) and how many arrived. */
  vitals: VitalsMessage | undefined;
  vitalsCount = 0;
  /** `auto_attack` starts/stops of the own character (M3). */
  readonly autoAttacks: AutoAttackMessage[] = [];
  /** `combat_rejected` answers (M3). */
  readonly combatRejections: CombatRejectedMessage[] = [];
  /** `died` messages of the own character (M3). */
  readonly deaths: DiedMessage[] = [];
  /** Every `vitals` message in arrival order (M4: the refill right after a level-up). */
  readonly vitalsLog: VitalsMessage[] = [];
  /** M4.8: `Date.now()` at the arrival of each `vitalsLog` entry (same index; regen rates). */
  readonly vitalsTimes: number[] = [];
  /** Latest `progress` (M4) and every one in arrival order. */
  progress: ProgressMessage | undefined;
  readonly progressLog: ProgressMessage[] = [];
  /** Latest `stats` (M4) and how many arrived. */
  stats: StatsMessage | undefined;
  statsCount = 0;
  /** `xp_gain` messages of the own character (M4). */
  readonly xpGains: XpGainMessage[] = [];
  /**
   * `level_up` messages (M4) with the lengths of `vitalsLog` / `combatEvents` / `progressLog` at
   * their arrival, so a check can look at what came right after.
   */
  readonly levelUps: {
    message: LevelUpMessage;
    vitalsAt: number;
    combatEventsAt: number;
    progressAt: number;
  }[] = [];
  /** M4.5: every `run_state` (own run intent and combat lockout) in arrival order, and the latest. */
  readonly runStates: RunStateMessage[] = [];
  runState: RunStateMessage | undefined;
  /** M4.8: every `sit_state` (own seated state) in arrival order, and the latest. */
  readonly sitStates: SitStateMessage[] = [];
  sitState: SitStateMessage | undefined;
  /** M4.8: `sit_rejected` answers to this client's `sit {sit: true}`. */
  readonly sitRejections: SitRejectedMessage[] = [];
  /** M4.6: every `steer_ack` (owner-only steering reconciliation) in arrival order. */
  readonly steerAcks: SteerAckMessage[] = [];
  /** M4.6: the steering message repeated as heartbeat, while one runs. */
  private steerTimer: ReturnType<typeof setInterval> | undefined;
  /**
   * M4.7: `chat_message` and `chat_rejected` in one arrival-ordered log, so a check can find the
   * answer to its own `chat` (the first echo or rejection after the send).
   */
  readonly chatLog: ChatLogEntry[] = [];
  /** M4.7: every `chat_status` (role, mute) in arrival order, and the latest. */
  readonly chatStatuses: ChatStatusMessage[] = [];
  chatStatus: ChatStatusMessage | undefined;
  /** M4.7: `system_msg` lines (announce, mute notices, welcome) in arrival order. */
  readonly systemMessages: SystemMessage[] = [];
  /** M4.7: `gm_result`, `social_result` and `block_list` messages in arrival order. */
  readonly gmResults: GmResultMessage[] = [];
  readonly socialResults: SocialResultMessage[] = [];
  readonly blockLists: BlockListMessage[] = [];
  /** P1.2: every `server_notice` in arrival order. */
  readonly notices: ServerNoticeMessage[] = [];
  /** P1.2: welcome, notices, errors and the leave with receipt times. */
  readonly timeline: ZoneTimelineEntry[] = [];
  /**
   * M5: the own inventory as the server described it: the latest full `inventory` with every
   * later `inventory_delta` applied (`applyInventoryDelta`); undefined before the first one.
   */
  inventory: InventoryView | undefined;
  /** M5: every full `inventory` in arrival order (spawn, takeover, resync). */
  readonly inventoryFulls: InventoryMessage[] = [];
  /** M5: every `inventory_delta` in arrival order. */
  readonly inventoryDeltas: InventoryDeltaMessage[] = [];
  /** M5: revision gaps seen while applying deltas (always a server bug). */
  readonly inventoryGaps: string[] = [];
  /** M5: `inventory_rejected` / `loot_rejected` answers in arrival order. */
  readonly inventoryRejections: InventoryRejectedMessage[] = [];
  readonly lootRejections: LootRejectedMessage[] = [];
  /** M7: latest `skills {known}` and every one in arrival order. */
  skills: SkillsMessage | undefined;
  readonly skillsLog: SkillsMessage[] = [];
  /** M7: every `cooldowns` snapshot in arrival order (with `Date.now()` at arrival), and the latest. */
  readonly cooldownsLog: { message: CooldownsMessage; atMs: number }[] = [];
  cooldowns: CooldownsMessage | undefined;
  /** M7: `skill_rejected` answers to this client's `skill_use`. */
  readonly skillRejections: SkillRejectedMessage[] = [];
  /** M4.16: own `skill_approach` in arrival order (null = over), with the `path`s so far. */
  readonly skillApproaches: { message: SkillApproachMessage; paths: number }[] = [];
  /** M7: own `cast` / `cast_end` in arrival order. */
  readonly casts: CastMessage[] = [];
  readonly castEnds: CastEndMessage[] = [];
  /** M7: every `effects` message (own character and the selected target) in arrival order. */
  readonly effectsLog: EffectsMessage[] = [];
  /** M7: latest `hotbar` and every one in arrival order; `hotbar_rejected` answers. */
  hotbar: HotbarMessage | undefined;
  readonly hotbarLog: HotbarMessage[] = [];
  readonly hotbarRejections: HotbarRejectedMessage[] = [];
  /** M5.1: every `event_state` (invasion and XP boost), in arrival order. */
  readonly eventStates: EventStateMessage[] = [];
  /** M4.16: own `progress` when an event was won (its reward is by this level, the XP comes later). */
  progressAtSuccess: ProgressMessage | undefined;
  /** M5.1: own `event_progress` messages. */
  readonly eventProgress: EventProgressMessage[] = [];
  /** M5.1: own `event_reward` messages. */
  readonly eventRewards: EventRewardMessage[] = [];
  /** R2.3: every `event_aftermath` (what a chain of events left behind) in arrival order. */
  readonly eventAftermaths: EventAftermathMessage[] = [];
  /** M4.10: `gm_who` answers (admin menu player list) in arrival order. */
  readonly gmWhos: GmWhoMessage[] = [];
  /** `gm_map` of the atlas of staff (`map_watch`) in arrival order. */
  readonly gmMaps: GmMapMessage[] = [];
  /** M4.12: `gm_player` answers (`player_lookup`) in arrival order. */
  readonly gmPlayers: GmPlayerMessage[] = [];
  /** M4.12: `gm_bug_reports` pages (`bug_reports_list`) in arrival order. */
  readonly gmBugReportPages: GmBugReportsMessage[] = [];
  /** M4.12: `gm_bug_report` details (`bug_report_show`, `bug_report_mark`) in arrival order. */
  readonly gmBugReports: GmBugReportMessage[] = [];
  /**
   * M4.10: `loot_pickup` + `loot_pickup_nearest` messages this client sent, so a check can prove
   * that a pickup happened automatically (no own pickup message).
   */
  lootPickupsSent = 0;

  /** M6.2: latest `discoveries` (after every `self`) and every one in arrival order. */
  discoveries: DiscoveriesMessage | undefined;
  readonly discoveriesLog: DiscoveriesMessage[] = [];
  /** P1: every `finds` and `find_found` in arrival order. */
  readonly finds: FindsMessage[] = [];
  readonly findFounds: FindFoundMessage[] = [];
  /** P1: every `tide_carry` in arrival order; the rides themselves are in `paths`. */
  readonly tideCarries: TideCarryMessage[] = [];
  /** P3: every `lamps` in arrival order; the last one is what burns. */
  readonly lamps: LampsMessage[] = [];
  /** M6.2: every `discovery_found` in arrival order. */
  readonly discoveryFound: DiscoveryFoundMessage[] = [];
  /** M6.2: every `travel_state` in arrival order (with `Date.now()` at arrival). */
  readonly travelStates: { message: TravelStateMessage; atMs: number }[] = [];
  /** M6.2: `travel_rejected` answers to this client's `waystone_travel`. */
  readonly travelRejections: TravelRejectedMessage[] = [];
  /** M6: every dialogue and shop message in arrival order (one list per type). */
  readonly npc: {
    dialogues: NpcDialogueMessage[];
    closed: NpcClosedMessage[];
    rejected: NpcRejectedMessage[];
    shops: ShopOpenMessage[];
    buybacks: ShopBuybackListMessage[];
    refusals: ShopRejectedMessage[];
  } = { dialogues: [], closed: [], rejected: [], shops: [], buybacks: [], refusals: [] };
  /** M6.5: the messages of the chests in arrival order; `log` = with the bag changes between them. */
  readonly chest: {
    opens: ChestOpenMessage[];
    deltas: ChestDeltaMessage[];
    refusals: ChestRejectedMessage[];
    log: ('inventory_delta' | 'chest_open' | 'chest_delta' | 'chest_rejected')[];
  } = { opens: [], deltas: [], refusals: [], log: [] };
  /** M6.5: people who walk, as a client keeps them; `states` in arrival order. */
  readonly walkers: {
    /** Epoch time of the server minus `Date.now()`; undefined before the first `walkers`. */
    offsetMs: number | undefined;
    list: Map<string, WalkerEntry>;
    states: WalkerStateMessage[];
  } = { offsetMs: undefined, list: new Map(), states: [] };
  /** M6.1: every quest message in arrival order, and the log as a client keeps it. */
  readonly quest: {
    view: QuestView | undefined;
    logs: QuestLogMessage[];
    updates: QuestUpdateMessage[];
    completions: QuestCompletedMessage[];
    rejections: QuestRejectedMessage[];
    useStates: QuestUseStateMessage[];
  } = { view: undefined, logs: [], updates: [], completions: [], rejections: [], useStates: [] };
  /** R2.1: every `ground_mark` in arrival order; how it ended is not kept. */
  readonly groundMarks: GroundMarkMessage[] = [];
  /** R3: the own answer („Až se setmí, co uděláš?“) and what was refused, in arrival order. */
  readonly branch: { states: BranchStateMessage[]; rejections: BranchRejectedMessage[] } = {
    states: [],
    rejections: [],
  };
  /** R2.4: the own private fight and who else fights something unseen, in arrival order. */
  readonly encounter: {
    states: EncounterStateMessage[];
    rejections: EncounterRejectedMessage[];
    fighters: EncounterFightersMessage[];
  } = { states: [], rejections: [], fighters: [] };
  /** D1: every message about the own bond. */
  readonly party: PartyLog = freshPartyLog();
  /** D2: every message about the own companion. */
  readonly companion: CompanionLog = freshCompanionLog();
  /** M4.18: `hazard_state` (own character on ground that hurts) and `rare_sighting` in arrival order. */
  readonly hazardStates: HazardStateMessage[] = [];
  readonly rareSightings: RareSightingMessage[] = [];
  /** Close code once the room has left. */
  leftWith: number | undefined;
  private seq = 0;

  constructor(
    readonly label: string,
    readonly room: Room,
  ) {
    room.onMessage('welcome', (message: WelcomeMessage) => {
      this.welcome = message;
      this.timeline.push({ type: 'welcome', at: Date.now() });
    });
    room.onMessage('self', (message: SelfMessage) => {
      this.self = message.entityId;
    });
    room.onMessage('error', (message: ErrorMessage) => {
      this.errors.push(message);
      this.timeline.push({ type: 'error', at: Date.now(), error: message });
    });
    room.onMessage('server_notice', (message: ServerNoticeMessage) => {
      this.notices.push(message);
      this.timeline.push({ type: 'notice', at: Date.now(), notice: message });
    });
    room.onMessage('path', (message: PathMessage) => {
      this.paths.push(message);
    });
    room.onMessage('route_ended', (message: RouteEndedMessage) => {
      this.routeEnds.push(message);
    });
    room.onMessage('super_state', (message: SuperStateMessage) => {
      this.superStates.push(message);
    });
    room.onMessage('move_rejected', (message: MoveRejectedMessage) => {
      this.moveRejections.push(message);
    });
    room.onMessage('combat_events', (message: CombatEventsMessage) => {
      this.combatEvents.push(...message.events);
      if (message.events.some((e) => e.src === this.self || e.dst === this.self)) {
        this.lastOwnCombatAt = Date.now();
      }
    });
    room.onMessage('vitals', (message: VitalsMessage) => {
      this.vitals = message;
      this.vitalsCount++;
      this.vitalsLog.push(message);
      this.vitalsTimes.push(Date.now());
    });
    room.onMessage('progress', (message: ProgressMessage) => {
      this.progress = message;
      this.progressLog.push(message);
    });
    room.onMessage('stats', (message: StatsMessage) => {
      this.stats = message;
      this.statsCount++;
    });
    room.onMessage('xp_gain', (message: XpGainMessage) => {
      this.xpGains.push(message);
    });
    room.onMessage('level_up', (message: LevelUpMessage) => {
      this.levelUps.push({
        message,
        vitalsAt: this.vitalsLog.length,
        combatEventsAt: this.combatEvents.length,
        progressAt: this.progressLog.length,
      });
    });
    room.onMessage('auto_attack', (message: AutoAttackMessage) => {
      this.autoAttacks.push(message);
    });
    room.onMessage('combat_rejected', (message: CombatRejectedMessage) => {
      this.combatRejections.push(message);
    });
    room.onMessage('died', (message: DiedMessage) => {
      this.deaths.push(message);
    });
    room.onMessage('run_state', (message: RunStateMessage) => {
      this.runState = message;
      this.runStates.push(message);
    });
    room.onMessage('sit_state', (message: SitStateMessage) => {
      this.sitState = message;
      this.sitStates.push(message);
    });
    room.onMessage('sit_rejected', (message: SitRejectedMessage) => {
      this.sitRejections.push(message);
    });
    room.onMessage('steer_ack', (message: SteerAckMessage) => {
      this.steerAcks.push(message);
    });
    room.onMessage('chat_message', (message: ChatMessage) => {
      this.chatLog.push({ kind: 'message', message });
    });
    room.onMessage('chat_rejected', (message: ChatRejectedMessage) => {
      this.chatLog.push({ kind: 'rejected', message });
    });
    room.onMessage('chat_status', (message: ChatStatusMessage) => {
      this.chatStatus = message;
      this.chatStatuses.push(message);
    });
    room.onMessage('system_msg', (message: SystemMessage) => {
      this.systemMessages.push(message);
    });
    room.onMessage('gm_result', (message: GmResultMessage) => {
      this.gmResults.push(message);
    });
    room.onMessage('social_result', (message: SocialResultMessage) => {
      this.socialResults.push(message);
    });
    room.onMessage('block_list', (message: BlockListMessage) => {
      this.blockLists.push(message);
    });
    room.onMessage('inventory', (message: InventoryMessage) => {
      this.inventoryFulls.push(message);
      this.inventory = {
        revision: message.revision,
        bagSlots: message.bagSlots,
        currency: message.currency,
        items: message.items.map((item) => ({ ...item })),
      };
    });
    room.onMessage('inventory_delta', (message: InventoryDeltaMessage) => {
      this.inventoryDeltas.push(message);
      this.chest.log.push('inventory_delta');
      if (!this.inventory) {
        this.inventoryGaps.push(`delta r${message.revision} before the first inventory`);
        return;
      }
      const applied = applyInventoryDelta(this.inventory, message);
      if (typeof applied === 'string') this.inventoryGaps.push(applied);
      else this.inventory = applied;
    });
    room.onMessage('inventory_rejected', (message: InventoryRejectedMessage) => {
      this.inventoryRejections.push(message);
    });
    room.onMessage('loot_rejected', (message: LootRejectedMessage) => {
      this.lootRejections.push(message);
    });
    room.onMessage('skills', (message: SkillsMessage) => {
      this.skills = message;
      this.skillsLog.push(message);
    });
    room.onMessage('cooldowns', (message: CooldownsMessage) => {
      this.cooldowns = message;
      this.cooldownsLog.push({ message, atMs: Date.now() });
    });
    room.onMessage('skill_rejected', (message: SkillRejectedMessage) => {
      this.skillRejections.push(message);
    });
    room.onMessage('skill_approach', (message: SkillApproachMessage) => {
      this.skillApproaches.push({ message, paths: this.paths.length });
    });
    // M4.16: staff only (how the server keeps up); no scenario needs it.
    room.onMessage('server_perf', () => undefined);
    room.onMessage('gm_bots', () => undefined); // M4.19
    room.onMessage('gm_bots_reports', () => undefined);
    room.onMessage('gm_map', (message: GmMapMessage) => {
      this.gmMaps.push(message);
    });
    room.onMessage('cast', (message: CastMessage) => {
      this.casts.push(message);
    });
    room.onMessage('cast_end', (message: CastEndMessage) => {
      this.castEnds.push(message);
    });
    room.onMessage('effects', (message: EffectsMessage) => {
      this.effectsLog.push(message);
    });
    room.onMessage('hotbar', (message: HotbarMessage) => {
      this.hotbar = message;
      this.hotbarLog.push(message);
    });
    room.onMessage('hotbar_rejected', (message: HotbarRejectedMessage) => {
      this.hotbarRejections.push(message);
    });
    room.onMessage('event_state', (message: EventStateMessage) => {
      this.eventStates.push(message);
      if (message.phase === 'success') this.progressAtSuccess = this.progress;
    });
    room.onMessage('event_progress', (message: EventProgressMessage) => {
      this.eventProgress.push(message);
    });
    room.onMessage('event_reward', (message: EventRewardMessage) => {
      this.eventRewards.push(message);
    });
    room.onMessage('event_aftermath', (message: EventAftermathMessage) => {
      this.eventAftermaths.push(message);
    });
    room.onMessage('gm_who', (message: GmWhoMessage) => {
      this.gmWhos.push(message);
    });
    room.onMessage('discoveries', (message: DiscoveriesMessage) => {
      this.discoveries = message;
      this.discoveriesLog.push(message);
    });
    room.onMessage('finds', (message: FindsMessage) => void this.finds.push(message));
    room.onMessage(
      'tide_carry',
      (message: TideCarryMessage) => void this.tideCarries.push(message),
    );
    room.onMessage('lamps', (message: LampsMessage) => void this.lamps.push(message));
    room.onMessage('find_found', (message: FindFoundMessage) => void this.findFounds.push(message));
    room.onMessage('discovery_found', (message: DiscoveryFoundMessage) => {
      this.discoveryFound.push(message);
    });
    room.onMessage('travel_state', (message: TravelStateMessage) => {
      this.travelStates.push({ message, atMs: Date.now() });
    });
    room.onMessage('travel_rejected', (message: TravelRejectedMessage) => {
      this.travelRejections.push(message);
    });
    room.onMessage('npc_dialogue', (message: NpcDialogueMessage) => {
      this.npc.dialogues.push(message);
    });
    room.onMessage('walkers', ({ worldMs, list }: WalkersMessage) => {
      this.walkers.offsetMs = worldMs - Date.now();
      this.walkers.list = new Map(list.map((entry) => [entry.npcId, entry]));
    });
    room.onMessage('walker_state', (message: WalkerStateMessage) => {
      const { npcId, delayMs, heldAtMs } = message;
      this.walkers.states.push(message);
      this.walkers.list.set(npcId, {
        npcId,
        delayMs,
        ...(heldAtMs === null ? {} : { heldAtMs }),
      });
    });
    room.onMessage('npc_closed', (message: NpcClosedMessage) => {
      this.npc.closed.push(message);
    });
    room.onMessage('npc_rejected', (message: NpcRejectedMessage) => {
      this.npc.rejected.push(message);
    });
    room.onMessage('shop_open', (message: ShopOpenMessage) => {
      this.npc.shops.push(message);
    });
    room.onMessage('shop_buyback_list', (message: ShopBuybackListMessage) => {
      this.npc.buybacks.push(message);
    });
    room.onMessage('shop_rejected', (message: ShopRejectedMessage) => {
      this.npc.refusals.push(message);
    });
    room.onMessage('chest_open', (message: ChestOpenMessage) => {
      this.chest.opens.push(message);
      this.chest.log.push('chest_open');
    });
    room.onMessage('chest_delta', (message: ChestDeltaMessage) => {
      this.chest.deltas.push(message);
      this.chest.log.push('chest_delta');
    });
    room.onMessage('chest_rejected', (message: ChestRejectedMessage) => {
      this.chest.refusals.push(message);
      this.chest.log.push('chest_rejected');
    });
    room.onMessage('quest_log', (message: QuestLogMessage) => {
      this.quest.logs.push(message);
      this.quest.view = questViewOf(message);
    });
    room.onMessage('quest_update', (message: QuestUpdateMessage) => {
      this.quest.updates.push(message);
      if (this.quest.view) this.quest.view = applyQuestUpdate(this.quest.view, message);
    });
    room.onMessage('quest_completed', (message: QuestCompletedMessage) => {
      this.quest.completions.push(message);
      if (this.quest.view) this.quest.view = applyQuestCompleted(this.quest.view, message);
    });
    room.onMessage('quest_rejected', (message: QuestRejectedMessage) => {
      this.quest.rejections.push(message);
    });
    room.onMessage('quest_use_state', (message: QuestUseStateMessage) => {
      this.quest.useStates.push(message);
    });
    room.onMessage('ground_mark', (message: GroundMarkMessage) => {
      this.groundMarks.push(message);
    });
    room.onMessage('ground_mark_end', () => undefined);
    room.onMessage('branch_state', (message: BranchStateMessage) => {
      this.branch.states.push(message);
    });
    room.onMessage('branch_rejected', (message: BranchRejectedMessage) => {
      this.branch.rejections.push(message);
    });
    room.onMessage('encounter_state', (message: EncounterStateMessage) => {
      this.encounter.states.push(message);
    });
    room.onMessage('encounter_rejected', (message: EncounterRejectedMessage) => {
      this.encounter.rejections.push(message);
    });
    room.onMessage('encounter_fighters', (message: EncounterFightersMessage) => {
      this.encounter.fighters.push(message);
    });
    const { party } = this;
    room.onMessage('party_state', (message: PartyStateMessage) => void party.states.push(message));
    room.onMessage(
      'party_invited',
      (message: PartyInvitedMessage) => void party.cards.push(message),
    );
    room.onMessage('party_list', (message: PartyListMessage) => void party.lists.push(message));
    room.onMessage('party_called', (message: PartyCalledMessage) => void party.calls.push(message));
    room.onMessage('party_loot', (message: PartyLootMessage) => void party.loot.push(message));
    room.onMessage(
      'party_rejected',
      (message: PartyRejectedMessage) => void party.refusals.push(message),
    );
    const { companion } = this;
    room.onMessage(
      'companion_state',
      (message: CompanionStateMessage) => void companion.states.push(message),
    );
    room.onMessage(
      'companion_body',
      (message: CompanionBodyMessage) => void companion.bodies.push(message),
    );
    room.onMessage(
      'companion_pebble',
      (message: CompanionPebbleMessage) => void companion.pebbles.push(message),
    );
    room.onMessage(
      'companion_food',
      (message: CompanionFoodMessage) => void companion.foods.push(message),
    );
    room.onMessage('companion_brought', () => void (companion.brought += 1));
    room.onMessage(
      'companion_rejected',
      (message: CompanionRejectedMessage) => void companion.refusals.push(message),
    );
    room.onMessage('hazard_state', (message: HazardStateMessage) => {
      this.hazardStates.push(message);
    });
    room.onMessage('rare_sighting', (message: RareSightingMessage) => {
      this.rareSightings.push(message);
    });
    room.onMessage('gm_player', (message: GmPlayerMessage) => {
      this.gmPlayers.push(message);
    });
    room.onMessage('gm_bug_reports', (message: GmBugReportsMessage) => {
      this.gmBugReportPages.push(message);
    });
    room.onMessage('gm_bug_report', (message: GmBugReportMessage) => {
      this.gmBugReports.push(message);
    });
    room.onLeave((code: number) => {
      this.leftWith = code;
      this.timeline.push({ type: 'leave', at: Date.now(), code });
      this.stopSteerHeartbeat();
    });
  }

  /** Received chat lines (no rejections), in arrival order. */
  chatMessages(): ChatMessage[] {
    const list: ChatMessage[] = [];
    for (const entry of this.chatLog) if (entry.kind === 'message') list.push(entry.message);
    return list;
  }

  /** Sends `chat` (M4.7: say / zone / whisper). */
  chat(payload: ChatPayload): void {
    this.room.send('chat', payload);
  }

  /** Sends `gm_command` (M4.7, limit 2/s). */
  gm(payload: GmCommandPayload): void {
    this.room.send('gm_command', payload);
  }

  /** Sends `block` / `unblock` (M4.7). */
  block(name: string): void {
    this.room.send('block', { name });
  }

  unblock(name: string): void {
    this.room.send('unblock', { name });
  }

  /** Sends `report_player` (M4.7). */
  reportPlayer(name: string, category: ReportCategory, note?: string): void {
    this.room.send(
      'report_player',
      note === undefined ? { name, category } : { name, category, note },
    );
  }

  get state(): ZoneStateView | undefined {
    return this.room.state as ZoneStateView | undefined;
  }

  players(): PlayerStateView[] {
    const list: PlayerStateView[] = [];
    this.state?.players?.forEach((player) => list.push(player));
    return list.sort((a, b) => a.id - b.id);
  }

  player(entityId: number): PlayerStateView | undefined {
    return this.state?.players?.get(playerKey(entityId));
  }

  /** Mobs in this client's view (M3), ascending by id. */
  mobs(): MobStateView[] {
    const list: MobStateView[] = [];
    this.state?.mobs?.forEach((mob) => list.push(mob));
    return list.sort((a, b) => a.id - b.id);
  }

  mob(entityId: number): MobStateView | undefined {
    return this.state?.mobs?.get(mobKey(entityId));
  }

  /**
   * Sends `move_to` with a fresh `seq` (1, 2, … per connection) and returns that seq. M4.5: `run`
   * given = the run intent of this click (`move_to.run`); absent = keep the server's intent.
   */
  moveTo(x: number, z: number, run?: boolean): number {
    this.seq = (this.seq + 1) >>> 0;
    this.room.send(
      'move_to',
      run === undefined ? { x, z, seq: this.seq } : { x, z, seq: this.seq, run },
    );
    return this.seq;
  }

  /** Sends `set_run` (M4.5: run intent, limit 4/s). */
  setRun(run: boolean): void {
    this.room.send('set_run', { run });
  }

  /** Sends `sit` (M4.8: sit down `true` / stand up `false`, limit 2/s). */
  sit(sit: boolean): void {
    this.room.send('sit', { sit });
  }

  /** Sends `attack` with a fresh `seq` from the same counter as `move_to` (M3) and returns it. */
  attack(entityId: number): number {
    this.seq = (this.seq + 1) >>> 0;
    this.room.send('attack', { entityId, seq: this.seq });
    return this.seq;
  }

  /** Sends `stop` with a fresh `seq` (cancels walking and the auto-attack) and returns it. */
  stop(): number {
    this.seq = (this.seq + 1) >>> 0;
    this.room.send('stop', { seq: this.seq });
    return this.seq;
  }

  /**
   * M4.6: sends `steer {angle, seq, run?}` with a fresh `seq` from the shared counter and returns
   * the seq. Unless `heartbeat` is false, a non-null intent is repeated every `STEER_HEARTBEAT_MS`
   * (same payload, like the client) until the next `steer` or `stopSteerHeartbeat()`.
   */
  steer(angle: number | null, options: { run?: boolean; heartbeat?: boolean } = {}): number {
    this.stopSteerHeartbeat();
    this.seq = (this.seq + 1) >>> 0;
    const message: SteerMessage =
      options.run === undefined
        ? { angle, seq: this.seq }
        : { angle, seq: this.seq, run: options.run };
    this.room.send('steer', message);
    if (angle !== null && options.heartbeat !== false) {
      this.steerTimer = setInterval(() => this.room.send('steer', message), STEER_HEARTBEAT_MS);
    }
    return this.seq;
  }

  /** M4.6: sends a raw `steer` message (repeats of an old seq, rate-limit floods). */
  sendSteer(message: SteerMessage): void {
    this.room.send('steer', message);
  }

  /** M4.6: stops repeating the current steering intent (the server ends it after the timeout). */
  stopSteerHeartbeat(): void {
    if (this.steerTimer !== undefined) clearInterval(this.steerTimer);
    this.steerTimer = undefined;
  }

  /** M5: ground drops in this client's view, ascending by id. */
  loot(): LootStateView[] {
    const list: LootStateView[] = [];
    this.state?.loot?.forEach((drop) => list.push(drop));
    return list.sort((a, b) => a.id - b.id);
  }

  lootDrop(entityId: number): LootStateView | undefined {
    return this.state?.loot?.get(lootKey(entityId));
  }

  /** M5: `loot_pickup` with a fresh `seq` from the movement counter (approach path); returns it. */
  lootPickup(lootId: number): number {
    this.lootPickupsSent++;
    this.seq = (this.seq + 1) >>> 0;
    this.room.send('loot_pickup', { lootId, seq: this.seq });
    return this.seq;
  }

  /** M5: `loot_pickup_nearest` with a fresh `seq`; returns it. */
  lootPickupNearest(): number {
    this.lootPickupsSent++;
    this.seq = (this.seq + 1) >>> 0;
    this.room.send('loot_pickup_nearest', { seq: this.seq });
    return this.seq;
  }

  /** M4.10: `set_auto_loot {on}` (automatic loot pickup preference, limit 2/s, never answered). */
  setAutoLoot(on: boolean): void {
    this.room.send('set_auto_loot', { on });
  }

  /** M5: inventory actions (`item_equip`, `item_unequip`, `item_move`, `item_destroy`, `item_use`). */
  itemEquip(instanceId: string): void {
    this.room.send('item_equip', { instanceId });
  }

  itemUnequip(slot: string, toSlot?: string): void {
    this.room.send('item_unequip', toSlot === undefined ? { slot } : { slot, toSlot });
  }

  itemMove(from: string, to: string): void {
    this.room.send('item_move', { from, to });
  }

  itemDestroy(instanceId: string): void {
    this.room.send('item_destroy', { instanceId });
  }

  itemUse(instanceId: string): void {
    this.room.send('item_use', { instanceId });
  }

  /**
   * M7: sends `skill_use {skillId, targetId?, seq}` with a fresh `seq` from the shared counter and
   * returns it.
   */
  skillUse(skillId: string, targetId?: number): number {
    this.seq = (this.seq + 1) >>> 0;
    this.room.send(
      'skill_use',
      targetId === undefined ? { skillId, seq: this.seq } : { skillId, targetId, seq: this.seq },
    );
    return this.seq;
  }

  /** M7: sends `hotbar_set {slot, entry}` (null clears the slot; limit 4/s). */
  hotbarSet(slot: number, entry: HotbarEntry | null): void {
    this.room.send('hotbar_set', { slot, entry });
  }

  /** M7: the latest `effects` list of `entity` (undefined before the first message about it). */
  effectsOf(entity: number): EffectsMessage | undefined {
    for (let i = this.effectsLog.length - 1; i >= 0; i--) {
      const message = this.effectsLog[i] as EffectsMessage;
      if (message.entity === entity) return message;
    }
    return undefined;
  }

  /**
   * M6.2: sends `waystone_travel {to, seq}` with a fresh `seq` from the shared movement counter
   * (limit 1/s) and returns the seq.
   */
  waystoneTravel(to: string): number {
    this.seq = (this.seq + 1) >>> 0;
    this.room.send('waystone_travel', { to, seq: this.seq });
    return this.seq;
  }

  /** R2.4: `portal_use` with a fresh `seq` from the movement counter. */
  portalUse(portalId: string): void {
    this.seq = (this.seq + 1) >>> 0;
    this.room.send('portal_use', { portalId, seq: this.seq });
  }

  encounterStart(id: string): void {
    this.room.send('encounter_start', { id });
  }

  /** R3: the answer at the old lamp, and the next button for skill points from Alžběta. */
  branchChoose(answer: Answer): void {
    this.room.send('branch_choose', { answer });
  }

  branchLearn(rank: number): void {
    this.room.send('branch_learn', { rank });
  }

  /** D1: the nine requests about a bond, each at most once a second (`party_answer` twice). */
  partyPeople(): void {
    this.room.send('party_people', {});
  }

  partyInvite(name: string): void {
    this.room.send('party_invite', { name });
  }

  partyAnswer(id: number, yes: boolean): void {
    this.room.send('party_answer', { id, yes });
  }

  partyLeave(): void {
    this.room.send('party_leave', {});
  }

  partyRemove(member: number): void {
    this.room.send('party_remove', { member });
  }

  partyStep(member: number | null): void {
    this.room.send('party_step', { member });
  }

  partyMeet(member: number): void {
    this.room.send('party_meet', { member });
  }

  partyCall(call: PartyCallId): void {
    this.room.send('party_call', { call });
  }

  partyAgain(names: string[]): void {
    this.room.send('party_again', { names });
  }

  /** D2: at most once a second. */
  companionOrder(what: CompanionOrder): void {
    this.room.send('companion', { do: what });
  }

  /** M6: `npc_interact` with a fresh `seq` from the movement counter; returns it. */
  npcInteract(npcId: string, open?: 'chest'): number {
    this.seq = (this.seq + 1) >>> 0;
    this.room.send('npc_interact', { npcId, seq: this.seq, ...(open && { open }) });
    return this.seq;
  }

  /** M6: ends the conversation (and the trade). */
  npcClose(): void {
    this.room.send('npc_close', {});
  }

  /** M6: `npc_choose` and the three trades (`shop_buy`, `shop_sell`, `shop_buyback`). */
  npcChoose(npcId: string, node: string, option: string): void {
    this.room.send('npc_choose', { npcId, node, option });
  }

  shopBuy(npcId: string, itemId: string, qty: number, total: number): void {
    this.room.send('shop_buy', { npcId, itemId, qty, total });
  }

  shopSell(npcId: string, lines: { instanceId: string; qty: number }[], total: number): void {
    this.room.send('shop_sell', { npcId, lines, total });
  }

  shopBuyback(npcId: string, entryId: string): void {
    this.room.send('shop_buyback', { npcId, entryId });
  }

  /** M6.5: a move between the bag and one chest. */
  chestTransfer(
    kind: 'put' | 'take',
    npcId: string,
    chest: ChestKind,
    lines: ChestLine[],
    gold?: number,
  ): void {
    this.room.send(`chest_${kind}`, { npcId, chest, lines, ...(gold !== undefined && { gold }) });
  }

  chestMove(npcId: string, chest: ChestKind, from: string, to: string, qty: number): void {
    this.room.send('chest_move', { npcId, chest, from, to, qty });
  }

  chestSort(npcId: string, chest: ChestKind): void {
    this.room.send('chest_sort', { npcId, chest });
  }

  /** M6.1: the four quest messages. */
  questAccept(npcId: string, questId: string): void {
    this.room.send('quest_accept', { npcId, questId });
  }

  questTurnIn(npcId: string, questId: string, choice?: string): void {
    this.room.send(
      'quest_turn_in',
      choice === undefined ? { npcId, questId } : { npcId, questId, choice },
    );
  }

  questAbandon(questId: string): void {
    this.room.send('quest_abandon', { questId });
  }

  questUse(objectId: string): void {
    this.room.send('quest_use', { objectId });
  }

  /** Sends `target` (M3; null clears the selection). */
  target(entityId: number | null): void {
    this.room.send('target', { entityId });
  }

  /** Sends `respawn` (M3). */
  respawn(): void {
    this.room.send('respawn', {});
  }

  /** Compact description of the visible players for error messages. */
  describe(): string {
    const players = this.players().map(
      (p) => `#${p.id} ${p.name} ${p.classId} @(${p.x.toFixed(2)}, ${p.z.toFixed(2)})`,
    );
    return `${this.label} sees ${players.length} player(s)${players.length ? `: ${players.join('; ')}` : ''}`;
  }

  /** Waits for `welcome` and `self` (both sent right after the join / first tick). */
  async ready(): Promise<{ welcome: WelcomeMessage; self: number }> {
    const welcome = await waitFor(
      `${this.label} receives welcome`,
      TIMEOUTS.message,
      () => this.welcome,
    );
    const self = await waitFor(`${this.label} receives self`, TIMEOUTS.message, () => this.self);
    return { welcome, self };
  }

  /** Consented leave; resolves when the room has left (no-op if it already did). */
  async leave(): Promise<void> {
    this.stopSteerHeartbeat();
    if (this.leftWith !== undefined) return;
    await withTimeout(`${this.label} leaves the zone`, TIMEOUTS.leave, this.room.leave(true));
  }

  /** Best-effort cleanup at the end of a (possibly failed) run. */
  async leaveQuietly(): Promise<void> {
    try {
      await this.leave();
    } catch {
      // cleanup only: the scenario already reported its own result
    }
  }
}

function endpoint(baseUrl: string): string {
  return `${baseUrl}${COLYSEUS_PATH_PREFIX}`;
}

/** Joins the zone with a fresh SDK client (one client = one browser tab). */
export async function joinZone(
  baseUrl: string,
  label: string,
  options: RawJoinOptions,
): Promise<ZoneClient> {
  const client = new Client(endpoint(baseUrl));
  let room: Room;
  try {
    room = await withTimeout(
      `${label} joins the zone`,
      TIMEOUTS.http,
      client.joinOrCreate(ZONE_ROOM_NAME, options),
    );
  } catch (error) {
    if (error instanceof E2eError) throw error;
    throw new E2eError(`${label}: join rejected: ${describeError(error)}`);
  }
  return new ZoneClient(label, room);
}

/** Asserts that a join is rejected in `onAuth` with the protocol error `code`. */
export async function expectJoinRejected(
  baseUrl: string,
  label: string,
  options: RawJoinOptions,
  code: number,
): Promise<void> {
  const client = new Client(endpoint(baseUrl));
  let room: Room;
  try {
    room = await withTimeout(
      `${label}: rejected join`,
      TIMEOUTS.http,
      client.joinOrCreate(ZONE_ROOM_NAME, options),
    );
  } catch (error) {
    if (error instanceof E2eError) throw error;
    const actual = (error as { code?: unknown }).code;
    if (actual !== code) {
      throw new E2eError(
        `${label}: expected the join to be rejected with ${code}, got: ${describeError(error)}`,
      );
    }
    return;
  }
  await room.leave(true).catch(() => undefined);
  throw new E2eError(`${label}: expected the join to be rejected with ${code}, but it succeeded`);
}
