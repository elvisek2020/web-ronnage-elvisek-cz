import type { Response } from 'express';
import {
  HTTP_ERRORS,
  httpErrorBody,
  type HttpErrorName,
  type HttpErrorParams,
} from '@ronnage/protocol';

/** Sends `HTTP_ERRORS[name].status` with `{ error: { code, i18nKey, params? } }`. */
export function sendError(res: Response, name: HttpErrorName, params?: HttpErrorParams): void {
  res.status(HTTP_ERRORS[name].status).json(httpErrorBody(name, params));
}

/** `429 rate_limited {retryAfterS}` plus the `Retry-After` header. */
export function sendRateLimited(res: Response, retryAfterS: number): void {
  res.set('Retry-After', String(retryAfterS));
  sendError(res, 'rate_limited', { retryAfterS });
}
