/** Client of the server's internal API (`@ronnage/protocol/bots-service`, M4.19). */
import {
  BOTS_API_ROUTES,
  BotsApiErrorBodySchema,
  type BotsSessionResponse,
  BotsSessionResponseSchema,
  type BotsSyncRequest,
  type BotsSyncResponse,
  BotsSyncResponseSchema,
} from '@ronnage/protocol/bots-service';

const TIMEOUT_MS = 5_000;

/** `error` is a name of `BOTS_API_ERRORS`, or `unreachable` / `invalid_answer`. Never carries a token. */
export class ServerApiError extends Error {
  override name = 'ServerApiError';
  constructor(readonly error: string) {
    super(error);
  }
}

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

export class ServerApi {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  sync(request: BotsSyncRequest): Promise<BotsSyncResponse> {
    return this.post(BOTS_API_ROUTES.sync, request, BotsSyncResponseSchema);
  }

  session(slot: number): Promise<BotsSessionResponse> {
    return this.post(BOTS_API_ROUTES.session, { slot }, BotsSessionResponseSchema);
  }

  private async post<T>(
    route: string,
    body: unknown,
    schema: { safeParse(data: unknown): { success: true; data: T } | { success: false } },
  ): Promise<T> {
    let response: Response;
    let data: unknown;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${route}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      data = await response.json();
    } catch {
      throw new ServerApiError('unreachable');
    }
    if (!response.ok) {
      const parsed = BotsApiErrorBodySchema.safeParse(data);
      throw new ServerApiError(parsed.success ? parsed.data.error : `http_${response.status}`);
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw new ServerApiError('invalid_answer');
    return parsed.data;
  }
}
