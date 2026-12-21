/**
 * The verification link from the e-mail (`${PUBLIC_BASE_URL}/verify-email#token=…`, M4.1). The
 * token sits in the URL fragment, so it never reaches nginx, a reverse proxy or a Referer header.
 * The SPA serves the path itself: `App.boot()` reads the token once, removes it from the address
 * bar (`history.replaceState`) and POSTs it to the API. Nothing is verified by merely opening the
 * page, so mail scanners that prefetch links confirm nothing.
 */
import { VERIFY_EMAIL_PATH, VERIFY_EMAIL_TOKEN_PARAM } from '@ronnage/protocol';

/** The parts of `window.location` the parser needs. */
export interface VerifyLinkLocation {
  pathname: string;
  hash: string;
}

export interface VerifyLink {
  /** Null when the link has no (or an empty) token. */
  token: string | null;
}

/** Null when the page is not the verify route; otherwise the token from the URL fragment. */
export function readVerifyLink(location: VerifyLinkLocation): VerifyLink | null {
  const path = location.pathname.replace(/\/+$/, '');
  if (path !== VERIFY_EMAIL_PATH) return null;
  const fragment = location.hash.replace(/^#/, '');
  const token = new URLSearchParams(fragment).get(VERIFY_EMAIL_TOKEN_PARAM)?.trim() ?? '';
  return { token: token === '' ? null : token };
}
