/**
 * M5.1 (docs/milestones/M5.1.md §4.2, §7.6): the in-memory EventRepository against the shared
 * contract cases (events.db.test.ts runs the same cases against PostgreSQL), plus the memory-only
 * test hooks `runs()`, `requests()`, `failNext()` and `generateId`.
 */
import { describe, expect, it } from 'vitest';
import { clampEventHistoryLimit } from '../src/persistence/events';
import { createMemoryEventRepository } from '../src/persistence/memory-events';
import { describeEventRepository, invasionInput } from './event-repository-cases';
import { TEST_EPOCH_MS } from './support-http';

describeEventRepository('memory EventRepository', () =>
  Promise.resolve({ repo: createMemoryEventRepository() }),
);

describe('memory EventRepository test hooks', () => {
  it('runs() and requests() list every row oldest first as copies', async () => {
    const repo = createMemoryEventRepository();
    const now = new Date(TEST_EPOCH_MS);
    const first = await repo.startRun(invasionInput('zone.a'), now);
    const second = await repo.startRun(invasionInput('zone.b'), new Date(TEST_EPOCH_MS + 1000));
    await repo.enqueueRequest({ action: 'stop', requestedBy: 'cli' }, now);
    const runs = repo.runs();
    expect(runs.map((run) => run.id)).toEqual([first.run.id, second.run.id]);
    runs[0]?.startedAt.setTime(0);
    expect(repo.runs()[0]?.startedAt.getTime()).toBe(TEST_EPOCH_MS);
    expect(repo.requests().map((row) => row.id)).toEqual([1]);
  });

  it('failNext rejects exactly the next call', async () => {
    const repo = createMemoryEventRepository();
    repo.failNext(new Error('db down'));
    await expect(repo.openRuns('zone.a')).rejects.toThrow('db down');
    await expect(repo.openRuns('zone.a')).resolves.toEqual([]);
    repo.failNext(new Error('db down again'));
    await expect(repo.startRun(invasionInput('zone.a'), new Date(TEST_EPOCH_MS))).rejects.toThrow(
      'db down again',
    );
    expect(repo.runs()).toEqual([]);
  });

  it('uses the injected id generator', async () => {
    const repo = createMemoryEventRepository({
      generateId: () => '00000000-0000-4000-8000-000000000001',
    });
    const result = await repo.startRun(invasionInput('zone.a'), new Date(TEST_EPOCH_MS));
    expect(result.run.id).toBe('00000000-0000-4000-8000-000000000001');
  });

  it('clampEventHistoryLimit bounds the limit to 1-100', () => {
    expect(clampEventHistoryLimit(0)).toBe(1);
    expect(clampEventHistoryLimit(Number.NaN)).toBe(1);
    expect(clampEventHistoryLimit(7.8)).toBe(7);
    expect(clampEventHistoryLimit(101)).toBe(100);
  });
});
