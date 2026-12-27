/**
 * Same-origin HTTP client for the game API (`/api/*`, see docs/milestones/M1.md §3). Requests go
 * through the public entrypoint (nginx in prod, Vite proxy in dev). Responses are parsed with the
 * protocol schemas; every failure becomes an `ApiError` carrying an i18n key for the UI.
 */
import {
  API_ROUTES,
  AccountSettingsResponseSchema,
  BugReportResponseSchema,
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  CharacterListResponseSchema,
  CreateCharacterResponseSchema,
  GuestAccountResponseSchema,
  GuestResponseSchema,
  NameCharacterResponseSchema,
  characterNamePath,
  characterPath,
  HallOfFameResponseSchema,
  HttpErrorBodySchema,
  MeResponseSchema,
  MetaResponseSchema,
  RegisterResponseSchema,
  SessionResponseSchema,
  VerifyEmailResponseSchema,
  type AccountSettingsResponse,
  type BugReportRequest,
  type BugReportResponse,
  type CharacterListResponse,
  type CreateCharacterRequest,
  type CreateCharacterResponse,
  type CredentialsRequest,
  type DeleteCharacterRequest,
  type GuestAccountResponse,
  type GuestRequest,
  type GuestResponse,
  type HallOfFameResponse,
  type MeResponse,
  type MetaResponse,
  type NameCharacterResponse,
  type PasswordResetConfirmRequest,
  type PasswordResetRequest,
  type PutAccountSettingsRequest,
  type RegisterResponse,
  type SessionResponse,
  type VerifyEmailRequest,
  type VerifyEmailResponse,
} from '@ronnage/protocol';
import { SERVER_UNAVAILABLE_KEY } from '../net/errors';

export type ApiErrorParams = Record<string, string | number>;

/** Code of an `ApiError` that never reached the API (offline, DNS, proxy without upstream). */
export const NETWORK_ERROR_CODE = 'network';
/** Code of an `ApiError` for a response the client could not understand. */
export const INVALID_RESPONSE_CODE = 'invalid_response';
const SERVER_ERROR_KEY = 'error.server_error';

/**
 * A failed API call. `code` is the server's `HttpErrorName` (e.g. `invalid_credentials`) or one
 * of the client-side codes above; `status` is 0 when no HTTP response arrived.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly i18nKey: string,
    readonly params?: ApiErrorParams,
  ) {
    super(`API error ${status} ${code}`);
    this.name = 'ApiError';
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** Structural view of a Zod schema (the client does not depend on zod directly). */
export interface ResponseParser<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  /** Defaults to the global `fetch`. */
  fetch?: FetchLike;
  /** Prefix for the API routes; empty = same origin as the page. */
  baseUrl?: string;
}

interface RequestSpec<T> {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  body?: unknown;
  accessToken?: string;
  /** Cookie-authenticated endpoint: send the anti-CSRF header. */
  csrf?: boolean;
  /** M4.16: the request survives the end of the page (bodies up to 64 kB). */
  keepalive?: boolean;
  /** Omitted for endpoints answering 204. */
  schema?: ResponseParser<T>;
}

/** Statuses meaning "the API is not reachable right now" when the body is not an API error. */
const UNAVAILABLE_STATUSES = new Set([502, 503, 504]);

export class ApiClient {
  private readonly fetchFn: FetchLike;
  private readonly baseUrl: string;

  constructor(options: ApiClientOptions = {}) {
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.baseUrl = options.baseUrl ?? '';
  }

  /** 201; the caller logs in afterwards (no auto-login on the server). */
  register(credentials: CredentialsRequest): Promise<RegisterResponse> {
    return this.request({
      method: 'POST',
      path: API_ROUTES.register,
      body: credentials,
      schema: RegisterResponseSchema,
    });
  }

  /** Sets the httpOnly refresh cookie and returns the access token. */
  login(credentials: CredentialsRequest): Promise<SessionResponse> {
    return this.request({
      method: 'POST',
      path: API_ROUTES.login,
      body: credentials,
      schema: SessionResponseSchema,
    });
  }

  /** G1: a new guest with his one character, signed in like after a login. */
  startGuest(guest: GuestRequest): Promise<GuestResponse> {
    return this.request({
      method: 'POST',
      path: API_ROUTES.guest,
      body: guest,
      csrf: true,
      schema: GuestResponseSchema,
    });
  }

  /** G1: a guest asks for an account; the link in the e-mail makes it one (`account.pendingEmail`). */
  askForAccount(
    accessToken: string,
    credentials: CredentialsRequest,
  ): Promise<GuestAccountResponse> {
    return this.request({
      method: 'POST',
      path: API_ROUTES.guestAccount,
      accessToken,
      body: credentials,
      schema: GuestAccountResponseSchema,
    });
  }

  /** Rotates the refresh cookie; `409 refresh_conflict` when another tab rotated it moments ago. */
  refresh(): Promise<SessionResponse> {
    return this.request({
      method: 'POST',
      path: API_ROUTES.refresh,
      csrf: true,
      schema: SessionResponseSchema,
    });
  }

  /** Revokes the refresh family and clears the cookie (idempotent, 204). */
  async logout(): Promise<void> {
    await this.request<undefined>({ method: 'POST', path: API_ROUTES.logout, csrf: true });
  }

  /** M4.1: the current account (e.g. to re-check `emailVerified` after the player clicked the link). */
  me(accessToken: string): Promise<MeResponse> {
    return this.request({
      method: 'GET',
      path: API_ROUTES.me,
      accessToken,
      schema: MeResponseSchema,
    });
  }

  /**
   * M4.1: confirms the e-mail with the one-time token from the link. No auth and no CSRF header
   * (the token itself is the credential); `already_verified` when the link was used before.
   */
  verifyEmail(token: string): Promise<VerifyEmailResponse> {
    const body: VerifyEmailRequest = { token };
    return this.request({
      method: 'POST',
      path: API_ROUTES.verifyEmail,
      body,
      schema: VerifyEmailResponseSchema,
    });
  }

  /**
   * M4.1: sends a new verification link (older links stop working). 204, also when the account is
   * already verified (then no mail); `429 rate_limited {retryAfterS}` while cooling down.
   */
  async resendVerification(accessToken: string): Promise<void> {
    await this.request<undefined>({
      method: 'POST',
      path: API_ROUTES.resendVerification,
      accessToken,
    });
  }

  /**
   * P1 (ADR 0018): asks for a password reset link. No auth, no CSRF header. Always `204` (also
   * for an unknown address: the answer never reveals whether an account exists); `429
   * rate_limited` from the per-IP limit.
   */
  async requestPasswordReset(email: string): Promise<void> {
    const body: PasswordResetRequest = { email };
    await this.request<undefined>({ method: 'POST', path: API_ROUTES.passwordResetRequest, body });
  }

  /**
   * P1 (ADR 0018): sets a new password with the one-time token from the reset link (`204`). Errors:
   * `reset_token_invalid` (400), `reset_token_expired` (410), `password_too_short/long` (400 with
   * params). Every refresh session of the account is revoked by the server.
   */
  async confirmPasswordReset(token: string, password: string): Promise<void> {
    const body: PasswordResetConfirmRequest = { token, password };
    await this.request<undefined>({ method: 'POST', path: API_ROUTES.passwordResetConfirm, body });
  }

  /** P1 (ADR 0019): stores an in-game bug report (`201 {id}`); `429` per account. */
  submitBugReport(accessToken: string, body: BugReportRequest): Promise<BugReportResponse> {
    return this.request({
      method: 'POST',
      path: API_ROUTES.bugReport,
      accessToken,
      body,
      schema: BugReportResponseSchema,
    });
  }

  /** M4.16 (ADR 0056): every settings section stored for the account and its characters. */
  accountSettings(accessToken: string): Promise<AccountSettingsResponse> {
    return this.request({
      method: 'GET',
      path: API_ROUTES.accountSettings,
      accessToken,
      schema: AccountSettingsResponseSchema,
    });
  }

  /** M4.16: stores changed sections; the answer is what is stored now for each of them. */
  putAccountSettings(
    accessToken: string,
    body: PutAccountSettingsRequest,
  ): Promise<AccountSettingsResponse> {
    return this.request({
      method: 'PUT',
      path: API_ROUTES.accountSettings,
      accessToken,
      body,
      keepalive: true,
      schema: AccountSettingsResponseSchema,
    });
  }

  /** M4.19 (ADR 0065): the best characters and the place of `characterId`. */
  hallOfFame(accessToken: string, characterId: string): Promise<HallOfFameResponse> {
    return this.request({
      method: 'GET',
      path: `${API_ROUTES.hallOfFame}?character=${encodeURIComponent(characterId)}`,
      accessToken,
      schema: HallOfFameResponseSchema,
    });
  }

  meta(): Promise<MetaResponse> {
    return this.request({ method: 'GET', path: API_ROUTES.meta, schema: MetaResponseSchema });
  }

  listCharacters(accessToken: string): Promise<CharacterListResponse> {
    return this.request({
      method: 'GET',
      path: API_ROUTES.characters,
      accessToken,
      schema: CharacterListResponseSchema,
    });
  }

  createCharacter(
    accessToken: string,
    character: CreateCharacterRequest,
  ): Promise<CreateCharacterResponse> {
    return this.request({
      method: 'POST',
      path: API_ROUTES.characters,
      accessToken,
      body: character,
      schema: CreateCharacterResponseSchema,
    });
  }

  /** G1: the own name of a character that still has a given one, once. */
  nameCharacter(
    accessToken: string,
    characterId: string,
    name: string,
  ): Promise<NameCharacterResponse> {
    return this.request({
      method: 'POST',
      path: characterNamePath(characterId),
      accessToken,
      body: { name },
      schema: NameCharacterResponseSchema,
    });
  }

  /**
   * M4.11 (ADR 0042): deletes one character of the account (`204`). `confirmName` is what the
   * player typed. Errors: `character_confirm_mismatch` (400), `not_found` (404), `character_online`
   * (409), `rate_limited` (429), `email_not_verified` (403).
   */
  async deleteCharacter(
    accessToken: string,
    characterId: string,
    confirmName: string,
  ): Promise<void> {
    const body: DeleteCharacterRequest = { confirmName };
    await this.request<undefined>({
      method: 'DELETE',
      path: characterPath(characterId),
      accessToken,
      body,
    });
  }

  private async request<T>(spec: RequestSpec<T>): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (spec.body !== undefined) headers['Content-Type'] = 'application/json';
    if (spec.csrf) headers[CSRF_HEADER] = CSRF_HEADER_VALUE;
    if (spec.accessToken) headers.Authorization = `Bearer ${spec.accessToken}`;

    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}${spec.path}`, {
        method: spec.method,
        headers,
        body: spec.body === undefined ? undefined : JSON.stringify(spec.body),
        credentials: 'same-origin',
        cache: 'no-store',
        ...(spec.keepalive ? { keepalive: true } : {}),
      });
    } catch {
      throw new ApiError(0, NETWORK_ERROR_CODE, SERVER_UNAVAILABLE_KEY);
    }

    if (!response.ok) throw await errorFromResponse(response);
    if (!spec.schema) return undefined as T;

    const parsed = spec.schema.safeParse(await readJson(response));
    if (!parsed.success) {
      throw new ApiError(response.status, INVALID_RESPONSE_CODE, SERVER_ERROR_KEY);
    }
    return parsed.data;
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return undefined;
  }
}

/** Maps a non-2xx response to an `ApiError` (API error body, or a proxy/infra failure). */
export async function errorFromResponse(response: Response): Promise<ApiError> {
  const body = HttpErrorBodySchema.safeParse(await readJson(response));
  if (body.success) {
    const { code, i18nKey, params } = body.data.error;
    return new ApiError(response.status, code, i18nKey, params);
  }
  if (UNAVAILABLE_STATUSES.has(response.status)) {
    return new ApiError(response.status, NETWORK_ERROR_CODE, SERVER_UNAVAILABLE_KEY);
  }
  return new ApiError(response.status, INVALID_RESPONSE_CODE, SERVER_ERROR_KEY);
}
