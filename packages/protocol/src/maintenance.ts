/**
 * P1.2 (ADR 0026, docs/milestones/P1.2.md §3): announced maintenance. S->C `server_notice`, the
 * maintenance part of `GET /api/meta` and the operator vocabulary (reasons, lead time bounds).
 *
 * The operator never types free text that reaches players: a notice carries only i18n keys from
 * this file plus numbers, so nothing can be injected and every text is translated by the client.
 */
import { z } from 'zod';

/**
 * Why the server goes down (`maintenance announce --reason <r>`); shown after the countdown as
 * `notice.maintenance.reason.<r>`. Additive list: never rename or remove a value.
 */
export const MAINTENANCE_REASONS = ['update', 'fix', 'database', 'hardware'] as const;
export type MaintenanceReason = (typeof MAINTENANCE_REASONS)[number];

/** i18n key of a reason (`notice.maintenance.reason.update`, …). */
export function maintenanceReasonKey(reason: MaintenanceReason): string {
  return `notice.maintenance.reason.${reason}`;
}

/** Bounds of `maintenance announce --in <duration>` (and of `MaintenanceRepository.announce`). */
export const MAINTENANCE_LIMITS = {
  /** Shortest lead time: 10 s (E2E and emergencies; production uses minutes). */
  minLeadS: 10,
  /** Longest lead time: 24 h. */
  maxLeadS: 24 * 3600,
} as const;

/**
 * Kind of a `server_notice`:
 * - `scheduled`  – a window was announced, or a reminder of it (T-30/15/10/5/1 min, T-30 s, last
 *                  10 s every second); carries `shutdownAt` + `remainingMs`;
 * - `cancelled`  – the open window was cancelled (before T: the countdown ends; after T: joins are
 *                  accepted again);
 * - `closing`    – T reached: the server saves every character and closes the connections
 *                  (an `error` 4010 follows right before the close);
 * - `restarting` – SIGTERM (deploy, `docker stop`): same as `closing` without a window.
 */
export const SERVER_NOTICE_KINDS = ['scheduled', 'cancelled', 'closing', 'restarting'] as const;
export type ServerNoticeKind = (typeof SERVER_NOTICE_KINDS)[number];

/**
 * i18n keys the server sends in `server_notice.i18nKey` (one-shot texts: chat Systém line and the
 * banner's first frame). `scheduledMinutes` has params `{minutes}`, `scheduledSeconds` `{seconds}`
 * (ICU plural one/few/other); the others have no params.
 */
export const SERVER_NOTICE_KEYS = {
  scheduledMinutes: 'notice.maintenance.scheduled_minutes',
  scheduledSeconds: 'notice.maintenance.scheduled_seconds',
  cancelled: 'notice.maintenance.cancelled',
  closing: 'notice.maintenance.closing',
  restarting: 'notice.maintenance.restarting',
} as const;

/** Every i18n key a notice may reference (content-build requires them in each catalog). */
export const MAINTENANCE_NOTICE_I18N_KEYS: readonly string[] = [
  ...Object.values(SERVER_NOTICE_KEYS),
  ...MAINTENANCE_REASONS.map(maintenanceReasonKey),
];

const NoticeParamValue = z.union([z.string().max(64), z.number()]);

/**
 * S->C `server_notice` (protocol v9, sent to every client of the zone room, not AOI-filtered; also
 * to each new join while a window is open). Validated by the client with `parseServerNotice`.
 */
export const ServerNoticeSchema = z.strictObject({
  kind: z.enum(SERVER_NOTICE_KINDS),
  /** One of `SERVER_NOTICE_KEYS`. */
  i18nKey: z.string().min(1).max(64),
  params: z.record(z.string().max(32), NoticeParamValue).optional(),
  /** Epoch ms (server clock) of the shutdown; `scheduled` (and `closing`) only. */
  shutdownAt: z.number().int().nonnegative().optional(),
  /**
   * `shutdownAt` minus the server's clock when the notice was sent (≥ 0). The client counts down
   * from the moment it received the notice with this value, so a skewed client clock does not
   * matter. `scheduled` only.
   */
  remainingMs: z.number().int().nonnegative().optional(),
  /** Operator reason of the window (`scheduled`, `closing`). */
  reason: z.enum(MAINTENANCE_REASONS).optional(),
});
export type ServerNoticeMessage = z.output<typeof ServerNoticeSchema>;

/** Client-side check of a received `server_notice` (null = ignore the message). */
export function parseServerNotice(value: unknown): ServerNoticeMessage | null {
  const parsed = ServerNoticeSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * `MetaResponse.maintenance` (P1.2, additive): the open maintenance window, so the title screen
 * and the character list can show it before a join; null = none.
 */
export const MaintenanceInfoSchema = z.object({
  /** Epoch ms of the shutdown (server clock). */
  shutdownAt: z.number().int().nonnegative(),
  /** `shutdownAt` minus the server's clock when the response was built (≥ 0; 0 once closed). */
  remainingMs: z.number().int().nonnegative(),
  reason: z.enum(MAINTENANCE_REASONS).nullable(),
  /** True from `shutdownAt` until the window ends (restart or `maintenance cancel`): joins get 4010. */
  closed: z.boolean(),
});
export type MaintenanceInfo = z.output<typeof MaintenanceInfoSchema>;
