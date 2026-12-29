import {
  BUG_REPORT_LIMITS,
  BugReportRequestSchema,
  bugReportBodyBytes,
  type ClientErrorEntry,
} from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import {
  UNKNOWN_CLIENT_VERSION,
  buildBugReport,
  bugReportFailure,
  categoryFromValue,
  descriptionCounter,
  validateDescription,
  type BugReportInput,
} from './bug-report-model';

const CHARACTER_ID = '7d1e2f3a-4b5c-4d6e-8f70-819a2b3c4d5e';
const ERRORS: ClientErrorEntry[] = [
  { atMs: 1, kind: 'error', message: 'TypeError: x', source: '/assets/a.js:1:2' },
  { atMs: 2, kind: 'console', message: 'Selhalo' },
];

function input(overrides: Partial<BugReportInput> = {}): BugReportInput {
  return {
    description: '  Postava prošla zdí u mlýna.  ',
    category: 'graphics',
    clientVersion: '20261221.1200',
    characterId: CHARACTER_ID,
    zoneId: 'zone.starter',
    position: { x: 512.25, z: 498.5 },
    viewport: { width: 1280, height: 720 },
    errors: ERRORS,
    ...overrides,
  };
}

describe('validateDescription', () => {
  const { descriptionMinLength: min, descriptionMaxLength: max } = BUG_REPORT_LIMITS;

  it('counts trimmed code points like the server', () => {
    expect(validateDescription('x'.repeat(min))).toBeNull();
    expect(validateDescription(`   ${'x'.repeat(min - 1)}   `)).toEqual({
      i18nKey: 'ui.bug_report.too_short',
      params: { min },
    });
    expect(validateDescription('🙂'.repeat(min))).toBeNull();
    expect(validateDescription('ž'.repeat(max))).toBeNull();
    expect(validateDescription('ž'.repeat(max + 1))).toEqual({
      i18nKey: 'ui.bug_report.too_long',
      params: { max },
    });
  });
});

describe('descriptionCounter', () => {
  it('shows the trimmed count and flags an overflow', () => {
    expect(descriptionCounter('  abc ')).toEqual({
      i18nKey: 'ui.bug_report.counter',
      params: { count: 3, max: BUG_REPORT_LIMITS.descriptionMaxLength },
      over: false,
    });
    expect(descriptionCounter('🙂'.repeat(BUG_REPORT_LIMITS.descriptionMaxLength + 1)).over).toBe(
      true,
    );
  });
});

describe('categoryFromValue', () => {
  it('maps select values to categories, anything else to none', () => {
    expect(categoryFromValue('controls')).toBe('controls');
    expect(categoryFromValue('')).toBeNull();
    expect(categoryFromValue('hack')).toBeNull();
  });
});

describe('buildBugReport', () => {
  it('builds a schema-valid body with the full context', () => {
    const body = buildBugReport(input());
    expect(body).toEqual({
      description: 'Postava prošla zdí u mlýna.',
      category: 'graphics',
      context: {
        clientVersion: '20261221.1200',
        characterId: CHARACTER_ID,
        zoneId: 'zone.starter',
        position: { x: 512.25, z: 498.5 },
        viewport: { width: 1280, height: 720 },
        errors: ERRORS,
      },
    });
    expect(BugReportRequestSchema.safeParse(body).success).toBe(true);
  });

  it('takes the measurement of „Monitor výkonu“ along, cut to what the wire allows (M4.16)', () => {
    const body = buildBugReport(input({ performance: 'Snímky: 60 FPS\nOdezva: 23 ms\u0007\n' }));
    expect(body.context.performance).toBe('Snímky: 60 FPS\nOdezva: 23 ms');
    expect(BugReportRequestSchema.safeParse(body).success).toBe(true);
    const long = buildBugReport(input({ performance: 'x'.repeat(3000) }));
    expect(BugReportRequestSchema.safeParse(long).success).toBe(true);
    for (const performance of [null, undefined, ' ']) {
      expect(buildBugReport(input({ performance })).context).not.toHaveProperty('performance');
    }
  });

  it('takes along what the player sees, and rather nothing of it than a report that is refused', () => {
    const view = {
      camera: { look: 135.5, tilt: 42, dist: 21.5 },
      heading: 90,
      floorM: 12.4,
      time: 0.93,
      weather: 'rain',
      quality: 'medium',
      touch: false,
      windows: [],
    };
    const body = buildBugReport(input({ view }));
    expect(body.context.view).toEqual(view);
    expect(BugReportRequestSchema.safeParse(body).success).toBe(true);
    for (const broken of [null, undefined, { ...view, floorM: Number.NaN }]) {
      expect(buildBugReport(input({ view: broken })).context).not.toHaveProperty('view');
    }
  });

  it('omits the category and viewport and sends nulls outside the world', () => {
    const body = buildBugReport(
      input({ category: null, characterId: null, zoneId: null, position: null, viewport: null }),
    );
    expect(body).not.toHaveProperty('category');
    expect(body.context).not.toHaveProperty('viewport');
    expect(body.context).toMatchObject({ characterId: null, zoneId: null, position: null });
    expect(BugReportRequestSchema.safeParse(body).success).toBe(true);
  });

  it('drops context values the wire schema would reject instead of failing the report', () => {
    const many = Array.from({ length: 30 }, (_, i): ClientErrorEntry => ({
      atMs: i,
      kind: 'console',
      message: `e${i}`,
    }));
    const body = buildBugReport(
      input({
        clientVersion: '  ',
        characterId: 'not-a-uuid',
        zoneId: 'z'.repeat(100),
        position: { x: Number.NaN, z: 1 },
        viewport: { width: 99_999.4, height: -5 },
        errors: many,
      }),
    );
    expect(body.context.clientVersion).toBe(UNKNOWN_CLIENT_VERSION);
    expect(body.context.characterId).toBeNull();
    expect(body.context.zoneId).toHaveLength(BUG_REPORT_LIMITS.zoneIdMaxLength);
    expect(body.context.position).toBeNull();
    expect(body.context.viewport).toEqual({ width: BUG_REPORT_LIMITS.maxViewportPx, height: 0 });
    expect(body.context.errors).toHaveLength(BUG_REPORT_LIMITS.maxClientErrors);
    expect(body.context.errors[0]?.message).toBe('e10');
    expect(BugReportRequestSchema.safeParse(body).success).toBe(true);
  });

  it('drops the oldest errors until the body fits the 32 kB cap', () => {
    const astral = '\u{1F41B}';
    const errors: ClientErrorEntry[] = Array.from(
      { length: BUG_REPORT_LIMITS.maxClientErrors },
      (_, index) => ({
        atMs: index,
        kind: 'error',
        message: astral.repeat(BUG_REPORT_LIMITS.clientErrorMessageMaxLength),
        source: astral.repeat(BUG_REPORT_LIMITS.clientErrorSourceMaxLength),
      }),
    );
    const body = buildBugReport(input({ errors }));
    expect(bugReportBodyBytes(body)).toBeLessThanOrEqual(BUG_REPORT_LIMITS.clientBodyBudgetBytes);
    expect(body.context.errors.length).toBeLessThan(errors.length);
    expect(body.context.errors.at(-1)?.atMs).toBe(errors.length - 1);
    expect(BugReportRequestSchema.safeParse(body).success).toBe(true);
  });

  it('does not share the error objects with the buffer', () => {
    const errors = [{ ...ERRORS[1] } as ClientErrorEntry];
    const body = buildBugReport(input({ errors }));
    expect(body.context.errors[0]).not.toBe(errors[0]);
  });
});

describe('bugReportFailure', () => {
  it('maps 429 to too many attempts and other errors to their key', () => {
    expect(bugReportFailure(new ApiError(429, 'rate_limited', 'error.too_many_attempts'))).toEqual({
      i18nKey: 'error.too_many_attempts',
    });
    expect(bugReportFailure(new ApiError(400, 'invalid_request', 'error.invalid_message'))).toEqual(
      { i18nKey: 'error.invalid_message' },
    );
    expect(bugReportFailure(new Error('x'))).toEqual({ i18nKey: 'error.server_error' });
  });
});
