/**
 * HTTP API contract (M1): routes, request/response schemas, error table and credential rules.
 * Shared by the server (validation) and the client (pre-validation, response parsing).
 * Request schemas are strict (the server validates untrusted input); response schemas are
 * lenient `z.object`s so an older client tolerates new fields.
 */
import { z } from 'zod';
import { AppearanceSelectionSchema } from './appearance';
import { PROTOCOL_LIMITS } from './client-messages';
import { MaintenanceInfoSchema } from './maintenance';

/** Full paths as seen by the browser (the server mounts its router at API_PATH_PREFIX). */
export const API_ROUTES = {
  register: '/api/auth/register',
  login: '/api/auth/login',
  refresh: '/api/auth/refresh',
  logout: '/api/auth/logout',
  meta: '/api/meta',
  characters: '/api/characters',
  /**
   * M4.11 (ADR 0042, docs/milestones/M4.11.md §7): `DELETE` one character of the account (Bearer,
   * body `DeleteCharacterRequest`). Express route pattern; build a concrete URL with
   * `characterPath(id)`.
   */
  character: '/api/characters/:characterId',
  /** G1 (guest.ts): `POST` the own name of a character that still has a given one (Bearer). Build a URL with `characterNamePath(id)`. */
  characterName: '/api/characters/:characterId/name',
  /** M4.1: current account (Bearer), e.g. to re-check `emailVerified`. */
  me: '/api/auth/me',
  /** M4.1: confirms an e-mail address with the one-time token from the verification link (no auth). */
  verifyEmail: '/api/auth/verify-email',
  /** M4.1: sends a new verification link (Bearer); 204 also when already verified. */
  resendVerification: '/api/auth/resend-verification',
  /**
   * P1 (ADR 0018): asks for a password reset link `{email}`. No auth; always 204 (also for an
   * unknown address), so it never reveals whether an account exists. 429 only from the per-IP limit.
   */
  passwordResetRequest: '/api/auth/password-reset/request',
  /** P1 (ADR 0018): sets a new password with the one-time token from the reset link (no auth). */
  passwordResetConfirm: '/api/auth/password-reset/confirm',
  /** P1 (ADR 0019): in-game bug report (Bearer). */
  bugReport: '/api/bug-report',
  /** M4.16 (ADR 0056): `GET` and `PUT` of the settings that belong to the account (Bearer). */
  accountSettings: '/api/settings',
  /** M4.19 (ADR 0065): `GET` the best characters (Bearer), see hall-of-fame.ts. */
  hallOfFame: '/api/hall-of-fame',
  /** G1 (ADR 0098, guest.ts): `POST` starts a game as a guest: account, character and session at once (no auth, sets the cookie). */
  guest: '/api/guest',
  /** G1: `POST` e-mail and password of the account a guest wants (Bearer of a guest). */
  guestAccount: '/api/guest/account',
} as const;

// --- e-mail verification (M4.1, ADR 0011) ---------------------------------------------------

/**
 * SPA route of the link in the verification e-mail: `${PUBLIC_BASE_URL}/verify-email#token=…`.
 * The token travels in the URL fragment, which browsers never send: it cannot reach the nginx
 * access log, a reverse proxy log or a Referer header. The page POSTs the token to
 * `API_ROUTES.verifyEmail`; nothing is verified on a GET (mail scanners prefetch links).
 */
export const VERIFY_EMAIL_PATH = '/verify-email';
/** Fragment parameter (`#token=…`) of the verification link that carries the token. */
export const VERIFY_EMAIL_TOKEN_PARAM = 'token';
/** Verification token: 32 random bytes, base64url without padding = 43 characters. */
export const EMAIL_VERIFICATION_TOKEN_LENGTH = 43;
export const EMAIL_VERIFICATION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** True when `token` has the shape of a verification token (cheap check before any DB access). */
export function isEmailVerificationTokenFormat(token: string): boolean {
  return EMAIL_VERIFICATION_TOKEN_PATTERN.test(token);
}

/** The verification link (server builds it; tests and tools parse it). `baseUrl` has no trailing slash. */
export function emailVerificationLink(baseUrl: string, token: string): string {
  return `${baseUrl}${VERIFY_EMAIL_PATH}#${VERIFY_EMAIL_TOKEN_PARAM}=${token}`;
}

// --- password reset (P1, ADR 0018) -----------------------------------------------------------

/**
 * SPA route of the link in the password reset e-mail: `${PUBLIC_BASE_URL}/reset-password#token=…`.
 * Same rules as the verification link: the token travels in the URL fragment (never sent to
 * nginx, proxies or a Referer) and the page POSTs it with the new password to
 * `API_ROUTES.passwordResetConfirm`; opening the link changes nothing.
 */
export const RESET_PASSWORD_PATH = '/reset-password';
/** Fragment parameter (`#token=…`) of the reset link. */
export const RESET_PASSWORD_TOKEN_PARAM = 'token';
/** Reset token: 32 random bytes, base64url without padding = 43 characters (like verification). */
export const PASSWORD_RESET_TOKEN_LENGTH = 43;
export const PASSWORD_RESET_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** True when `token` has the shape of a reset token (cheap check before any DB access). */
export function isPasswordResetTokenFormat(token: string): boolean {
  return PASSWORD_RESET_TOKEN_PATTERN.test(token);
}

/** The reset link (server builds it; tests and tools parse it). `baseUrl` has no trailing slash. */
export function passwordResetLink(baseUrl: string, token: string): string {
  return `${baseUrl}${RESET_PASSWORD_PATH}#${RESET_PASSWORD_TOKEN_PARAM}=${token}`;
}

/** Wire-level credential limits (not game balance). Lengths count Unicode code points. */
export const AUTH_LIMITS = {
  emailMaxLength: 254,
  passwordMinLength: 10,
  passwordMaxLength: 128,
  /** Hard cap of any raw string field before validation (cheap DoS guard). */
  rawFieldMaxLength: 1024,
} as const;

/** httpOnly refresh cookie; only sent to `/api/auth/*` (refresh, logout). */
export const REFRESH_COOKIE_NAME = 'ronnage_rt';
export const REFRESH_COOKIE_PATH = '/api/auth';

/**
 * Anti-CSRF header required on the cookie-authenticated endpoints (refresh, logout) in addition
 * to `SameSite=Strict`: a cross-site page cannot set a custom header without a CORS preflight,
 * and the server allows no cross-origin requests.
 */
export const CSRF_HEADER = 'x-ronnage-csrf';
export const CSRF_HEADER_VALUE = '1';

/** Canonical form of an e-mail address: NFC, trimmed, lower-cased (stored and compared like this). */
export function normalizeEmail(raw: string): string {
  return raw.normalize('NFC').trim().toLowerCase();
}

/** Number of Unicode code points (what the password limits count). */
export function codePointLength(value: string): number {
  return [...value].length;
}

// --- errors -----------------------------------------------------------------------------

export type HttpErrorParams = Record<string, string | number>;

export interface HttpErrorDef {
  status: number;
  i18nKey: string;
}

/**
 * Every error the API returns, as `{ error: { code: <name>, i18nKey, params? } }` with `status`.
 * Every i18nKey must exist in content/i18n/cs.yaml (content-build checks this). Params noted in
 * comments are always sent for that error.
 */
export const HTTP_ERRORS = {
  /** Malformed JSON / body shape / unknown fields. */
  invalid_request: { status: 400, i18nKey: 'error.invalid_message' },
  email_invalid: { status: 400, i18nKey: 'error.email_invalid' },
  /** params: { min } */
  password_too_short: { status: 400, i18nKey: 'error.password_too_short' },
  /** params: { max } */
  password_too_long: { status: 400, i18nKey: 'error.password_too_long' },
  /** Registration only (ADR 0005 §7). */
  email_taken: { status: 409, i18nKey: 'error.email_taken' },
  /** Login: unknown e-mail and wrong password are indistinguishable (same body, same timing). */
  invalid_credentials: { status: 401, i18nKey: 'error.invalid_credentials' },
  account_banned: { status: 403, i18nKey: 'error.account_banned' },
  /** Missing, malformed or expired `Authorization: Bearer <access token>`. */
  unauthorized: { status: 401, i18nKey: 'error.unauthorized' },
  /** Refresh cookie missing, unknown, expired, revoked or reused (family revoked). */
  session_expired: { status: 401, i18nKey: 'error.session_expired' },
  /**
   * The refresh token was rotated moments ago by a concurrent request (another tab). Nothing is
   * revoked; the client waits ~0.5 s and retries once (the browser has the new cookie by then).
   */
  refresh_conflict: { status: 409, i18nKey: 'error.session_expired' },
  /** Missing anti-CSRF header on refresh/logout. */
  csrf_failed: { status: 403, i18nKey: 'error.invalid_message' },
  /** params: { retryAfterS }; also sent as the `Retry-After` header. */
  rate_limited: { status: 429, i18nKey: 'error.too_many_attempts' },
  /** params: { min, max } */
  character_name_invalid: { status: 400, i18nKey: 'error.character_name_invalid' },
  character_name_reserved: { status: 400, i18nKey: 'error.character_name_reserved' },
  character_name_taken: { status: 409, i18nKey: 'error.character_name_taken' },
  /** params: { max } */
  character_limit_reached: { status: 409, i18nKey: 'error.character_limit_reached' },
  class_unknown: { status: 400, i18nKey: 'error.class_unknown' },
  not_found: { status: 404, i18nKey: 'error.not_found' },
  server_error: { status: 500, i18nKey: 'error.server_error' },
  /**
   * M4.1: the account has not confirmed its e-mail yet (GET/POST /api/characters). Login, refresh,
   * logout, `me` and `resend-verification` still work for such an account.
   */
  email_not_verified: { status: 403, i18nKey: 'error.email_not_verified' },
  /** M4.1: unknown, malformed or superseded (a newer link was sent) verification token. */
  verification_token_invalid: { status: 400, i18nKey: 'error.verification_token_invalid' },
  /** M4.1: the verification token exists but its validity (EMAIL_VERIFICATION_TTL_S) ended. */
  verification_token_expired: { status: 410, i18nKey: 'error.verification_token_expired' },
  /**
   * M4.3: the requested appearance names an unknown slot or option, an option the class may not
   * use, or a deprecated option. params: `{ slot }` when one slot is to blame.
   */
  appearance_invalid: { status: 400, i18nKey: 'error.appearance_invalid' },
  /**
   * P1 (ADR 0018): unknown, malformed, already used or superseded (a newer link was sent) password
   * reset token. Unlike verification there is no "already done" answer: a used link is just invalid.
   */
  reset_token_invalid: { status: 400, i18nKey: 'error.reset_token_invalid' },
  /** P1: the reset token exists but its validity (PASSWORD_RESET_TTL_S) ended. */
  reset_token_expired: { status: 410, i18nKey: 'error.reset_token_expired' },
  /**
   * M4.11 (ADR 0042): DELETE /api/characters/:id while the character is in the zone (playing,
   * combat-logout linger, waiting for a reconnect, or still despawning).
   */
  character_online: { status: 409, i18nKey: 'error.character_online' },
  /** M4.11: `confirmName` does not match the character's name (`confirmNameMatches`). */
  character_confirm_mismatch: { status: 400, i18nKey: 'error.character_confirm_mismatch' },
  /** G1 (ADR 0098): the staff closed the door for guests, or this server has none (GUESTS_MAX=0). */
  guest_closed: { status: 403, i18nKey: 'error.guest_closed' },
  /** G1: enough new guests for today (GUESTS_PER_DAY), or as many are kept as may be. No `retryAfterS`: nobody knows. */
  guest_limit: { status: 429, i18nKey: 'error.guest_limit' },
  /** G1: a guest asked for something that needs an account (every Bearer route that does not say `guests: 'allow'`). */
  guest_not_allowed: { status: 403, i18nKey: 'error.guest_not_allowed' },
  /** G1: `POST /api/guest/account` of an account that is one of a player already. */
  not_a_guest: { status: 409, i18nKey: 'error.not_a_guest' },
  /** G1: `POST /api/characters/:characterId/name` of a character whose name is not a given one. */
  name_already_chosen: { status: 409, i18nKey: 'error.name_already_chosen' },
} as const satisfies Record<string, HttpErrorDef>;

export type HttpErrorName = keyof typeof HTTP_ERRORS;

export const HttpErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    i18nKey: z.string(),
    params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  }),
});
export type HttpErrorBody = z.output<typeof HttpErrorBodySchema>;

export function httpErrorBody(name: HttpErrorName, params?: HttpErrorParams): HttpErrorBody {
  const { i18nKey } = HTTP_ERRORS[name];
  return { error: params ? { code: name, i18nKey, params } : { code: name, i18nKey } };
}

// --- credentials ------------------------------------------------------------------------

const RawField = z.string().max(AUTH_LIMITS.rawFieldMaxLength);

/** Body of register and login (strict: unknown keys are rejected as `invalid_request`). */
export const CredentialsRequestSchema = z.strictObject({ email: RawField, password: RawField });
export type CredentialsRequest = z.output<typeof CredentialsRequestSchema>;
export const RegisterRequestSchema = CredentialsRequestSchema;
export const LoginRequestSchema = CredentialsRequestSchema;

const EmailFormat = z.email();

export type CredentialsCheck =
  | { ok: true; email: string; password: string }
  | { ok: false; error: HttpErrorName; params?: HttpErrorParams };

/**
 * Field rules shared by client and server. `register` checks the e-mail format and the password
 * policy; `login` only normalises the e-mail (a wrong format or length simply cannot match an
 * account, so it ends as `invalid_credentials` on the server, never as a policy hint).
 * Passwords are never trimmed or normalised.
 */
export function checkCredentials(
  input: CredentialsRequest,
  mode: 'register' | 'login',
): CredentialsCheck {
  const email = normalizeEmail(input.email);
  const { password } = input;
  if (mode === 'login') return { ok: true, email, password };
  if (!isEmailFormat(email)) return { ok: false, error: 'email_invalid' };
  const policy = checkPassword(password);
  if (!policy.ok) return policy;
  return { ok: true, email, password };
}

/** True when a normalised e-mail has a valid format and length (registration rules). */
export function isEmailFormat(normalizedEmail: string): boolean {
  return (
    codePointLength(normalizedEmail) <= AUTH_LIMITS.emailMaxLength &&
    EmailFormat.safeParse(normalizedEmail).success
  );
}

export type PasswordCheck =
  | { ok: true }
  | { ok: false; error: 'password_too_short' | 'password_too_long'; params: HttpErrorParams };

/**
 * Password policy of a NEW password (registration, P1 password reset): code point length within
 * `AUTH_LIMITS.passwordMinLength..passwordMaxLength`. Passwords are never trimmed or normalised.
 */
export function checkPassword(password: string): PasswordCheck {
  const length = codePointLength(password);
  if (length < AUTH_LIMITS.passwordMinLength) {
    return {
      ok: false,
      error: 'password_too_short',
      params: { min: AUTH_LIMITS.passwordMinLength },
    };
  }
  if (length > AUTH_LIMITS.passwordMaxLength) {
    return {
      ok: false,
      error: 'password_too_long',
      params: { max: AUTH_LIMITS.passwordMaxLength },
    };
  }
  return { ok: true };
}

// --- responses --------------------------------------------------------------------------

export const AccountViewSchema = z.object({
  id: z.uuid(),
  /** `''` for a guest (G1): the placeholder of the database never leaves the server. */
  email: z.string(),
  /**
   * M4.1: the account confirmed its e-mail (`account.email_verified_at` is set). Reported as stored
   * even when the server does not require verification (`MetaResponse.emailVerification.required`).
   */
  emailVerified: z.boolean(),
  /**
   * G1 (ADR 0098): the account is one of a guest. `emailVerified` is false for him and means nothing: the „confirm e-mail“ screen of players
   * is not for him. Absent = a player.
   */
  guest: z.literal(true).optional(),
  /** G1: only of a guest: the address that has a link which still works. */
  pendingEmail: z.string().optional(),
});
export type AccountView = z.output<typeof AccountViewSchema>;

/** 201 from register (the client then logs in with the same credentials). */
export const RegisterResponseSchema = z.object({ account: AccountViewSchema });
export type RegisterResponse = z.output<typeof RegisterResponseSchema>;

/** 200 from login and refresh; the refresh token travels only in the httpOnly cookie. */
export const SessionResponseSchema = z.object({
  accessToken: z.string().min(1),
  /** Access token lifetime in seconds (refresh ~60 s before it ends). */
  expiresInS: z.number().int().positive(),
  account: AccountViewSchema,
});
export type SessionResponse = z.output<typeof SessionResponseSchema>;

export const CharacterSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  classId: z.string(),
  level: z.number().int().positive(),
  zoneId: z.string(),
  /**
   * M4.3: the resolved appearance (every slot of the catalog, class defaults filled in for
   * characters created before M4.3), so the lobby preview can draw it.
   */
  appearance: z.record(z.string(), z.string()).default({}),
  /**
   * When the zone last saved the character, or let it in when it is still there (ISO 8601); absent = it has
   * never been played. The lobby opens with the one played last, on every device.
   */
  lastPlayedAt: z.iso.datetime().optional(),
  /**
   * M6.5 (ADR 0084): what the character holds (item ids, '' = nothing) and wears (`encodeWorn`), for the picture in the
   * lobby. Absent = the server does not say.
   */
  gear: z.object({ weapon: z.string(), offhand: z.string(), worn: z.string() }).optional(),
  /**
   * G1 (ADR 0098): the name is one the server gave (content/guests.yaml): whoever plays under it cannot write. A player chooses his own with
   * `API_ROUTES.characterName` before he enters. Absent = an own name.
   */
  nameGiven: z.literal(true).optional(),
});
export type CharacterSummary = z.output<typeof CharacterSummarySchema>;

/** GET /api/characters (Bearer). */
export const CharacterListResponseSchema = z.object({
  characters: z.array(CharacterSummarySchema),
  /** 1 for a guest (G1). */
  maxCharacters: z.number().int().positive(),
});
export type CharacterListResponse = z.output<typeof CharacterListResponseSchema>;

/** POST /api/characters (Bearer). Name rules: `validateCharacterName` in @ronnage/shared. */
export const CreateCharacterRequestSchema = z.strictObject({
  name: RawField,
  classId: z.string().max(PROTOCOL_LIMITS.maxContentRefLength),
  /**
   * M4.3: chosen appearance (`slot -> option`). Optional: missing slots (or the whole field) take
   * the class defaults; unknown or disallowed choices answer `appearance_invalid`.
   */
  appearance: AppearanceSelectionSchema.optional(),
});
export type CreateCharacterRequest = z.output<typeof CreateCharacterRequestSchema>;

/** M4.11: concrete URL of one character for `DELETE` (`API_ROUTES.character`). */
export function characterPath(characterId: string): string {
  return API_ROUTES.character.replace(':characterId', encodeURIComponent(characterId));
}

/**
 * M4.11 (ADR 0042): body of `DELETE /api/characters/:characterId`. The player types the
 * character's name to confirm; the server compares it with `confirmNameMatches`. Strict: unknown
 * keys are `invalid_request`. Answers: 204, 400 `invalid_request` | `character_confirm_mismatch`,
 * 401, 403 `email_not_verified`, 404 `not_found` (unknown, foreign or already deleted id, also a
 * malformed id), 409 `character_online`, 429 `rate_limited {retryAfterS}`.
 */
export const DeleteCharacterRequestSchema = z.strictObject({ confirmName: RawField });
export type DeleteCharacterRequest = z.output<typeof DeleteCharacterRequestSchema>;

/**
 * M4.11: whether the typed confirmation equals the character's display name: NFC-normalised and
 * trimmed, otherwise exact (case-sensitive, diacritics matter). Shared by the client (enables the
 * button) and the server (the only authority).
 */
export function confirmNameMatches(typed: string, name: string): boolean {
  return typed.normalize('NFC').trim() === name.normalize('NFC');
}

/** 201 from POST /api/characters. */
export const CreateCharacterResponseSchema = z.object({ character: CharacterSummarySchema });
export type CreateCharacterResponse = z.output<typeof CreateCharacterResponseSchema>;

export const PlayableClassSchema = z.object({
  id: z.string(),
  nameKey: z.string(),
  descriptionKey: z.string(),
  /** CSS hex colour (`#rrggbb`) used to tint the placeholder figure. */
  color: z.string(),
  /** M4.3: default appearance of a new character of the class (`slot -> option`). */
  appearanceDefaults: z.record(z.string(), z.string()).default({}),
});
export type PlayableClass = z.output<typeof PlayableClassSchema>;

/** One choice of an appearance slot in `MetaResponse.appearance` (M4.3). */
export const AppearanceOptionViewSchema = z.object({
  id: z.string(),
  nameKey: z.string(),
  /** `#rrggbb` of a tint option (swatch on the creation screen). */
  color: z.string().optional(),
  /** Only these classes may pick it; absent = all. */
  classes: z.array(z.string()).optional(),
  /** Only these options of the body slot (the first one) may have it; absent = all. */
  bodies: z.array(z.string()).optional(),
});
export type AppearanceOptionView = z.output<typeof AppearanceOptionViewSchema>;

/**
 * `MetaResponse.appearance` (M4.3): the customisation catalog without render data (model parts
 * come from the client build). Deprecated options are left out (stored ones still resolve).
 */
export const AppearanceCatalogViewSchema = z.object({
  /** UI order. */
  slots: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(['body', 'part', 'tint']),
      nameKey: z.string(),
      options: z.array(AppearanceOptionViewSchema),
    }),
  ),
});
export type AppearanceCatalogView = z.output<typeof AppearanceCatalogViewSchema>;

/** `MetaResponse.emailVerification` (M4.1): what the client needs for the "confirm e-mail" screen. */
export const EmailVerificationInfoSchema = z.object({
  /**
   * EMAIL_VERIFICATION_REQUIRED. When true an account with `emailVerified: false` may only log in,
   * refresh, log out, read `me`, resend the link and verify; the client shows the verify screen.
   */
  required: z.boolean(),
  /** Seconds between two sends for one account (EMAIL_RESEND_COOLDOWN_S): the resend button cooldown. */
  resendCooldownS: z.number().int().positive(),
  /** Validity of a link in seconds (EMAIL_VERIFICATION_TTL_S), shown on the verify screen. */
  linkTtlS: z.number().int().positive(),
});
export type EmailVerificationInfo = z.output<typeof EmailVerificationInfoSchema>;

/** `MetaResponse.passwordReset` (P1, ADR 0018): whether to offer "Zapomenuté heslo?". */
export const PasswordResetInfoSchema = z.object({
  /**
   * False when the server cannot send e-mails (no SMTP in production, verification off); the
   * client then hides the link. The request endpoint answers 204 either way.
   */
  enabled: z.boolean(),
  /** Validity of a reset link in seconds (PASSWORD_RESET_TTL_S), shown after the request. */
  linkTtlS: z.number().int().positive(),
  /**
   * PASSWORD_RESET_COOLDOWN_S: the client keeps "Poslat odkaz" disabled this long after a request
   * (the server silently drops a second send to the same account within the window anyway).
   */
  resendCooldownS: z.number().int().positive(),
});
export type PasswordResetInfo = z.output<typeof PasswordResetInfoSchema>;

/** GET /api/meta (public, no auth): what the character screens need from content. */
export const MetaResponseSchema = z.object({
  serverVersion: z.string(),
  protocolVersion: z.number().int(),
  /** Sorted by id. */
  classes: z.array(PlayableClassSchema),
  /** `balance.character` (the client runs `validateCharacterName` with these rules). */
  character: z.object({
    maxPerAccount: z.number().int().positive(),
    nameMinLength: z.number().int().positive(),
    nameMaxLength: z.number().int().positive(),
    reservedNames: z.array(z.string()),
  }),
  /** M4.1 (additive). */
  emailVerification: EmailVerificationInfoSchema,
  /** M4.3: customisation catalog for the creation screen (and bots). */
  appearance: AppearanceCatalogViewSchema.default({ slots: [] }),
  /** P1 (additive; an older server without it means "no reset offered"). */
  passwordReset: PasswordResetInfoSchema.default({
    enabled: false,
    linkTtlS: 3600,
    resendCooldownS: 60,
  }),
  /**
   * P1.2 (ADR 0026, additive): the open maintenance window, or null. Built per request (the rest
   * of the meta body is static); an older server without the field means "none".
   */
  maintenance: MaintenanceInfoSchema.nullable().default(null),
  /** G1 (ADR 0098, additive): `open` = whether a new guest may start now. Absent = no guests on this server, no button. */
  guests: z.object({ open: z.boolean() }).optional(),
});
export type MetaResponse = z.output<typeof MetaResponseSchema>;

/** GET /api/auth/me (Bearer, M4.1). */
export const MeResponseSchema = z.object({ account: AccountViewSchema });
export type MeResponse = z.output<typeof MeResponseSchema>;

/**
 * POST /api/auth/verify-email body (strict). The token format is checked by the server
 * (`isEmailVerificationTokenFormat`): a wrong format answers `verification_token_invalid`, not
 * `invalid_request`, so the client shows the same "invalid link" message.
 */
export const VerifyEmailRequestSchema = z.strictObject({ token: RawField });
export type VerifyEmailRequest = z.output<typeof VerifyEmailRequestSchema>;

/**
 * 200 from POST /api/auth/verify-email. `verified`: this request confirmed the address;
 * `already_verified`: the token was already used (the address is confirmed). No account data:
 * the caller is not authenticated. The link of a guest (G1) may answer 409 `email_taken`: somebody else confirmed the address meanwhile,
 * and the guest stays one.
 */
export const VERIFY_EMAIL_STATUSES = ['verified', 'already_verified'] as const;
export type VerifyEmailStatus = (typeof VERIFY_EMAIL_STATUSES)[number];
export const VerifyEmailResponseSchema = z.object({ status: z.enum(VERIFY_EMAIL_STATUSES) });
export type VerifyEmailResponse = z.output<typeof VerifyEmailResponseSchema>;

// --- password reset (P1, ADR 0018, docs/milestones/P1.md §3) ---------------------------------

/**
 * POST /api/auth/password-reset/request body (strict). The e-mail is normalised by the server
 * (`normalizeEmail`); a malformed address is answered 204 like an unknown one (no hint).
 * Response: always `204` (or `429 rate_limited` from the per-IP limit, `400 invalid_request` for a
 * body of the wrong shape).
 */
export const PasswordResetRequestSchema = z.strictObject({ email: RawField });
export type PasswordResetRequest = z.output<typeof PasswordResetRequestSchema>;

/**
 * POST /api/auth/password-reset/confirm body (strict). Token format is checked by the server
 * (`isPasswordResetTokenFormat`, wrong format → `reset_token_invalid`); the password must pass
 * `checkPassword` (`password_too_short` / `password_too_long` with params). Success: `204`; every
 * refresh session of the account is revoked and the account counts as e-mail-verified.
 */
export const PasswordResetConfirmRequestSchema = z.strictObject({
  token: RawField,
  password: RawField,
});
export type PasswordResetConfirmRequest = z.output<typeof PasswordResetConfirmRequestSchema>;
