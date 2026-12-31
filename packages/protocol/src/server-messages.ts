import type { AdminServerMessages } from './admin';
import type { AdminToolsServerMessages } from './admin-tools';
import type {
  BlockListMessage,
  ChatMessage,
  ChatRejectedMessage,
  ChatStatusMessage,
  GmResultMessage,
  SocialResultMessage,
} from './chat';
import type { ChestServerMessages } from './chest';
import type { EventProgressMessage, EventRewardMessage, EventStateMessage } from './events';
import type { InventoryServerMessages } from './inventory';
import type { EncounterServerMessages } from './encounters'; // R2.4
import type { BranchServerMessages } from './branches'; // R3
import type { TideServerMessages } from './tide'; // P1
import type { LampServerMessages } from './lamps'; // P3
import type { BuckleServerMessages } from './buckles'; // V3
import type { PartyServerMessages } from './party'; // D1
import type { CompanionServerMessages } from './companions'; // D2
import type { GuestsServerMessages } from './gm-guests'; // G1
import type { AccountsServerMessages } from './accounts'; // U1
import type { EventChainServerMessages } from './event-chains';
import type { FightServerMessages } from './fights';
import type { HazardServerMessages } from './hazards';
import type { ServerNoticeMessage } from './maintenance';
import type { NpcServerMessages } from './npc';
import type { QuestServerMessages } from './quests';
import type { ServerPerfServerMessages } from './server-perf';
import type { BotsServerMessages } from './bots';
import type { StaffMapServerMessages } from './staff-map';
import type { SitRejectedMessage, SitStateMessage } from './rest';
import type { TravelServerMessages } from './travel';
import type {
  CastEndMessage,
  CastMessage,
  CooldownsMessage,
  EffectsMessage,
  HotbarMessage,
  HotbarRejectedMessage,
  SkillRejectedMessage,
  SkillsMessage,
  SkillApproachMessage,
} from './skills';
import type { SteerAckMessage } from './steer';
import type { WalkerServerMessages } from './walkers';
import type { PathRoute, RouteServerMessages } from './route';
import type { SuperModeServerMessages } from './super-mode';

/**
 * Server -> client messages (PRD §9). State itself travels as Colyseus Schema patches; these are
 * discrete events. Texts are never sent: only i18n keys + params, localised on the client.
 */

/** One resolved swing (M3). `dmg` is 0 for a miss. */
export interface CombatEventMessage {
  /** Attacking entity. */
  src: number;
  /** Attacked entity. */
  dst: number;
  /** Skill content id (M4); absent for an auto-attack. */
  skill?: string;
  dmg: number;
  crit: boolean;
  miss: boolean;
  /** This hit killed `dst` (the death itself shows in the state: `dead`). */
  killed: boolean;
  /**
   * M7 (protocol v9): `dmg` is HP restored, not damage (a skill heal or a heal-over-time tick;
   * `miss`/`crit`/`killed` false). Absent for damage.
   */
  heal?: boolean;
  /** M7: a damage-over-time or heal-over-time tick (`skill` = the skill that applied it). */
  periodic?: boolean;
  /** M4.18: the ground did it (`src` 0, no `skill`); id of the hazard (hazards.ts). */
  hazard?: string;
  /** R2.1: what the shield of `dst` took on top of `dmg` (`dmg` is 0 when it took everything). Absent = nothing. */
  absorbed?: number;
  /** R2.1: hit by a mark on the ground (`ground_mark`), not by a blow aimed at `dst`. */
  mark?: true;
}

/**
 * Every swing of the last tick that this client can see (its AOI contains `src` or `dst`), sent at
 * most once per tick and only when non-empty (M3).
 */
export interface CombatEventsMessage {
  /** Sim tick of the swings. */
  tick: number;
  events: CombatEventMessage[];
}

/** Exact HP/MP of the own character (others only see `hpPct`). Sent on spawn and on every change. */
export interface VitalsMessage {
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
}

/** Why the own character's auto-attack ended (M3). */
export const AUTO_ATTACK_STOP_REASONS = [
  /** The player walked (`move_to`) or stopped (`stop`). */
  'command',
  /** The target died. */
  'target_died',
  /** The target vanished, left the zone, got too far or cannot be reached. */
  'target_lost',
  /** The attacker died. */
  'attacker_died',
  /** Mobs only: dragged too far from home. */
  'leash',
] as const;
export type AutoAttackStopReason = (typeof AUTO_ATTACK_STOP_REASONS)[number];

/** The own character started (`target` = entity) or stopped (`target` = null) auto-attacking. */
export interface AutoAttackMessage {
  target: number | null;
  /** Present when it stopped. */
  reason?: AutoAttackStopReason;
}

/**
 * Why the server refused `target`, `attack` or `respawn` (M3):
 * - `invalid`: malformed or no controllable character
 * - `not_found`: no such entity in the zone (or not targetable)
 * - `out_of_range`: farther than `balance.combat.max_target_distance_m`
 * - `not_attackable`: not an enemy (players, oneself), or not yet (`NOT_RISEN_I18N_KEY`)
 * - `target_dead`: the target is already dead
 * - `dead`: the own character is dead (only `respawn` works)
 * - `not_dead`: `respawn` while alive
 */
export const COMBAT_REJECT_REASONS = {
  invalid: { i18nKey: 'error.invalid_message' },
  not_found: { i18nKey: 'error.target_not_found' },
  /** M4.9: also a seated attacker whose target is out of reach (`SIT_STAND_FIRST_I18N_KEY`). */
  out_of_range: { i18nKey: 'error.target_out_of_range' },
  not_attackable: { i18nKey: 'error.target_not_attackable' },
  target_dead: { i18nKey: 'error.target_dead' },
  dead: { i18nKey: 'error.you_are_dead' },
  not_dead: { i18nKey: 'error.not_dead' },
} as const satisfies Record<string, { i18nKey: string }>;
export type CombatRejectReason = keyof typeof COMBAT_REJECT_REASONS;

/**
 * The creature of the own private fight is still getting up (`encounter_state.preludeMs`) and can be attacked in a moment: with
 * `combat_rejected not_attackable` and `skill_rejected invalid_target`.
 */
export const NOT_RISEN_I18N_KEY = 'error.target_not_risen';

/** HN, PV1: a heal, a shield or a buff for somebody whose own fight counts the draughts: `skill_rejected invalid_target`. */
export const FIGHTS_ALONE_I18N_KEY = 'error.target_fights_alone';

/** A `target`, `attack` or `respawn` of this client was refused. Sent to the owner only. */
export interface CombatRejectedMessage {
  action: 'target' | 'attack' | 'respawn';
  reason: CombatRejectReason;
  i18nKey: string;
}

/** The own character died (M3). The client shows the death overlay with the respawn button. */
export interface DiedMessage {
  /** Entity that dealt the killing blow, null if unknown. */
  killerId: number | null;
  /** i18n key of the killer's name when it was a mob (content `name_key`). */
  killerNameKey?: string;
  /** Character name when the killer was a player (PvP comes later). */
  killerName?: string;
  /** M4.18: the ground killed it (`killerId` null): `hazard.<id>.death` instead of a name. */
  hazard?: string;
}

/**
 * XP/SP the own character just received from one kill, after the level modifier (M4). One message
 * per kill with xp > 0 or sp > 0; for the floating "+N XP" text. Owner only.
 */
export interface XpGainMessage {
  xp: number;
  sp: number;
  /** Entity of the killed mob (it may already be gone). */
  source: number | null;
}

/**
 * The own character reached a new level (M4; one message even when several levels were gained at
 * once). Others see the new level in `PlayerState.level`. Owner only.
 */
export interface LevelUpMessage {
  level: number;
}

/**
 * Level and experience of the own character (M4). `xp` is the progress inside the current level
 * (0 <= xp < xpToNext); at the level cap `xpToNext` is 0 and `xp` 0. Sent after spawn, takeover and
 * reconnect, and after every step where one of the numbers changed. Owner only.
 */
export interface ProgressMessage {
  level: number;
  xp: number;
  xpToNext: number;
  sp: number;
}

/** Base attributes of the own character (neutral names, M4; labels in i18n `ui.stats.attr.*`). */
export interface AttributesView {
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  will: number;
}

/**
 * Character sheet of the own character for the stats panel (M4): attributes and derived stats
 * (`derivePlayerStats` in @ronnage/shared). Sent after spawn, takeover and reconnect, and after
 * every step where it changed (level-up). Owner only.
 */
export interface StatsMessage {
  level: number;
  attributes: AttributesView;
  maxHp: number;
  maxMp: number;
  patk: number;
  pdef: number;
  matk: number;
  mdef: number;
  /** Attacks per second. */
  atkSpeed: number;
  /** 0..1. */
  critChance: number;
  /** Metres. */
  attackRange: number;
}

// M5: `InventoryDeltaMessage` (formerly an unused placeholder here) lives in ./inventory.ts.

export type I18nParams = Record<string, string | number>;

/**
 * A system line for the Systém chat tab (M4.7: GM announcements, mute notices, welcome; keys in
 * `SYSTEM_MESSAGE_KEYS`). Params are plain values; the client formats them with the i18n catalog
 * and renders only through `textContent` (an announce `text` param is user text).
 */
export interface SystemMessage {
  i18nKey: string;
  params?: I18nParams;
}

export interface ErrorMessage {
  code: number;
  i18nKey: string;
}

/** Static description of the zone the client joined (for placing the scene and the camera). */
export interface ZoneInfo {
  /** Content id, e.g. `zone.greenhollow`. */
  id: string;
  /** i18n key of the zone name (content `name_key`). */
  nameKey: string;
  /** Extent in metres; world coordinates run from (0, 0) to (width, depth). */
  width: number;
  depth: number;
  /** Zone spawn point (centre of the starting area). */
  spawnX: number;
  spawnZ: number;
}

/** Sent once right after a successful join. */
export interface WelcomeMessage {
  protocolVersion: number;
  serverVersion: string;
  tickRateHz: number;
  zone: ZoneInfo;
  /**
   * Base walking speed of player characters (m/s, `balance.movement.player_speed_mps`). The
   * client uses it to start walking at once after a click, before the server's `path` arrives.
   */
  playerSpeedMps: number;
  /**
   * M4.6 (protocol v7): `balance.movement.run_factor`. Running speed = `playerSpeedMps * runFactor`
   * (this exact expression, so the client's steering prediction uses the server's double).
   */
  runFactor: number;
}

/**
 * The server accepted a movement intent of THIS client's character and planned a path (sent to
 * the owner only; everybody else just sees `x`/`z`/`heading`/`moving` in the state).
 */
export interface PathMessage {
  /** `seq` of the `move_to` this answers (0 when the client sent none). */
  seq: number;
  /** Sim tick in which the path was planned; the entity starts walking in this tick's update. */
  tick: number;
  /** Walking speed along the path in m/s. */
  speed: number;
  /**
   * Waypoints flattened as `[x0, z0, x1, z1, ...]` in metres: the position when the path was
   * planned first, then the corners after smoothing, the (possibly snapped) target last. At most
   * `PROTOCOL_LIMITS.maxPathPoints` points.
   */
  points: number[];
  /**
   * M4.2 (ADR 0012), additive: `true` when the shortest path to the target is longer than
   * `balance.movement.max_path_length_m` (but within `max_detour_path_length_m`) and was cut to
   * its first `max_path_length_m` metres: the character walks towards the target along the real
   * route and stops at the last point; the player clicks again to go on. Absent otherwise.
   */
  partial?: boolean;
  /**
   * M4.5 (ADR 0016), additive: `true` when this is NOT a new plan but the running path re-timed
   * after the walk/run speed changed (run intent toggled, combat lockout started or ended). `seq`
   * is the seq of the running path, `points` start at the current position and follow the same
   * remaining waypoints, `speed` is the new speed. Absent for every freshly planned path.
   */
  retimed?: boolean;
  /**
   * M4.15 (ADR 0048), additive: this is only the first (or next) leg of a longer walk to `route`.
   * Absent = the last point is the destination. Also on `retimed` paths of a running route.
   */
  route?: PathRoute;
  /**
   * M4.15, additive: `true` when the server appended the next leg to the running walk. `seq` is
   * the seq of that walk (it may be older than the newest intent), `points` start at the current
   * position and go through the rest of the current leg into the next one. Without `route` it is
   * the last leg. The client goes on without a stop; it is no new answer to a click.
   */
  extended?: boolean;
  /**
   * P1 (ADR 0095), additive: `true` = the current of a gully carries the character along these points, no wish of its own. `seq` is the last one
   * the server heard. Any own step, attack or skill ends it; a held stick that points along does not.
   */
  ride?: boolean;
}

/**
 * M4.5 (ADR 0016): running state of the own character. Sent after spawn, takeover and reconnect
 * and whenever one of the two flags changed. Owner only.
 */
export interface RunStateMessage {
  /** The run intent the server holds (last `set_run` / `move_to.run`). */
  run: boolean;
  /**
   * Running is suppressed by the combat lockout (`balance.movement.run_combat_lockout_s` after
   * the character's last swing or hit, dealt or taken; `balance.regen.fight_over_s` once nothing
   * alive fights on). The character walks while true.
   */
  locked: boolean;
}

/**
 * Why the server refused a movement intent (the character keeps its previous movement):
 * - `invalid`: malformed payload or no controllable character
 * - `out_of_bounds`: target outside the zone
 * - `blocked`: target not walkable and no walkable cell within the snap radius
 * - `too_far`: target farther (straight line) than `balance.movement.max_target_distance_m`; M4.15:
 *   only without `balance.movement.route` or when the route is longer than its `max_length_m`
 * - `detour` (M4.2): the target is close enough, but every path to it is longer than
 *   `max_detour_path_length_m` (or would need more than `max_waypoints` corners); walk closer first
 * - `unreachable`: no path exists (the target lies in another walkable region of the map)
 * - `busy`: the player's own path search allowance (or the zone's per-tick search budget) is
 *   used up; try again in a moment
 * - `immobile`: the character cannot move right now (dead, M3)
 */
export const MOVE_REJECT_REASONS = {
  invalid: { i18nKey: 'error.invalid_message' },
  out_of_bounds: { i18nKey: 'error.move_out_of_bounds' },
  blocked: { i18nKey: 'error.move_blocked' },
  too_far: { i18nKey: 'error.move_too_far' },
  /** M4.2: a long detour (path length), unlike `too_far` (straight-line distance). */
  detour: { i18nKey: 'error.move_detour' },
  unreachable: { i18nKey: 'error.move_unreachable' },
  busy: { i18nKey: 'error.server_busy' },
  /**
   * M3: the character cannot move now (dead, M7: rooted). M4.9: also while seated, then with
   * `i18nKey` = `SIT_STAND_FIRST_I18N_KEY` (rest.ts) instead of this default.
   */
  immobile: { i18nKey: 'error.move_immobile' },
} as const satisfies Record<string, { i18nKey: string }>;
export type MoveRejectReason = keyof typeof MOVE_REJECT_REASONS;

/** A `move_to` (or `stop`) of this client was refused. Sent to the owner only. */
export interface MoveRejectedMessage {
  /** `seq` of the refused intent (0 when the client sent none). */
  seq: number;
  reason: MoveRejectReason;
  i18nKey: string;
}

/**
 * Tells the client which entity in `state.players` is its own character. Sent as soon as the
 * entity exists: after the spawn command ran (next tick after join), or immediately when the join
 * took over the entity of an older connection of the same character; sent again after a
 * successful reconnection. Idempotent for the client.
 */
export interface SelfMessage {
  entityId: number;
}

/**
 * M5 (protocol v9): `inventory`, `inventory_delta`, `inventory_rejected`, `loot_rejected` come from
 * ./inventory.ts (`InventoryServerMessages`; `inventory_delta` was an unused placeholder before M5).
 * M4.10 (protocol v10): `gm_who` comes from ./admin.ts (`AdminServerMessages`).
 * M6.2 (protocol v10, additive): `discoveries`, `discovery_found`, `travel_state`,
 * `travel_rejected` come from ./travel.ts (`TravelServerMessages`).
 * M4.12 (protocol v10, additive): `gm_player`, `gm_bug_reports`, `gm_bug_report` come from
 * ./admin-tools.ts (`AdminToolsServerMessages`).
 * M4.15 (protocol v10, additive): `super_state` (./super-mode.ts) and `route_ended` (./route.ts).
 * M4.16 (protocol v11, additive): `skill_approach` (./skills.ts), `server_perf` (./server-perf.ts).
 * M4.19 (protocol v11, additive): `gm_bots`, `gm_bots_reports` (./bots.ts); then `gm_map` (./staff-map.ts).
 * M6 (protocol v11): `npc_*` and `shop_*` come from ./npc.ts (`NpcServerMessages`).
 * R2.1 (protocol v11, additive): `ground_mark`, `ground_mark_end`, `shield_state` (./fights.ts).
 * R2.4 (protocol v11, additive): `encounter_state`, `encounter_rejected`, `encounter_fighters` (./encounters.ts).
 * R3 (protocol v11, additive): `branch_state`, `branch_rejected` (./branches.ts).
 * P1 (protocol v11, additive): `tide_carry`, `finds`, `find_found` (./tide.ts), `path.ride`.
 * V3 (protocol v11, additive): `buckles`, `buckle_rejected` (./buckles.ts).
 * D1 (protocol v11, additive): `party_state`, `party_invited`, `party_list`, `party_called`, `party_loot`, `party_rejected` (./party.ts).
 * D2 (protocol v11, additive): `companion_state`, `companion_body`, `companion_pebble`, `companion_brought`, `companion_rejected` (./companions.ts).
 */
export interface ServerMessages
  extends
    InventoryServerMessages,
    AdminServerMessages,
    TravelServerMessages,
    AdminToolsServerMessages,
    SuperModeServerMessages,
    RouteServerMessages,
    NpcServerMessages,
    QuestServerMessages,
    HazardServerMessages,
    ServerPerfServerMessages,
    BotsServerMessages,
    StaffMapServerMessages,
    ChestServerMessages,
    WalkerServerMessages,
    FightServerMessages,
    EventChainServerMessages,
    EncounterServerMessages,
    BranchServerMessages,
    TideServerMessages,
    LampServerMessages,
    BuckleServerMessages,
    GuestsServerMessages,
    AccountsServerMessages,
    PartyServerMessages,
    CompanionServerMessages {
  welcome: WelcomeMessage;
  self: SelfMessage;
  path: PathMessage;
  move_rejected: MoveRejectedMessage;
  /** M4.5 */
  run_state: RunStateMessage;
  combat_events: CombatEventsMessage;
  vitals: VitalsMessage;
  auto_attack: AutoAttackMessage;
  combat_rejected: CombatRejectedMessage;
  died: DiedMessage;
  xp_gain: XpGainMessage;
  level_up: LevelUpMessage;
  progress: ProgressMessage;
  stats: StatsMessage;
  system_msg: SystemMessage;
  error: ErrorMessage;
  // --- M4.7 chat and moderation (chat.ts) ---
  chat_message: ChatMessage;
  chat_rejected: ChatRejectedMessage;
  chat_status: ChatStatusMessage;
  gm_result: GmResultMessage;
  block_list: BlockListMessage;
  social_result: SocialResultMessage;
  /** M4.6 (ADR 0022): steering reconciliation, see ./steer.ts. */
  steer_ack: SteerAckMessage;
  /** M4.8 (ADR 0025): seated state of the own character, see ./rest.ts. */
  sit_state: SitStateMessage;
  /** M4.8: a `sit {sit: true}` was refused. */
  sit_rejected: SitRejectedMessage;
  // --- M7 skills, casting, effects, hotbar (skills.ts) ---
  skills: SkillsMessage;
  cooldowns: CooldownsMessage;
  skill_rejected: SkillRejectedMessage;
  cast: CastMessage;
  cast_end: CastEndMessage;
  effects: EffectsMessage;
  /** M4.16 (additive). */
  skill_approach: SkillApproachMessage;
  hotbar: HotbarMessage;
  hotbar_rejected: HotbarRejectedMessage;
  // --- P1.2 announced maintenance (maintenance.ts); keep at the END (parallel milestones append) ---
  /** P1.2 (ADR 0026): maintenance countdown, cancel and close notices to every client. */
  server_notice: ServerNoticeMessage;
  // --- M5.1 events lite (events.ts, ADR 0033); appended after P1.2 ---
  /** M5.1: invasion / XP boost state to every client of the zone (on change and after `self`). */
  event_state: EventStateMessage;
  /** M5.1: own contribution share of the running invasion (owner only, throttled). */
  event_progress: EventProgressMessage;
  /** M5.1: reward of a successful invasion (owner only, once per run). */
  event_reward: EventRewardMessage;
}

export type ServerMessageType = keyof ServerMessages;
export type ServerMessage<K extends ServerMessageType = ServerMessageType> = ServerMessages[K];
