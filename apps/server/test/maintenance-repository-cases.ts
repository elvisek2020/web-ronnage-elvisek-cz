/**
 * P1.2 (docs/milestones/P1.2.md §4.2, §13.1): contract cases of `MaintenanceRepository`, shared by
 * the memory repository (maintenance-repository.test.ts) and the Drizzle one on PostgreSQL
 * (maintenance.db.test.ts). Not a test file itself. When a case and the documentation in
 * src/maintenance/types.ts disagree, the documentation wins.
 *
 * The table allows one open window in the whole database, so every case starts from `reset()`
 * (no open window) and the cases of one file run sequentially. Times lie ~100 years ahead
 * (`futureBase`) and every case gets its own day after the previous one, so "newest first" holds
 * on a database shared with earlier cases (the DB test deletes rows > 50 years ahead first).
 */
import { describe, expect, it } from 'vitest';
import type { AnnounceMaintenanceInput, MaintenanceRepository } from '../src/maintenance/types';
import { MAINTENANCE_LIST_MAX_LIMIT } from '../src/persistence/maintenance';
import { futureBase } from './bug-report-cases';

export const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export interface MaintenanceCaseEnv {
  readonly repo: MaintenanceRepository;
  /** Closes any open window (and forgets nothing else). */
  reset(): Promise<void>;
}

export function announceInput(
  shutdownAt: Date,
  overrides: Partial<AnnounceMaintenanceInput> = {},
): AnnounceMaintenanceInput {
  return { shutdownAt, reason: 'update', announcedBy: 'cli:test', ...overrides };
}

export function describeMaintenanceRepository(
  name: string,
  setup: () => Promise<MaintenanceCaseEnv>,
): void {
  describe(name, () => {
    let caseIndex = 0;
    async function fresh() {
      const env = await setup();
      await env.reset();
      caseIndex += 1;
      return { ...env, base: futureBase() + caseIndex * DAY_MS };
    }

    it('has no open window after a reset', async () => {
      const { repo } = await fresh();
      expect(await repo.open()).toBeNull();
    });

    it('announce stores an open window that open() returns', async () => {
      const { repo, base } = await fresh();
      const shutdownAt = new Date(base + 10 * MINUTE_MS);
      const result = await repo.announce(
        announceInput(shutdownAt, { announcedBy: 'cli:anna' }),
        new Date(base),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.window).toMatchObject({
        shutdownAt,
        reason: 'update',
        announcedAt: new Date(base),
        announcedBy: 'cli:anna',
        cancelledAt: null,
        cancelledBy: null,
        completedAt: null,
      });
      expect(result.window.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(await repo.open()).toEqual(result.window);
    });

    it('stores a missing reason as null', async () => {
      const { repo, base } = await fresh();
      const result = await repo.announce(
        announceInput(new Date(base + MINUTE_MS), { reason: null }),
        new Date(base),
      );
      expect(result.ok && result.window.reason).toBeNull();
      expect((await repo.open())?.reason).toBeNull();
    });

    it('a second announce is already_open with the open window and changes nothing', async () => {
      const { repo, base } = await fresh();
      const first = await repo.announce(
        announceInput(new Date(base + 10 * MINUTE_MS)),
        new Date(base),
      );
      if (!first.ok) throw new Error('first announce failed');
      const second = await repo.announce(
        announceInput(new Date(base + 20 * MINUTE_MS), { reason: 'fix' }),
        new Date(base + MINUTE_MS),
      );
      expect(second).toEqual({ ok: false, error: 'already_open', window: first.window });
      expect(await repo.open()).toEqual(first.window);
      const [latest] = await repo.list(1);
      expect(latest?.id).toBe(first.window.id);
    });

    it('cancel closes the open window once; a new announce is then possible', async () => {
      const { repo, base } = await fresh();
      const first = await repo.announce(
        announceInput(new Date(base + 10 * MINUTE_MS)),
        new Date(base),
      );
      if (!first.ok) throw new Error('announce failed');
      const cancelled = await repo.cancel('cli:bob', new Date(base + 2 * MINUTE_MS));
      expect(cancelled).toEqual({
        ...first.window,
        cancelledAt: new Date(base + 2 * MINUTE_MS),
        cancelledBy: 'cli:bob',
      });
      expect(await repo.open()).toBeNull();
      expect(await repo.cancel('cli:bob', new Date(base + 3 * MINUTE_MS))).toBeNull();
      const next = await repo.announce(
        announceInput(new Date(base + 30 * MINUTE_MS)),
        new Date(base + 4 * MINUTE_MS),
      );
      expect(next.ok).toBe(true);
      expect(next.window.id).not.toBe(first.window.id);
    });

    it('completeDue completes the open window only once its shutdown time is reached', async () => {
      const { repo, base } = await fresh();
      const shutdownAt = new Date(base + 10 * MINUTE_MS);
      const announced = await repo.announce(announceInput(shutdownAt), new Date(base));
      if (!announced.ok) throw new Error('announce failed');
      expect(await repo.completeDue(new Date(shutdownAt.getTime() - 1))).toBeNull();
      expect((await repo.open())?.id).toBe(announced.window.id);
      const completed = await repo.completeDue(shutdownAt);
      expect(completed).toEqual({ ...announced.window, completedAt: shutdownAt });
      expect(await repo.open()).toBeNull();
      expect(await repo.completeDue(new Date(shutdownAt.getTime() + MINUTE_MS))).toBeNull();
    });

    it('completeDue and cancel never touch closed windows', async () => {
      const { repo, base } = await fresh();
      const announced = await repo.announce(
        announceInput(new Date(base + MINUTE_MS)),
        new Date(base),
      );
      if (!announced.ok) throw new Error('announce failed');
      await repo.cancel('cli', new Date(base + 30_000));
      expect(await repo.completeDue(new Date(base + 2 * MINUTE_MS))).toBeNull();
      const [latest] = await repo.list(1);
      expect(latest).toMatchObject({
        id: announced.window.id,
        cancelledAt: new Date(base + 30_000),
        completedAt: null,
      });
    });

    it('list is newest first by announced_at and clamps the limit to 1-100', async () => {
      const { repo, base } = await fresh();
      const ids: string[] = [];
      for (let index = 0; index < 3; index++) {
        const at = base + index * MINUTE_MS;
        const result = await repo.announce(announceInput(new Date(at + 30_000)), new Date(at));
        if (!result.ok) throw new Error('announce failed');
        ids.push(result.window.id);
        await repo.cancel('cli', new Date(at + 1000));
      }
      expect((await repo.list(3)).map((window) => window.id)).toEqual([...ids].reverse());
      expect(await repo.list(0)).toHaveLength(1);
      expect(await repo.list(Number.NaN)).toHaveLength(1);
      expect((await repo.list(2.9)).map((window) => window.id)).toEqual(
        [...ids].reverse().slice(0, 2),
      );
      expect((await repo.list(10_000)).length).toBeLessThanOrEqual(MAINTENANCE_LIST_MAX_LIMIT);
    });

    it('two concurrent announces: exactly one succeeds, the other sees the winner', async () => {
      const { repo, base } = await fresh();
      const [a, b] = await Promise.all([
        repo.announce(
          announceInput(new Date(base + 10 * MINUTE_MS), { announcedBy: 'cli:a' }),
          new Date(base),
        ),
        repo.announce(
          announceInput(new Date(base + 20 * MINUTE_MS), { announcedBy: 'cli:b' }),
          new Date(base),
        ),
      ]);
      const winners = [a, b].filter((result) => result.ok);
      const losers = [a, b].filter((result) => !result.ok);
      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(1);
      expect(losers[0]).toMatchObject({ error: 'already_open', window: winners[0]?.window });
      expect(await repo.open()).toEqual(winners[0]?.window);
    });
  });
}
