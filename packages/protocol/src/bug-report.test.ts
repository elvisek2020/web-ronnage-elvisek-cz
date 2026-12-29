/**
 * P1 (ADR 0019, docs/milestones/P1.md §4.1): wire schemas of `POST /api/bug-report` and the shared
 * diagnostic redaction.
 */
import { describe, expect, it } from 'vitest';
import {
  BUG_REPORT_CATEGORIES,
  BUG_REPORT_LIMITS,
  BUG_REPORT_REFERENCE_LENGTH,
  BugReportContextSchema,
  BugReportRequestSchema,
  BugReportResponseSchema,
  ClientErrorEntrySchema,
  bugReportBodyBytes,
  bugReportReference,
  bugReportViewPath,
  fitBugReportToBodyLimit,
  redactDiagnosticText,
  sanitizeDiagnosticText,
  utf8ByteLength,
  type BugReportRequest,
  type BugReportView,
} from './index';

const L = BUG_REPORT_LIMITS;
const CHARACTER_ID = '0b6c3f0e-4f3a-4c1e-9a55-2d0f6f1c9b10';
/** A character outside the Basic Multilingual Plane: 1 code point, 2 UTF-16 units. */
const ASTRAL = '\u{1F41B}';

function validRequest(overrides: Partial<BugReportRequest> = {}): BugReportRequest {
  return {
    description: 'Postava se zasekla u brány a nejde s ní pohnout.',
    category: 'gameplay',
    context: {
      clientVersion: '20261221.1200',
      characterId: CHARACTER_ID,
      zoneId: 'zone.vale',
      position: { x: 512.25, z: -3.5 },
      viewport: { width: 1920, height: 1080 },
      errors: [
        {
          atMs: 1_766_300_000_000,
          kind: 'error',
          message: 'TypeError: x is undefined',
          source: 'main.js:1:2',
        },
        { atMs: 1_766_300_000_500, kind: 'console', message: 'WebSocket closed' },
      ],
    },
    ...overrides,
  };
}

function withContext(context: Partial<BugReportRequest['context']>): BugReportRequest {
  const base = validRequest();
  return { ...base, context: { ...base.context, ...context } };
}

const utf8Length = utf8ByteLength;

const parses = (value: unknown) => BugReportRequestSchema.safeParse(value).success;

describe('BugReportRequestSchema', () => {
  it('accepts a full report and a minimal one (no category, no viewport, nulls, no errors)', () => {
    expect(parses(validRequest())).toBe(true);
    expect(
      parses({
        description: 'Nic se nenačte po přihlášení.',
        context: {
          clientVersion: 'dev',
          characterId: null,
          zoneId: null,
          position: null,
          errors: [],
        },
      }),
    ).toBe(true);
  });

  it('trims the description before the length check and returns it trimmed', () => {
    const parsed = BugReportRequestSchema.parse(
      validRequest({ description: '   \n  0123456789  \t ' }),
    );
    expect(parsed.description).toBe('0123456789');
    expect(parses(validRequest({ description: '  012345678  ' }))).toBe(false);
    expect(parses(validRequest({ description: ' '.repeat(50) }))).toBe(false);
  });

  it('counts description length in code points (10–2000)', () => {
    expect(parses(validRequest({ description: ASTRAL.repeat(L.descriptionMinLength) }))).toBe(true);
    expect(parses(validRequest({ description: ASTRAL.repeat(L.descriptionMinLength - 1) }))).toBe(
      false,
    );
    expect(parses(validRequest({ description: ASTRAL.repeat(L.descriptionMaxLength) }))).toBe(true);
    expect(parses(validRequest({ description: ASTRAL.repeat(L.descriptionMaxLength + 1) }))).toBe(
      false,
    );
    expect(parses(validRequest({ description: 'a'.repeat(L.descriptionMaxLength) }))).toBe(true);
    expect(parses(validRequest({ description: 'a'.repeat(L.descriptionMaxLength + 1) }))).toBe(
      false,
    );
    expect(parses(validRequest({ description: 'a'.repeat(L.descriptionMaxLength * 2 + 1) }))).toBe(
      false,
    );
  });

  it('accepts every category and rejects unknown ones', () => {
    for (const category of BUG_REPORT_CATEGORIES) {
      expect(parses(validRequest({ category }))).toBe(true);
    }
    expect(parses({ ...validRequest(), category: 'cheating' })).toBe(false);
    expect(parses({ ...validRequest(), category: null })).toBe(false);
  });

  it('is strict at every level', () => {
    expect(parses({ ...validRequest(), extra: 1 })).toBe(false);
    expect(parses(withContext({ ...validRequest().context, ...{ ip: '127.0.0.1' } }))).toBe(false);
    expect(parses(withContext({ position: { x: 1, z: 2, y: 3 } as never }))).toBe(false);
    expect(parses(withContext({ viewport: { width: 1, height: 2, dpr: 2 } as never }))).toBe(false);
    const errors = [{ atMs: 1, kind: 'error' as const, message: 'x', stack: 'y' }];
    expect(parses(withContext({ errors }))).toBe(false);
    expect(parses({ description: validRequest().description })).toBe(false);
  });
});

describe('BugReportContextSchema', () => {
  const context = validRequest().context;
  const ok = (overrides: Record<string, unknown>) =>
    BugReportContextSchema.safeParse({ ...context, ...overrides }).success;

  it('bounds the client version (1–32 code points)', () => {
    expect(ok({ clientVersion: 'x' })).toBe(true);
    expect(ok({ clientVersion: '' })).toBe(false);
    expect(ok({ clientVersion: ASTRAL.repeat(L.clientVersionMaxLength) })).toBe(true);
    expect(ok({ clientVersion: 'x'.repeat(L.clientVersionMaxLength + 1) })).toBe(false);
  });

  it('character id is a uuid or null', () => {
    expect(ok({ characterId: null })).toBe(true);
    expect(ok({ characterId: 'not-a-uuid' })).toBe(false);
    expect(ok({ characterId: undefined })).toBe(false);
  });

  it('zone id is 1–64 code points or null', () => {
    expect(ok({ zoneId: null })).toBe(true);
    expect(ok({ zoneId: '' })).toBe(false);
    expect(ok({ zoneId: 'z'.repeat(L.zoneIdMaxLength) })).toBe(true);
    expect(ok({ zoneId: 'z'.repeat(L.zoneIdMaxLength + 1) })).toBe(false);
  });

  it('position is bounded and finite, or null', () => {
    expect(ok({ position: null })).toBe(true);
    expect(ok({ position: { x: L.maxAbsCoordinate, z: -L.maxAbsCoordinate } })).toBe(true);
    expect(ok({ position: { x: L.maxAbsCoordinate + 1, z: 0 } })).toBe(false);
    expect(ok({ position: { x: Number.NaN, z: 0 } })).toBe(false);
    expect(ok({ position: { x: Number.POSITIVE_INFINITY, z: 0 } })).toBe(false);
    expect(ok({ position: { x: 1 } })).toBe(false);
  });

  it('viewport is optional, integer and bounded', () => {
    expect(ok({ viewport: undefined })).toBe(true);
    expect(ok({ viewport: { width: 0, height: L.maxViewportPx } })).toBe(true);
    expect(ok({ viewport: { width: 10.5, height: 10 } })).toBe(false);
    expect(ok({ viewport: { width: -1, height: 10 } })).toBe(false);
    expect(ok({ viewport: { width: L.maxViewportPx + 1, height: 10 } })).toBe(false);
  });

  it('accepts at most 20 client errors', () => {
    const entry = { atMs: 1, kind: 'error', message: 'x' };
    expect(ok({ errors: Array.from({ length: L.maxClientErrors }, () => entry) })).toBe(true);
    expect(ok({ errors: Array.from({ length: L.maxClientErrors + 1 }, () => entry) })).toBe(false);
    expect(ok({ errors: undefined })).toBe(false);
  });
});

describe('ClientErrorEntrySchema', () => {
  const ok = (value: Record<string, unknown>) =>
    ClientErrorEntrySchema.safeParse({ atMs: 0, kind: 'error', message: '', ...value }).success;

  it('checks the timestamp and the kind', () => {
    expect(ok({})).toBe(true);
    expect(ok({ kind: 'unhandled_rejection' })).toBe(true);
    expect(ok({ kind: 'console' })).toBe(true);
    expect(ok({ kind: 'warning' })).toBe(false);
    expect(ok({ atMs: -1 })).toBe(false);
    expect(ok({ atMs: 1.5 })).toBe(false);
    expect(ok({ atMs: L.maxClientErrorAtMs })).toBe(true);
    // Beyond 8.64e15 `new Date(atMs)` is invalid (the operator CLI could not format it).
    expect(ok({ atMs: L.maxClientErrorAtMs + 1 })).toBe(false);
    expect(ok({ atMs: 9e15 })).toBe(false);
  });

  it('bounds message (300) and source (200) in code points', () => {
    expect(ok({ message: ASTRAL.repeat(L.clientErrorMessageMaxLength) })).toBe(true);
    expect(ok({ message: 'm'.repeat(L.clientErrorMessageMaxLength + 1) })).toBe(false);
    expect(ok({ source: ASTRAL.repeat(L.clientErrorSourceMaxLength) })).toBe(true);
    expect(ok({ source: 's'.repeat(L.clientErrorSourceMaxLength + 1) })).toBe(false);
  });
});

describe('BugReportResponseSchema and the reference', () => {
  it('requires a uuid id', () => {
    expect(BugReportResponseSchema.safeParse({ id: CHARACTER_ID }).success).toBe(true);
    expect(BugReportResponseSchema.safeParse({ id: 'abc' }).success).toBe(false);
  });

  it('shows the first 8 characters as the reference', () => {
    expect(BUG_REPORT_REFERENCE_LENGTH).toBe(8);
    expect(bugReportReference(CHARACTER_ID)).toBe('0b6c3f0e');
  });

  it('the body cap leaves room for a maximal report in Czech UTF-8', () => {
    const czech = 'ěščřžýáíéůú';
    const entry = {
      atMs: L.maxClientErrorAtMs,
      kind: 'unhandled_rejection' as const,
      message: czech.repeat(30).slice(0, L.clientErrorMessageMaxLength),
      source: 'x'.repeat(L.clientErrorSourceMaxLength),
    };
    const report = validRequest({
      description: czech.repeat(200).slice(0, L.descriptionMaxLength),
      context: {
        ...validRequest().context,
        errors: Array.from({ length: L.maxClientErrors }, () => entry),
      },
    });
    expect(parses(report)).toBe(true);
    expect(utf8Length(JSON.stringify(report))).toBeLessThan(L.bodyLimitBytes);
  });
});

describe('sanitizeDiagnosticText and the body budget', () => {
  it('removes C0 controls except tab/LF/CR and repairs lone surrogates', () => {
    expect(sanitizeDiagnosticText('nul \u0000 x')).toBe('nul  x');
    expect(sanitizeDiagnosticText('\u001b[31mred\u001b[0m')).toBe('[31mred[0m');
    expect(sanitizeDiagnosticText('a\tb\nc\r\nd')).toBe('a\tb\nc\r\nd');
    expect(sanitizeDiagnosticText('x\uD800y\uDC00z')).toBe('x\uFFFDy\uFFFDz');
    expect(sanitizeDiagnosticText(`ok ${ASTRAL} ěš`)).toBe(`ok ${ASTRAL} ěš`);
    const once = sanitizeDiagnosticText('\u0001\uD83D\u0000');
    expect(sanitizeDiagnosticText(once)).toBe(once);
    expect(redactDiagnosticText('chyba\u0000 hrac@example.test')).toBe('chyba [email]');
  });

  it('strips NUL from the description before the length check', () => {
    const parsed = BugReportRequestSchema.parse(
      validRequest({ description: '  Null byte \u0000 in description here  ' }),
    );
    expect(parsed.description).toBe('Null byte  in description here');
    expect(parses(validRequest({ description: '\u0000'.repeat(20) + 'krátké' }))).toBe(false);
  });

  it('a worst-case report is cut to the budget by dropping the oldest errors', () => {
    const astralEntry = (index: number) => ({
      atMs: index,
      kind: 'error' as const,
      message: ASTRAL.repeat(L.clientErrorMessageMaxLength),
      source: ASTRAL.repeat(L.clientErrorSourceMaxLength),
    });
    const report = validRequest({
      description: ASTRAL.repeat(L.descriptionMaxLength),
      context: {
        ...validRequest().context,
        errors: Array.from({ length: L.maxClientErrors }, (_, index) => astralEntry(index)),
      },
    });
    expect(parses(report)).toBe(true);
    expect(bugReportBodyBytes(report)).toBeGreaterThan(L.bodyLimitBytes);
    const fitted = fitBugReportToBodyLimit(report);
    expect(parses(fitted)).toBe(true);
    expect(bugReportBodyBytes(fitted)).toBeLessThanOrEqual(L.clientBodyBudgetBytes);
    expect(L.clientBodyBudgetBytes).toBeLessThan(L.bodyLimitBytes);
    // The newest errors stay, the description is untouched, the input is not mutated.
    expect(fitted.context.errors.at(-1)?.atMs).toBe(L.maxClientErrors - 1);
    expect(fitted.context.errors.length).toBeGreaterThan(0);
    expect(fitted.description).toBe(report.description);
    expect(report.context.errors).toHaveLength(L.maxClientErrors);
    // A report that fits is returned as it is.
    expect(fitBugReportToBodyLimit(validRequest())).toEqual(validRequest());
  });

  it('control characters (6-byte JSON escapes) no longer blow the cap once redacted', () => {
    const noisy = {
      atMs: 1,
      kind: 'console' as const,
      message: '\u001b[31mx'.repeat(50),
      source: '\u0001'.repeat(L.clientErrorSourceMaxLength),
    };
    const raw = withContext({ errors: Array.from({ length: L.maxClientErrors }, () => noisy) });
    expect(parses(raw)).toBe(true);
    expect(bugReportBodyBytes(raw)).toBeGreaterThan(L.bodyLimitBytes);
    const redacted = withContext({
      errors: raw.context.errors.map((entry) => ({
        ...entry,
        message: redactDiagnosticText(entry.message),
        ...(entry.source !== undefined ? { source: redactDiagnosticText(entry.source) } : {}),
      })),
    });
    expect(bugReportBodyBytes(redacted)).toBeLessThan(L.clientBodyBudgetBytes);
  });
});

describe('redactDiagnosticText', () => {
  const JWT =
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwiaWF0IjoxNzY2MzAwMDAwfQ.c2lnbmF0dXJlLW9ubHktZm9yLXRlc3Rz';
  const SECRET = 'A'.repeat(16) + '_-' + 'b9'.repeat(8);

  it('replaces e-mail addresses (incl. Czech letters)', () => {
    expect(redactDiagnosticText('napište na hrac@example.test prosím')).toBe(
      'napište na [email] prosím',
    );
    expect(redactDiagnosticText('Účet žluťoučký.kůň+tag@příklad.test nejde')).toBe(
      'Účet [email] nejde',
    );
  });

  it('replaces Bearer tokens, token URL parameters and long secrets', () => {
    expect(redactDiagnosticText(`Authorization: Bearer ${JWT}`)).toBe(
      'Authorization: Bearer [token]',
    );
    expect(redactDiagnosticText('GET /reset-password#token=abc123 failed')).toBe(
      'GET /reset-password#token=[token] failed',
    );
    expect(redactDiagnosticText('https://x.test/a?access_token=short&b=1')).toBe(
      'https://x.test/a?access_token=[token]&b=1',
    );
    expect(redactDiagnosticText(`/x?refresh_token=r1#y`)).toBe('/x?refresh_token=[token]#y');
    expect(redactDiagnosticText(`secret ${SECRET} end`)).toBe('secret [token] end');
    expect(redactDiagnosticText(`jwt ${JWT}`)).not.toContain('eyJhbGciOiJIUzI1NiJ9.eyJzdWIi');
  });

  it('keeps ordinary diagnostic text', () => {
    const text = 'TypeError: Cannot read properties of undefined (reading "x") at main.js:12:34';
    expect(redactDiagnosticText(text)).toBe(text);
    expect(redactDiagnosticText('a'.repeat(31))).toBe('a'.repeat(31));
    expect(redactDiagnosticText('')).toBe('');
  });

  it('is idempotent', () => {
    const inputs = [
      `Bearer ${JWT} for hrac@example.test at /verify-email#token=${SECRET}`,
      'mail: a.b@c.de, token=x&token=y',
      `Bearer [token] ${SECRET} [email]`,
    ];
    for (const input of inputs) {
      const once = redactDiagnosticText(input);
      expect(redactDiagnosticText(once)).toBe(once);
      expect(once).not.toContain('@c.de');
      expect(once).not.toContain('hrac@example.test');
    }
  });
});

describe('what the player saw', () => {
  const VIEW: BugReportView = {
    camera: { look: 135.5, tilt: 42, dist: 21.5 },
    heading: 90,
    floorM: 12.4,
    time: 0.93,
    weather: 'rain',
    tide: { share: 0.4, rising: true },
    quality: 'medium',
    touch: false,
    windows: ['skills'],
    target: 'mob.ash_stoker',
  };

  it('is optional, so an older client still reports', () => {
    expect(parses(validRequest())).toBe(true);
    expect(parses(withContext({ view: VIEW }))).toBe(true);
    const { tide: _tide, target: _target, ...least } = VIEW;
    expect(parses(withContext({ view: least }))).toBe(true);
  });

  it('takes numbers in their limits and ids, nothing else', () => {
    const wrong: Record<string, unknown>[] = [
      { heading: 361 },
      { heading: Number.NaN },
      { time: 1.5 },
      { floorM: L.maxAbsFloorM + 1 },
      { camera: { look: 0, tilt: 91, dist: 5 } },
      { camera: { look: 0, tilt: 9, dist: L.maxCameraDistanceM + 1 } },
      { tide: { share: 2, rising: false } },
      { weather: 'rain&hud=1' },
      { target: 'Někdo jiný' },
      { windows: ['a b'] },
      { windows: Array.from({ length: L.maxOpenWindows + 1 }, () => 'skills') },
      { screenshot: 'data:image/png;base64,AAAA' },
    ];
    for (const change of wrong) {
      const view = { ...VIEW, ...change };
      expect(parses(withContext({ view })), JSON.stringify(change)).toBe(false);
    }
  });

  it('gives the address of the same view', () => {
    const at = { x: 919.4, z: 540.123 };
    expect(bugReportViewPath(at, VIEW, 'class.warden')).toBe(
      '/?debug=photo&x=919.40&z=540.12&h=0&look=135.5&tilt=42&dist=21.5&time=0.93&weather=rain&tide=0.4&rising=1' +
        '&quality=medium&people=1&figure=idle&turn=314.5&class=warden',
    );
    const { tide: _tide, ...inland } = VIEW;
    const path = bugReportViewPath(at, inland, 'class.<b>');
    expect(path).not.toMatch(/tide|rising|class/);
    expect(bugReportViewPath(null, VIEW)).toBeNull();
    expect(bugReportViewPath(at, null)).toBeNull();
  });
});
