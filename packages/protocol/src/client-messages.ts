/** Client -> server messages (PRD §9). Every message has a Zod schema; the server validates all input. */
import { z } from 'zod';

/** Hard limits of the wire format. Gameplay limits (ranges, cooldowns) live in content/balance.yaml. */
export const PROTOCOL_LIMITS = {
  /** Absolute bound of a world coordinate on either axis (metres). */
  maxCoord: 100_000,
  /** Upper bound of a single stack quantity in a shop transaction. */
  maxQty: 9_999,
  /** Max length of a content id reference such as `skill.heavy_blow`. */
  maxContentRefLength: 64,
  /** Max chat message length after trimming. */
  maxChatLength: 200,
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
/** Reference to a content template (`<prefix>.<snake_case>`); existence is checked by the sim. */
const ContentRef = z
  .string()
  .max(PROTOCOL_LIMITS.maxContentRefLength)
  .regex(/^[a-z0-9]+\.[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be a content id like "skill.some_name"');
const ItemInstanceId = z.uuid();
const Coord = z.number().min(-PROTOCOL_LIMITS.maxCoord).max(PROTOCOL_LIMITS.maxCoord);
const Qty = z.number().int().positive().max(PROTOCOL_LIMITS.maxQty);
/**
 * Client-chosen request number of a movement intent (wraps at 2^32). The server echoes it in
 * `path` / `move_rejected`, so the client can ignore answers to clicks it has superseded.
 */
const MoveSeq = z.number().int().nonnegative().max(0xffff_ffff);

export const CHAT_CHANNELS = ['local', 'global'] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];

/** Control characters (incl. newlines) are rejected; chat is single-line plain text. */
const ChatText = z
  .string()
  .trim()
  .min(1)
  .max(PROTOCOL_LIMITS.maxChatLength)
  .regex(/^\P{Cc}*$/u, 'must not contain control characters');

/** Upper bound of an access token (compact JWS) accepted in join options. */
export const MAX_ACCESS_TOKEN_LENGTH = 4096;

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
 */
export const JoinOptionsSchema = z.object({
  protocolVersion: z.number().int().nonnegative(),
  accessToken: z.string().min(1).max(MAX_ACCESS_TOKEN_LENGTH),
  characterId: z.uuid(),
  resume: z.boolean().optional(),
});
export type JoinOptions = z.output<typeof JoinOptionsSchema>;

export const CLIENT_MESSAGE_SCHEMAS = {
  /** Walk to a point on the ground (click-to-move). The server plans the path (A*). */
  move_to: z.strictObject({ x: Coord, z: Coord, seq: MoveSeq.optional() }),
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
  use_skill: z.strictObject({ skillId: ContentRef, targetId: EntityId.optional() }),
  pickup: z.strictObject({ dropId: EntityId }),
  equip: z.strictObject({ itemId: ItemInstanceId }),
  unequip: z.strictObject({ itemId: ItemInstanceId }),
  shop_buy: z.strictObject({ npcId: EntityId, templateId: ContentRef, qty: Qty }),
  shop_sell: z.strictObject({ npcId: EntityId, itemId: ItemInstanceId, qty: Qty }),
  chat: z.strictObject({ channel: z.enum(CHAT_CHANNELS), text: ChatText }),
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
  target: 10,
  attack: 5,
  respawn: 1,
  use_skill: 5,
  pickup: 5,
  equip: 5,
  unequip: 5,
  shop_buy: 5,
  shop_sell: 5,
  chat: 2,
} as const satisfies Record<ClientMessageType, number>;
