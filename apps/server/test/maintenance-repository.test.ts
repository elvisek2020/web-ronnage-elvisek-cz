/**
 * P1.2 (docs/milestones/P1.2.md §4.2, §13.1): the in-memory MaintenanceRepository against the
 * shared contract cases (maintenance.db.test.ts runs the same cases against PostgreSQL), plus the
 * memory-only test hooks `all()` and `failNext()`.
 */
import { describe, expect, it } from 'vitest';
import { createMemoryMaintenanceRepository } from '../src/persistence/memory-maintenance';
import { clampMaintenanceListLimit } from '../src/persistence/maintenance';
import {
  announceInput,
  describeMaintenanceRepository,
  MINUTE_MS,
} from './maintenance-repository-cases';
import { TEST_EPOCH_MS } from './support-http';

describeMaintenanceRepository('memory MaintenanceRepository', () => {
  const repo = createMemoryMaintenanceRepository();
  return Promise.resolve({
    repo,
    async reset() {
      await repo.cancel('test:reset', new Date(TEST_EPOCH_MS));
    },
  });
});

describe('memory MaintenanceRepository test hooks', () => {
  it('all() lists every row oldest first as copies', async () => {
    const repo = createMemoryMaintenanceRepository();
    const now = new Date(TEST_EPOCH_MS);
    const first = await repo.announce(announceInput(new Date(TEST_EPOCH_MS + MINUTE_MS)), now);
    await repo.cancel('cli', new Date(TEST_EPOCH_MS + 1000));
    const second = await repo.announce(
      announceInput(new Date(TEST_EPOCH_MS + 5 * MINUTE_MS)),
      new Date(TEST_EPOCH_MS + 2000),
    );
    const rows = repo.all();
    expect(rows.map((row) => row.id)).toEqual([first.window.id, second.window.id]);
    rows[0]?.shutdownAt.setTime(0);
    expect(repo.all()[0]?.shutdownAt.getTime()).toBe(TEST_EPOCH_MS + MINUTE_MS);
  });

  it('failNext rejects exactly the next call', async () => {
    const repo = createMemoryMaintenanceRepository();
    repo.failNext(new Error('db down'));
    await expect(repo.open()).rejects.toThrow('db down');
    await expect(repo.open()).resolves.toBeNull();
    repo.failNext(new Error('db down again'));
    await expect(
      repo.announce(announceInput(new Date(TEST_EPOCH_MS + MINUTE_MS)), new Date(TEST_EPOCH_MS)),
    ).rejects.toThrow('db down again');
    expect(repo.all()).toEqual([]);
  });

  it('uses the injected id generator', async () => {
    const repo = createMemoryMaintenanceRepository({
      generateId: () => '00000000-0000-4000-8000-000000000001',
    });
    const result = await repo.announce(
      announceInput(new Date(TEST_EPOCH_MS + MINUTE_MS)),
      new Date(TEST_EPOCH_MS),
    );
    expect(result.window.id).toBe('00000000-0000-4000-8000-000000000001');
  });

  it('clampMaintenanceListLimit bounds the limit to 1-100', () => {
    expect(clampMaintenanceListLimit(0)).toBe(1);
    expect(clampMaintenanceListLimit(-5)).toBe(1);
    expect(clampMaintenanceListLimit(Number.POSITIVE_INFINITY)).toBe(1);
    expect(clampMaintenanceListLimit(7.8)).toBe(7);
    expect(clampMaintenanceListLimit(101)).toBe(100);
  });
});
