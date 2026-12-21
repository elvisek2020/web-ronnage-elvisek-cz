/**
 * HTTP API contract (M1): routes, request/response schemas, error table and credential rules.
 * Shared by the server (validation) and the client (pre-validation, response parsing).
 * Request schemas are strict (the server validates untrusted input); response schemas are
 * lenient `z.object`s so an older client tolerates new fields.
 */
import { z } from 'zod';
import { PROTOCOL_LIMITS } from './client-messages';

/** Full paths as seen by the browser (the server mounts its router at API_PATH_PREFIX). */
export const API_ROUTES = {
  register: '/api/auth/register',
  login: '/api/auth/login',
  refresh: '/api/auth/refresh',
  logout: '/api/auth/logout',
  meta: '/api/meta',
  characters: '/api/characters',
} as const;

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
  /** Registration only (no e-mail verification in M1, see ADR 0005). */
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
  if (
    codePointLength(email) > AUTH_LIMITS.emailMaxLength ||
    !EmailFormat.safeParse(email).success
  ) {
    return { ok: false, error: 'email_invalid' };
  }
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
  return { ok: true, email, password };
}

// --- responses --------------------------------------------------------------------------

export const AccountViewSchema = z.object({ id: z.uuid(), email: z.string() });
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
});
export type CharacterSummary = z.output<typeof CharacterSummarySchema>;

/** GET /api/characters (Bearer). */
export const CharacterListResponseSchema = z.object({
  characters: z.array(CharacterSummarySchema),
  maxCharacters: z.number().int().positive(),
});
export type CharacterListResponse = z.output<typeof CharacterListResponseSchema>;

/** POST /api/characters (Bearer). Name rules: `validateCharacterName` in @ronnage/shared. */
export const CreateCharacterRequestSchema = z.strictObject({
  name: RawField,
  classId: z.string().max(PROTOCOL_LIMITS.maxContentRefLength),
});
export type CreateCharacterRequest = z.output<typeof CreateCharacterRequestSchema>;

/** 201 from POST /api/characters. */
export const CreateCharacterResponseSchema = z.object({ character: CharacterSummarySchema });
export type CreateCharacterResponse = z.output<typeof CreateCharacterResponseSchema>;

export const PlayableClassSchema = z.object({
  id: z.string(),
  nameKey: z.string(),
  descriptionKey: z.string(),
  /** CSS hex colour (`#rrggbb`) used to tint the placeholder figure. */
  color: z.string(),
});
export type PlayableClass = z.output<typeof PlayableClassSchema>;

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
});
export type MetaResponse = z.output<typeof MetaResponseSchema>;
