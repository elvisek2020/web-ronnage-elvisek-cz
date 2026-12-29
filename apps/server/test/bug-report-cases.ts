/**
 * P1 (docs/milestones/P1.md §4.2): BugReportRepository contract cases shared by the memory
 * repository (bug-report-repository.test.ts) and the Drizzle one on PostgreSQL
 * (bug-report.db.test.ts). Not a test file itself.
 */
import { randomBytes } from 'node:crypto';
import type { BugReportView } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import type { BugReportRepository, NewBugReportInput } from '../src/bug-reports';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 3600 * 1000;

/** What the player saw. */
export const REPORT_VIEW: BugReportView = {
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

export function reportInput(
  accountId: string,
  overrides: Partial<NewBugReportInput> = {},
): NewBugReportInput {
  return {
    accountId,
    characterId: null,
    category: 'graphics',
    description: 'Stromy blikají při otáčení kamery.',
    clientVersion: '20261221.1200',
    serverVersion: '20261221.1201',
    zoneId: 'zone.vale',
    posX: 10.5,
    posZ: -4,
    userAgent: 'TestAgent/1.0',
    viewportWidth: 1280,
    viewportHeight: 720,
    performance: null,
    characterLevel: null,
    characterClass: null,
    view: null,
    clientErrors: [{ atMs: 1, kind: 'error', message: 'boom', source: 'main.js:1:1' }],
    ...overrides,
  };
}

/**
 * A timestamp ~100 years ahead of the wall clock, later than any real row (a persistent test
 * database keeps rows between runs; bug-report.db.test.ts deletes such future rows first).
 */
export function futureBase(): number {
  return Date.now() + 100 * 365 * DAY_MS;
}

/**
 * A base newer than every stored report (the DB suite shares one database across tests and
 * reruns, and `futureBase` of an earlier test lies only milliseconds before): the inbox cases
 * assert a global newest-first order, so their rows must be the newest of all.
 */
export async function newestBase(repo: BugReportRepository): Promise<number> {
  const newest = (await repo.inbox({ limit: 1 })).rows[0]?.createdAt.getTime() ?? 0;
  return Math.max(futureBase(), newest + DAY_MS);
}

/** Two uuids that share their first 8 hex characters (random, so reruns never collide). */
export function ambiguousIds(): { prefix: string; ids: [string, string] } {
  const prefix = randomBytes(4).toString('hex');
  const tail = () => randomBytes(6).toString('hex');
  return {
    prefix,
    ids: [`${prefix}-0000-4000-8000-${tail()}`, `${prefix}-1111-4111-9111-${tail()}`],
  };
}

export interface BugReportRepoHarness {
  readonly repo: BugReportRepository;
  readonly accountId: string;
  /** Stores a report with an explicit id (to build an ambiguous reference). */
  insertWithId(id: string, createdAt: Date): Promise<void>;
  /** M4.12: a character of `accountId` (its name shows in the inbox). */
  newCharacter(): Promise<{ id: string; name: string }>;
  /** M4.12: soft-deletes the character (M4.11; the inbox keeps its name and marks it). */
  deleteCharacter(id: string): Promise<void>;
}

export function describeBugReportRepository(
  name: string,
  create: () => Promise<BugReportRepoHarness>,
): void {
  describe(name, () => {
    it('insert stores the row as new, version 1, created at `now`', async () => {
      const { repo, accountId } = await create();
      const now = new Date(Date.UTC(2026, 11, 21, 12, 0, 0));
      const record = await repo.insert(reportInput(accountId), now);
      expect(record).toMatchObject({
        ...reportInput(accountId),
        status: 'new',
        version: 1,
        statusChangedAt: null,
      });
      expect(record.createdAt.getTime()).toBe(now.getTime());
      expect(record.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(await repo.findByReference(record.id)).toEqual([record]);
    });

    it('insert keeps nulls and an empty error list', async () => {
      const { repo, accountId } = await create();
      const input = reportInput(accountId, {
        category: null,
        zoneId: null,
        posX: null,
        posZ: null,
        userAgent: null,
        viewportWidth: null,
        viewportHeight: null,
        performance: 'snímky 58 FPS\nodezva 21 ms',
        characterLevel: 12,
        characterClass: 'class.warden',
        view: REPORT_VIEW,
        clientErrors: [],
      });
      const record = await repo.insert(input, new Date(Date.UTC(2026, 11, 21)));
      expect(record).toMatchObject(input);
      expect((await repo.findByReference(record.id))[0]).toMatchObject(input);
    });

    it('list: newest first, status filter, limit', async () => {
      const { repo, accountId } = await create();
      const base = futureBase();
      const a = await repo.insert(reportInput(accountId), new Date(base));
      const b = await repo.insert(reportInput(accountId), new Date(base + MINUTE_MS));
      const c = await repo.insert(reportInput(accountId), new Date(base + 2 * MINUTE_MS));
      expect(await repo.setStatus(b.id, 'seen', 1, new Date(base + 3 * MINUTE_MS))).toBe(true);
      expect((await repo.list({ limit: 2 })).map((r) => r.id)).toEqual([c.id, b.id]);
      expect((await repo.list({ status: 'new', limit: 2 })).map((r) => r.id)).toEqual([c.id, a.id]);
      expect((await repo.list({ status: 'seen', limit: 1 })).map((r) => r.id)).toEqual([b.id]);
      expect(await repo.list({ status: 'resolved', limit: 500 })).not.toContainEqual(
        expect.objectContaining({ id: a.id }),
      );
    });

    it('findByReference: prefix match (any case), junk → [], unknown → []', async () => {
      const { repo, accountId } = await create();
      const record = await repo.insert(reportInput(accountId), new Date(Date.UTC(2026, 11, 21)));
      expect((await repo.findByReference(record.id.slice(0, 8)))[0]?.id).toBe(record.id);
      expect((await repo.findByReference(record.id.slice(0, 13)))[0]?.id).toBe(record.id);
      expect((await repo.findByReference(record.id.toUpperCase()))[0]?.id).toBe(record.id);
      expect(await repo.findByReference(record.id.slice(0, 7))).toEqual([]);
      expect(await repo.findByReference('%%%%%%%%')).toEqual([]);
      expect(await repo.findByReference('________')).toEqual([]);
      expect(await repo.findByReference(`${record.id.slice(0, 8)}%`)).toEqual([]);
      expect(await repo.findByReference("'; drop table bug_report; --")).toEqual([]);
      expect(await repo.findByReference(`${record.id}0`)).toEqual([]);
      const { prefix } = ambiguousIds();
      expect(await repo.findByReference(prefix)).toEqual([]);
    });

    it('findByReference returns two rows for an ambiguous prefix, one for a longer one', async () => {
      const harness = await create();
      const { prefix, ids } = ambiguousIds();
      await harness.insertWithId(ids[0], new Date(Date.UTC(2026, 11, 21, 10)));
      await harness.insertWithId(ids[1], new Date(Date.UTC(2026, 11, 21, 11)));
      const both = await harness.repo.findByReference(prefix);
      expect(both.map((r) => r.id).sort()).toEqual([...ids].sort());
      expect((await harness.repo.findByReference(ids[0].slice(0, 10))).map((r) => r.id)).toEqual([
        ids[0],
      ]);
      expect((await harness.repo.findByReference(ids[1])).map((r) => r.id)).toEqual([ids[1]]);
    });

    it('setStatus: optimistic version guard, unknown or malformed id → false', async () => {
      const { repo, accountId } = await create();
      const record = await repo.insert(reportInput(accountId), new Date(Date.UTC(2026, 11, 21)));
      const later = new Date(Date.UTC(2026, 11, 21, 0, 1));
      expect(await repo.setStatus(record.id, 'seen', 2, later)).toBe(false);
      expect(await repo.setStatus(record.id, 'seen', 1, later)).toBe(true);
      expect(await repo.setStatus(record.id, 'resolved', 1, later)).toBe(false);
      const [updated] = await repo.findByReference(record.id);
      expect(updated).toMatchObject({ status: 'seen', version: 2 });
      expect(updated?.statusChangedAt?.getTime()).toBe(later.getTime());
      expect(await repo.setStatus(record.id, 'resolved', 2, later)).toBe(true);
      expect((await repo.findByReference(record.id))[0]).toMatchObject({
        status: 'resolved',
        version: 3,
      });
      const unknown = ambiguousIds().ids[0];
      expect(await repo.setStatus(unknown, 'seen', 1, later)).toBe(false);
      expect(await repo.setStatus('not-a-uuid', 'seen', 1, later)).toBe(false);
    });

    it('deleteOlderThan deletes strictly older rows and counts them', async () => {
      const { repo, accountId } = await create();
      // Far in the past so no other row is older.
      const old = new Date(Date.UTC(2001, 0, 1));
      const edge = new Date(Date.UTC(2001, 0, 2));
      const a = await repo.insert(reportInput(accountId), old);
      const b = await repo.insert(reportInput(accountId), edge);
      expect(await repo.deleteOlderThan(edge)).toBe(1);
      expect(await repo.findByReference(a.id)).toEqual([]);
      expect((await repo.findByReference(b.id))[0]?.id).toBe(b.id);
      expect(await repo.deleteOlderThan(new Date(Date.UTC(2001, 0, 3)))).toBe(1);
      expect(await repo.deleteOlderThan(new Date(Date.UTC(2001, 0, 3)))).toBe(0);
    });

    it('countByStatus includes zeros and follows status changes', async () => {
      const { repo, accountId } = await create();
      const before = await repo.countByStatus();
      expect(Object.keys(before).sort()).toEqual(['new', 'resolved', 'seen']);
      const record = await repo.insert(reportInput(accountId), new Date(Date.UTC(2026, 11, 21)));
      expect((await repo.countByStatus()).new).toBe(before.new + 1);
      await repo.setStatus(record.id, 'resolved', 1, new Date(Date.UTC(2026, 11, 21)));
      const after = await repo.countByStatus();
      expect(after.new).toBe(before.new);
      expect(after.resolved).toBe(before.resolved + 1);
      expect(after.seen).toBe(before.seen);
    });

    describe('M4.12 inbox', () => {
      it('newest first by created_at DESC, id DESC; keyset pages across equal timestamps', async () => {
        const harness = await create();
        const { repo, accountId } = harness;
        const base = await newestBase(repo);
        const { ids } = ambiguousIds();
        const [low, high] = [...ids].sort();
        const r1 = await repo.insert(reportInput(accountId), new Date(base));
        // Two rows with the same created_at: the larger id comes first.
        await harness.insertWithId(low!, new Date(base + MINUTE_MS));
        await harness.insertWithId(high!, new Date(base + MINUTE_MS));
        const r4 = await repo.insert(reportInput(accountId), new Date(base + 2 * MINUTE_MS));
        const r5 = await repo.insert(reportInput(accountId), new Date(base + 3 * MINUTE_MS));

        const first = await repo.inbox({ limit: 2 });
        expect(first.rows.map((r) => r.id)).toEqual([r5.id, r4.id]);
        expect(first.hasMore).toBe(true);
        const second = await repo.inbox({ limit: 2, before: r4.id });
        expect(second.rows.map((r) => r.id)).toEqual([high, low]);
        expect(second.hasMore).toBe(true);
        const third = await repo.inbox({ limit: 2, before: low });
        expect(third.rows[0]?.id).toBe(r1.id);
        // A status filter keeps the keyset of the cursor row.
        expect(await repo.setStatus(r4.id, 'seen', 1, new Date(base))).toBe(true);
        expect((await repo.inbox({ status: 'seen', limit: 50 })).rows[0]?.id).toBe(r4.id);
        const newOnly = await repo.inbox({ status: 'new', limit: 2, before: r5.id });
        expect(newOnly.rows.map((r) => r.id)).toEqual([high, low]);
      });

      it('unknown, deleted or malformed cursor → empty page; the limit is clamped to 1–50', async () => {
        const { repo, accountId } = await create();
        const base = await newestBase(repo);
        const a = await repo.insert(reportInput(accountId), new Date(base));
        const b = await repo.insert(reportInput(accountId), new Date(base + MINUTE_MS));
        expect(await repo.inbox({ limit: 10, before: ambiguousIds().ids[0] })).toEqual({
          rows: [],
          hasMore: false,
        });
        expect(await repo.inbox({ limit: 10, before: 'not-a-uuid' })).toEqual({
          rows: [],
          hasMore: false,
        });
        expect((await repo.inbox({ limit: 0 })).rows.map((r) => r.id)).toEqual([b.id]);
        expect((await repo.inbox({ limit: 1000 })).rows.length).toBeLessThanOrEqual(50);
        expect((await repo.inbox({ limit: 1, before: b.id })).rows[0]?.id).toBe(a.id);
      });

      it('findById: the full row with the character name; unknown or junk → null', async () => {
        const harness = await create();
        const { repo, accountId } = harness;
        const character = await harness.newCharacter();
        const withCharacter = await repo.insert(
          reportInput(accountId, { characterId: character.id }),
          new Date(Date.UTC(2026, 11, 22)),
        );
        const outside = await repo.insert(reportInput(accountId), new Date(Date.UTC(2026, 11, 22)));
        expect(await repo.findById(withCharacter.id)).toEqual({
          ...withCharacter,
          characterName: character.name,
          characterDeleted: false,
        });
        expect(await repo.findById(withCharacter.id.toUpperCase())).toMatchObject({
          id: withCharacter.id,
        });
        expect(await repo.findById(outside.id)).toMatchObject({ characterName: null });
        expect(await repo.findById(ambiguousIds().ids[0])).toBeNull();
        expect(await repo.findById('not-a-uuid')).toBeNull();
        await harness.deleteCharacter(character.id);
        const kept = { characterName: character.name, characterDeleted: true };
        expect(await repo.findById(withCharacter.id)).toMatchObject(kept);
        const page = await repo.inbox({ limit: 50 });
        expect(page.rows.find((r) => r.id === withCharacter.id)).toMatchObject(kept);
      });
    });
  });
}
