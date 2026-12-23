/**
 * Minimal HTTP client for the E2E run: Node fetch, manual cookie handling (no cookie jar: the
 * scenario passes exactly the refresh cookie it wants to test) and helpers that turn
 * unexpected responses into descriptive errors. Never puts tokens, cookies or passwords into
 * error messages.
 */
import {
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  HttpErrorBodySchema,
  REFRESH_COOKIE_NAME,
  type HttpErrorName,
} from '@ronnage/protocol';
import { E2eError, describeError } from './assert';
import { TIMEOUTS } from './config';

export interface RequestOptions {
  json?: unknown;
  /** Access token for `Authorization: Bearer`. */
  bearer?: string;
  /** Value of the refresh cookie to send as `Cookie: ronnage_rt=<value>`. */
  refreshCookie?: string;
  /** Send the anti-CSRF header (refresh, logout). */
  csrf?: boolean;
}

export interface HttpResult {
  method: string;
  path: string;
  status: number;
  headers: Headers;
  /** Parsed JSON, `null` for an empty body, otherwise the raw text. */
  body: unknown;
}

/** Structural subset of a Zod schema (zod is not a direct dependency of this package). */
export interface ParseSchema<T> {
  safeParse(
    data: unknown,
  ):
    | { success: true; data: T }
    | { success: false; error: { issues: ReadonlyArray<{ path: readonly PropertyKey[] }> } };
}

export interface SetCookie {
  name: string;
  value: string;
  /** Attribute names lower-cased; flags (HttpOnly, Secure) map to `true`. */
  attributes: Map<string, string | true>;
}

export class E2eHttp {
  constructor(private readonly baseUrl: string) {}

  async request(method: string, path: string, options: RequestOptions = {}): Promise<HttpResult> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (options.json !== undefined) headers['content-type'] = 'application/json';
    if (options.bearer !== undefined) headers.authorization = `Bearer ${options.bearer}`;
    if (options.refreshCookie !== undefined) {
      headers.cookie = `${REFRESH_COOKIE_NAME}=${options.refreshCookie}`;
    }
    if (options.csrf) headers[CSRF_HEADER] = CSRF_HEADER_VALUE;

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: options.json === undefined ? undefined : JSON.stringify(options.json),
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUTS.http),
      });
    } catch (error) {
      throw new E2eError(`${method} ${path}: request failed: ${describeError(error)}`);
    }
    const text = await response.text();
    let body: unknown = text === '' ? null : text;
    if (text !== '' && response.headers.get('content-type')?.includes('application/json')) {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        throw new E2eError(`${method} ${path}: invalid JSON in a ${response.status} response`);
      }
    }
    return { method, path, status: response.status, headers: response.headers, body };
  }

  get(path: string, options?: RequestOptions): Promise<HttpResult> {
    return this.request('GET', path, options);
  }

  post(path: string, options?: RequestOptions): Promise<HttpResult> {
    return this.request('POST', path, options);
  }

  /** M4.16: `PUT` (settings of the account). */
  put(path: string, options?: RequestOptions): Promise<HttpResult> {
    return this.request('PUT', path, options);
  }

  /** M4.11: `DELETE` (character deletion). */
  delete(path: string, options?: RequestOptions): Promise<HttpResult> {
    return this.request('DELETE', path, options);
  }
}

/** Error code of an API error body, or undefined (never echoes a success body: it may hold a token). */
export function errorCodeOf(result: HttpResult): string | undefined {
  const parsed = HttpErrorBodySchema.safeParse(result.body);
  return parsed.success ? parsed.data.error.code : undefined;
}

function describeResult(result: HttpResult): string {
  const code = errorCodeOf(result);
  return `${result.status}${code ? ` ${code}` : ''}`;
}

/** Asserts the status and parses the body with `schema`. */
export function expectOk<T>(result: HttpResult, status: number, schema: ParseSchema<T>): T {
  if (result.status !== status) {
    throw new E2eError(
      `${result.method} ${result.path}: expected ${status}, got ${describeResult(result)}`,
    );
  }
  const parsed = schema.safeParse(result.body);
  if (!parsed.success) {
    const paths = parsed.error.issues.map((issue) => issue.path.map(String).join('.') || '(root)');
    throw new E2eError(
      `${result.method} ${result.path}: ${status} body does not match the protocol schema (${paths.join(', ')})`,
    );
  }
  return parsed.data;
}

/** Asserts an empty success (e.g. 204). */
export function expectStatus(result: HttpResult, status: number): void {
  if (result.status !== status) {
    throw new E2eError(
      `${result.method} ${result.path}: expected ${status}, got ${describeResult(result)}`,
    );
  }
}

/** Asserts an API error `{ error: { code } }` with the given status. */
export function expectError(result: HttpResult, status: number, code: HttpErrorName): void {
  const actual = errorCodeOf(result);
  if (result.status !== status || actual !== code) {
    throw new E2eError(
      `${result.method} ${result.path}: expected ${status} ${code}, got ${describeResult(result)}`,
    );
  }
}

export function parseSetCookie(header: string): SetCookie {
  const [pair = '', ...rest] = header.split(';');
  const eq = pair.indexOf('=');
  const name = (eq >= 0 ? pair.slice(0, eq) : pair).trim();
  const value = eq >= 0 ? pair.slice(eq + 1).trim() : '';
  const attributes = new Map<string, string | true>();
  for (const part of rest) {
    const index = part.indexOf('=');
    const key = (index >= 0 ? part.slice(0, index) : part).trim().toLowerCase();
    if (key === '') continue;
    attributes.set(key, index >= 0 ? part.slice(index + 1).trim() : true);
  }
  return { name, value, attributes };
}

/** The `Set-Cookie` of the refresh cookie in a response, if any. */
export function refreshCookieOf(result: HttpResult): SetCookie | undefined {
  return result.headers
    .getSetCookie()
    .map(parseSetCookie)
    .find((cookie) => cookie.name === REFRESH_COOKIE_NAME);
}
