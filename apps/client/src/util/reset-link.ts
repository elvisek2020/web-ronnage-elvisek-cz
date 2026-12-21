/**
 * The password reset link from the e-mail (`${PUBLIC_BASE_URL}/reset-password#token=…`, P1, ADR
 * 0018). Same rules as the verification link (`verify-link.ts`): the token sits in the URL
 * fragment, so it never reaches nginx, a reverse proxy or a Referer header. `App.boot()` reads it
 * once, removes it from the address bar (`history.replaceState`) and shows the new-password form;
 * only submitting that form POSTs the token. Opening the link changes nothing.
 */
import { RESET_PASSWORD_PATH, RESET_PASSWORD_TOKEN_PARAM } from '@ronnage/protocol';

/** The parts of `window.location` the parser needs. */
export interface ResetLinkLocation {
  pathname: string;
  hash: string;
}

export interface ResetLink {
  /** Null when the link has no (or an empty) token. */
  token: string | null;
}

/** Null when the page is not the reset route; otherwise the token from the URL fragment. */
export function readResetLink(location: ResetLinkLocation): ResetLink | null {
  const path = location.pathname.replace(/\/+$/, '');
  if (path !== RESET_PASSWORD_PATH) return null;
  const fragment = location.hash.replace(/^#/, '');
  const token = new URLSearchParams(fragment).get(RESET_PASSWORD_TOKEN_PARAM)?.trim() ?? '';
  return { token: token === '' ? null : token };
}
