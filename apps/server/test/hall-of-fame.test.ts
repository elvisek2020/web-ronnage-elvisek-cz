/** M4.19 (ADR 0065): order, ranks and the cache of „Síň slávy“. */
import { HALL_OF_FAME_LIMITS, HallOfFameResponseSchema } from '@ronnage/protocol';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createHallOfFameService, rankCharacters, xpPercent } from '../src/fame/service';
import type { FameCharacter } from '../src/fame/types';
import { manualClock } from './support-http';

const XP = [100, 500, 1400];
const who = (name: string, over: Partial<FameCharacter> = {}): FameCharacter => ({
  characterId: `id-${name}`,
  accountId: `account-${name}`,
  name,
  classId: 'class.warden',
  level: 1,
  xp: 0,
  quests: 0,
  discoveries: 0,
  ...over,
});

function setup(rows: () => Promise<FameCharacter[]>) {
  const clock = manualClock();
  let queries = 0;
  const service = createHallOfFameService({
    repository: {
      characters: () => {
        queries += 1;
        return rows();
      },
    },
    xpToNext: XP,
    now: clock.now,
    logger: pino({ level: 'silent' }),
  });
  return { clock, service, queries: () => queries };
}

describe('hall of fame: ranks', () => {
  const plain = ({ name }: FameCharacter, rank: number) =>
    ({ name, rank }) as unknown as ReturnType<Parameters<typeof rankCharacters>[1]>;

  it('level by XP, counts by the count, equal results share a rank', () => {
    const { boards } = rankCharacters(
      [
        who('Cyril', { level: 2, xp: 10, quests: 3 }),
        who('Alena', { level: 3, xp: 5, quests: 3, discoveries: 1 }),
        who('Dana', { level: 2, xp: 10, quests: 5 }),
        who('Bořek', { level: 2, xp: 90, quests: 1 }),
        who('Emil'),
      ],
      plain,
    );
    expect(boards.level).toEqual([
      { name: 'Alena', rank: 1 },
      { name: 'Bořek', rank: 2 },
      { name: 'Cyril', rank: 3 },
      { name: 'Dana', rank: 3 },
      { name: 'Emil', rank: 5 },
    ]);
    // The further character stands first, but the place is the same.
    expect(boards.quests).toEqual([
      { name: 'Dana', rank: 1 },
      { name: 'Alena', rank: 2 },
      { name: 'Cyril', rank: 2 },
      { name: 'Bořek', rank: 4 },
    ]);
    expect(boards.discoveries).toEqual([{ name: 'Alena', rank: 1 }]);
  });

  it('percents of the level: whole, never 100 before the next level, 100 at the top', () => {
    expect([0, 1, 99, 100, 250, -5].map((xp) => xpPercent(1, xp, XP))).toEqual([
      0, 1, 99, 99, 99, 0,
    ]);
    expect(xpPercent(3, 700, XP)).toBe(50);
    expect(xpPercent(4, 0, XP)).toBe(100);
  });
});

describe('hall of fame: answers', () => {
  it('the top and the own place outside of it, nothing about the account', async () => {
    const crowd = Array.from({ length: 500 }, (_, i) =>
      who(`Hero${String(i).padStart(3, '0')}`, { level: 3, xp: 1000 - i, quests: i < 60 ? 9 : 0 }),
    );
    const { service } = setup(() => Promise.resolve(crowd));
    const answer = await service.read('account-Hero321', 'id-Hero321');
    expect(HallOfFameResponseSchema.parse(answer)).toEqual(answer);
    expect(answer.total).toBe(500);
    expect(answer.boards.level).toHaveLength(HALL_OF_FAME_LIMITS.top);
    expect(answer.boards.level[0]).toMatchObject({ rank: 1, name: 'Hero000' });
    expect(answer.own?.level).toMatchObject({ rank: 322, name: 'Hero321' });
    expect(answer.own?.quests).toBeNull();
    expect(JSON.stringify(answer)).not.toMatch(/account-|id-Hero/);
  });

  it('own is null without a character, for a foreign one and for an unknown one', async () => {
    const { service } = setup(() => Promise.resolve([who('Alena'), who('Cyril')]));
    expect((await service.read('account-Alena', null)).own).toBeNull();
    expect((await service.read('account-Alena', 'id-Cyril')).own).toBeNull();
    expect((await service.read('account-Alena', 'id-Nobody')).own).toBeNull();
    expect((await service.read('account-Alena', 'id-Alena')).own?.level?.rank).toBe(1);
  });

  it('one query a minute for everybody, also for those who come at once', async () => {
    const { service, clock, queries } = setup(() => Promise.resolve([who('Alena')]));
    await Promise.all(Array.from({ length: 20 }, () => service.read('a', null)));
    expect(queries()).toBe(1);
    clock.advance(HALL_OF_FAME_LIMITS.cacheS * 1000 - 1);
    expect((await service.read('a', null)).ageS).toBe(59);
    expect(queries()).toBe(1);
    clock.advance(1);
    expect((await service.read('a', null)).ageS).toBe(0);
    expect(queries()).toBe(2);
  });

  it('a failed refresh serves the old numbers and waits before the next try', async () => {
    let broken = true;
    const { service, clock, queries } = setup(() =>
      broken ? Promise.reject(new Error('down')) : Promise.resolve([who('Alena')]),
    );
    await expect(service.read('a', null)).rejects.toThrow('not available');
    await expect(service.read('a', null)).rejects.toThrow('not available');
    expect(queries()).toBe(1);

    broken = false;
    clock.advance(10_000);
    expect((await service.read('a', null)).total).toBe(1);

    broken = true;
    clock.advance(65_000);
    expect(await service.read('a', null)).toMatchObject({ total: 1, ageS: 65 });
    expect(await service.read('a', null)).toMatchObject({ total: 1, ageS: 65 });
    expect(queries()).toBe(3);
  });
});
