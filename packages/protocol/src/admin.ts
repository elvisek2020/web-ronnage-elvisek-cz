/**
 * M4.10 (protocol v10, docs/milestones/M4.10.md §3.3, ADR 0037): the in-game admin menu
 * („Správa hry“). Everything the panel does goes through `gm_command` (role re-checked in the DB on
 * every command, audited before the effect, rate limit 2/s unchanged). This file adds the GM
 * commands the panel needs on top of M4.7/M5/M5.1 (`who`, `maintenance_announce`,
 * `maintenance_cancel`), their reject reasons and success keys (spread at the END of the lists in
 * chat.ts) and the S->C answer `gm_who` (appended at the END of `ServerMessages`).
 *
 * FINAL CONTRACT (designer). Shapes are frozen; changes go through the integrator.
 */
import { z } from 'zod';
import { MAINTENANCE_LIMITS, MAINTENANCE_REASONS } from './maintenance';

/** Wire limits of the admin menu. */
export const ADMIN_LIMITS = {
  /** Most rows of one `gm_who` (sorted by name; `truncated` when the zone has more). */
  maxWhoEntries: 200,
} as const;

// --- GM commands (chat.ts `GmCommandSchema` includes these variants) ---------------------------

/**
 * - `who`: list the characters online in the zone → `gm_who` (then `gm_result ok {count}`). Staff
 *   (gm, admin). Audited like every GM command (result `ok`, applied true; the panel asks only on
 *   open and on „Obnovit“, never by polling).
 * - `maintenance_announce {inS, reason?}`: admin only. Announces maintenance in `inS` seconds
 *   through the P1.2 `MaintenanceRepository` (same bounds as the CLI `--in`: `MAINTENANCE_LIMITS`,
 *   10 s – 24 h; same reasons), `announced_by` = `gm:<character name>`; the server polls the
 *   monitor right away so the `server_notice` goes out within a tick.
 * - `maintenance_cancel`: admin only. Cancels the open window (`cancelled_by` = `gm:<name>`).
 */
export const ADMIN_GM_COMMAND_SCHEMAS = [
  z.strictObject({ cmd: z.literal('who') }),
  z.strictObject({
    cmd: z.literal('maintenance_announce'),
    inS: z.number().int().min(MAINTENANCE_LIMITS.minLeadS).max(MAINTENANCE_LIMITS.maxLeadS),
    reason: z.enum(MAINTENANCE_REASONS).optional(),
  }),
  z.strictObject({ cmd: z.literal('maintenance_cancel') }),
] as const;

export const ADMIN_GM_COMMAND_NAMES = [
  'who',
  'maintenance_announce',
  'maintenance_cancel',
] as const;
export type AdminGmCommandName = (typeof ADMIN_GM_COMMAND_NAMES)[number];

/** GM commands only an `admin` may use (a `gm` gets `admin_only`, audited). */
export const ADMIN_ONLY_GM_COMMANDS: readonly string[] = [
  'maintenance_announce',
  'maintenance_cancel',
];

/**
 * Extra `GM_REJECT_REASONS` of M4.10:
 * - `admin_only`           – a `gm` used an admin-only command;
 * - `maintenance_open`     – announce while a window is already open (`params.at` = its shutdown
 *                            time, epoch ms);
 * - `no_maintenance`       – cancel while no window is open;
 * - `maintenance_disabled` – the server runs without a maintenance repository (room fixtures,
 *                            `MAINTENANCE_POLL_INTERVAL_S=0` keeps the repository, so production
 *                            always has it).
 */
export const ADMIN_GM_REJECT_REASONS = {
  admin_only: { i18nKey: 'ui.gm.result.admin_only' },
  maintenance_open: { i18nKey: 'ui.gm.result.maintenance_open' },
  no_maintenance: { i18nKey: 'ui.gm.result.no_maintenance' },
  maintenance_disabled: { i18nKey: 'ui.gm.result.maintenance_disabled' },
} as const satisfies Record<string, { i18nKey: string }>;

/**
 * Success keys: `who {count}`, `maintenance_announce {minutes}` (lead time rounded up to whole
 * minutes, at least 1), `maintenance_cancel {}`.
 */
export const ADMIN_GM_SUCCESS_KEYS = {
  who: 'ui.gm.result.who',
  maintenance_announce: 'ui.gm.result.maintenance_announced',
  maintenance_cancel: 'ui.gm.result.maintenance_cancelled',
} as const satisfies Record<AdminGmCommandName, string>;

// --- S->C ------------------------------------------------------------------------------------

/**
 * = `AccountRole` of chat.ts (spelled out here: chat.ts imports this file, so importing the type back
 * would be a module cycle; admin.test.ts checks both stay equal).
 */
export type GmWhoRole = 'player' | 'gm' | 'admin';

/** One online character in `gm_who` (only spawned, non-lingering bindings of the zone). */
export interface GmWhoEntry {
  /** Current entity of the character (row actions use the name; this keys the row). */
  entityId: number;
  name: string;
  level: number;
  classId: string;
  /** i18n key of the area at the character's position (`area.<zone>.<id>`), null = no area. */
  areaKey: string | null;
  /** Account role as the room knows it (refreshed by the moderation poll and GM commands). */
  role: GmWhoRole;
  /** Like `chat_status.mutedUntil`: null = not muted, 0 = muted without end, else epoch ms. */
  mutedUntil: number | null;
  dead: boolean;
  /** M4.19: a bot of the server; absent = a player. */
  bot?: true;
  /** G1: plays as a guest, so a ban is final; absent = no. */
  guest?: true;
}

/**
 * S->C `gm_who` (to the asking staff member only, the answer to `gm_command {cmd: 'who'}`): the
 * characters online in the zone, sorted by name (case-insensitive), at most
 * `ADMIN_LIMITS.maxWhoEntries`. Sent right before the `gm_result ok`.
 */
export interface GmWhoMessage {
  zoneId: string;
  /** All online characters in the zone (may exceed `players.length`). M4.19: without bots. */
  total: number;
  /** M4.19: bots of the server in the zone (they are listed after the players); absent = none. */
  bots?: number;
  /** True when `total > players.length`. */
  truncated: boolean;
  players: GmWhoEntry[];
}

/** S->C messages of M4.10, merged into `ServerMessages` (server-messages.ts). */
export interface AdminServerMessages {
  gm_who: GmWhoMessage;
}
