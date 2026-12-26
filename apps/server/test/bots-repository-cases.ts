/**
 * M4.19 (ADR 0064): contract cases of BotRepository, run against the memory implementation
 * (bots-repository.test.ts) and PostgreSQL (bots-repository.db.test.ts). `fresh` gives an empty store.
 */
import { BOTS_LIMITS, type BotsLoadStep } from '@ronnage/protocol';
import { beforeEach, describe, expect, it } from 'vitest';
import { newBotInput } from '../src/bots/roster';
import type {
  BotProfile,
  BotRepository,
  BotsLifeWish,
  NewBotInput,
  NewLoadRun,
} from '../src/bots/types';
import { testContent } from './fixtures';

const AT = new Date(Date.UTC(2026, 11, 23, 18, 0));
const later = (minutes: number) => new Date(AT.getTime() + minutes * 60_000);

export const LOAD_STEP: BotsLoadStep = {
  place: 'gathered',
  count: 25,
  joined: 24,
  players: 2,
  seconds: 155,
  tickMeanMs: 6.21,
  tickP95Ms: 11.5,
  tickP99Ms: 19.75,
  tickMaxMs: 41.2,
  cpuPct: 37.5,
  rssMb: 412,
  loopP99Ms: 2.4,
  loopMaxMs: 38.1,
  msgsInPerS: 61.4,
  errors: 1,
};
const RUN: NewLoadRun = {
  startedBy: 'gm:Správkyně',
  count: 50,
  minutes: 15,
  serverVersion: '20261223.2000',
  budgetMs: 100,
};

/** The bot of a slot under its `choice`-th usable name; `seed` keeps the names of two runs apart. */
export function botInput(slot: number, seed: string, choice = 0): NewBotInput {
  let left = choice;
  for (let attempt = 0; attempt < 100; attempt++) {
    const input = newBotInput(testContent(), { seed }, slot, attempt);
    if (input === null) break;
    if (input !== 'skip' && left-- === 0) return input;
  }
  throw new Error('no usable name');
}

export function describeBotRepository(
  title: string,
  fresh: () => Promise<{ repo: BotRepository; seed: string }>,
): void {
  describe(title, () => {
    let repo: BotRepository;
    let seed: string;
    beforeEach(async () => {
      ({ repo, seed } = await fresh());
    });

    it('keeps one bot per slot, in order', async () => {
      expect(await repo.profiles()).toEqual([]);
      const third = botInput(3, seed);
      const created = await repo.create(third, AT);
      const first = await repo.create(botInput(0, seed), AT);
      if (!created.ok || !first.ok) throw new Error('not created');
      expect(created.profile).toEqual({
        slot: 3,
        accountId: expect.any(String) as string,
        characterId: expect.any(String) as string,
        name: third.character.name,
        classId: third.character.classId,
      });
      expect(await repo.profiles()).toEqual([first.profile, created.profile]);
      expect(await repo.create(botInput(3, seed, 1), AT)).toEqual({
        ok: false,
        reason: 'slot_taken',
      });
      expect(await repo.create({ ...third, slot: 4, email: `x${third.email}` }, AT)).toEqual({
        ok: false,
        reason: 'name_taken',
      });
      expect(await repo.profiles()).toHaveLength(2);
    });

    it('gives a bot another name once, never one that is taken', async () => {
      const own = botInput(3, seed);
      const other = botInput(4, seed);
      const created = await repo.create(own, AT);
      const neighbour = await repo.create(other, AT);
      if (!created.ok || !neighbour.ok) throw new Error('not created');
      const { name, nameKey } = botInput(3, seed, 1).character;
      const { character } = other;

      const taken = { name: character.name.toUpperCase(), nameKey: character.nameKey };
      expect(await repo.rename(created.profile, taken)).toBe('name_taken');
      expect(await repo.rename(created.profile, { name, nameKey })).toBe('renamed');
      const renamed = { ...created.profile, name };
      expect(await repo.profiles()).toEqual([renamed, neighbour.profile]);
      // Whoever still knows the old name changes nothing, nor does somebody else's slot.
      expect(await repo.rename(created.profile, own.character)).toBe('gone');
      expect(await repo.rename({ ...renamed, slot: 4 }, own.character)).toBe('gone');
      const { accountId } = neighbour.profile;
      expect(await repo.rename({ ...renamed, accountId }, own.character)).toBe('gone');
      expect(await repo.profiles()).toEqual([renamed, neighbour.profile]);
      // The old name is free again.
      expect(await repo.rename(neighbour.profile, own.character)).toBe('renamed');
    });

    it('lets the bots start again: the same slot, account and name, another character', async () => {
      const inputs = [botInput(0, seed), botInput(3, seed)];
      const bots: BotProfile[] = [];
      for (const input of inputs) {
        const created = await repo.create(input, AT);
        if (!created.ok) throw new Error('not created');
        bots.push(created.profile);
      }
      const again = bots.map((profile, i) => ({ profile, character: inputs[i]!.character }));
      const asked: string[] = [];
      // One of them is still in the world: nobody starts again, not even the first one.
      const last = bots[1]!.characterId;
      expect(await repo.restart(again, (id) => id !== last)).toBeNull();
      expect(await repo.profiles()).toEqual(bots);

      const renewed = await repo.restart(again, (id) => asked.push(id) > 0);
      expect(asked).toEqual(bots.map(({ characterId }) => characterId));
      expect(renewed).toEqual(
        bots.map((bot) => ({ ...bot, characterId: expect.any(String) as string })),
      );
      const ids = [...bots, ...(renewed ?? [])].map(({ characterId }) => characterId);
      expect(new Set(ids).size).toBe(4);
      expect(await repo.profiles()).toEqual(renewed);
      // Who still knows the old character changes nothing, and nobody is asked for it.
      asked.length = 0;
      expect(await repo.restart(again, (id) => asked.push(id) > 0)).toEqual([]);
      expect(asked).toEqual([]);
      expect(await repo.profiles()).toEqual(renewed);
      expect(await repo.restart([], () => true)).toEqual([]);
    });

    it('keeps the standing wish, the last one wins', async () => {
      expect(await repo.life()).toBeNull();
      const wish: BotsLifeWish = {
        on: true,
        count: 15,
        hours: { from: 20, to: 2 },
        regions: ['heath', 'marsh'],
        endsAt: later(90),
      };
      await repo.saveLife(wish, 'gm:A', AT);
      expect(await repo.life()).toEqual(wish);
      const next = { on: false, count: 0, hours: null, regions: [], endsAt: null };
      await repo.saveLife(next, 'clock', later(1));
      expect(await repo.life()).toEqual(next);
    });

    it('has one open load test and gives its report when it ends', async () => {
      const id = await repo.startRun(RUN, AT);
      if (id === null) throw new Error('not started');
      expect(await repo.startRun(RUN, later(1))).toBeNull();
      await repo.saveSteps(id, [LOAD_STEP]);
      expect(await repo.reports(5)).toEqual([]);
      const steps = [LOAD_STEP, { ...LOAD_STEP, place: 'spread' as const }];
      const report = await repo.endRun(id, 'guard', steps, later(9));
      expect(report).toEqual({
        ...RUN,
        id,
        startedAt: AT.getTime(),
        endedAt: later(9).getTime(),
        outcome: 'guard',
        steps,
      });
      expect(await repo.reports(5)).toEqual([report]);
      expect(await repo.endRun(id, 'finished', [], later(10))).toBeNull();
      await repo.saveSteps(id, []);
      expect(await repo.reports(5)).toEqual([report]);
    });

    it('closes a test the last process left open and keeps its finished steps', async () => {
      expect(await repo.closeOpenRuns(AT)).toBe(0);
      const id = await repo.startRun(RUN, AT);
      await repo.saveSteps(id ?? '', [LOAD_STEP]);
      expect(await repo.closeOpenRuns(later(5))).toBe(1);
      expect(await repo.reports(1)).toMatchObject([
        { id, outcome: 'restart', endedAt: later(5).getTime(), steps: [LOAD_STEP] },
      ]);
      expect(await repo.startRun(RUN, later(6))).not.toBeNull();
    });

    it('keeps the newest reports only and never deletes the open run', async () => {
      const total = BOTS_LIMITS.keptReports + 2;
      for (let i = 0; i < total; i++) {
        const id = await repo.startRun({ ...RUN, minutes: 5 + i }, later(i * 10));
        await repo.endRun(id ?? '', 'stopped', [], later(i * 10 + 5));
      }
      const open = await repo.startRun(RUN, later(total * 10));
      const reports = await repo.reports(100);
      expect(reports.map((report) => report.minutes)).toEqual(
        Array.from({ length: BOTS_LIMITS.keptReports }, (_, i) => 4 + total - i),
      );
      expect(await repo.reports(2)).toEqual(reports.slice(0, 2));
      expect(await repo.endRun(open ?? '', 'finished', [], later(999))).not.toBeNull();
    });
  });
}
