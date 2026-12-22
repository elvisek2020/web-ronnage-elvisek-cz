/**
 * P1 (docs/milestones/P1.md §4.2): the in-memory BugReportRepository (same contract cases as the
 * Drizzle one, which bug-report.db.test.ts runs against PostgreSQL) and the shared helpers.
 */
import { describe, expect, it } from 'vitest';
import { clampListLimit, normalizeReference } from '../src/persistence/bug-reports';
import { createMemoryBugReportRepository } from '../src/persistence/memory-bug-reports';
import { describeBugReportRepository, reportInput } from './bug-report-cases';
import { TEST_EPOCH_MS } from './support-http';

const ACCOUNT = '11111111-2222-4333-8444-555555555555';

describe('normalizeReference / clampListLimit', () => {
  it('accepts hex prefixes of 8–36 characters (any case) only', () => {
    expect(normalizeReference('AB12CD34')).toBe('ab12cd34');
    expect(normalizeReference(' ab12cd34 ')).toBe('ab12cd34');
    expect(normalizeReference('ab12cd34-0000-4000-8000-000000000000')).toBe(
      'ab12cd34-0000-4000-8000-000000000000',
    );
    for (const junk of [
      'ab12cd3',
      'ab12cd3%',
      '%%%%%%%%',
      'ab12cd34_',
      'zzzzzzzz',
      '',
      'a'.repeat(37),
    ]) {
      expect(normalizeReference(junk)).toBeNull();
    }
  });

  it('clamps list limits to 1–500', () => {
    expect(clampListLimit(0)).toBe(1);
    expect(clampListLimit(20)).toBe(20);
    expect(clampListLimit(20.9)).toBe(20);
    expect(clampListLimit(10_000)).toBe(500);
    expect(clampListLimit(Number.NaN)).toBe(1);
  });
});

describeBugReportRepository('memory BugReportRepository', () => {
  const nextIds: string[] = [];
  const repo = createMemoryBugReportRepository({
    generateId: () => nextIds.shift() ?? crypto.randomUUID(),
  });
  return Promise.resolve({
    repo,
    accountId: ACCOUNT,
    async insertWithId(id: string, createdAt: Date) {
      nextIds.push(id);
      await repo.insert(reportInput(ACCOUNT), createdAt);
    },
    newCharacter() {
      const id = crypto.randomUUID();
      repo.setCharacterName(id, 'Hlasatel');
      return Promise.resolve({ id, name: 'Hlasatel' });
    },
    deleteCharacter(id: string) {
      repo.setCharacterName(id, 'Hlasatel', true);
      return Promise.resolve();
    },
  });
});

describe('memory BugReportRepository specifics', () => {
  it('all() lists every row oldest first', async () => {
    const repo = createMemoryBugReportRepository();
    const a = await repo.insert(reportInput(ACCOUNT), new Date(TEST_EPOCH_MS));
    const b = await repo.insert(reportInput(ACCOUNT), new Date(TEST_EPOCH_MS + 1));
    expect(repo.all().map((r) => r.id)).toEqual([a.id, b.id]);
  });

  it('returns copies (callers cannot mutate stored rows)', async () => {
    const repo = createMemoryBugReportRepository();
    const record = await repo.insert(reportInput(ACCOUNT), new Date(TEST_EPOCH_MS));
    (record.clientErrors as readonly { message: string }[])[0]!.message = 'changed';
    record.createdAt.setTime(0);
    const [stored] = repo.all();
    expect(stored?.clientErrors[0]?.message).toBe('boom');
    expect(stored?.createdAt.getTime()).toBe(TEST_EPOCH_MS);
  });

  it('setStatus rejects an invalid status like the CHECK constraint', async () => {
    const repo = createMemoryBugReportRepository();
    const record = await repo.insert(reportInput(ACCOUNT), new Date(TEST_EPOCH_MS));
    await expect(
      repo.setStatus(record.id, 'closed' as never, 1, new Date(TEST_EPOCH_MS)),
    ).rejects.toThrow(/status/);
  });
});
