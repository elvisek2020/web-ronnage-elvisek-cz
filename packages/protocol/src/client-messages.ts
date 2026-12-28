/** Client -> server messages (PRD §9). Every message has a Zod schema; the server validates all input. */
import { z } from 'zod';
import {
  AUTO_LOOT_CLIENT_MESSAGE_RATE_LIMITS,
  AUTO_LOOT_CLIENT_MESSAGE_SCHEMAS,
} from './auto-loot';
import { BRANCH_CLIENT_MESSAGE_RATE_LIMITS, BRANCH_CLIENT_MESSAGE_SCHEMAS } from './branches';
import { BUCKLE_CLIENT_MESSAGE_RATE_LIMITS, BUCKLE_CLIENT_MESSAGE_SCHEMAS } from './buckles';
import { BlockSchema, CHAT_LIMITS, ChatSchema, GmCommandSchema, ReportPlayerSchema } from './chat';
import { CHEST_CLIENT_MESSAGE_RATE_LIMITS, CHEST_CLIENT_MESSAGE_SCHEMAS } from './chest';
import {
  COMPANION_CLIENT_MESSAGE_RATE_LIMITS,
  COMPANION_CLIENT_MESSAGE_SCHEMAS,
} from './companions';
import {
  ENCOUNTER_CLIENT_MESSAGE_RATE_LIMITS,
  ENCOUNTER_CLIENT_MESSAGE_SCHEMAS,
} from './encounters';
import {
  INVENTORY_CLIENT_MESSAGE_RATE_LIMITS,
  INVENTORY_CLIENT_MESSAGE_SCHEMAS,
} from './inventory';
import { LOOK_CLIENT_MESSAGE_RATE_LIMITS, LOOK_CLIENT_MESSAGE_SCHEMAS } from './look';
import { NPC_CLIENT_MESSAGE_RATE_LIMITS, NPC_CLIENT_MESSAGE_SCHEMAS } from './npc';
import { PARTY_CLIENT_MESSAGE_RATE_LIMITS, PARTY_CLIENT_MESSAGE_SCHEMAS } from './party';
import { PORTAL_CLIENT_MESSAGE_RATE_LIMITS, PORTAL_CLIENT_MESSAGE_SCHEMAS } from './portals';
import { QUEST_CLIENT_MESSAGE_RATE_LIMITS, QUEST_CLIENT_MESSAGE_SCHEMAS } from './quests';
import { SIT_RATE_LIMIT, SitMessageSchema } from './rest';
import {
  HOTBAR_SET_RATE_LIMIT,
  HotbarSetSchema,
  SKILL_USE_RATE_LIMIT,
  SkillUseSchema,
} from './skills';
import { STEER_RATE_LIMIT, SteerMessageSchema } from './steer';
import { TRAVEL_CLIENT_MESSAGE_RATE_LIMITS, TRAVEL_CLIENT_MESSAGE_SCHEMAS } from './travel';

/** Hard limits of the wire format. Gameplay limits (ranges, cooldowns) live in content/balance.yaml. */
export const PROTOCOL_LIMITS = {
  /** Absolute bound of a world coordinate on either axis (metres). */
  maxCoord: 100_000,
  /** Upper bound of a single stack quantity (`balance.inventory.max_stack` must fit). */
  maxQty: 9_999,
  /** Max length of a content id reference such as `skill.heavy_blow`. */
  maxContentRefLength: 64,
  /** Max chat message length after trimming, in code points (M4.7: `CHAT_LIMITS`). */
  maxChatLength: CHAT_LIMITS.maxTextCodePoints,
  /** Most waypoints in one S->C `path` message (sim `balance.movement.max_waypoints` must fit). */
  maxPathPoints: 64,
  /** M4.3: most `slot -> option` pairs of a character appearance (content-build checks the catalog fits). */
  maxAppearanceSlots: 12,
  /** M4.3: longest appearance slot or option id. */
  maxAppearanceIdLength: 32,
  /** M4.3: longest encoded appearance string (`encodeAppearance`, `PlayerState.appearance`). */
  maxAppearanceLength: 400,
} as const;

const EntityId = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Coord = z.number().min(-PROTOCOL_LIMITS.maxCoord).max(PROTOCOL_LIMITS.maxCoord);
/**
 * Client-chosen request number of a movement intent (wraps at 2^32). The server echoes it in
 * `path` / `move_rejected`, so the client can ignore answers to clicks it has superseded.
 */
const MoveSeq = z.number().int().nonnegative().max(0xffff_ffff);

/** Upper bound of an access token (compact JWS) accepted in join options. */
export const MAX_ACCESS_TOKEN_LENGTH = 4096;

/** 16 lower-case hex digits (`JoinOptions.contentHash`, `/content-hash.txt`). */
export const CONTENT_HASH_PATTERN = /^[0-9a-f]{16}$/;

/**
 * Options passed to `client.joinOrCreate(ZONE_ROOM_NAME, options)`. Unknown keys are stripped.
 * `accessToken` is the short-lived JWT from `POST /api/auth/login|refresh`; `characterId` must
 * belong to the token's account (checked by the server in `onAuth`).
 *
 * `resume: true` marks an AUTOMATIC rejoin (the client's retry after a lost connection, not a
 * user action). The server never lets a resume take over a character that another connection
 * currently plays: it is rejected with `kicked_duplicate_login` (4006) instead, so a stale tab or
 * a laptop waking from sleep cannot steal the character back (ADR 0006 §4). Absent/false = an
 * explicit join (user clicked "Vstoupit"), which takes over as before.
 *
 * `contentHash` (v11, M6.md §8.1): the first 16 hex digits of the SHA-256 of the bytes of
 * `content.bundle.json` the client was built from (Vite define `__CONTENT_HASH__`). Map, collision
 * grid, items and NPC guide are baked into the client, so a production server refuses a different
 * hash as `outdated_client` (4001). The web client always sends it, tools and bots may omit it.
 */
export const JoinOptionsSchema = z.object({
  protocolVersion: z.number().int().nonnegative(),
  accessToken: z.string().min(1).max(MAX_ACCESS_TOKEN_LENGTH),
  characterId: z.uuid(),
  resume: z.boolean().optional(),
  contentHash: z.string().regex(CONTENT_HASH_PATTERN).optional(),
});
export type JoinOptions = z.output<typeof JoinOptionsSchema>;

export const CLIENT_MESSAGE_SCHEMAS = {
  /**
   * Walk to a point on the ground (click-to-move). The server plans the path (A*).
   * M4.5 (ADR 0016): `run` present = set the character's run intent first (same as `set_run`),
   * then plan; absent = keep the current intent (bots, older code paths).
   */
  move_to: z.strictObject({
    x: Coord,
    z: Coord,
    seq: MoveSeq.optional(),
    run: z.boolean().optional(),
  }),
  /**
   * M4.5 (ADR 0016): the player's run intent (Shift held, "always run" toggle). The server runs
   * at `player_speed_mps x balance.movement.run_factor` unless the combat lockout is active; a
   * change while walking re-times the running path (new `path` with the same `seq`, no new A*).
   * Answered by `run_state` when the effective state changed. Idempotent.
   */
  set_run: z.strictObject({ run: z.boolean() }),
  /** Stop walking where the character stands now. */
  stop: z.strictObject({ seq: MoveSeq.optional() }),
  /** Select an entity (mob or player) as the current target; `null` clears the selection (M3). */
  target: z.strictObject({ entityId: EntityId.nullable() }),
  /**
   * Start auto-attacking a mob (M3): the server walks the character into range and swings every
   * 1 / atk_speed s until the target dies, the client sends `move_to` / `stop`, or the fight is
   * lost. `seq` is taken from the movement intent counter: approach paths echo it in `path`.
   */
  attack: z.strictObject({ entityId: EntityId, seq: MoveSeq.optional() }),
  /** Dead character: return to the zone's town spawn point with full HP/MP (M3). */
  respawn: z.strictObject({}),
  /**
   * M4.7 (protocol v7, ADR 0023): `{channel: 'say'|'zone', text}` or
   * `{channel: 'whisper', to, text}` (`ChatSchema` in chat.ts). Answered by `chat_message` (echo)
   * or `chat_rejected`.
   */
  chat: ChatSchema,
  // --- M4.7 chat and moderation (chat.ts; appended at the end to keep merges clean) ---
  /** GM command (`/gm …`); role re-checked in the DB, audited; answered by `gm_result`. */
  gm_command: GmCommandSchema,
  /** Block a character's account (`/block Jméno`); answered by `social_result` + `block_list`. */
  block: BlockSchema,
  /** Remove a name from the block list; answered by `social_result` + `block_list`. */
  unblock: BlockSchema,
  /** Report a character (context menu); answered by `social_result`. */
  report_player: ReportPlayerSchema,
  /** M4.6 (ADR 0022): keyboard steering, see ./steer.ts. Keep new entries of other milestones above. */
  steer: SteerMessageSchema,
  // --- M5 loot, inventory and equipment (inventory.ts; one spread to keep merges clean) ---
  ...INVENTORY_CLIENT_MESSAGE_SCHEMAS,
  /** M4.8 (ADR 0025): sit down to rest / stand up, see ./rest.ts. Answered by `sit_state` or `sit_rejected`. */
  sit: SitMessageSchema,
  /** M7 (ADR 0031): use a skill, see ./skills.ts. Answered by `skill_rejected`, `cast` or the effects. */
  skill_use: SkillUseSchema,
  /** M7 (ADR 0032): set or clear one hotbar slot, see ./skills.ts. Answered by `hotbar` or `hotbar_rejected`. */
  hotbar_set: HotbarSetSchema,
  // --- M4.10 automatic loot pickup (auto-loot.ts; one spread, keep at the END) ---
  ...AUTO_LOOT_CLIENT_MESSAGE_SCHEMAS,
  // --- M6.2 waystone travel (travel.ts, ADR 0040); one spread at the END to keep merges clean ---
  ...TRAVEL_CLIENT_MESSAGE_SCHEMAS,
  // --- M6 NPC dialogue and shops (npc.ts, protocol v11); one spread at the END ---
  ...NPC_CLIENT_MESSAGE_SCHEMAS,
  // --- M6.1 quests (quests.ts, ADR 0051; additive in v11); one spread at the END ---
  ...QUEST_CLIENT_MESSAGE_SCHEMAS,
  // --- M6.5 chests and clothes (chest.ts, look.ts; additive in v11) ---
  ...CHEST_CLIENT_MESSAGE_SCHEMAS,
  ...LOOK_CLIENT_MESSAGE_SCHEMAS,
  // --- R2.4 portals and private fights (portals.ts, encounters.ts; additive in v11) ---
  ...PORTAL_CLIENT_MESSAGE_SCHEMAS,
  ...ENCOUNTER_CLIENT_MESSAGE_SCHEMAS,
  // --- R3 the answer and its buttons (branches.ts; additive in v11) ---
  ...BRANCH_CLIENT_MESSAGE_SCHEMAS,
  // --- V3 the seven buckles (buckles.ts; additive in v11) ---
  ...BUCKLE_CLIENT_MESSAGE_SCHEMAS,
  // --- D1 the bond of three (party.ts; additive in v11) ---
  ...PARTY_CLIENT_MESSAGE_SCHEMAS,
  // --- D2 somebody who goes along (companions.ts; additive in v11) ---
  ...COMPANION_CLIENT_MESSAGE_SCHEMAS,
} as const;

export type ClientMessageType = keyof typeof CLIENT_MESSAGE_SCHEMAS;
export type ClientMessage<K extends ClientMessageType = ClientMessageType> = z.output<
  (typeof CLIENT_MESSAGE_SCHEMAS)[K]
>;
export const CLIENT_MESSAGE_TYPES = Object.keys(CLIENT_MESSAGE_SCHEMAS) as ClientMessageType[];

/**
 * Per-message rate limits (messages per second per client, PRD §9), enforced by the server's
 * ZoneRoom with one token bucket per type: excess messages are dropped and answered with
 * `rate_limited` (at most once per second per type). The room-wide `maxMessagesPerSecond`
 * (disconnect) is a coarser backstop set above twice the sum of these limits.
 */
export const CLIENT_MESSAGE_RATE_LIMITS = {
  move_to: 10,
  stop: 5,
  /** M4.5: Shift press/release + toggle; the client coalesces to the latest value. */
  set_run: 4,
  target: 10,
  attack: 5,
  respawn: 1,
  /**
   * M4.7: transport backstop only (bucket capacity 4 >= the gameplay burst of 3). The gameplay
   * limit (1/s, burst 3, stricter for new characters) is enforced by the chat service and answered
   * with `chat_rejected {reason: 'rate_limited', retryInS}`.
   */
  chat: 4,
  gm_command: 2,
  block: 2,
  unblock: 2,
  /** The per-account report limit (`moderation.reports.max_per_hour`) is the real bound. */
  report_player: 1,
  /** M4.6: steering changes (client coalesces to <= 15/s) plus 200 ms heartbeats. */
  steer: STEER_RATE_LIMIT,
  /** M5 (inventory.ts). */
  ...INVENTORY_CLIENT_MESSAGE_RATE_LIMITS,
  /** M4.8: sit key / HUD button presses. */
  sit: SIT_RATE_LIMIT,
  /** M7: skill key presses (the global cooldown is the gameplay bound). */
  skill_use: SKILL_USE_RATE_LIMIT,
  /** M7: hotbar drag and drop / clearing. */
  hotbar_set: HOTBAR_SET_RATE_LIMIT,
  /** M4.10 (auto-loot.ts). */
  ...AUTO_LOOT_CLIENT_MESSAGE_RATE_LIMITS,
  /** M6.2 (travel.ts). */
  ...TRAVEL_CLIENT_MESSAGE_RATE_LIMITS,
  /** M6 (npc.ts). */
  ...NPC_CLIENT_MESSAGE_RATE_LIMITS,
  /** M6.1 (quests.ts). */
  ...QUEST_CLIENT_MESSAGE_RATE_LIMITS,
  /** M6.5 (chest.ts, look.ts). */
  ...CHEST_CLIENT_MESSAGE_RATE_LIMITS,
  ...LOOK_CLIENT_MESSAGE_RATE_LIMITS,
  /** R2.4 (portals.ts, encounters.ts). */
  ...PORTAL_CLIENT_MESSAGE_RATE_LIMITS,
  ...ENCOUNTER_CLIENT_MESSAGE_RATE_LIMITS,
  /** R3 (branches.ts). */
  ...BRANCH_CLIENT_MESSAGE_RATE_LIMITS,
  /** V3 (buckles.ts). */
  ...BUCKLE_CLIENT_MESSAGE_RATE_LIMITS,
  /** D1 (party.ts). */
  ...PARTY_CLIENT_MESSAGE_RATE_LIMITS,
  /** D2 (companions.ts). */
  ...COMPANION_CLIENT_MESSAGE_RATE_LIMITS,
} as const satisfies Record<ClientMessageType, number>;
