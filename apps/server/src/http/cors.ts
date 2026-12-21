import { matchMaker } from '@colyseus/core';

/**
 * Colyseus 0.18 answers every request (not only matchmaking) with permissive CORS headers: it
 * reflects `Origin` together with `Access-Control-Allow-Credentials: true` and answers every
 * `OPTIONS` preflight with 204. RonnAge is strictly same-origin (nginx and the Vite proxy serve
 * the client, `/ws` and `/api` from one origin; ADR 0003/0005), so cross-origin access is turned
 * off: no `Access-Control-*` headers at all, which makes browsers fail every cross-origin preflight
 * and hide cross-origin responses. Process-wide (the controller is a module singleton).
 */
export function disableColyseusCors(): void {
  const defaults = matchMaker.controller.DEFAULT_CORS_HEADERS as Record<string, string>;
  for (const key of Object.keys(defaults)) delete defaults[key];
  matchMaker.controller.getCorsHeaders = () => ({});
}
