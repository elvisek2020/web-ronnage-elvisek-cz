/**
 * Ring buffer of the newest client errors (P1, ADR 0019, docs/milestones/P1.md §8). The bug
 * report dialog attaches its entries so the operator sees what broke in the player's browser.
 * Everything is redacted on the way in (`redactDiagnosticText`: e-mails, bearer tokens, `token=`
 * parameters, long secrets, control characters, lone surrogates), sources lose their query string and fragment, and texts are cut to
 * the wire limits by code points. Nothing leaves the browser until the player sends a report.
 *
 * `installErrorCapture` hooks `error` and `unhandledrejection` on the window and wraps
 * `console.error` (the original still runs). `main.ts` installs it before anything else.
 */
import {
  BUG_REPORT_LIMITS,
  redactDiagnosticText,
  type ClientErrorEntry,
  type ClientErrorKind,
} from '@ronnage/protocol';

export interface ErrorBuffer {
  /** Stores one error (redacted, truncated); the oldest entry drops out when full. */
  record(kind: ClientErrorKind, message: string, source?: string): void;
  /** Copies of the stored entries, newest last. */
  entries(): ClientErrorEntry[];
  readonly size: number;
  clear(): void;
}

export interface ErrorBufferOptions {
  /** Defaults to `BUG_REPORT_LIMITS.maxClientErrors` (what the server accepts). */
  capacity?: number;
  /** Wall clock in epoch ms. */
  now?: () => number;
}

/**
 * Raw text beyond this many UTF-16 units is dropped before redaction (cheap guard against huge
 * messages). It is at least twice the code point limit, so the kept prefix always covers every
 * code point that survives the final truncation.
 */
const RAW_UNITS_FACTOR = 4;

/** First `max` code points of `text` (never splits a surrogate pair). */
export function truncateCodePoints(text: string, max: number): string {
  if (text.length <= max) return text;
  const points = [...text];
  return points.length <= max ? text : points.slice(0, max).join('');
}

/**
 * Removes `?query` and `#fragment` from a source like `https://host/a.js?v=1#x:10:5`, keeping the
 * trailing `:line:col` (URLs in stack locations may carry tokens or session ids).
 */
export function stripUrlParams(source: string): string {
  const position = /(?::\d+){1,2}$/.exec(source);
  const suffix = position ? position[0] : '';
  const base = source.slice(0, source.length - suffix.length);
  const cut = base.search(/[?#]/);
  return (cut >= 0 ? base.slice(0, cut) : base) + suffix;
}

function clean(text: string, max: number): string {
  const raw = text.slice(0, max * RAW_UNITS_FACTOR);
  return truncateCodePoints(redactDiagnosticText(raw), max);
}

export function createErrorBuffer(options: ErrorBufferOptions = {}): ErrorBuffer {
  const capacity = Math.max(1, Math.floor(options.capacity ?? BUG_REPORT_LIMITS.maxClientErrors));
  const now = options.now ?? (() => Date.now());
  const items: ClientErrorEntry[] = [];

  return {
    record(kind, message, source) {
      const entry: ClientErrorEntry = {
        atMs: Math.min(BUG_REPORT_LIMITS.maxClientErrorAtMs, Math.max(0, Math.floor(now()) || 0)),
        kind,
        message: clean(message, BUG_REPORT_LIMITS.clientErrorMessageMaxLength),
      };
      if (source !== undefined && source !== '') {
        const cleaned = clean(stripUrlParams(source), BUG_REPORT_LIMITS.clientErrorSourceMaxLength);
        if (cleaned !== '') entry.source = cleaned;
      }
      items.push(entry);
      while (items.length > capacity) items.shift();
    },
    entries() {
      return items.map((entry) => ({ ...entry }));
    },
    get size() {
      return items.length;
    },
    clear() {
      items.length = 0;
    },
  };
}

/** Short text of anything thrown, rejected or logged (never throws itself). */
export function describeValue(value: unknown): string {
  try {
    if (value instanceof Error) {
      return value.message ? `${value.name}: ${value.message}` : value.name;
    }
    if (typeof value === 'string') return value;
    if (value === undefined) return 'undefined';
    if (value === null) return 'null';
    if (typeof value === 'object') {
      const json = JSON.stringify(value);
      return typeof json === 'string' ? json : Object.prototype.toString.call(value);
    }
    if (typeof value === 'function') return `[function ${value.name || 'anonymous'}]`;
    if (typeof value === 'symbol') return value.toString();
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
      return `${value}`;
    }
    return Object.prototype.toString.call(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

/** The parts of `window` the capture needs (fakes in tests). */
export interface ErrorEventTarget {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

/** The part of `console` the capture wraps. */
export interface ErrorConsole {
  error: (...args: unknown[]) => void;
}

/** What the `error` listener reads from an `ErrorEvent` (duck-typed). */
interface ErrorEventLike {
  message?: unknown;
  filename?: unknown;
  lineno?: unknown;
  colno?: unknown;
  error?: unknown;
}

function sourceOf(event: ErrorEventLike): string | undefined {
  if (typeof event.filename !== 'string' || event.filename === '') return undefined;
  const line = typeof event.lineno === 'number' && event.lineno > 0 ? `:${event.lineno}` : '';
  const col = line && typeof event.colno === 'number' && event.colno > 0 ? `:${event.colno}` : '';
  return `${event.filename}${line}${col}`;
}

/**
 * Starts capturing into `buffer`; returns the uninstall function (restores `console.error`).
 * A failure inside the capture is swallowed, and a `console.error` call made while recording is
 * passed through without being recorded again (no recursion).
 */
export function installErrorCapture(
  buffer: ErrorBuffer,
  target: ErrorEventTarget,
  consoleLike: ErrorConsole,
): () => void {
  let recording = false;
  const safeRecord = (
    kind: ClientErrorKind,
    describe: () => string,
    source?: () => string | undefined,
  ) => {
    if (recording) return;
    recording = true;
    try {
      buffer.record(kind, describe(), source?.());
    } catch {
      // Diagnostics must never break the game.
    } finally {
      recording = false;
    }
  };

  const onError = (event: Event) => {
    const data = event as unknown as ErrorEventLike;
    safeRecord(
      'error',
      () =>
        typeof data.message === 'string' && data.message !== ''
          ? data.message
          : describeValue(data.error),
      () => sourceOf(data),
    );
  };
  const onRejection = (event: Event) => {
    const reason = (event as unknown as { reason?: unknown }).reason;
    safeRecord('unhandled_rejection', () => describeValue(reason));
  };

  const original = consoleLike.error;
  const wrapped = (...args: unknown[]): void => {
    safeRecord('console', () => args.map(describeValue).join(' '));
    original.apply(consoleLike, args);
  };
  consoleLike.error = wrapped;
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);

  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
    // Only undo our own wrapper (someone may have wrapped it again since).
    if (consoleLike.error === wrapped) consoleLike.error = original;
  };
}
