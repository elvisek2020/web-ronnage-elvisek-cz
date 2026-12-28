/**
 * Login session of the browser tab (ADR 0005). The access token lives in memory only; the
 * httpOnly refresh cookie restores the session after a reload (`restore()`) and renews the access
 * token shortly before it expires. The refresh token itself is never visible to scripts.
 */
import type {
  AccountView,
  CharacterSummary,
  CredentialsRequest,
  GuestRequest,
  SessionResponse,
} from '@ronnage/protocol';
import { ApiError, isApiError, type ApiClient } from '../api';

export type SessionApi = Pick<
  ApiClient,
  'login' | 'register' | 'refresh' | 'logout' | 'startGuest'
>;

/** G1: the cookie is shared by all tabs, and another one signed in as somebody else. */
export const SESSION_REPLACED_KEY = 'error.session_replaced';

export interface SessionManagerOptions {
  api: SessionApi;
  /** Wall clock in ms (tests use fake timers, which also fake `Date`). */
  now?: () => number;
  /**
   * The session ended involuntarily (refresh token expired, revoked or reused, account banned).
   * `i18nKey` explains why, `account` is who it was. Not called for `logout()`. G1: also when a renewal brings another
   * account than the tab had (`SESSION_REPLACED_KEY`): a tab never changes its owner silently.
   */
  onExpired?: (i18nKey: string, account: AccountView | null) => void;
}

/** Renew the access token this long before it expires. */
export const REFRESH_LEAD_MS = 60_000;
/** After `409 refresh_conflict` (another tab rotated the cookie), wait this long and retry once. */
export const REFRESH_CONFLICT_RETRY_MS = 500;
/** Retry interval when a scheduled refresh failed for a transient reason (network, 5xx, 429). */
export const REFRESH_RETRY_MS = 15_000;

/**
 * Delay until the scheduled refresh: `REFRESH_LEAD_MS` before expiry, but never earlier than
 * half the lifetime (short TTLs in tests and dev).
 */
export function refreshDelayMs(expiresInS: number): number {
  const lifetimeMs = expiresInS * 1000;
  return Math.max(lifetimeMs / 2, lifetimeMs - REFRESH_LEAD_MS);
}

/** Errors meaning the refresh cookie is gone for good (log in again). */
function isSessionLost(error: unknown): boolean {
  return isApiError(error) && (error.status === 401 || error.status === 403);
}

function isRefreshConflict(error: unknown): boolean {
  return isApiError(error) && error.code === 'refresh_conflict';
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface ActiveSession {
  accessToken: string;
  /** Wall-clock ms when the access token expires. */
  expiresAt: number;
  account: AccountView;
}

export class SessionManager {
  private readonly api: SessionApi;
  private readonly now: () => number;
  private active: ActiveSession | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<boolean> | null = null;
  /** Bumped on logout/clear so a refresh that resolves afterwards is discarded. */
  private epoch = 0;

  constructor(private readonly options: SessionManagerOptions) {
    this.api = options.api;
    this.now = options.now ?? (() => Date.now());
  }

  get account(): AccountView | null {
    return this.active?.account ?? null;
  }

  get isAuthenticated(): boolean {
    return this.active !== null;
  }

  /** Current access token (possibly about to expire); null when logged out. */
  get accessToken(): string | null {
    return this.active?.accessToken ?? null;
  }

  /**
   * Boot: try to resume the session from the refresh cookie. Resolves false when there is no
   * valid session; rejects only for transient failures (server unreachable) so the caller can
   * tell "log in" from "try again later".
   */
  async restore(): Promise<boolean> {
    const epoch = this.epoch;
    try {
      const session = await this.refreshWithConflictRetry();
      if (epoch !== this.epoch) return false;
      this.apply(session);
      return true;
    } catch (error) {
      if (isSessionLost(error) || isRefreshConflict(error)) return false;
      throw error;
    }
  }

  /**
   * Replaces the cached account view (after `GET /api/auth/me` or a confirmed e-mail) and keeps
   * the tokens. Ignored when logged out or when the view belongs to another account.
   */
  updateAccount(account: AccountView): void {
    if (this.active?.account.id !== account.id) return;
    this.active = { ...this.active, account };
  }

  async login(credentials: CredentialsRequest): Promise<AccountView> {
    const session = await this.api.login(credentials);
    this.epoch++;
    this.apply(session);
    return session.account;
  }

  /** G1: a new guest, signed in like after a login; the server made his character. */
  async startGuest(guest: GuestRequest): Promise<CharacterSummary> {
    const session = await this.api.startGuest(guest);
    this.epoch++;
    this.apply(session);
    return session.character;
  }

  /** Registers the account and logs in with the same credentials. */
  async register(credentials: CredentialsRequest): Promise<AccountView> {
    await this.api.register(credentials);
    return this.login(credentials);
  }

  /**
   * Renews the access token now (concurrent callers share one request). Resolves true with a new
   * token; false when the session is lost (then `onExpired` fires) or the server is unreachable
   * (then a retry is scheduled while the session lasts).
   */
  refresh(): Promise<boolean> {
    this.inflight ??= this.runRefresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /**
   * `refresh` for whom the session must not end by mistake: false = it is over. Rejects while the
   * server only cannot be reached.
   */
  async renew(): Promise<boolean> {
    if (await this.refresh()) return true;
    if (this.active) throw new Error('The session could not be renewed for now');
    return false;
  }

  /** Access token valid for at least `REFRESH_LEAD_MS`, refreshing first if needed. */
  async freshAccessToken(): Promise<string | null> {
    if (!this.active) return null;
    if (this.active.expiresAt - this.now() <= REFRESH_LEAD_MS) await this.refresh();
    return this.active?.accessToken ?? null;
  }

  /**
   * Runs an authenticated API call; on `401 unauthorized` (token expired in between) it refreshes
   * once and retries. Rejects with `ApiError(401, 'unauthorized')` when logged out.
   */
  async withAccessToken<T>(call: (accessToken: string) => Promise<T>): Promise<T> {
    const token = await this.freshAccessToken();
    if (!token) throw new ApiError(401, 'unauthorized', 'error.unauthorized');
    try {
      return await call(token);
    } catch (error) {
      if (!isApiError(error) || error.code !== 'unauthorized') throw error;
      if (!(await this.refresh()) || !this.active) throw error;
      return call(this.active.accessToken);
    }
  }

  /** Revokes the refresh family on the server (best effort) and forgets the session. */
  async logout(): Promise<void> {
    this.clear();
    try {
      await this.api.logout();
    } catch {
      // The cookie expires on its own; the local session is gone either way.
    }
  }

  private async runRefresh(): Promise<boolean> {
    const epoch = this.epoch;
    try {
      const session = await this.refreshWithConflictRetry();
      if (epoch !== this.epoch) return false;
      if (this.active && this.active.account.id !== session.account.id) {
        this.lose(SESSION_REPLACED_KEY);
        return false;
      }
      this.apply(session);
      return true;
    } catch (error) {
      if (epoch !== this.epoch) return false;
      if (isSessionLost(error)) {
        this.lose(isApiError(error) ? error.i18nKey : 'error.session_expired');
        return false;
      }
      // Network, 5xx, 429 or a repeated conflict: keep the session and try again later.
      if (this.active) this.schedule(REFRESH_RETRY_MS);
      return false;
    }
  }

  /** The session is over without a word of the player. */
  private lose(i18nKey: string): void {
    const { account } = this;
    this.clear();
    this.options.onExpired?.(i18nKey, account);
  }

  private async refreshWithConflictRetry(): Promise<SessionResponse> {
    try {
      return await this.api.refresh();
    } catch (error) {
      if (!isRefreshConflict(error)) throw error;
      // Another tab rotated the cookie moments ago; the browser has the new one by now.
      await delay(REFRESH_CONFLICT_RETRY_MS);
      return this.api.refresh();
    }
  }

  private apply(session: SessionResponse): void {
    this.active = {
      accessToken: session.accessToken,
      expiresAt: this.now() + session.expiresInS * 1000,
      account: session.account,
    };
    this.schedule(refreshDelayMs(session.expiresInS));
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.refresh();
    }, ms);
  }

  private clear(): void {
    this.epoch++;
    this.active = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
