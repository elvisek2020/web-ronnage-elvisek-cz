/** The httpOnly refresh-token cookie (docs/milestones/M1.md §3.11, ADR 0005). */
import {
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
} from '@ronnage/protocol';
import { parseCookie, stringifySetCookie } from 'cookie';
import type { Request, Response } from 'express';
import type { ApiSettings } from './types';

/** Refresh token from the `Cookie` header, or undefined (empty values count as missing). */
export function readRefreshToken(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  const value = parseCookie(header)[REFRESH_COOKIE_NAME];
  return value ? value : undefined;
}

/** What a route that reads or sets the cookie without an access token asks for. */
export function hasCsrfHeader(req: Request): boolean {
  return req.get(CSRF_HEADER) === CSRF_HEADER_VALUE;
}

/**
 * `Secure` attribute: forced by `COOKIE_SECURE=true|false`; `auto` sets it when the request
 * reached the proxy chain over HTTPS (first `X-Forwarded-Proto` value) or the socket is TLS.
 */
export function isSecureRequest(req: Request, mode: ApiSettings['cookieSecure']): boolean {
  if (mode !== 'auto') return mode === 'true';
  if (req.secure) return true;
  const header = req.headers['x-forwarded-proto'];
  const first = (Array.isArray(header) ? header[0] : header)?.split(',')[0]?.trim().toLowerCase();
  return first === 'https';
}

function setCookie(res: Response, value: string, maxAgeS: number, secure: boolean): void {
  res.append(
    'Set-Cookie',
    stringifySetCookie({
      name: REFRESH_COOKIE_NAME,
      value,
      httpOnly: true,
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
      maxAge: maxAgeS,
      secure,
    }),
  );
}

export function setRefreshCookie(
  req: Request,
  res: Response,
  token: string,
  settings: ApiSettings,
): void {
  setCookie(res, token, settings.refreshTokenTtlS, isSecureRequest(req, settings.cookieSecure));
}

/** Same attributes, empty value, `Max-Age=0`. */
export function clearRefreshCookie(req: Request, res: Response, settings: ApiSettings): void {
  setCookie(res, '', 0, isSecureRequest(req, settings.cookieSecure));
}
