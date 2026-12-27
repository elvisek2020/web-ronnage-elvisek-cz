/**
 * M4.12 (docs/milestones/M4.12.md §7.3, ADR 0045): the sanction rules of the admin menu „Správa
 * hry“ – the account lookup card (`gm_player`), its actions by the rank rule, the duration presets
 * and their labels, and the validation of the mute and ban dialogs. Pure (no DOM, no timers;
 * callers pass the time), tested in node. Nothing here is a permission: the server re-reads the
 * role, applies the rank and self rules (`protected`, `self`) and audits before the effect.
 */
import type { AdminCatalog } from '@ronnage/content-schema';
import {
  ACCOUNT_ROLES,
  ADMIN_TOOLS_LIMITS,
  CHAT_LIMITS,
  CharacterNameRefSchema,
  plainText,
  type AccountRole,
  type GmPlayerMessage,
  type GmSanctionEntry,
} from '@ronnage/protocol';
import { isLowerRole, isStaffRole, parseWholeNumber, type AdminText } from './admin-model';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isTimeOrNull = (value: unknown): value is number | null => value === null || isTime(value);
const isShortText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;

/** An account reference (`GmAccountRefSchema`): the first 8 characters of the account id. */
const ACCOUNT_REF = /^[0-9a-f]{8}$/;

// --- gm_player ------------------------------------------------------------------------------

function toSanction(value: unknown): GmSanctionEntry | null {
  if (!isRecord(value)) return null;
  const { kind, createdAt, expiresAt, revokedAt, by, reason } = value;
  if (kind !== 'mute' && kind !== 'ban') return null;
  if (!isTime(createdAt) || !isTimeOrNull(expiresAt) || !isTimeOrNull(revokedAt)) return null;
  if (!isShortText(by, 80) || by.length === 0) return null;
  if (reason !== null && !isShortText(reason, CHAT_LIMITS.maxGmReasonCodePoints * 4)) return null;
  return { kind, createdAt, expiresAt, revokedAt, by, reason };
}

/**
 * Shape check of `gm_player` (defensive like `toGmWho`): a malformed message gives null, malformed
 * sanctions are dropped, at most `ADMIN_TOOLS_LIMITS.maxSanctionEntries` are kept.
 */
export function toGmPlayer(value: unknown): GmPlayerMessage | null {
  if (!isRecord(value) || !Array.isArray(value.sanctions)) return null;
  const { name, level, classId, accountRef, role, online, own, bannedUntil, mutedUntil } = value;
  if (!isShortText(name, CHAT_LIMITS.maxNameLength * 2) || name.length === 0) return null;
  if (!isCount(level) || !isShortText(classId, 64)) return null;
  if (!isShortText(accountRef, 8) || accountRef.length === 0) return null;
  if (typeof role !== 'string' || !(ACCOUNT_ROLES as readonly string[]).includes(role)) return null;
  if (typeof online !== 'boolean' || typeof own !== 'boolean') return null;
  if (!isTimeOrNull(bannedUntil) || !isTimeOrNull(mutedUntil)) return null;
  const sanctions: GmSanctionEntry[] = [];
  for (const raw of value.sanctions.slice(0, ADMIN_TOOLS_LIMITS.maxSanctionEntries)) {
    const entry = toSanction(raw);
    if (entry) sanctions.push(entry);
  }
  const { deleted, otherAccounts } = value;
  const others = (Array.isArray(otherAccounts) ? (otherAccounts as unknown[]) : [])
    .filter((ref): ref is string => typeof ref === 'string' && ACCOUNT_REF.test(ref))
    .slice(0, ADMIN_TOOLS_LIMITS.maxOtherAccounts);
  return {
    name,
    level,
    classId,
    accountRef,
    role: role as AccountRole,
    online,
    own,
    bannedUntil,
    mutedUntil,
    sanctions,
    ...(deleted === true ? { deleted: true } : {}),
    ...(others.length > 0 ? { otherAccounts: others } : {}),
    ...(value.guest === true ? { guest: true } : {}), // G1
  };
}

/** `null` = not banned, `0` = permanent, else the end (epoch ms). */
export function isBannedAt(bannedUntil: number | null, nowMs: number): boolean {
  return bannedUntil === 0 || (bannedUntil !== null && bannedUntil > nowMs);
}

/** `null` = not muted, `0` = without end, else the end (epoch ms). */
export function isMutedUntilAt(mutedUntil: number | null, nowMs: number): boolean {
  return mutedUntil === 0 || (mutedUntil !== null && mutedUntil > nowMs);
}

/** Actions of the lookup card, in display order (danger last). */
export const ADMIN_LOOKUP_ACTIONS = ['mute', 'unmute', 'kick', 'ban', 'unban'] as const;
export type AdminLookupAction = (typeof ADMIN_LOOKUP_ACTIONS)[number];

/**
 * Actions of the lookup card by the same rank rule as the rows: none for the own account or an
 * equal/higher role; else mute (or unmute while muted), kick (online only), ban (or unban while
 * banned).
 */
export function lookupActions(
  player: Pick<GmPlayerMessage, 'role' | 'own' | 'online' | 'bannedUntil' | 'mutedUntil'>,
  viewerRole: AccountRole,
  nowMs: number,
): AdminLookupAction[] {
  if (!isStaffRole(viewerRole) || player.own || !isLowerRole(player.role, viewerRole)) return [];
  const actions: AdminLookupAction[] = [
    isMutedUntilAt(player.mutedUntil, nowMs) ? 'unmute' : 'mute',
  ];
  if (player.online) actions.push('kick');
  actions.push(isBannedAt(player.bannedUntil, nowMs) ? 'unban' : 'ban');
  return actions;
}

/** Ban line of the card. */
export function lookupBanText(bannedUntil: number | null, nowMs: number): AdminText {
  if (bannedUntil === 0) return { key: 'ui.admin.lookup.banned_permanent' };
  if (bannedUntil !== null && bannedUntil > nowMs) {
    return { key: 'ui.admin.lookup.banned', params: { at: bannedUntil } };
  }
  return { key: 'ui.admin.lookup.not_banned' };
}

/** Mute line of the card (reuses the row status texts). */
export function lookupMuteText(mutedUntil: number | null, nowMs: number): AdminText {
  // Round 2: capitalised like the ban chip, full year.
  if (mutedUntil === 0) return { key: 'ui.admin.lookup.muted_permanent' };
  if (mutedUntil !== null && mutedUntil > nowMs) {
    return { key: 'ui.admin.lookup.muted', params: { at: mutedUntil } };
  }
  return { key: 'ui.admin.lookup.not_muted' };
}

/** State of one past or current sanction (chip of the history grid). */
export type SanctionState = 'active' | 'revoked' | 'expired';

/**
 * One row of the sanction history grid of the lookup card (M4.12 round 2): kind chip, period, state
 * chip, who and the reason (the reason is staff text, rendered with `textContent` only).
 */
export interface SanctionRow {
  kind: GmSanctionEntry['kind'];
  kindText: AdminText;
  period: AdminText;
  state: SanctionState;
  stateText: AdminText;
  by: AdminText;
  reason: string | null;
}

export function sanctionState(entry: GmSanctionEntry, nowMs: number): SanctionState {
  if (entry.revokedAt !== null) return 'revoked';
  if (entry.expiresAt !== null && entry.expiresAt <= nowMs) return 'expired';
  return 'active';
}

/** The grid row of one sanction (full years: „22. 12. 2026 16:45 – 25. 12. 2026 16:45“). */
export function sanctionRow(entry: GmSanctionEntry, nowMs: number): SanctionRow {
  const state = sanctionState(entry, nowMs);
  return {
    kind: entry.kind,
    kindText: {
      key: entry.kind === 'ban' ? 'ui.admin.lookup.kind_ban' : 'ui.admin.lookup.kind_mute',
    },
    period:
      entry.expiresAt === null
        ? { key: 'ui.admin.history.period_open', params: { from: entry.createdAt } }
        : {
            key: 'ui.admin.history.period',
            params: { from: entry.createdAt, until: entry.expiresAt },
          },
    state,
    stateText:
      state === 'revoked' && entry.revokedAt !== null
        ? { key: 'ui.admin.history.state_revoked', params: { at: entry.revokedAt } }
        : { key: `ui.admin.history.state_${state}` },
    by: actorText(entry.by),
    reason: entry.reason,
  };
}

/**
 * Who did something, readable for staff (sanctions, announcements, maintenance): `gm:<name>` →
 * „GM <name>“, `cli` → „konzole (CLI)“, `cli:<operator>` → „konzole (CLI, <operator>)“; anything
 * else stays as stored.
 */
export function actorText(by: string): AdminText {
  if (by.startsWith('gm:') && by.length > 3) {
    return { key: 'ui.admin.history.by_gm', params: { name: by.slice(3) } };
  }
  if (by === 'cli') return { key: 'ui.admin.history.by_cli' };
  if (by.startsWith('cli:') && by.length > 4) {
    return { key: 'ui.admin.history.by_cli_operator', params: { operator: by.slice(4) } };
  }
  return { key: 'ui.admin.history.by_other', params: { by } };
}

/** A character name typed into the lookup (`CharacterNameRefSchema`), null when invalid. */
export function lookupName(text: string): string | null {
  const parsed = CharacterNameRefSchema.safeParse(text);
  return parsed.success ? parsed.data : null;
}

// --- durations ------------------------------------------------------------------------------

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

/** Label of a mute length: whole days, else whole hours, else minutes (90 → „90 minut“). */
export function durationLabel(minutes: number): AdminText {
  if (minutes >= MINUTES_PER_DAY && minutes % MINUTES_PER_DAY === 0) {
    return { key: 'ui.admin.duration.days', params: { count: minutes / MINUTES_PER_DAY } };
  }
  if (minutes >= MINUTES_PER_HOUR && minutes % MINUTES_PER_HOUR === 0) {
    return { key: 'ui.admin.duration.hours', params: { count: minutes / MINUTES_PER_HOUR } };
  }
  return { key: 'ui.admin.duration.minutes', params: { count: minutes } };
}

/** Label of a ban length in days. */
export function banDaysLabel(days: number): AdminText {
  return { key: 'ui.admin.duration.days', params: { count: days } };
}

/**
 * Mute presets of the dialog: `catalog.mutePresetsMinutes` (content `gm.mute_presets_minutes`),
 * else the quick mute length (`__GM_CONTEXT_MUTE_MINUTES__`), else none (only „Vlastní“). Values
 * outside the protocol bounds are dropped.
 */
export function mutePresetsOf(
  catalog: Pick<AdminCatalog, 'mutePresetsMinutes'> | null,
  quickMuteMinutes: number | null,
): number[] {
  const list =
    catalog && catalog.mutePresetsMinutes.length > 0
      ? catalog.mutePresetsMinutes
      : quickMuteMinutes !== null
        ? [quickMuteMinutes]
        : [];
  return list.filter((m) => Number.isSafeInteger(m) && m >= 1 && m <= CHAT_LIMITS.maxMuteMinutes);
}

/** Ban presets of the dialog (content `gm.ban_presets_days`), bounded like the protocol. */
export function banPresetsOf(catalog: Pick<AdminCatalog, 'banPresetsDays'> | null): number[] {
  return (catalog?.banPresetsDays ?? []).filter(
    (d) => Number.isSafeInteger(d) && d >= 1 && d <= ADMIN_TOOLS_LIMITS.maxBanDays,
  );
}

// --- dialogs --------------------------------------------------------------------------------

const ReasonSchema = plainText(CHAT_LIMITS.maxGmReasonCodePoints);

/** An optional reason (mute, kick): empty = none; invalid text = `{ok: false}`. */
export function optionalReason(text: string): { ok: true; reason?: string } | { ok: false } {
  if (text.trim() === '') return { ok: true };
  const parsed = ReasonSchema.safeParse(text);
  return parsed.success ? { ok: true, reason: parsed.data } : { ok: false };
}

/** A choice of the mute dialog: a preset length or „Vlastní“ (number field). */
export type MuteChoice = { kind: 'preset'; minutes: number } | { kind: 'custom' };

/** The preselected mute choice: the first preset, else „Vlastní“. */
export function initialMuteChoice(presets: readonly number[]): MuteChoice {
  const first = presets[0];
  return first === undefined ? { kind: 'custom' } : { kind: 'preset', minutes: first };
}

export type DialogError = 'duration' | 'custom' | 'reason' | 'reason_invalid';

export type MuteDialogResult =
  { ok: true; minutes: number; reason?: string } | { ok: false; error: DialogError };

/** Validates the mute dialog (custom 1–`CHAT_LIMITS.maxMuteMinutes`, optional reason). */
export function muteDialogResult(
  choice: MuteChoice,
  customText: string,
  reasonText: string,
): MuteDialogResult {
  const minutes =
    choice.kind === 'preset'
      ? choice.minutes
      : parseWholeNumber(customText, 1, CHAT_LIMITS.maxMuteMinutes);
  if (minutes === null) return { ok: false, error: 'custom' };
  const reason = optionalReason(reasonText);
  if (!reason.ok) return { ok: false, error: 'reason_invalid' };
  return reason.reason === undefined
    ? { ok: true, minutes }
    : { ok: true, minutes, reason: reason.reason };
}

/** A choice of the ban dialog; nothing is preselected (`null`). */
export type BanChoice =
  { kind: 'days'; days: number } | { kind: 'permanent' } | { kind: 'custom' } | null;

export type BanDialogResult =
  { ok: true; days: number | null; reason: string } | { ok: false; error: DialogError };

/**
 * Validates the ban dialog: a duration must be chosen (no default), custom days 1–`maxBanDays`,
 * the reason is REQUIRED (1–120 code points of plain text, as the wire schema).
 */
export function banDialogResult(
  choice: BanChoice,
  customText: string,
  reasonText: string,
): BanDialogResult {
  if (choice === null) return { ok: false, error: 'duration' };
  let days: number | null;
  if (choice.kind === 'permanent') days = null;
  else if (choice.kind === 'days') days = choice.days;
  else {
    days = parseWholeNumber(customText, 1, ADMIN_TOOLS_LIMITS.maxBanDays);
    if (days === null) return { ok: false, error: 'custom' };
  }
  if (reasonText.trim() === '') return { ok: false, error: 'reason' };
  const parsed = ReasonSchema.safeParse(reasonText);
  if (!parsed.success) return { ok: false, error: 'reason_invalid' };
  return { ok: true, days, reason: parsed.data };
}

/**
 * True when the ban dialog's confirm button may be enabled: a duration is chosen, and a permanent
 * ban is also acknowledged (the second step, M4.12 round 1).
 */
export function banConfirmEnabled(choice: BanChoice, permanentAcknowledged = false): boolean {
  if (choice === null) return false;
  return choice.kind !== 'permanent' || permanentAcknowledged;
}

/**
 * M4.12 round 3: what still keeps a dialog's confirm button disabled, as one line next to the
 * buttons (null = nothing, the confirm is enabled). The checks follow `banDialogResult` /
 * `muteDialogResult` and the permanent-ban acknowledgement, in the order the dialog is filled in.
 */
export function banMissing(
  choice: BanChoice,
  customText: string,
  reasonText: string,
  permanentAcknowledged: boolean,
): AdminText | null {
  const outcome = banDialogResult(choice, customText, reasonText);
  if (!outcome.ok) return dialogErrorText(outcome.error, ADMIN_TOOLS_LIMITS.maxBanDays);
  if (!banConfirmEnabled(choice, permanentAcknowledged)) {
    return { key: 'ui.admin.confirm_needs.permanent_ack' };
  }
  return null;
}

/** The mute dialog's missing part (custom minutes, an invalid optional reason), null = ready. */
export function muteMissing(
  choice: MuteChoice,
  customText: string,
  reasonText: string,
): AdminText | null {
  const outcome = muteDialogResult(choice, customText, reasonText);
  return outcome.ok ? null : dialogErrorText(outcome.error, CHAT_LIMITS.maxMuteMinutes);
}

/** The kick dialog's missing part (an invalid optional reason), null = ready. */
export function kickMissing(reasonText: string): AdminText | null {
  return optionalReason(reasonText).ok ? null : dialogErrorText('reason_invalid', 0);
}

/** The text of a dialog error (custom numbers 1–`max`). */
export function dialogErrorText(error: DialogError, max: number): AdminText {
  switch (error) {
    case 'duration':
      return { key: 'ui.admin.ban.duration_required' };
    case 'custom':
      return { key: 'ui.admin.invalid_number', params: { min: 1, max } };
    case 'reason':
      return { key: 'ui.admin.ban.reason_required' };
    case 'reason_invalid':
      return {
        key: 'ui.admin.ban.reason_invalid',
        params: { max: CHAT_LIMITS.maxGmReasonCodePoints },
      };
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/**
 * Round 2: the one-line summary above the mute dialog's buttons (like the ban dialog): until when
 * the account of `name` cannot chat; null while the custom minutes are invalid.
 */
export function muteSummary(
  choice: MuteChoice,
  customText: string,
  name: string,
  nowMs: number,
): AdminText | null {
  const minutes =
    choice.kind === 'preset'
      ? choice.minutes
      : parseWholeNumber(customText, 1, CHAT_LIMITS.maxMuteMinutes);
  if (minutes === null) return null;
  return { key: 'ui.admin.mute.summary_until', params: { name, at: nowMs + minutes * MINUTE_MS } };
}

/**
 * The one-line summary above the ban dialog's buttons: until when the account of `name` (all its
 * characters) is banned – „do <datum>“ for days (custom days only when valid), „natrvalo“, or null
 * while nothing (valid) is chosen.
 */
export function banSummary(
  choice: BanChoice,
  customText: string,
  name: string,
  nowMs: number,
): AdminText | null {
  if (choice === null) return null;
  if (choice.kind === 'permanent') {
    return { key: 'ui.admin.ban.summary_permanent', params: { name } };
  }
  const days =
    choice.kind === 'days'
      ? choice.days
      : parseWholeNumber(customText, 1, ADMIN_TOOLS_LIMITS.maxBanDays);
  if (days === null) return null;
  return { key: 'ui.admin.ban.summary_until', params: { name, at: nowMs + days * DAY_MS } };
}
