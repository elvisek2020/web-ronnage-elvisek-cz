import { BUG_REPORT_LIMITS, ClientErrorEntrySchema } from '@ronnage/protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  createErrorBuffer,
  describeValue,
  installErrorCapture,
  stripUrlParams,
  truncateCodePoints,
  type ErrorConsole,
} from './error-buffer';

const SECRET = 'eyJhbGciOiJIUzI1NiJ9abcdefghijklmnopqrstuvwxyz0123456789';

function fakeTarget() {
  const listeners = new Map<string, Set<(event: Event) => void>>();
  return {
    addEventListener: (type: string, listener: (event: Event) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(listener);
    },
    removeEventListener: (type: string, listener: (event: Event) => void) => {
      listeners.get(type)?.delete(listener);
    },
    dispatch(type: string, data: Record<string, unknown>) {
      for (const listener of listeners.get(type) ?? []) listener(data as unknown as Event);
    },
    count: (type: string) => listeners.get(type)?.size ?? 0,
  };
}

describe('truncateCodePoints / stripUrlParams', () => {
  it('cuts by code points without splitting surrogate pairs', () => {
    expect(truncateCodePoints('abc', 5)).toBe('abc');
    expect(truncateCodePoints('abcdef', 3)).toBe('abc');
    expect(truncateCodePoints('🙂🙂🙂', 2)).toBe('🙂🙂');
    expect(truncateCodePoints('žluťoučký', 4)).toBe('žluť');
  });

  it('removes query and fragment but keeps line and column', () => {
    expect(stripUrlParams('https://hra.example.test/assets/a.js?v=1&token=abc:10:5')).toBe(
      'https://hra.example.test/assets/a.js:10:5',
    );
    expect(stripUrlParams('https://hra.example.test/a.js#frag:3')).toBe(
      'https://hra.example.test/a.js:3',
    );
    expect(stripUrlParams('https://hra.example.test/a.js:10:5')).toBe(
      'https://hra.example.test/a.js:10:5',
    );
    expect(stripUrlParams('/reset-password#token=abc')).toBe('/reset-password');
  });
});

describe('createErrorBuffer', () => {
  it('keeps the newest entries up to the capacity (newest last)', () => {
    let now = 1000;
    const buffer = createErrorBuffer({ capacity: 3, now: () => now++ });
    for (const message of ['a', 'b', 'c', 'd', 'e']) buffer.record('error', message);
    expect(buffer.size).toBe(3);
    expect(buffer.entries().map((entry) => entry.message)).toEqual(['c', 'd', 'e']);
    expect(buffer.entries().map((entry) => entry.atMs)).toEqual([1002, 1003, 1004]);
    buffer.clear();
    expect(buffer.entries()).toEqual([]);
  });

  it('defaults to the wire limit of 20 entries', () => {
    const buffer = createErrorBuffer({ now: () => 1 });
    for (let i = 0; i < 30; i++) buffer.record('console', `e${i}`);
    expect(buffer.size).toBe(BUG_REPORT_LIMITS.maxClientErrors);
    expect(buffer.entries()[0]?.message).toBe('e10');
  });

  it('redacts e-mails and secrets in messages and sources', () => {
    const buffer = createErrorBuffer({ now: () => 5 });
    buffer.record(
      'error',
      `Login failed for hrac@example.test with Bearer ${SECRET}`,
      `https://hra.example.test/x/${SECRET}.js?token=${SECRET}:1:2`,
    );
    const [entry] = buffer.entries();
    expect(entry?.message).toBe('Login failed for [email] with Bearer [token]');
    expect(entry?.source).toBe('https://hra.example.test/x/[token].js:1:2');
    expect(JSON.stringify(entry)).not.toContain('hrac@example.test');
    expect(JSON.stringify(entry)).not.toContain(SECRET);
  });

  it('truncates to the protocol limits and produces schema-valid entries', () => {
    const buffer = createErrorBuffer({ now: () => 1.7 });
    buffer.record('error', 'ž'.repeat(5000), `https://h.test/${'p/'.repeat(500)}a.js:1:1`);
    buffer.record('console', '🙂'.repeat(400));
    for (const entry of buffer.entries()) {
      expect(ClientErrorEntrySchema.safeParse(entry).success).toBe(true);
      expect([...entry.message].length).toBeLessThanOrEqual(
        BUG_REPORT_LIMITS.clientErrorMessageMaxLength,
      );
      if (entry.source !== undefined) {
        expect([...entry.source].length).toBeLessThanOrEqual(
          BUG_REPORT_LIMITS.clientErrorSourceMaxLength,
        );
      }
      expect(Number.isInteger(entry.atMs)).toBe(true);
    }
    expect([...(buffer.entries()[1]?.message ?? '')].length).toBe(
      BUG_REPORT_LIMITS.clientErrorMessageMaxLength,
    );
  });

  it('omits an empty source and returns copies', () => {
    const buffer = createErrorBuffer({ now: () => 1 });
    buffer.record('error', 'x', '');
    const entries = buffer.entries();
    expect(entries[0]).toEqual({ atMs: 1, kind: 'error', message: 'x' });
    entries[0]!.message = 'changed';
    expect(buffer.entries()[0]?.message).toBe('x');
  });

  it('strips NUL and other control characters and clamps the timestamp', () => {
    const buffer = createErrorBuffer({ now: () => 9e15 });
    buffer.record('console', 'frame \u0000\u0001 bad\u001b[0m', 'a.js\u0000:1:2');
    const [entry] = buffer.entries();
    expect(entry).toEqual({
      atMs: BUG_REPORT_LIMITS.maxClientErrorAtMs,
      kind: 'console',
      message: 'frame  bad[0m',
      source: 'a.js:1:2',
    });
    expect(ClientErrorEntrySchema.safeParse(entry).success).toBe(true);
    const broken = createErrorBuffer({ now: () => Number.NaN });
    broken.record('error', 'x');
    expect(broken.entries()[0]?.atMs).toBe(0);
  });
});

describe('describeValue', () => {
  it('describes errors, strings, objects and odd values without throwing', () => {
    expect(describeValue(new TypeError('boom'))).toBe('TypeError: boom');
    expect(describeValue(new Error(''))).toBe('Error');
    expect(describeValue('text')).toBe('text');
    expect(describeValue({ a: 1 })).toBe('{"a":1}');
    expect(describeValue(undefined)).toBe('undefined');
    expect(describeValue(null)).toBe('null');
    expect(describeValue(42)).toBe('42');
    expect(describeValue(10n)).toBe('10');
    expect(describeValue(Symbol('s'))).toBe('Symbol(s)');
    expect(describeValue(function named() {})).toBe('[function named]');
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(describeValue(cyclic)).toBe('[object Object]');
  });
});

describe('installErrorCapture', () => {
  it('records window errors with their source and unhandled rejections', () => {
    const target = fakeTarget();
    const buffer = createErrorBuffer({ now: () => 9 });
    const fakeConsole: ErrorConsole = { error: vi.fn() };
    installErrorCapture(buffer, target, fakeConsole);
    target.dispatch('error', {
      message: 'Uncaught TypeError: x is undefined',
      filename: 'https://hra.example.test/assets/index.js?v=2',
      lineno: 12,
      colno: 7,
    });
    target.dispatch('error', { message: '', error: new RangeError('bad') });
    target.dispatch('unhandledrejection', { reason: new Error('nope') });
    expect(buffer.entries()).toEqual([
      {
        atMs: 9,
        kind: 'error',
        message: 'Uncaught TypeError: x is undefined',
        source: 'https://hra.example.test/assets/index.js:12:7',
      },
      { atMs: 9, kind: 'error', message: 'RangeError: bad' },
      { atMs: 9, kind: 'unhandled_rejection', message: 'Error: nope' },
    ]);
  });

  it('wraps console.error, still calls the original and uninstalls cleanly', () => {
    const target = fakeTarget();
    const buffer = createErrorBuffer({ now: () => 1 });
    const original = vi.fn();
    const fakeConsole: ErrorConsole = { error: original };
    const uninstall = installErrorCapture(buffer, target, fakeConsole);
    fakeConsole.error('Selhalo', 3, { code: 'x' });
    expect(original).toHaveBeenCalledWith('Selhalo', 3, { code: 'x' });
    expect(buffer.entries()[0]).toMatchObject({
      kind: 'console',
      message: 'Selhalo 3 {"code":"x"}',
    });
    uninstall();
    expect(fakeConsole.error).toBe(original);
    expect(target.count('error')).toBe(0);
    expect(target.count('unhandledrejection')).toBe(0);
    fakeConsole.error('after');
    expect(buffer.size).toBe(1);
  });

  it('never recurses when recording itself logs an error, and swallows capture failures', () => {
    const target = fakeTarget();
    const original = vi.fn();
    const fakeConsole: ErrorConsole = { error: original };
    let calls = 0;
    const buffer = {
      record: vi.fn(() => {
        calls++;
        // A buffer that logs while recording would loop forever without the guard.
        fakeConsole.error('inside record');
        throw new Error('record failed');
      }),
      entries: () => [],
      size: 0,
      clear: () => undefined,
    };
    installErrorCapture(buffer, target, fakeConsole);
    expect(() => fakeConsole.error('outer')).not.toThrow();
    expect(calls).toBe(1);
    expect(original).toHaveBeenCalledWith('inside record');
    expect(original).toHaveBeenCalledWith('outer');
    expect(() => target.dispatch('error', { message: 'x' })).not.toThrow();
  });
});
