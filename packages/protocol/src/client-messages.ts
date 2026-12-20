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

export const CHAT_CHANNELS = ['local', 'global'] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];

/** Control characters (incl. newlines) are rejected; chat is single-line plain text. */
const ChatText = z
  .string()
  .trim()
  .min(1)
  .max(PROTOCOL_LIMITS.maxChatLength)
  .regex(/^\P{Cc}*$/u, 'must not contain control characters');

/** Options passed to `client.joinOrCreate(ZONE_ROOM_NAME, options)`. Unknown keys are stripped. */
export const JoinOptionsSchema = z.object({
  protocolVersion: z.number().int().nonnegative(),
});
export type JoinOptions = z.output<typeof JoinOptionsSchema>;

export const CLIENT_MESSAGE_SCHEMAS = {
  move_to: z.strictObject({ x: Coord, z: Coord }),
  target: z.strictObject({ entityId: EntityId }),
  attack: z.strictObject({ entityId: EntityId }),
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
  target: 10,
  attack: 5,
  use_skill: 5,
  pickup: 5,
  equip: 5,
  unequip: 5,
  shop_buy: 5,
  shop_sell: 5,
  chat: 2,
} as const satisfies Record<ClientMessageType, number>;
