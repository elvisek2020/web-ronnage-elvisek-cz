/**
 * M4.7 chat and moderation wire contract (docs/milestones/M4.7.md §3, ADR 0023, ADR 0024).
 * FINAL CONTRACT (designer): C->S schemas used by `client-messages.ts`, S->C message shapes used by
 * `server-messages.ts`, rejection reasons with their i18n keys. Kept in its own file so the M4.6
 * protocol additions (WASD steering) merge without conflicts.
 *
 * Texts travel as plain strings and are only ever rendered through `textContent` on the client.
 * Server-side rules with numbers (rate limits, say radius, filter lists) live in
 * content/moderation.yaml (bundle part `moderation`), not here: these are wire bounds only.
 */
import { z } from 'zod';
import {
  ADMIN_GM_COMMAND_NAMES,
  ADMIN_GM_COMMAND_SCHEMAS,
  ADMIN_GM_REJECT_REASONS,
  ADMIN_GM_SUCCESS_KEYS,
} from './admin';
import {
  ADMIN_TOOLS_GM_COMMAND_NAMES,
  ADMIN_TOOLS_GM_REJECT_REASONS,
  ADMIN_TOOLS_GM_SUCCESS_KEYS,
  adminToolsGmCommandSchemas,
  GmAccountRefSchema,
} from './admin-tools';
import {
  BOTS_GM_COMMAND_NAMES,
  BOTS_GM_COMMAND_SCHEMAS,
  BOTS_GM_REJECT_REASONS,
  BOTS_GM_SUCCESS_KEYS,
} from './bots';
import {
  EVENT_GM_COMMAND_NAMES,
  EVENT_GM_COMMAND_SCHEMAS,
  EVENT_GM_REJECT_REASONS,
  EVENT_GM_SUCCESS_KEYS,
} from './events';
import {
  ANSWER_GM_COMMAND_NAMES,
  ANSWER_GM_COMMAND_SCHEMAS,
  ANSWER_GM_REJECT_REASONS,
  ANSWER_GM_SUCCESS_KEYS,
} from './branches';
import {
  SUPER_MODE_GM_COMMAND_NAMES,
  SUPER_MODE_GM_COMMAND_SCHEMAS,
  SUPER_MODE_GM_REJECT_REASONS,
  SUPER_MODE_GM_SUCCESS_KEYS,
} from './super-mode';
import {
  STAFF_MAP_GM_COMMAND_NAMES,
  STAFF_MAP_GM_COMMAND_SCHEMAS,
  STAFF_MAP_GM_REJECT_REASONS,
  STAFF_MAP_GM_SUCCESS_KEYS,
} from './staff-map';
import {
  GUESTS_GM_COMMAND_NAMES,
  GUESTS_GM_COMMAND_SCHEMAS,
  GUESTS_GM_SUCCESS_KEYS,
} from './gm-guests';
import {
  ACCOUNTS_GM_COMMAND_NAMES,
  ACCOUNTS_GM_COMMAND_SCHEMAS,
  ACCOUNTS_GM_REJECT_REASONS,
  ACCOUNTS_GM_SUCCESS_KEYS,
} from './accounts';
import {
  GM_TRAVEL_COMMAND_NAMES,
  GM_TRAVEL_COMMAND_SCHEMAS,
  GM_TRAVEL_REJECT_REASONS,
  GM_TRAVEL_SUCCESS_KEYS,
} from './gm-travel';

/** Unicode code points of a string (local copy: importing http.ts here would be an import cycle). */
const codePoints = (text: string): number => [...text].length;

/** Wire bounds of the chat messages (gameplay limits: content/moderation.yaml `chat`). */
export const CHAT_LIMITS = {
  /** Longest chat / announce text in Unicode code points, after trimming (= maxChatLength). */
  maxTextCodePoints: 200,
  /**
   * Longest character name accepted as a whisper / block / report / GM target. Real names are
   * shorter (`balance.character.name.max_length`); the server resolves the name, unknown = not found.
   */
  maxNameLength: 32,
  /** Longest optional report note in code points. */
  maxReportNoteCodePoints: 200,
  /** Longest optional GM reason (kick, mute) in code points. */
  maxGmReasonCodePoints: 120,
  /** Longest mute a GM can give in one command (7 days). */
  maxMuteMinutes: 7 * 24 * 60,
  /**
   * Combining marks kept after one base character (NFKC first, so ordinary accented letters are
   * single code points); longer runs ("Zalgo" text overflowing the line) are cut to this many.
   */
  maxCombiningMarks: 3,
} as const;

/**
 * Channels a player can write to. Czech UI names: `say` = Okolí (players around the sender,
 * `moderation.chat.say_radius_m`), `zone` = Zóna (everybody in the zone), `whisper` = Šepot (one
 * character by name).
 */
export const CHAT_SEND_CHANNELS = ['say', 'zone', 'whisper'] as const;
export type ChatSendChannel = (typeof CHAT_SEND_CHANNELS)[number];

/**
 * Channels of a delivered `chat_message`. System messages travel as `system_msg` (i18n key +
 * params), not as `chat_message`; the client shows them in the Systém tab.
 */
export const CHAT_MESSAGE_CHANNELS = CHAT_SEND_CHANNELS;
export type ChatMessageChannel = ChatSendChannel;

/** Bidirectional formatting controls (spoofing of the text direction) are never accepted. */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/u;

/**
 * Invisible format characters (`\p{Cf}`: zero-width space/joiners, soft hyphen, word joiner, BOM,
 * tag characters, …) except the bidi controls (refused above, never silently dropped). A zero-width
 * joiner survives only inside an emoji ZWJ sequence (see `stripInvisible`).
 */
const INVISIBLE_FORMAT = /(?![\u202A-\u202E\u2066-\u2069])\p{Cf}/gu;
const ZWJ = '\u200D';
/**
 * What may precede the joiner of an emoji ZWJ sequence (pictograph, skin tone, VS16). An
 * alternation, not a character class: V8 (Node 26) misses astral code points with an unanchored
 * `[\p{…}]$`.
 */
const ZWJ_LEFT = /(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\uFE0F)$/u;
const ZWJ_RIGHT = /^\p{Extended_Pictographic}/u;
/** A run of combining marks longer than `CHAT_LIMITS.maxCombiningMarks` (stacked "Zalgo" text). */
const MARK_RUN = new RegExp(`(\\p{M}{${CHAT_LIMITS.maxCombiningMarks}})\\p{M}+`, 'gu');

/**
 * Drops invisible format characters: they hide words from the server filter ("ku\u200Brva") and
 * are invisible to the readers anyway. A zero-width joiner between two emoji is kept.
 */
function stripInvisible(text: string): string {
  return text.replace(INVISIBLE_FORMAT, (ch, offset: number, whole: string) =>
    ch === ZWJ &&
    ZWJ_LEFT.test(whole.slice(0, offset)) &&
    ZWJ_RIGHT.test(whole.slice(offset + ch.length))
      ? ch
      : '',
  );
}

/**
 * The wire normalisation of every player text (chat, announce, report note, GM reason; M4.7 §6.2):
 * NFKC (fullwidth and other compatibility forms fold to their plain letters, so "ｋｕｒｖａ" and
 * "example．com" are seen as typed), invisible format characters dropped (`stripInvisible`),
 * runs of combining marks cut to `CHAT_LIMITS.maxCombiningMarks`, trimmed. What is checked by the
 * server filter is exactly what the readers get.
 */
export function normalizePlainText(text: string): string {
  return stripInvisible(text.normalize('NFKC')).replace(MARK_RUN, '$1').trim();
}

/**
 * Single-line plain text: normalised (`normalizePlainText`), 1..`max` code points, no control
 * characters (incl. newlines) and no bidi controls. Emoji (incl. ZWJ sequences) are allowed.
 */
export function plainText(maxCodePoints: number) {
  return z
    .string()
    .max(maxCodePoints * 4)
    .transform(normalizePlainText)
    .pipe(
      z
        .string()
        .min(1)
        .refine((text) => codePoints(text) <= maxCodePoints, {
          error: `must be at most ${maxCodePoints} characters`,
        })
        .refine((text) => !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text), {
          error: 'must not contain control characters or line breaks',
        })
        .refine((text) => !BIDI_CONTROLS.test(text), {
          error: 'must not contain bidi control characters',
        }),
    );
}

/** Chat and announce text (`CHAT_LIMITS.maxTextCodePoints`). */
export const ChatTextSchema = plainText(CHAT_LIMITS.maxTextCodePoints);

/**
 * A character name as typed by a player (`/w Jméno`). Letters only, like real names
 * (`validateCharacterName` in @ronnage/shared); matching is case-insensitive on the server
 * (`characterNameKey`). Unknown names are a normal outcome (`not_found`), not a schema error.
 */
export const CharacterNameRefSchema = z
  .string()
  .trim()
  .min(1)
  .max(CHAT_LIMITS.maxNameLength)
  .regex(/^\p{L}+$/u, 'must be a character name (letters only)');

/**
 * C->S `chat` (protocol v7; replaces the never-handled v6 `{channel: 'local'|'global', text}`).
 * `/r` (reply) is resolved by the client to `whisper {to: <last whisper sender>}`.
 */
export const ChatSchema = z.discriminatedUnion('channel', [
  z.strictObject({ channel: z.literal('say'), text: ChatTextSchema }),
  z.strictObject({ channel: z.literal('zone'), text: ChatTextSchema }),
  z.strictObject({
    channel: z.literal('whisper'),
    to: CharacterNameRefSchema,
    text: ChatTextSchema,
  }),
]);
export type ChatPayload = z.output<typeof ChatSchema>;

/** Optional GM reason (kick, mute); stored in the audit and the sanction, never shown to others. */
const GmReasonSchema = plainText(CHAT_LIMITS.maxGmReasonCodePoints).optional();

/** M4.12 (admin-tools.ts): the ban and its siblings; the ban reason is REQUIRED. */
export const ADMIN_TOOLS_GM_COMMAND_SCHEMAS = adminToolsGmCommandSchemas({
  name: CharacterNameRefSchema,
  reason: plainText(CHAT_LIMITS.maxGmReasonCodePoints),
});

/**
 * GM commands (ADR 0024 §3). Typed by a GM as `/gm …` in the chat input; the client parses them
 * into this union. The server re-checks the sender's role in the DB on EVERY command and writes
 * every command of a GM/admin (success or failure) to `gm_audit` before it takes effect.
 * - `kick`: the target's connection gets `error 4009 kicked` and is closed (no combat linger).
 * - `mute`: no chat for `minutes` (`account_sanction` kind `mute`), whole account.
 * - `unmute`: ends every active mute of the target's account.
 * - `announce`: `system_msg {i18nKey: 'system.announce', params: {text}}` to the whole zone.
 * - `teleport_to`: the GM jumps to the target (sim `gm.teleport`).
 * - `summon`: the target jumps to the GM (sim `gm.teleport`).
 * - `give` (M5, docs/milestones/M5.md §6.6): `qty` of `itemId` (or the currency id) into the bag of
 *   a character online in the zone, through the InventoryService (ledger reason `gm_grant`).
 * - `event_start` / `event_stop` / `event_xp` (M5.1, docs/milestones/M5.1.md §3.4, events.ts):
 *   start or stop an invasion of the zone, set or clear the manual XP boost.
 * - `who` / `maintenance_announce` / `maintenance_cancel` (M4.10 admin menu, docs/milestones/M4.10.md
 *   §3.3, admin.ts): list the online characters (→ `gm_who`), announce or cancel maintenance
 *   (admin only).
 * - `ban` / `unban` / `player_lookup` / `bug_reports_list` / `bug_report_show` / `bug_report_mark`
 *   (M4.12 „Správa hry“ 2, docs/milestones/M4.12.md §3, admin-tools.ts): in-game ban and unban (gm
 *   and admin, only on a lower role), account lookup (also offline) → `gm_player`, the bug report
 *   inbox → `gm_bug_reports` / `gm_bug_report`. Since M4.12 `mute` / `unmute` also reach an offline
 *   character (resolved in the DB); `kick`, `teleport_to`, `summon`, `give` stay online-only.
 * - `super_mode` (M4.15, docs/milestones/M4.15.md §6, super-mode.ts): the staff test mode of the own
 *   character (speed, unlimited health and mana, one-hit kills) → `super_state`.
 * - `bots_*` (M4.19, docs/milestones/M4.19.md §4, bots.ts): the bots of the server → `gm_bots`,
 *   `gm_bots_reports`.
 * - `map_watch` (ADR 0062, staff-map.ts): everybody of the zone on the atlas of staff → `gm_map`.
 * - `travel` (M4.17, docs/milestones/M4.17.md §M4, gm-travel.ts): the own character jumps to any waystone.
 * - `guests` (G1, gm-guests.ts): the door for guests → `gm_guests`.
 * - `accounts_list|account_show|account_items` (U1, accounts.ts, admin only): people, their characters and things → `gm_accounts`, `gm_account`,
 *   `gm_account_items`.
 */
export const GM_COMMAND_NAMES = [
  'kick',
  'mute',
  'unmute',
  'announce',
  'teleport_to',
  'summon',
  'give',
  // M4.19 bots (bots.ts).
  ...BOTS_GM_COMMAND_NAMES,
  // Players on the atlas of staff (staff-map.ts).
  ...STAFF_MAP_GM_COMMAND_NAMES,
  // G1: the door for guests (gm-guests.ts).
  ...GUESTS_GM_COMMAND_NAMES,
  // U1: the people behind the characters (accounts.ts).
  ...ACCOUNTS_GM_COMMAND_NAMES,
  // R3: staff lends itself an answer (branches.ts).
  ...ANSWER_GM_COMMAND_NAMES,
  // M5.1 (events.ts).
  ...EVENT_GM_COMMAND_NAMES,
  // M4.10 admin menu (admin.ts).
  ...ADMIN_GM_COMMAND_NAMES,
  // M4.12 admin tools (admin-tools.ts); keep at the END.
  ...ADMIN_TOOLS_GM_COMMAND_NAMES,
  // M4.15 staff test mode (super-mode.ts); keep at the END.
  ...SUPER_MODE_GM_COMMAND_NAMES,
  // M4.17 staff travel (gm-travel.ts); keep at the END.
  ...GM_TRAVEL_COMMAND_NAMES,
] as const;

/** M5: most pieces of one `/gm give` (money too). */
export const GM_GIVE_MAX_QTY = 999;
export type GmCommandName = (typeof GM_COMMAND_NAMES)[number];

export const GmCommandSchema = z.discriminatedUnion('cmd', [
  z.strictObject({
    cmd: z.literal('kick'),
    target: CharacterNameRefSchema,
    reason: GmReasonSchema,
  }),
  z.strictObject({
    cmd: z.literal('mute'),
    target: CharacterNameRefSchema,
    minutes: z.number().int().min(1).max(CHAT_LIMITS.maxMuteMinutes),
    reason: GmReasonSchema,
    // M4.12: exactly this account (admin-tools.ts `GmAccountRefSchema`).
    account: GmAccountRefSchema.optional(),
  }),
  z.strictObject({
    cmd: z.literal('unmute'),
    target: CharacterNameRefSchema,
    account: GmAccountRefSchema.optional(),
  }),
  z.strictObject({ cmd: z.literal('announce'), text: ChatTextSchema }),
  z.strictObject({ cmd: z.literal('teleport_to'), target: CharacterNameRefSchema }),
  z.strictObject({ cmd: z.literal('summon'), target: CharacterNameRefSchema }),
  // M5: `/gm give <name> <itemId> [qty]`; the item id must exist in content (else `unknown_item`).
  z.strictObject({
    cmd: z.literal('give'),
    target: CharacterNameRefSchema,
    itemId: z
      .string()
      .max(64)
      .regex(/^(?:item|currency)\.[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must look like "item.some_name"'),
    qty: z.number().int().min(1).max(GM_GIVE_MAX_QTY),
  }),
  // M4.19 bots (bots.ts).
  ...BOTS_GM_COMMAND_SCHEMAS,
  ...STAFF_MAP_GM_COMMAND_SCHEMAS,
  // G1: the door for guests (gm-guests.ts).
  ...GUESTS_GM_COMMAND_SCHEMAS,
  // U1: the people behind the characters (accounts.ts).
  ...ACCOUNTS_GM_COMMAND_SCHEMAS,
  // R3: staff lends itself an answer (branches.ts).
  ...ANSWER_GM_COMMAND_SCHEMAS,
  // M5.1: `/gm event start|stop|xp` (events.ts).
  ...EVENT_GM_COMMAND_SCHEMAS,
  // M4.10: admin menu `who`, `maintenance_announce`, `maintenance_cancel` (admin.ts).
  ...ADMIN_GM_COMMAND_SCHEMAS,
  // M4.12: `ban`, `unban`, `player_lookup`, `bug_reports_*` (admin-tools.ts); keep at the END.
  ...ADMIN_TOOLS_GM_COMMAND_SCHEMAS,
  // M4.15: `super_mode` (super-mode.ts); keep at the END.
  ...SUPER_MODE_GM_COMMAND_SCHEMAS,
  // M4.17 staff travel (gm-travel.ts); keep at the END.
  ...GM_TRAVEL_COMMAND_SCHEMAS,
]);
export type GmCommandPayload = z.output<typeof GmCommandSchema>;

/** C->S `block {name}` / `unblock {name}`: per account, `moderation.blocks.max_per_account`. */
export const BlockSchema = z.strictObject({ name: CharacterNameRefSchema });
export type BlockPayload = z.output<typeof BlockSchema>;

/** Report categories (Czech labels `ui.moderation.category.<id>`). */
export const REPORT_CATEGORIES = [
  'spam',
  'harassment',
  'hate',
  'cheating',
  'name',
  'other',
] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

/**
 * C->S `report_player`: the server stores the target's last chat lines from its in-memory ring
 * buffer as context (`player_report.context`); the client sends no chat text itself.
 */
export const ReportPlayerSchema = z.strictObject({
  name: CharacterNameRefSchema,
  category: z.enum(REPORT_CATEGORIES),
  note: plainText(CHAT_LIMITS.maxReportNoteCodePoints).optional(),
});
export type ReportPlayerPayload = z.output<typeof ReportPlayerSchema>;

// --- S -> C -------------------------------------------------------------------------------------

/** Account roles (ADR 0024 §1); stored in `account.role`. */
export const ACCOUNT_ROLES = ['player', 'gm', 'admin'] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];

/**
 * One delivered chat line. Sent to every recipient and echoed to the sender (whispers: the echo
 * carries `toName`). Recipients who blocked the sender's account never get it.
 */
export interface ChatMessage {
  /** Zone-wide increasing id (ring buffer key; the client dedupes by it). */
  id: number;
  channel: ChatMessageChannel;
  /** Sender's entity in the zone (bubbles, context menu); absent if it already left. */
  fromEntityId?: number;
  /** Sender's character name (display, `/r`, context menu). */
  fromName: string;
  /** Only on the sender's own echo of a whisper: the recipient's character name. */
  toName?: string;
  /** Sender's role when it is `gm` or `admin` (the client shows a staff tag); absent = player. */
  staff?: Exclude<AccountRole, 'player'>;
  /** Text after the server filter (trimmed, NFC, repeated characters collapsed). */
  text: string;
  /** Server wall clock (epoch ms). */
  ts: number;
}

/**
 * Why the server refused a `chat` (sender only; the message went to nobody):
 * - `muted`: an active mute (`params.until` epoch ms, absent = permanent)
 * - `rate_limited`: chat rate limit (`retryInS`); new characters have stricter limits
 * - `repeated`: the same text again within `moderation.chat.repeat.window_s`
 * - `blocked_word`: a word from `moderation.filter.blocked`
 * - `link`: a web address (`moderation.filter.links`)
 * - `not_found`: whisper target not online (or no such character)
 * - `self`: whisper to oneself
 * - `you_blocked`: whisper to a character whose account the sender blocked
 * - `invalid`: no spawned character (race at join/leave)
 * - `guest` (G1): the sender plays as a guest or under a given name; also a whisper to somebody like that, then `i18nKey` is
 *   `CHAT_GUEST_WHISPER_KEY` with `params.name`
 */
export const CHAT_REJECT_REASONS = {
  muted: { i18nKey: 'chat.rejected.muted' },
  rate_limited: { i18nKey: 'chat.rejected.rate_limited' },
  repeated: { i18nKey: 'chat.rejected.repeated' },
  blocked_word: { i18nKey: 'chat.rejected.blocked_word' },
  link: { i18nKey: 'chat.rejected.link' },
  not_found: { i18nKey: 'chat.rejected.not_found' },
  self: { i18nKey: 'chat.rejected.self' },
  you_blocked: { i18nKey: 'chat.rejected.you_blocked' },
  invalid: { i18nKey: 'error.invalid_message' },
  guest: { i18nKey: 'chat.rejected.guest' },
} as const satisfies Record<string, { i18nKey: string }>;
export type ChatRejectReason = keyof typeof CHAT_REJECT_REASONS;

/** G1: `chat_rejected {reason: 'guest'}` of a whisper whose target is the one who cannot write (`params.name`). */
export const CHAT_GUEST_WHISPER_KEY = 'ui.guest.whisper';

/** A `chat` of this client was refused (sender only). Params are for the i18n message. */
export interface ChatRejectedMessage {
  reason: ChatRejectReason;
  i18nKey: string;
  /** `muted`: `{until}` (epoch ms); `not_found`/`you_blocked`: `{name}`. */
  params?: Record<string, string | number>;
  /** `rate_limited`: seconds until the next message is accepted (rounded up). */
  retryInS?: number;
}

/**
 * Chat-relevant status of the own account (owner only). Sent after `self` (spawn, takeover,
 * reconnect) and whenever it changes (GM mute/unmute, operator CLI picked up by the moderation
 * poll, role change). The client shows the mute in the chat input and the GM help for staff.
 */
export interface ChatStatusMessage {
  role: AccountRole;
  /** Epoch ms when the active mute ends; null = not muted; 0 = muted without end (CLI). */
  mutedUntil: number | null;
}

/**
 * Why a GM command failed:
 * - `forbidden`: the sender's role (read from the DB now) is not gm/admin (not audited)
 * - `not_found`: no online character of that name
 * - `protected`: kick/mute/unmute/summon of a target whose account role is equal or higher than
 *   the sender's (a gm cannot act on gm/admin, an admin can act on gm but not on admin);
 *   `teleport_to` is allowed to anybody
 * - `self`: kick/mute/unmute/summon/teleport_to aimed at the own character
 * - `teleport_failed`: the sim refused the teleport (no walkable spot near the destination)
 * - `unknown_item` (M5 `give`): the item id does not exist in content
 * - `give_failed` (M5 `give`): the bag has no room or the grant failed in the DB
 * - `error`: database failure (role check, audit or sanction write); nothing took effect
 */
export const GM_REJECT_REASONS = {
  forbidden: { i18nKey: 'ui.gm.result.forbidden' },
  not_found: { i18nKey: 'ui.gm.result.not_found' },
  protected: { i18nKey: 'ui.gm.result.protected' },
  self: { i18nKey: 'ui.gm.result.self' },
  teleport_failed: { i18nKey: 'ui.gm.result.teleport_failed' },
  /** M5 `give`: the item id does not exist in content (`params.name` = the typed id). */
  unknown_item: { i18nKey: 'ui.gm.result.unknown_item' },
  /** M5 `give`: the bag has no room (or the grant failed in the DB). */
  give_failed: { i18nKey: 'ui.gm.result.give_failed' },
  error: { i18nKey: 'error.server_error' },
  // M4.19 bots (bots.ts).
  ...BOTS_GM_REJECT_REASONS,
  ...STAFF_MAP_GM_REJECT_REASONS,
  // U1 (accounts.ts).
  ...ACCOUNTS_GM_REJECT_REASONS,
  // R3: staff lends itself an answer (branches.ts).
  ...ANSWER_GM_REJECT_REASONS,
  // M5.1 event commands (events.ts).
  ...EVENT_GM_REJECT_REASONS,
  // M4.10 admin menu (admin.ts).
  ...ADMIN_GM_REJECT_REASONS,
  // M4.12 admin tools (admin-tools.ts); keep at the END.
  ...ADMIN_TOOLS_GM_REJECT_REASONS,
  // M4.15 (super-mode.ts); keep at the END.
  ...SUPER_MODE_GM_REJECT_REASONS,
  // M4.17 staff travel (gm-travel.ts); keep at the END.
  ...GM_TRAVEL_REJECT_REASONS,
} as const satisfies Record<string, { i18nKey: string }>;
export type GmRejectReason = keyof typeof GM_REJECT_REASONS;

/** i18n keys of successful GM commands (`params.name` = target, `minutes` for mute). */
export const GM_SUCCESS_KEYS = {
  kick: 'ui.gm.result.kicked',
  mute: 'ui.gm.result.muted',
  unmute: 'ui.gm.result.unmuted',
  announce: 'ui.gm.result.announced',
  teleport_to: 'ui.gm.result.teleported',
  summon: 'ui.gm.result.summoned',
  give: 'ui.gm.result.given',
  // M4.19 bots (bots.ts).
  ...BOTS_GM_SUCCESS_KEYS,
  ...STAFF_MAP_GM_SUCCESS_KEYS,
  // G1: the door for guests (gm-guests.ts).
  ...GUESTS_GM_SUCCESS_KEYS,
  // U1: the people behind the characters (accounts.ts).
  ...ACCOUNTS_GM_SUCCESS_KEYS,
  // R3: staff lends itself an answer (branches.ts).
  ...ANSWER_GM_SUCCESS_KEYS,
  // M5.1 (events.ts).
  ...EVENT_GM_SUCCESS_KEYS,
  // M4.10 (admin.ts).
  ...ADMIN_GM_SUCCESS_KEYS,
  // M4.12 (admin-tools.ts); keep at the END.
  ...ADMIN_TOOLS_GM_SUCCESS_KEYS,
  // M4.15 (super-mode.ts); keep at the END.
  ...SUPER_MODE_GM_SUCCESS_KEYS,
  // M4.17 staff travel (gm-travel.ts); keep at the END.
  ...GM_TRAVEL_SUCCESS_KEYS,
} as const satisfies Record<GmCommandName, string>;

/** Outcome of one `gm_command` (to the GM only). */
export interface GmResultMessage {
  cmd: GmCommandName;
  ok: boolean;
  /** Present when `ok` is false. */
  reason?: GmRejectReason;
  i18nKey: string;
  params?: Record<string, string | number>;
}

/** One entry of the own block list (display name = the character name used when blocking). */
export interface BlockListEntry {
  name: string;
}

/** The own account's block list (owner only): after `self` and after every successful change. */
export interface BlockListMessage {
  entries: BlockListEntry[];
  /** `moderation.blocks.max_per_account`. */
  max: number;
}

/** Social actions answered by `social_result`. */
export const SOCIAL_ACTIONS = ['block', 'unblock', 'report'] as const;
export type SocialAction = (typeof SOCIAL_ACTIONS)[number];

/**
 * Why a block / unblock / report failed:
 * - `not_found`: no character of that name online (block, report: also not in the recent chat)
 * - `self`: oneself
 * - `limit`: block list full (`max`) or report limit per hour reached
 * - `not_blocked`: unblock of a name that is not on the list
 * - `already`: block of an account that is already blocked
 * - `error`: database failure
 * - `bot` (M4.19): block or report of a bot of the server: nothing to block, nobody to report (`name`)
 * - `guest` (G1): a guest, or somebody with a given name, cannot report
 */
export const SOCIAL_REJECT_REASONS = {
  not_found: { i18nKey: 'ui.moderation.result.not_found' },
  self: { i18nKey: 'ui.moderation.result.self' },
  limit: { i18nKey: 'ui.moderation.result.limit' },
  not_blocked: { i18nKey: 'ui.moderation.result.not_blocked' },
  already: { i18nKey: 'ui.moderation.result.already' },
  error: { i18nKey: 'error.server_error' },
  bot: { i18nKey: 'ui.moderation.result.bot' },
  guest: { i18nKey: 'ui.moderation.result.guest' },
} as const satisfies Record<string, { i18nKey: string }>;
export type SocialRejectReason = keyof typeof SOCIAL_REJECT_REASONS;

/** i18n keys of successful social actions (`params.name`). */
export const SOCIAL_SUCCESS_KEYS = {
  block: 'ui.moderation.result.blocked',
  unblock: 'ui.moderation.result.unblocked',
  report: 'ui.moderation.result.reported',
} as const satisfies Record<SocialAction, string>;

/** Outcome of a `block`, `unblock` or `report_player` (sender only). */
export interface SocialResultMessage {
  action: SocialAction;
  ok: boolean;
  reason?: SocialRejectReason;
  i18nKey: string;
  params?: Record<string, string | number>;
}

/**
 * i18n keys the server sends in `system_msg` (M4.7). Params: `announce {text, from}` (zone),
 * `muted {until}` / `muted_permanent {}` / `unmuted {}` (target), `teleported {}` (the summoned
 * target), `welcome {}` (after the first `self` of a connection).
 */
export const SYSTEM_MESSAGE_KEYS = {
  announce: 'system.announce',
  muted: 'system.muted',
  mutedPermanent: 'system.muted_permanent',
  unmuted: 'system.unmuted',
  teleported: 'system.teleported',
  welcome: 'system.welcome',
} as const;
