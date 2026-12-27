/**
 * Dependencies of the HTTP API router mounted at `/api` (M1). Owned by the HTTP/auth writer; the
 * shape may grow, but `GameServerDeps.api` stays optional so room-only tests need none of it.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type { PasswordHasher } from '../auth/password';
import type {
  AccessTokenService,
  AccountRepository,
  EmailVerificationRepository,
  PasswordResetRepository,
  SessionRepository,
} from '../auth/types';
import type { AccountSettingsRepository } from '../account-settings';
import type { BugReportRepository } from '../bug-reports/types';
import type { CharacterDeletionGate } from '../characters/presence-gate';
import type { CharacterSaveBarrier } from '../characters/save-barrier';
import type { CharacterRepository } from '../characters/types';
import type { HallOfFameRepository } from '../fame/types';
import type { GuestDoor, GuestRepository } from '../guests/types';
import type { InventoryRepository } from '../inventory/types';
import type { Logger } from '../logger';
import type { MaintenanceMonitor } from '../maintenance/types';
import type { Mailer, PasswordResetEmailComposer, VerificationEmailComposer } from '../mail';
import type { ServerMetrics } from '../metrics';
import type { ModerationRepository } from '../moderation/types';

/** Fixed-window limit: at most `max` hits per `windowS` seconds per key. */
export interface RateLimitRule {
  readonly max: number;
  readonly windowS: number;
}

/** Defaults in docs/milestones/M1.md §3.9 (`DEFAULT_HTTP_RATE_LIMITS` in http/rate-limit.ts). */
export interface HttpRateLimits {
  readonly registerPerIp: RateLimitRule;
  readonly loginPerIp: RateLimitRule;
  /**
   * Failed logins of one e-mail from one address (`clientLoginKey`); a successful login clears it. Strict, because it stops only the one who
   * guesses (login-attempts.ts).
   */
  readonly loginFailuresPerEmailAndIp: RateLimitRule;
  /** Failed logins of one e-mail from everywhere: much higher, or anybody could lock the owner out. */
  readonly loginFailuresPerEmail: RateLimitRule;
  readonly refreshPerIp: RateLimitRule;
  readonly createCharacterPerAccount: RateLimitRule;
  /** M4.1: POST /api/auth/verify-email (unauthenticated, so per IP). */
  readonly verifyEmailPerIp: RateLimitRule;
  /** P1: POST /api/auth/password-reset/request per client IP key (the only 429 of that route). */
  readonly passwordResetRequestPerIp: RateLimitRule;
  /** P1: POST /api/auth/password-reset/confirm per client IP key. */
  readonly passwordResetConfirmPerIp: RateLimitRule;
  /** P1: POST /api/bug-report per account (Bearer); gm and admin have no limit. */
  readonly bugReportPerAccount: RateLimitRule;
  /** M4.11: DELETE /api/characters/:id per account (Bearer; wrong names count too). */
  readonly deleteCharacterPerAccount: RateLimitRule;
  /** M4.16: GET /api/settings per account (Bearer). */
  readonly settingsReadPerAccount: RateLimitRule;
  /** M4.16: PUT /api/settings per account (Bearer). */
  readonly settingsWritePerAccount: RateLimitRule;
  /** M4.19: GET /api/hall-of-fame per account (Bearer). */
  readonly hallOfFamePerAccount: RateLimitRule;
  /** G1: POST /api/guest per address (`clientLoginKey`: IPv6 by its /48). */
  readonly guestPerIp: RateLimitRule;
}

/**
 * P1 password reset settings (config PASSWORD_RESET_* / PUBLIC_BASE_URL, ADR 0018). The
 * per-account send limits are built from `cooldownS` / `maxPerDay` and are NOT multiplied by
 * HTTP_RATE_LIMIT_SCALE.
 */
export interface PasswordResetSettings {
  /** False when the mailer is `disabled` (meta `passwordReset.enabled`; requests send nothing). */
  readonly enabled: boolean;
  readonly tokenTtlS: number;
  readonly publicBaseUrl: string;
  /** At most 1 reset e-mail per account per this many seconds. */
  readonly cooldownS: number;
  /** At most this many reset e-mails per account per 24 h. */
  readonly maxPerDay: number;
}

/**
 * M4.1 e-mail verification settings (config EMAIL_VERIFICATION_* / EMAIL_RESEND_* /
 * PUBLIC_BASE_URL). The per-account send limits are built from `resendCooldownS` and
 * `resendMaxPerDay` and are NOT multiplied by HTTP_RATE_LIMIT_SCALE (they are per account).
 */
export interface EmailVerificationSettings {
  readonly required: boolean;
  readonly tokenTtlS: number;
  readonly publicBaseUrl: string;
  /** At most 1 verification e-mail per account per this many seconds. */
  readonly resendCooldownS: number;
  /** At most this many verification e-mails per account per 24 h. */
  readonly resendMaxPerDay: number;
}

export interface ApiSettings {
  readonly serverVersion: string;
  readonly refreshTokenTtlS: number;
  readonly refreshReuseGraceS: number;
  readonly cookieSecure: 'auto' | 'true' | 'false';
  readonly rateLimits: HttpRateLimits;
  /** M4.1. */
  readonly emailVerification: EmailVerificationSettings;
  /** P1. */
  readonly passwordReset: PasswordResetSettings;
}

export interface GuestApiDeps {
  readonly repository: GuestRepository;
  /** The room's own (`ModerationRepository.guests`): the switch of the staff and GUESTS_MAX. */
  readonly door: Pick<GuestDoor, 'open' | 'max'>;
  /** GUESTS_PER_DAY. */
  readonly perDay: number;
}

export interface ApiDeps {
  readonly accounts: AccountRepository;
  readonly sessions: SessionRepository;
  readonly characters: CharacterRepository;
  /** M6.5 (ADR 0084): what the characters of the list wear; absent (HTTP-only tests) = it does not say. */
  readonly inventory?: Pick<InventoryRepository, 'equippedOf'>;
  readonly tokens: AccessTokenService;
  readonly content: ContentBundle;
  readonly metrics: ServerMetrics;
  readonly logger: Logger;
  readonly settings: ApiSettings;
  /** Wall clock in epoch ms (injectable for tests). Default `Date.now`. */
  readonly now?: () => number;
  /** Password hashing; default argon2id (`createPasswordHasher`). Tests may inject a cheap one. */
  readonly passwords?: PasswordHasher;
  /** M4.1: verification tokens. */
  readonly emailVerifications: EmailVerificationRepository;
  /** M4.1: outgoing e-mail (SMTP, dev log, disabled; tests: `createRecordingMailer`). */
  readonly mailer: Mailer;
  /** M4.1: renders the verification e-mail (`buildVerificationEmail` bound to the catalog). */
  readonly composeVerificationEmail: VerificationEmailComposer;
  /** P1: password reset tokens. */
  readonly passwordResets: PasswordResetRepository;
  /** P1: renders the password reset e-mail (`buildPasswordResetEmail` bound to the catalog). */
  readonly composePasswordResetEmail: PasswordResetEmailComposer;
  /** P1: bug report storage. */
  readonly bugReports: BugReportRepository;
  /**
   * Staff roles (bug reports without a limit) and the way to the room when a password changes (it must be the room's own
   * repository); absent (HTTP-only tests) = nobody is staff, there is no room.
   */
  readonly moderation?: Pick<ModerationRepository, 'staffStatusOf' | 'passwordChanges'>;
  /** G1 (ADR 0098): guests; absent (HTTP-only tests) or without `content.guests` = this server has none. */
  readonly guests?: GuestApiDeps;
  /** M4.16 (ADR 0056): settings that follow the player. */
  readonly accountSettings: AccountSettingsRepository;
  /** M4.19 (ADR 0065): „Síň slávy“. */
  readonly hallOfFame: HallOfFameRepository;
  /**
   * M4.2 §7.2: `GET /api/characters` waits (at most `LEAVE_SAVE_WAIT_MS`) for leave saves of the
   * account. `createGameServer` always sets it to the zone room's barrier (one per process); a
   * router built without it (HTTP-only tests) lists immediately.
   */
  readonly saveBarrier?: CharacterSaveBarrier;
  /**
   * M4.11 (ADR 0042): the process' character deletion gate (presence in the zone, 409
   * `character_online`). `createGameServer` passes the room's gate; absent (HTTP-only tests) = a
   * private gate with no source (nobody present).
   */
  readonly characterGate?: CharacterDeletionGate;
  /**
   * P1.2 (docs/milestones/P1.2.md §5.5): the open maintenance window for `GET /api/meta`
   * (`maintenance`). `createGameServer` passes the room's monitor; absent = `maintenance: null`.
   */
  readonly maintenance?: MaintenanceMonitor;
}
