/**
 * P1 (ADR 0019, docs/milestones/P1.md §4.3): BugReportService – character ownership, redaction,
 * user agent truncation, nulls, logging without the description.
 */
import {
  BUG_REPORT_LIMITS,
  BugReportRequestSchema,
  type BugReportRequest,
} from '@ronnage/protocol';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import {
  createBugReportService,
  normalizeUserAgent,
  truncateCodePoints,
} from '../src/bug-reports/service';
import { createMetrics } from '../src/metrics';
import { createMemoryCharacterRepository } from '../src/persistence';
import { createMemoryBugReportRepository } from '../src/persistence/memory-bug-reports';
import { REPORT_VIEW } from './bug-report-cases';
import { TEST_EPOCH_MS } from './support-http';

const ACCOUNT = '11111111-2222-4333-8444-555555555555';
const OTHER_ACCOUNT = '99999999-2222-4333-8444-555555555555';
const SECRET = 'Q'.repeat(40);

function capture() {
  const lines: Record<string, unknown>[] = [];
  const logger = pino(
    { level: 'trace' },
    { write: (chunk: string) => void lines.push(JSON.parse(chunk) as Record<string, unknown>) },
  );
  return { logger, lines };
}

async function setup() {
  const reports = createMemoryBugReportRepository();
  const characters = createMemoryCharacterRepository({ now: () => TEST_EPOCH_MS });
  const { logger, lines } = capture();
  const service = createBugReportService({
    reports,
    characters,
    serverVersion: '20261221.0900',
    now: () => TEST_EPOCH_MS,
    logger,
    metrics: createMetrics(),
  });
  const created = await characters.create(
    {
      accountId: ACCOUNT,
      name: 'Brumla',
      nameKey: 'brumla',
      classId: 'class.warden',
      zoneId: 'zone.test',
      x: 1,
      z: 2,
      hp: 10,
      mp: 5,
    },
    3,
  );
  if (!created.ok) throw new Error('character not created');
  return { reports, service, lines, characterId: created.character.id };
}

function parsed(body: BugReportRequest) {
  return BugReportRequestSchema.parse(body);
}

function body(characterId: string | null, overrides: Partial<BugReportRequest> = {}) {
  return {
    description: '  Při boji s vlkem zmizel ukazatel života.  ',
    category: 'gameplay' as const,
    context: {
      clientVersion: '20261221.1200',
      characterId,
      zoneId: 'zone.test',
      position: { x: 12.5, z: -7.25 },
      viewport: { width: 1600, height: 900 },
      errors: [
        {
          atMs: 1000,
          kind: 'error' as const,
          message: `Failed for hrac@example.test with Bearer ${SECRET}`,
          source: `https://hra.test/assets/main.js?token=abc:1:2`,
        },
        { atMs: 2000, kind: 'console' as const, message: 'plain message' },
      ],
    },
    ...overrides,
  } satisfies BugReportRequest;
}

describe('truncateCodePoints / normalizeUserAgent', () => {
  it('never splits a surrogate pair', () => {
    expect(truncateCodePoints('abc', 5)).toBe('abc');
    expect(truncateCodePoints('🐛🐛🐛', 2)).toBe('🐛🐛');
    expect(truncateCodePoints('a🐛b', 2)).toBe('a🐛');
  });

  it('trims, truncates to 512 code points, empty → null', () => {
    expect(normalizeUserAgent(undefined)).toBeNull();
    expect(normalizeUserAgent('   ')).toBeNull();
    expect(normalizeUserAgent(' Agent/1 ')).toBe('Agent/1');
    const long = 'U'.repeat(BUG_REPORT_LIMITS.userAgentMaxLength + 100);
    expect(normalizeUserAgent(long)).toHaveLength(BUG_REPORT_LIMITS.userAgentMaxLength);
  });
});

describe('BugReportService.submit', () => {
  it('stores the full context of an own character', async () => {
    const { reports, service, characterId } = await setup();
    const record = await service.submit({
      accountId: ACCOUNT,
      request: parsed(body(characterId)),
      userAgent: 'Mozilla/5.0 (TestOS) RonnAgeTest/1',
    });
    expect(record).toMatchObject({
      accountId: ACCOUNT,
      characterId,
      category: 'gameplay',
      description: 'Při boji s vlkem zmizel ukazatel života.',
      clientVersion: '20261221.1200',
      serverVersion: '20261221.0900',
      zoneId: 'zone.test',
      posX: 12.5,
      posZ: -7.25,
      viewportWidth: 1600,
      viewportHeight: 900,
      userAgent: 'Mozilla/5.0 (TestOS) RonnAgeTest/1',
      status: 'new',
      version: 1,
    });
    expect(record.createdAt.getTime()).toBe(TEST_EPOCH_MS);
    expect(reports.all()).toHaveLength(1);
  });

  it('keeps what the player saw, and level and class of the own character as the server knows them', async () => {
    const { service, characterId } = await setup();
    const base = body(characterId);
    const request = parsed({ ...base, context: { ...base.context, view: REPORT_VIEW } });
    const own = await service.submit({ accountId: ACCOUNT, request, userAgent: undefined });
    expect(own).toMatchObject({
      characterLevel: 1,
      characterClass: 'class.warden',
      view: REPORT_VIEW,
    });
    const foreign = await service.submit({
      accountId: OTHER_ACCOUNT,
      request: parsed(base),
      userAgent: undefined,
    });
    expect(foreign).toMatchObject({ characterLevel: null, characterClass: null, view: null });
  });

  it('drops a foreign or unknown character id (never an error)', async () => {
    const { service, characterId } = await setup();
    const foreign = await service.submit({
      accountId: OTHER_ACCOUNT,
      request: parsed(body(characterId)),
      userAgent: undefined,
    });
    expect(foreign.characterId).toBeNull();
    const unknown = await service.submit({
      accountId: ACCOUNT,
      request: parsed(body('0b6c3f0e-4f3a-4c1e-9a55-2d0f6f1c9b10')),
      userAgent: undefined,
    });
    expect(unknown.characterId).toBeNull();
    expect(unknown.userAgent).toBeNull();
  });

  it('redacts the description and every client error message and source', async () => {
    const { service } = await setup();
    const record = await service.submit({
      accountId: ACCOUNT,
      request: parsed(
        body(null, { description: `Nejde login pro hrac@example.test, token ${SECRET}` }),
      ),
      userAgent: undefined,
    });
    expect(record.description).toBe('Nejde login pro [email], token [token]');
    expect(record.clientErrors).toEqual([
      {
        atMs: 1000,
        kind: 'error',
        message: 'Failed for [email] with Bearer [token]',
        source: 'https://hra.test/assets/main.js?token=[token]',
      },
      { atMs: 2000, kind: 'console', message: 'plain message' },
    ]);
    const stored = JSON.stringify(record);
    expect(stored).not.toContain('hrac@example.test');
    expect(stored).not.toContain(SECRET);
  });

  it('maps a missing category, viewport and position to nulls', async () => {
    const { service } = await setup();
    const base = body(null);
    const { category: _category, ...withoutCategory } = base;
    void _category;
    const { viewport: _viewport, ...context } = base.context;
    void _viewport;
    const record = await service.submit({
      accountId: ACCOUNT,
      request: parsed({
        ...withoutCategory,
        context: { ...context, zoneId: null, position: null, errors: [] },
      }),
      userAgent: '',
    });
    expect(record).toMatchObject({
      category: null,
      zoneId: null,
      posX: null,
      posZ: null,
      viewportWidth: null,
      viewportHeight: null,
      userAgent: null,
      clientErrors: [],
    });
  });

  it('logs the report id, account and category but never the description', async () => {
    const { service, lines } = await setup();
    const record = await service.submit({
      accountId: ACCOUNT,
      request: parsed(body(null, { description: 'Tajný popis chyby, který nepatří do logu.' })),
      userAgent: 'Agent/1',
    });
    const stored = lines.filter((line) => line.msg === 'bug report stored');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      reportId: record.id,
      accountId: ACCOUNT,
      category: 'gameplay',
    });
    const all = JSON.stringify(lines);
    expect(all).not.toContain('Tajný popis');
    expect(all).not.toContain('Agent/1');
  });

  it('propagates repository errors', async () => {
    const { logger } = capture();
    const service = createBugReportService({
      reports: {
        ...createMemoryBugReportRepository(),
        insert: () => Promise.reject(new Error('db down')),
      },
      characters: createMemoryCharacterRepository(),
      serverVersion: 'x',
      now: () => TEST_EPOCH_MS,
      logger,
      metrics: createMetrics(),
    });
    await expect(
      service.submit({ accountId: ACCOUNT, request: parsed(body(null)), userAgent: undefined }),
    ).rejects.toThrow('db down');
  });
});
