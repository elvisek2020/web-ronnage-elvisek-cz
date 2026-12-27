/**
 * Shape checks of the M4.7 S->C messages (`packages/protocol/src/chat.ts`): `chat_message`,
 * `chat_rejected`, `chat_status`, `system_msg`, `gm_result`, `block_list`, `social_result`. The
 * server is trusted, but a malformed message must never crash the client or poison the panel:
 * anything unknown gives null, extra fields are dropped. Rejection and result texts come from the
 * protocol tables (a wire key is used only when it is one the table allows for that reason).
 */
import {
  ACCOUNT_ROLES,
  ADMIN_GM_BAN_PERMANENT_KEY,
  EVENT_GM_XP_OFF_KEY,
  CHAT_MESSAGE_CHANNELS,
  CHAT_GUEST_WHISPER_KEY,
  CHAT_REJECT_REASONS,
  GM_COMMAND_NAMES,
  GM_REJECT_REASONS,
  GM_SUCCESS_KEYS,
  SOCIAL_ACTIONS,
  SOCIAL_REJECT_REASONS,
  SOCIAL_SUCCESS_KEYS,
  type AccountRole,
  type BlockListMessage,
  type ChatMessage,
  type ChatRejectedMessage,
  type ChatRejectReason,
  type ChatStatusMessage,
  type GmCommandName,
  type GmRejectReason,
  type GmResultMessage,
  type SocialAction,
  type SocialRejectReason,
  type SocialResultMessage,
  type SystemMessage,
} from '@ronnage/protocol';

/** Wire caps of the guards (well above the protocol's own limits). */
const MAX_TEXT_LENGTH = 1_000;
const MAX_NAME_LENGTH = 64;
const MAX_PARAMS = 8;
const MAX_PARAM_LENGTH = 1_000;
const MAX_BLOCK_ENTRIES = 1_000;
/** A dotted i18n key (`system.announce`). */
const I18N_KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/u;

/** The permanent mute key (sent with reason `muted` and no params). */
const MUTED_PERMANENT_KEY = 'chat.rejected.muted_permanent';

type Params = Record<string, string | number>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isEntityId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_NAME_LENGTH;
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);
const keyOf = <T extends Record<string, unknown>>(table: T, value: unknown): value is keyof T =>
  typeof value === 'string' && Object.hasOwn(table, value);

/** Plain params only: string (capped) or finite number values, at most `MAX_PARAMS`. */
export function toParams(value: unknown): Params | undefined {
  if (!isRecord(value)) return undefined;
  const out: Params = {};
  let count = 0;
  for (const [key, entry] of Object.entries(value)) {
    if (count >= MAX_PARAMS) break;
    if (typeof entry === 'string' && entry.length <= MAX_PARAM_LENGTH) out[key] = entry;
    else if (typeof entry === 'number' && Number.isFinite(entry)) out[key] = entry;
    else continue;
    count++;
  }
  return count > 0 ? out : undefined;
}

function withParams<T extends object>(base: T, params: Params | undefined): T {
  return params ? { ...base, params } : base;
}

export function toChatMessage(value: unknown): ChatMessage | null {
  if (!isRecord(value)) return null;
  const { id, channel, fromEntityId, fromName, toName, staff, text, ts } = value;
  if (!Number.isSafeInteger(id) || !oneOf(CHAT_MESSAGE_CHANNELS, channel)) return null;
  if (!isName(fromName) || typeof text !== 'string' || text.length > MAX_TEXT_LENGTH) return null;
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return null;
  if (fromEntityId !== undefined && !isEntityId(fromEntityId)) return null;
  if (toName !== undefined && !isName(toName)) return null;
  if (staff !== undefined && staff !== 'gm' && staff !== 'admin') return null;
  return {
    id: id as number,
    channel,
    ...(fromEntityId === undefined ? {} : { fromEntityId }),
    fromName,
    ...(toName === undefined ? {} : { toName }),
    ...(staff === undefined ? {} : { staff }),
    text,
    ts,
  };
}

export function toChatRejected(value: unknown): ChatRejectedMessage | null {
  if (!isRecord(value)) return null;
  const reason: ChatRejectReason = keyOf(CHAT_REJECT_REASONS, value.reason)
    ? value.reason
    : 'invalid';
  const i18nKey =
    reason === 'muted' && value.i18nKey === MUTED_PERMANENT_KEY
      ? MUTED_PERMANENT_KEY
      : // G1: not the sender is the guest, but the one he whispered to.
        reason === 'guest' && value.i18nKey === CHAT_GUEST_WHISPER_KEY
        ? CHAT_GUEST_WHISPER_KEY
        : CHAT_REJECT_REASONS[reason].i18nKey;
  const { retryInS } = value;
  const retry =
    typeof retryInS === 'number' && Number.isFinite(retryInS) && retryInS > 0
      ? { retryInS: Math.ceil(retryInS) }
      : {};
  return withParams({ reason, i18nKey, ...retry }, toParams(value.params));
}

export function toChatStatus(value: unknown): ChatStatusMessage | null {
  if (!isRecord(value)) return null;
  const { role, mutedUntil } = value;
  if (!oneOf<AccountRole>(ACCOUNT_ROLES, role)) return null;
  if (mutedUntil === null) return { role, mutedUntil: null };
  if (typeof mutedUntil !== 'number' || !Number.isFinite(mutedUntil) || mutedUntil < 0) {
    return null;
  }
  return { role, mutedUntil };
}

export function toSystemMessage(value: unknown): SystemMessage | null {
  if (!isRecord(value)) return null;
  const { i18nKey } = value;
  if (typeof i18nKey !== 'string' || i18nKey.length > 128 || !I18N_KEY.test(i18nKey)) return null;
  return withParams({ i18nKey }, toParams(value.params));
}

export function toGmResult(value: unknown): GmResultMessage | null {
  if (!isRecord(value)) return null;
  const { cmd, ok } = value;
  if (!oneOf<GmCommandName>(GM_COMMAND_NAMES, cmd) || typeof ok !== 'boolean') return null;
  const params = toParams(value.params);
  if (ok) {
    // M5.1: `/gm event xp off` and M4.12: a permanent ban answer with their own success key (the
    // only alternatives allowed).
    const i18nKey =
      cmd === 'event_xp' && value.i18nKey === EVENT_GM_XP_OFF_KEY
        ? EVENT_GM_XP_OFF_KEY
        : cmd === 'ban' && value.i18nKey === ADMIN_GM_BAN_PERMANENT_KEY
          ? ADMIN_GM_BAN_PERMANENT_KEY
          : GM_SUCCESS_KEYS[cmd];
    return withParams({ cmd, ok, i18nKey }, params);
  }
  const reason: GmRejectReason = keyOf(GM_REJECT_REASONS, value.reason) ? value.reason : 'error';
  return withParams({ cmd, ok, reason, i18nKey: GM_REJECT_REASONS[reason].i18nKey }, params);
}

export function toBlockList(value: unknown): BlockListMessage | null {
  if (!isRecord(value)) return null;
  const { entries, max } = value;
  if (!Array.isArray(entries) || !Number.isSafeInteger(max) || (max as number) < 0) return null;
  const names: BlockListMessage['entries'] = [];
  for (const entry of entries.slice(0, MAX_BLOCK_ENTRIES)) {
    if (isRecord(entry) && isName(entry.name)) names.push({ name: entry.name });
  }
  return { entries: names, max: max as number };
}

export function toSocialResult(value: unknown): SocialResultMessage | null {
  if (!isRecord(value)) return null;
  const { action, ok } = value;
  if (!oneOf<SocialAction>(SOCIAL_ACTIONS, action) || typeof ok !== 'boolean') return null;
  const params = toParams(value.params);
  if (ok) return withParams({ action, ok, i18nKey: SOCIAL_SUCCESS_KEYS[action] }, params);
  const reason: SocialRejectReason = keyOf(SOCIAL_REJECT_REASONS, value.reason)
    ? value.reason
    : 'error';
  return withParams({ action, ok, reason, i18nKey: SOCIAL_REJECT_REASONS[reason].i18nKey }, params);
}
