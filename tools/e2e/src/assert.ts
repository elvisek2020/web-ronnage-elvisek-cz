import { POLL_MS } from './config';

/** A failed E2E check. The message says which step failed and what was observed. */
export class E2eError extends Error {
  override name = 'E2eError';
}

export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new E2eError(message);
}

export function fail(message: string): never {
  throw new E2eError(message);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Polls `probe` until it returns a value other than `undefined`/`false`, or fails after
 * `timeoutMs` with `description` and the last observation from `observe`.
 */
export async function waitFor<T>(
  description: string,
  timeoutMs: number,
  probe: () => T | undefined | false,
  observe?: () => string,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== undefined && value !== false) return value;
    if (Date.now() >= deadline) {
      const seen = observe ? ` (last seen: ${observe()})` : '';
      throw new E2eError(`timeout after ${timeoutMs} ms: ${description}${seen}`);
    }
    await sleep(POLL_MS);
  }
}

/** Resolves with the promise's value or rejects with a descriptive timeout error. */
export async function withTimeout<T>(
  description: string,
  timeoutMs: number,
  promise: Promise<T>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new E2eError(`timeout after ${timeoutMs} ms: ${description}`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function describeError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    const message =
      typeof code === 'number' || typeof code === 'string'
        ? `${error.message} (code ${code})`
        : error.message;
    // undici wraps the real reason (ECONNREFUSED, DNS, TLS) in `cause`.
    return error.cause instanceof Error ? `${message}: ${describeError(error.cause)}` : message;
  }
  return String(error);
}
