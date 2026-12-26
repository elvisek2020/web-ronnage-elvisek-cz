/**
 * M5.1 (docs/milestones/M5.1.md §4.2, §7.6): contract cases of `EventRepository`, shared by the
 * memory repository (event-repository.test.ts) and the Drizzle one on PostgreSQL
 * (events.db.test.ts). Not a test file itself. When a case and the documentation in
 * src/events/types.ts disagree, the documentation wins.
 *
 * Every case uses its own random zone id, so cases never see each other's runs (also on a database
 * shared with earlier runs); request cases only look at the requests they inserted and complete
 * them at the end (a server polling the same database would otherwise answer them).
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  EVENT_HISTORY_MAX_LIMIT,
  type EventRepository,
  type StartEventRunInput,
} from '../src/events/types';
import { futureBase } from './bug-report-cases';

export const MINUTE_MS = 60_000;

export interface EventCaseEnv {
  readonly repo: EventRepository;
}

export function uniqueZone(): string {
  return `zone.test_${randomBytes(5).toString('hex')}`;
}

export function invasionInput(
  zoneId: string,
  overrides: Partial<StartEventRunInput> = {},
): StartEventRunInput {
  return {
    eventId: 'event.gate_drill',
    kind: 'invasion',
    zoneId,
    startedBy: 'gm:Tester',
    ...overrides,
  };
}

export function describeEventRepository(name: string, setup: () => Promise<EventCaseEnv>): void {
  describe(name, () => {
    async function fresh() {
      const env = await setup();
      return { ...env, zone: uniqueZone(), base: futureBase() };
    }

    it('starts with no open runs and an empty zone history', async () => {
      const { repo, zone } = await fresh();
      expect(await repo.openRuns(zone)).toEqual([]);
      expect(await repo.history(10, zone)).toEqual([]);
    });

    it('startRun inserts an open row that openRuns returns', async () => {
      const { repo, zone, base } = await fresh();
      const endsAt = new Date(base + 10 * MINUTE_MS);
      const result = await repo.startRun(invasionInput(zone, { endsAt }), new Date(base));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.run).toMatchObject({
        eventId: 'event.gate_drill',
        kind: 'invasion',
        zoneId: zone,
        startedBy: 'gm:Tester',
        xpFactor: null,
        endedAt: null,
        outcome: null,
        endedBy: null,
        wavesTotal: null,
        rewarded: null,
      });
      expect(result.run.startedAt.getTime()).toBe(base);
      expect(result.run.endsAt?.getTime()).toBe(endsAt.getTime());
      const open = await repo.openRuns(zone);
      expect(open.map((run) => run.id)).toEqual([result.run.id]);
    });

    it('allows one open run per zone and kind (already_open with the open row)', async () => {
      const { repo, zone, base } = await fresh();
      const first = await repo.startRun(invasionInput(zone), new Date(base));
      const second = await repo.startRun(
        invasionInput(zone, { eventId: 'event.ashen_raid', startedBy: 'schedule' }),
        new Date(base + 1000),
      );
      expect(first.ok).toBe(true);
      expect(second).toMatchObject({ ok: false, error: 'already_open' });
      expect(second.run.id).toBe(first.run.id);

      // Another kind and another zone are independent.
      const boost = await repo.startRun(
        {
          eventId: 'xp_boost',
          kind: 'xp_boost',
          zoneId: zone,
          startedBy: 'cli:ops',
          xpFactor: 2,
          endsAt: new Date(base + 72 * 60 * MINUTE_MS),
        },
        new Date(base + 2000),
      );
      expect(boost.ok).toBe(true);
      expect(boost.run.xpFactor).toBe(2);
      const other = await repo.startRun(invasionInput(uniqueZone()), new Date(base));
      expect(other.ok).toBe(true);
      // Oldest first.
      expect((await repo.openRuns(zone)).map((run) => run.kind)).toEqual(['invasion', 'xp_boost']);
    });

    it('R2.3: a chain has its own slot and says which step a run was; other kinds have none', async () => {
      const { repo, zone, base } = await fresh();
      const now = new Date(base);
      const invasion = await repo.startRun(invasionInput(zone), now);
      expect(invasion.run).not.toHaveProperty('step');
      const input = {
        ...invasionInput(zone, { eventId: 'event.test_fire', startedBy: 'presence' }),
        kind: 'chain' as const,
        step: 'smoke',
        endsAt: now,
      };
      const chain = await repo.startRun(input, now);
      expect(chain).toMatchObject({ ok: true, run: { kind: 'chain', step: 'smoke', endsAt: now } });
      expect((await repo.startRun({ ...input, step: 'trail' }, now)).ok).toBe(false);
      await repo.endRun(chain.run.id, { outcome: 'success', endedBy: 'sim' }, now);
      expect((await repo.startRun({ ...input, step: 'trail' }, now)).ok).toBe(true);
      expect((await repo.history(10, zone)).flatMap(({ step }) => step ?? []).sort()).toEqual([
        'smoke',
        'trail',
      ]);
    });

    it('R2.3: saveChain keeps one row per zone and chain, the last one', async () => {
      const { repo, zone, base } = await fresh();
      expect(await repo.chains(zone)).toEqual([]);
      const chain = (chainId: string) => ({ zoneId: zone, chainId, aftermath: null, nextAt: null });
      const [first, later] = [new Date(base), new Date(base + MINUTE_MS)];
      await repo.saveChain({ ...chain('event.b'), step: 'smoke' }, first);
      await repo.saveChain({ ...chain('event.a'), step: 'smoke' }, first);
      const resting = {
        ...chain('event.b'),
        step: null,
        aftermath: { id: 'quiet', until: new Date(base + 2 * MINUTE_MS) },
        nextAt: new Date(base + 3 * MINUTE_MS),
      };
      await repo.saveChain(resting, later);
      expect(await repo.chains(zone)).toEqual([
        { ...chain('event.a'), step: 'smoke', updatedAt: first },
        { ...resting, updatedAt: later },
      ]);
      // Another zone has rows of its own, and without a zone all of them come.
      const other = uniqueZone();
      await repo.saveChain({ ...chain('event.b'), zoneId: other, step: 'store' }, first);
      expect(await repo.chains(other)).toHaveLength(1);
      expect(
        (await repo.chains()).filter(({ zoneId }) => [zone, other].includes(zoneId)),
      ).toHaveLength(3);
      // An aftermath that is over leaves nothing behind.
      await repo.saveChain({ ...chain('event.b'), step: 'smoke' }, later);
      expect((await repo.chains(zone))[1]).toEqual({
        ...chain('event.b'),
        step: 'smoke',
        updatedAt: later,
      });
    });

    it('endRun closes an open row once and stores the statistics', async () => {
      const { repo, zone, base } = await fresh();
      const started = await repo.startRun(invasionInput(zone), new Date(base));
      const ended = await repo.endRun(
        started.run.id,
        {
          outcome: 'success',
          endedBy: 'sim',
          wavesTotal: 3,
          wavesCleared: 3,
          contributors: 5,
          rewarded: 4,
        },
        new Date(base + 5 * MINUTE_MS),
      );
      expect(ended).toMatchObject({
        id: started.run.id,
        outcome: 'success',
        endedBy: 'sim',
        wavesTotal: 3,
        wavesCleared: 3,
        contributors: 5,
        rewarded: 4,
      });
      expect(ended?.endedAt?.getTime()).toBe(base + 5 * MINUTE_MS);
      expect(await repo.openRuns(zone)).toEqual([]);
      expect(
        await repo.endRun(started.run.id, { outcome: 'aborted', endedBy: 'x' }, new Date(base)),
      ).toBeNull();
      // After the close a new run of the same kind may start.
      expect((await repo.startRun(invasionInput(zone), new Date(base + 6 * MINUTE_MS))).ok).toBe(
        true,
      );
    });

    it('endRun of an unknown or malformed id is null; outcome null is allowed (expired boost)', async () => {
      const { repo, zone, base } = await fresh();
      expect(
        await repo.endRun(
          '00000000-0000-4000-8000-00000000dead',
          { outcome: 'aborted', endedBy: 'server_restart' },
          new Date(base),
        ),
      ).toBeNull();
      expect(
        await repo.endRun('not-a-uuid', { outcome: null, endedBy: null }, new Date(base)),
      ).toBeNull();
      const boost = await repo.startRun(
        { eventId: 'xp_boost', kind: 'xp_boost', zoneId: zone, startedBy: 'gm:A', xpFactor: 1.5 },
        new Date(base),
      );
      const ended = await repo.endRun(
        boost.run.id,
        { outcome: null, endedBy: 'expired' },
        new Date(base + MINUTE_MS),
      );
      expect(ended).toMatchObject({ outcome: null, endedBy: 'expired', wavesTotal: null });
      expect(ended?.endedAt).not.toBeNull();
    });

    it('history is newest first, filtered by zone and clamped', async () => {
      const { repo, zone } = await fresh();
      // A year after every other case, so "newest of all zones" are this case's rows.
      const base = futureBase() + 365 * 24 * 60 * MINUTE_MS;
      const ids: string[] = [];
      for (let index = 0; index < 3; index++) {
        const started = await repo.startRun(
          invasionInput(zone),
          new Date(base + index * MINUTE_MS),
        );
        ids.push(started.run.id);
        await repo.endRun(
          started.run.id,
          { outcome: 'stopped', endedBy: 'gm:Tester' },
          new Date(base + index * MINUTE_MS + 1000),
        );
      }
      const history = await repo.history(10, zone);
      expect(history.map((run) => run.id)).toEqual([...ids].reverse());
      expect((await repo.history(2, zone)).map((run) => run.id)).toEqual([ids[2], ids[1]]);
      expect(await repo.history(0, zone)).toHaveLength(1);
      expect((await repo.history(10_000, zone)).length).toBeLessThanOrEqual(
        EVENT_HISTORY_MAX_LIMIT,
      );
      // Without a zone the newest rows of every zone (ours are 100 years ahead, so first).
      const all = await repo.history(3);
      expect(all.map((run) => run.id)).toEqual([...ids].reverse());
    });

    it('requests: enqueue, pending oldest first, complete once, read back', async () => {
      const { repo, base } = await fresh();
      const start = await repo.enqueueRequest(
        { action: 'start', eventId: 'event.gate_drill', requestedBy: 'cli:ops' },
        new Date(base),
      );
      const xp = await repo.enqueueRequest(
        { action: 'xp', xpFactor: 2, requestedBy: 'cli' },
        new Date(base + 1000),
      );
      const off = await repo.enqueueRequest(
        { action: 'xp', xpFactor: null, requestedBy: 'cli' },
        new Date(base + 2000),
      );
      const stop = await repo.enqueueRequest(
        { action: 'stop', requestedBy: 'cli' },
        new Date(base),
      );
      expect(start).toMatchObject({
        action: 'start',
        eventId: 'event.gate_drill',
        xpFactor: null,
        requestedBy: 'cli:ops',
        handledAt: null,
        result: null,
      });
      expect(start.requestedAt.getTime()).toBe(base);
      expect(xp).toMatchObject({ action: 'xp', eventId: null, xpFactor: 2 });
      expect(off.xpFactor).toBeNull();
      expect(xp.id).toBeGreaterThan(start.id);

      const mine = new Set([start.id, xp.id, off.id, stop.id]);
      const pending = (await repo.pendingRequests(1000)).filter((row) => mine.has(row.id));
      expect(pending.map((row) => row.id)).toEqual([start.id, xp.id, off.id, stop.id]);

      const done = await repo.completeRequest(start.id, 'ok', new Date(base + 5000));
      expect(done).toMatchObject({ id: start.id, result: 'ok' });
      expect(done?.handledAt?.getTime()).toBe(base + 5000);
      expect(await repo.completeRequest(start.id, 'error', new Date(base + 6000))).toBeNull();
      expect((await repo.request(start.id))?.result).toBe('ok');
      expect(
        (await repo.pendingRequests(1000)).filter((row) => mine.has(row.id)).map((row) => row.id),
      ).toEqual([xp.id, off.id, stop.id]);

      for (const id of [xp.id, off.id, stop.id]) {
        expect((await repo.completeRequest(id, 'expired', new Date(base + 7000)))?.result).toBe(
          'expired',
        );
      }
      expect((await repo.pendingRequests(1000)).filter((row) => mine.has(row.id))).toEqual([]);
    });

    it('pendingRequests honours the limit; unknown request ids are null', async () => {
      const { repo, base } = await fresh();
      const a = await repo.enqueueRequest({ action: 'stop', requestedBy: 'cli' }, new Date(base));
      const b = await repo.enqueueRequest({ action: 'stop', requestedBy: 'cli' }, new Date(base));
      expect((await repo.pendingRequests(1)).length).toBe(1);
      expect(await repo.request(Number.MAX_SAFE_INTEGER)).toBeNull();
      expect(await repo.completeRequest(Number.MAX_SAFE_INTEGER, 'ok', new Date(base))).toBeNull();
      await repo.completeRequest(a.id, 'no_event', new Date(base));
      await repo.completeRequest(b.id, 'no_event', new Date(base));
    });
  });
}
