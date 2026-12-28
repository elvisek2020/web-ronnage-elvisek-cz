import { describe, expect, it } from 'vitest';
import { BASTIONS } from '../../render/castle-life';
import { castleHook } from '../../render/town/castle-hooks';
import { castleLookOf, CASTLE_QUESTS, kindledSince, quarterOf } from './model';

type Log = Parameters<typeof castleLookOf>[0];

/** `open` = bastions where the kindling still lies. */
function logOf(
  done: readonly string[],
  active: readonly string[] = [],
  open: readonly string[] = [],
): Log {
  const main = (id: string, chapter: string, classes?: readonly string[]) => ({
    ...{ id, chapter, category: 'main' },
    ...(classes ? { classes } : {}),
  });
  return {
    catalog: {
      chapters: [
        { id: 'one', order: 1 },
        { id: 'two', order: 2 },
      ],
      quests: [
        main('quest.a', 'one'),
        main('quest.b', 'one'),
        main('quest.mage', 'one', ['class.rune_mage']),
        main('quest.c', 'two'),
        {
          id: CASTLE_QUESTS.banner,
          stages: [
            { objectives: [{ id: 'a', kind: 'use', object: 'service_book', count: 1 }] },
            { objectives: [{ id: 'd', kind: 'use', object: 'banner_hook', count: 1 }] },
          ],
        },
      ],
    },
    who: () => ({
      ...{ classId: 'class.warden', done: new Set(done) },
      active: new Map(active.map((id) => [id, {}])),
    }),
    openObjects: () => [
      {
        objectId: 'bastion_fire',
        points: open.map((id, index) => {
          const { x, z } = castleHook(`fire_${id}`);
          return { index, x: x + 2, z: z - 2 };
        }),
      },
    ],
  } as unknown as Log;
}

describe('the castle as one player has woken it (H1)', () => {
  it('sleeps at first, and a closed log says nothing', () => {
    const look = castleLookOf(logOf([]))!;
    expect(look).toMatchObject({ banner: false, lantern: false, table: false });
    expect(BASTIONS.map((id) => look.fires[id])).toEqual([null, null, null, null]);
    expect(look.chapters.size).toBe(0);
    expect(castleLookOf({ ...logOf([]), who: () => null })).toBeNull();
  });

  it('changes with every quest', () => {
    const { banner, lantern, round, table } = CASTLE_QUESTS;
    expect(castleLookOf(logOf([lantern]))).toMatchObject({ lantern: true, table: false });
    expect(castleLookOf(logOf([lantern, table]))).toMatchObject({ table: true, banner: false });
    expect(castleLookOf(logOf([banner]))).toMatchObject({ banner: true });
    expect(castleLookOf(logOf([round]))!.fires).toEqual({
      ...{ nw: 'nightly', ne: 'nightly', sw: 'nightly', se: 'nightly' },
    });
  });

  it('a fire burns as soon as its kindling was used, and the first look at the log is no news', () => {
    const { round } = CASTLE_QUESTS;
    const before = castleLookOf(logOf([], [round], ['nw', 'ne', 'sw', 'se']))!;
    expect(before.fires).toEqual({ nw: null, ne: null, sw: null, se: null });
    const now = castleLookOf(logOf([], [round], ['nw', 'ne', 'se']))!;
    expect(kindledSince(before, now)).toEqual(['sw']);
    const all = castleLookOf(logOf([], [round]))!;
    expect(kindledSince(now, all)).toEqual(['nw', 'ne', 'se']);
    expect(kindledSince(all, castleLookOf(logOf([round]))!)).toEqual([]);
  });

  it('the banner hangs before Kunhuta hears of it', () => {
    const { banner } = CASTLE_QUESTS;
    const at = (stage: number, counts: Record<string, number>) => {
      const log = logOf([], [banner]);
      const who = {
        ...log.who()!,
        active: new Map([[banner, { stage, counts, points: {}, period: '' }]]),
      };
      return castleLookOf({ ...log, who: () => who })!.banner;
    };
    expect([at(0, { a: 1 }), at(1, { a: 1 }), at(1, { a: 1, d: 1 })]).toEqual([false, false, true]);
  });

  it('a chapter counts once all its quests for the own class are done', () => {
    expect([...castleLookOf(logOf(['quest.a']))!.chapters]).toEqual([]);
    expect([...castleLookOf(logOf(['quest.a', 'quest.b']))!.chapters]).toEqual([1]);
    expect([...castleLookOf(logOf(['quest.c', 'quest.a', 'quest.b']))!.chapters]).toEqual([1, 2]);
  });

  it('the bell strikes at 6, 12, 18 and midnight', () => {
    expect([0, 5.9, 6, 12.5, 18, 23.9, 24].map(quarterOf)).toEqual([0, 0, 1, 2, 3, 3, 0]);
  });
});
