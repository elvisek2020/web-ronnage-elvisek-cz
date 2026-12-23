/**
 * M4.15 review fix (client-1): tells a file that is not there from a download that failed. A short
 * outage (sleep, Wi-Fi, an nginx restart) must not turn every asset requested meanwhile into its
 * procedural fallback for the rest of the visit, so a failed download is repeated until it works;
 * the promise of the asset stays pending meanwhile. Only a missing or broken file is final.
 */

/** `down` = try again later, `broken` = the site answers, but this file cannot be loaded. */
export type LoadFailure = 'down' | 'gone' | 'broken';

/** Waits between the attempts (ms); the last one repeats. The browser's `online` ends a wait. */
export const RETRY_DELAYS_MS: readonly number[] = [1000, 3000, 8000, 15_000, 30_000];

/** A download cut in the middle looks like a broken file once the server answers again. */
const BROKEN_ATTEMPTS = 3;

/** An HTTP status that says "later", not "no". */
function isTemporary(status: number): boolean {
  return status >= 500 || status === 408 || status === 425 || status === 429;
}

/** `response.status` of three's `HttpError`, null for every other error (also an `<img>` event). */
function statusOf(error: unknown): number | null {
  const response = (error as { response?: { status?: unknown } } | null)?.response;
  return typeof response?.status === 'number' ? response.status : null;
}

/** Why the load of `url` failed; asks the server when the error itself does not say. */
export async function classifyFailure(
  error: unknown,
  url: string,
  request: typeof fetch = fetch,
): Promise<LoadFailure> {
  const known = statusOf(error);
  if (known !== null) return isTemporary(known) ? 'down' : 'gone';
  try {
    const { ok, status } = await request(url, { method: 'HEAD', cache: 'no-store' });
    if (isTemporary(status)) return 'down';
    return ok ? 'broken' : 'gone';
  } catch {
    // The page itself answers: only this file is out of reach (an extension that blocks it).
    const site = request(import.meta.env.BASE_URL, { method: 'HEAD', cache: 'no-store' });
    return site.then(
      ({ ok }) => (ok ? 'broken' : 'down'),
      () => 'down',
    );
  }
}

/** Resolves after `ms`, earlier when the browser is online again. */
export function waitForRetry(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const target = typeof window === 'undefined' ? null : window;
    const done = () => {
      clearTimeout(timer);
      target?.removeEventListener('online', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    target?.addEventListener('online', done);
  });
}

export interface RetryOptions {
  readonly classify: (error: unknown, url: string) => Promise<LoadFailure>;
  readonly wait: (ms: number) => Promise<void>;
  /** False ends the attempts (the registry was disposed). */
  readonly wanted: () => boolean;
}

/** Runs `load(url)` until it succeeds or the file turns out to be missing or broken. */
export async function loadWithRetry<T>(
  url: string,
  load: (url: string) => Promise<T>,
  { classify, wait, wanted }: RetryOptions,
): Promise<T> {
  let broken = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      return await load(url);
    } catch (error) {
      const failure = await classify(error, url);
      if (failure === 'broken') broken += 1;
      if (failure === 'gone' || broken >= BROKEN_ATTEMPTS || !wanted()) throw error;
      await wait(RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] ?? 0);
      if (!wanted()) throw error;
    }
  }
}
