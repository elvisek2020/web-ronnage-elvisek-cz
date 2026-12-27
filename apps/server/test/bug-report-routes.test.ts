/**
 * P1 (ADR 0019, docs/milestones/P1.md §4.4): `POST /api/bug-report` over HTTP – Bearer, body
 * parsing and limits, Zod, per-account rate limit, 201 {id}, metrics, no e-mail gate.
 */
import {
  API_ROUTES,
  BUG_REPORT_LIMITS,
  BugReportResponseSchema,
  httpErrorBody,
  type BugReportRequest,
} from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAccessTokenService } from '../src/auth/tokens';
import { createMemoryModerationRepository } from '../src/persistence/memory-moderation';
import {
  type ApiHarness,
  counterValue,
  createApiHarness,
  request,
  type RequestOptions,
  type RunningApi,
  startApiServer,
  TEST_JWT_SECRET,
  testEmail,
} from './support-http';

const RATE_LIMIT = { max: 3, windowS: 3600 };

const moderation = createMemoryModerationRepository();

let harness: ApiHarness;
let api: RunningApi;

beforeAll(async () => {
  harness = createApiHarness({
    rateLimits: { bugReportPerAccount: RATE_LIMIT },
    // The gate is on for the rest of the API: bug reports must still work unverified.
    emailVerification: { required: true },
  });
  api = await startApiServer({ ...harness.deps, moderation });
});
afterAll(async () => {
  await api.close();
});

const tokens = () =>
  createAccessTokenService({ secret: TEST_JWT_SECRET, ttlS: 900, now: harness.clock.now });

/** A fresh (unverified) account and its access token. */
async function account(): Promise<{ accountId: string; bearer: string }> {
  const created = await harness.accounts.create({ email: testEmail('report'), passwordHash: 'x' });
  if (!created.ok) throw new Error('account not created');
  const { token } = await tokens().issue(created.account.id, created.account.credentialsEpoch);
  return { accountId: created.account.id, bearer: token };
}

function validBody(overrides: Partial<BugReportRequest> = {}): BugReportRequest {
  return {
    description: 'Po teleportu zůstala kamera viset ve vzduchu.',
    category: 'graphics',
    context: {
      clientVersion: '20261221.1200',
      characterId: null,
      zoneId: 'zone.test',
      position: { x: 100, z: 200 },
      viewport: { width: 1280, height: 720 },
      errors: [{ atMs: 5, kind: 'error', message: 'contact hrac@example.test' }],
    },
    ...overrides,
  };
}

function post(options: RequestOptions) {
  return request(api.baseUrl, 'POST', API_ROUTES.bugReport, options);
}

describe('POST /api/bug-report', () => {
  it('stores a report of an unverified account and answers 201 {id}', async () => {
    const { accountId, bearer } = await account();
    const ok = await counterValue(harness.metrics, 'bugReports', { result: 'ok' });
    const response = await post({
      bearer,
      body: validBody(),
      headers: { 'user-agent': 'RonnAgeTest/1.0 (route)' },
    });
    expect(response.status).toBe(201);
    const { id } = BugReportResponseSchema.parse(response.body);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const stored = harness.bugReports.all().find((row) => row.id === id);
    expect(stored).toMatchObject({
      accountId,
      characterId: null,
      category: 'graphics',
      userAgent: 'RonnAgeTest/1.0 (route)',
      serverVersion: harness.deps.settings.serverVersion,
      clientErrors: [{ atMs: 5, kind: 'error', message: 'contact [email]' }],
    });
    expect(await counterValue(harness.metrics, 'bugReports', { result: 'ok' })).toBe(ok + 1);
  });

  it('keeps an own character id and drops a foreign one', async () => {
    const owner = await account();
    const created = await harness.characters.create(
      {
        accountId: owner.accountId,
        name: 'Hlasatel',
        nameKey: 'hlasatel',
        classId: 'class.warden',
        zoneId: 'zone.test',
        x: 0,
        z: 0,
        hp: 1,
        mp: 1,
      },
      5,
    );
    if (!created.ok) throw new Error('character not created');
    const characterId = created.character.id;
    const context = { ...validBody().context, characterId };
    const own = await post({ bearer: owner.bearer, body: validBody({ context }) });
    expect(own.status).toBe(201);
    const stranger = await account();
    const foreign = await post({ bearer: stranger.bearer, body: validBody({ context }) });
    expect(foreign.status).toBe(201);
    const byId = (response: typeof own) =>
      harness.bugReports
        .all()
        .find((row) => row.id === BugReportResponseSchema.parse(response.body).id);
    expect(byId(own)?.characterId).toBe(characterId);
    expect(byId(foreign)?.characterId).toBeNull();
  });

  it('401 without or with a bad Bearer token (nothing stored)', async () => {
    const before = harness.bugReports.all().length;
    const none = await post({ body: validBody() });
    expect(none.status).toBe(401);
    expect(none.body).toEqual(httpErrorBody('unauthorized'));
    const bad = await post({ bearer: 'not-a-token', body: validBody() });
    expect(bad.status).toBe(401);
    expect(harness.bugReports.all()).toHaveLength(before);
  });

  it('400 invalid_request for bad bodies (shape, short text, strict keys, JSON, type)', async () => {
    const invalid = await counterValue(harness.metrics, 'bugReports', {
      result: 'invalid_request',
    });
    const cases: RequestOptions[] = [
      { body: {} },
      { body: validBody({ description: 'krátké' }) },
      { body: { ...validBody(), extra: true } },
      { body: { ...validBody(), category: 'cheating' } },
      { body: validBody({ context: { ...validBody().context, characterId: 'nope' } }) },
      { rawBody: '{"description": ' },
      { rawBody: JSON.stringify(validBody()), headers: { 'content-type': 'text/plain' } },
      { rawBody: '"just a string"' },
    ];
    for (const options of cases) {
      // A fresh account per case: invalid requests count towards the per-account limit too.
      const { bearer } = await account();
      const response = await post({ bearer, ...options });
      expect(response.status, JSON.stringify(options).slice(0, 80)).toBe(400);
      expect(response.body).toEqual(httpErrorBody('invalid_request'));
    }
    expect(await counterValue(harness.metrics, 'bugReports', { result: 'invalid_request' })).toBe(
      invalid + cases.length,
    );
  });

  it('accepts a body above the router default (16 kB) and rejects one above 32 kB', async () => {
    const { bearer } = await account();
    const entry = {
      atMs: 1,
      kind: 'console' as const,
      message: 'ž'.repeat(BUG_REPORT_LIMITS.clientErrorMessageMaxLength),
    };
    const big = validBody({
      description: 'ř'.repeat(BUG_REPORT_LIMITS.descriptionMaxLength),
      context: {
        ...validBody().context,
        errors: Array.from({ length: BUG_REPORT_LIMITS.maxClientErrors }, () => entry),
      },
    });
    const size = Buffer.byteLength(JSON.stringify(big));
    expect(size).toBeGreaterThan(16 * 1024);
    expect(size).toBeLessThan(BUG_REPORT_LIMITS.bodyLimitBytes);
    expect((await post({ bearer, body: big })).status).toBe(201);

    const tooLarge = JSON.stringify({
      ...big,
      padding: 'x'.repeat(BUG_REPORT_LIMITS.bodyLimitBytes),
    });
    const response = await post({ bearer, rawBody: tooLarge });
    expect(response.status).toBe(400);
    expect(response.body).toEqual(httpErrorBody('invalid_request'));
  });

  it('429 per account with Retry-After; other accounts are not affected', async () => {
    const { bearer } = await account();
    const limited = await counterValue(harness.metrics, 'httpRateLimited', { route: 'bug_report' });
    const rateLimited = await counterValue(harness.metrics, 'bugReports', {
      result: 'rate_limited',
    });
    for (let i = 0; i < RATE_LIMIT.max; i++) {
      expect((await post({ bearer, body: validBody() })).status).toBe(201);
    }
    const rejected = await post({ bearer, body: validBody() });
    expect(rejected.status).toBe(429);
    expect(Number(rejected.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(rejected.body).toMatchObject({ error: { code: 'rate_limited' } });
    expect(await counterValue(harness.metrics, 'httpRateLimited', { route: 'bug_report' })).toBe(
      limited + 1,
    );
    expect(await counterValue(harness.metrics, 'bugReports', { result: 'rate_limited' })).toBe(
      rateLimited + 1,
    );
    const other = await account();
    expect((await post({ bearer: other.bearer, body: validBody() })).status).toBe(201);
  });

  it('gm and admin have no limit; a banned admin and a failed role read keep it', async () => {
    const overLimit = async (bearer: string) => {
      const statuses: number[] = [];
      for (let i = 0; i < RATE_LIMIT.max + 2; i++) {
        statuses.push((await post({ bearer, body: validBody() })).status);
      }
      return statuses.slice(RATE_LIMIT.max);
    };
    for (const role of ['gm', 'admin'] as const) {
      const staff = await account();
      moderation.setRole(staff.accountId, role);
      expect(await overLimit(staff.bearer), role).toEqual([201, 201]);
      // The role counts now, not at the first report.
      moderation.setRole(staff.accountId, 'player');
      expect((await post({ bearer: staff.bearer, body: validBody() })).status).toBe(429);
    }
    const banned = await account();
    moderation.setRole(banned.accountId, 'admin');
    moderation.setBannedUntil(banned.accountId, new Date(harness.clock.now() + 60_000));
    expect(await overLimit(banned.bearer)).toEqual([429, 429]);

    const unread = await account();
    moderation.setRole(unread.accountId, 'admin');
    const read = vi.spyOn(moderation, 'staffStatusOf').mockRejectedValue(new Error('db down'));
    try {
      expect(await overLimit(unread.bearer)).toEqual([429, 429]);
    } finally {
      read.mockRestore();
    }
  });

  it('500 server_error when storing fails (metric error)', async () => {
    const { bearer } = await account();
    const errors = await counterValue(harness.metrics, 'bugReports', { result: 'error' });
    const insert = vi
      .spyOn(harness.bugReports, 'insert')
      .mockRejectedValueOnce(new Error('db down'));
    try {
      const response = await post({ bearer, body: validBody() });
      expect(response.status).toBe(500);
      expect(response.body).toEqual(httpErrorBody('server_error'));
    } finally {
      insert.mockRestore();
    }
    expect(await counterValue(harness.metrics, 'bugReports', { result: 'error' })).toBe(errors + 1);
  });

  it('other methods fall through to 404', async () => {
    const { bearer } = await account();
    const response = await request(api.baseUrl, 'GET', API_ROUTES.bugReport, { bearer });
    expect(response.status).toBe(404);
    expect(response.body).toEqual(httpErrorBody('not_found'));
  });
});
