/**
 * HTTP API steps of a bot (M1.md §3): login, register when the account is missing, list or create
 * the character; M4.1: resend the verification e-mail and confirm a token. Node fetch, no cookies
 * (bots never refresh: the access token is only needed for the join). Error messages carry status
 * and error code only, never tokens or the password.
 */
import {
  API_ROUTES,
  CharacterListResponseSchema,
  CreateCharacterResponseSchema,
  HttpErrorBodySchema,
  MetaResponseSchema,
  RegisterResponseSchema,
  SessionResponseSchema,
  VerifyEmailResponseSchema,
  type CharacterSummary,
  type MetaResponse,
  type VerifyEmailStatus,
} from '@ronnage/protocol';
import { nameVariant } from './identity';

/** A bot step failed; `message` is short and groups well in the summary. */
export class BotFailure extends Error {
  override name = 'BotFailure';
}

const HTTP_TIMEOUT_MS = 10_000;
/** Name variants tried when the generated character name is taken. */
const MAX_NAME_ATTEMPTS = 6;

interface Result {
  status: number;
  body: unknown;
  headers: Headers;
}

/** Login result of a bot. */
export interface BotSession {
  accessToken: string;
  /** M4.1: `account.emailVerified` of the login. */
  emailVerified: boolean;
}

/** `POST /api/auth/resend-verification`: sent (204) or limited for `retryAfterS` (429). */
export type ResendResult = { sent: true } | { sent: false; retryAfterS: number };

/** `POST /api/auth/verify-email` outcome. */
export type VerifyResult = VerifyEmailStatus | 'invalid' | 'expired';

/** Dependency seam for tests (defaults to the global fetch). */
export type BotFetch = (input: string, init?: RequestInit) => Promise<Response>;

interface Schema<T> {
  safeParse(data: unknown): { success: true; data: T } | { success: false };
}

export class BotApi {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: BotFetch = fetch,
  ) {}

  private async request(
    method: 'GET' | 'POST',
    path: string,
    json?: unknown,
    bearer?: string,
  ): Promise<Result> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (json !== undefined) headers['content-type'] = 'application/json';
    if (bearer !== undefined) headers.authorization = `Bearer ${bearer}`;
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: json === undefined ? undefined : JSON.stringify(json),
        redirect: 'manual',
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.cause instanceof Error
            ? error.cause.message
            : error.message
          : String(error);
      throw new BotFailure(`${method} ${path}: request failed (${reason})`);
    }
    const text = await response.text();
    let body: unknown = null;
    if (text !== '') {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        body = null;
      }
    }
    return { status: response.status, body, headers: response.headers };
  }

  private static code(result: Result): string | undefined {
    const parsed = HttpErrorBodySchema.safeParse(result.body);
    return parsed.success ? parsed.data.error.code : undefined;
  }

  private static fail(step: string, result: Result): never {
    const code = BotApi.code(result);
    const hint = result.status === 429 ? ' (raise HTTP_RATE_LIMIT_SCALE on the server)' : '';
    throw new BotFailure(`${step}: ${result.status}${code ? ` ${code}` : ''}${hint}`);
  }

  private static parse<T>(step: string, result: Result, status: number, schema: Schema<T>): T {
    if (result.status !== status) BotApi.fail(step, result);
    const parsed = schema.safeParse(result.body);
    if (!parsed.success) throw new BotFailure(`${step}: response does not match the protocol`);
    return parsed.data;
  }

  async meta(): Promise<MetaResponse> {
    return BotApi.parse(
      'meta',
      await this.request('GET', API_ROUTES.meta),
      200,
      MetaResponseSchema,
    );
  }

  /**
   * Access token of the account; registers it first when the login says invalid_credentials
   * (login first, so reruns do not spend the per-IP registration budget).
   */
  async session(email: string, password: string): Promise<BotSession> {
    const first = await this.request('POST', API_ROUTES.login, { email, password });
    if (first.status === 200) return BotApi.toSession(first);
    if (first.status !== 401 || BotApi.code(first) !== 'invalid_credentials')
      BotApi.fail('login', first);
    const registered = await this.request('POST', API_ROUTES.register, { email, password });
    if (registered.status === 409 && BotApi.code(registered) === 'email_taken') {
      throw new BotFailure(
        'register: account exists with another password (set RONNAGE_LOADTEST_PASSWORD or use another --prefix)',
      );
    }
    BotApi.parse('register', registered, 201, RegisterResponseSchema);
    return BotApi.toSession(await this.request('POST', API_ROUTES.login, { email, password }));
  }

  private static toSession(result: Result): BotSession {
    const session = BotApi.parse('login', result, 200, SessionResponseSchema);
    return { accessToken: session.accessToken, emailVerified: session.account.emailVerified };
  }

  /** M4.1: asks for a new verification e-mail (204), or reports the cooldown (429). */
  async resendVerification(accessToken: string): Promise<ResendResult> {
    const step = 'verify: resend';
    const result = await this.request(
      'POST',
      API_ROUTES.resendVerification,
      undefined,
      accessToken,
    );
    if (result.status === 204) return { sent: true };
    if (result.status === 429 && BotApi.code(result) === 'rate_limited') {
      const parsed = HttpErrorBodySchema.safeParse(result.body);
      const raw =
        (parsed.success ? parsed.data.error.params?.retryAfterS : undefined) ??
        result.headers.get('retry-after') ??
        undefined;
      const retryAfterS = Number(raw);
      if (raw !== undefined && Number.isFinite(retryAfterS) && retryAfterS >= 0) {
        return { sent: false, retryAfterS };
      }
    }
    BotApi.fail(step, result);
  }

  /** M4.1: confirms a verification token (no auth). */
  async verifyEmail(token: string): Promise<VerifyResult> {
    const result = await this.request('POST', API_ROUTES.verifyEmail, { token });
    if (result.status === 200) {
      return BotApi.parse('verify', result, 200, VerifyEmailResponseSchema).status;
    }
    const code = BotApi.code(result);
    if (result.status === 400 && code === 'verification_token_invalid') return 'invalid';
    if (result.status === 410 && code === 'verification_token_expired') return 'expired';
    BotApi.fail('verify', result);
  }

  /**
   * The account's first character, created with `name` / `classId` (and M4.3 `appearance`, when
   * given) when there is none.
   */
  async character(
    accessToken: string,
    name: string,
    classId: string,
    appearance?: Readonly<Record<string, string>>,
  ): Promise<CharacterSummary> {
    const list = BotApi.parse(
      'characters',
      await this.request('GET', API_ROUTES.characters, undefined, accessToken),
      200,
      CharacterListResponseSchema,
    );
    const existing = list.characters[0];
    if (existing) return existing;
    for (let attempt = 0; attempt < MAX_NAME_ATTEMPTS; attempt++) {
      const created = await this.request(
        'POST',
        API_ROUTES.characters,
        {
          name: nameVariant(name, attempt),
          classId,
          ...(appearance === undefined ? {} : { appearance }),
        },
        accessToken,
      );
      if (created.status === 409 && BotApi.code(created) === 'character_name_taken') continue;
      return BotApi.parse('create character', created, 201, CreateCharacterResponseSchema)
        .character;
    }
    throw new BotFailure(`create character: ${MAX_NAME_ATTEMPTS} name variants taken`);
  }
}
