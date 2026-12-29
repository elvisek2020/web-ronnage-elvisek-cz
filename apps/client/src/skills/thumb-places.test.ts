/** What lies under the right thumb at every level, over the real content: the table of docs/modules/client-touch.md. */
import { existsSync, readFileSync } from 'node:fs';
import { skillCatalogOf, type SkillCatalogSource } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { thumbRow, withAnswer, withSkill, type ThumbRow, type ThumbWish } from './thumb-places';

const FILE = new URL('../../../../content/dist/content.bundle.json', import.meta.url);

describe.skipIf(!existsSync(FILE))('the three skills by level and class', () => {
  const catalog = existsSync(FILE)
    ? skillCatalogOf(JSON.parse(readFileSync(FILE, 'utf8')) as SkillCatalogSource)
    : null;
  const wish = (
    classId: string,
    level: number,
    answer: string | null = null,
    chosen: ThumbRow | null = null,
    room = 3,
  ): ThumbWish => ({
    wanted: catalog?.thumb?.[classId] ?? [],
    isKnown: (id) => (catalog?.skills[id]?.levelRequired ?? 99) <= level,
    answer: answer && `skill.${answer}`,
    chosen: chosen && chosen.map((id) => id && `skill.${id}`),
    room,
  });
  const short = (row: ThumbRow) => row.map((id) => id?.replace('skill.', '') ?? null);
  const at = (...of: Parameters<typeof wish>) => short(thumbRow(wish(...of)));
  /** Levels at which something is another one than the level before. */
  const story = (classId: string) => {
    const rows: Record<number, ThumbRow> = {};
    let last = '';
    for (let level = 1; level <= 23; level++) {
      const row = at(classId, level);
      if (String(row) !== last) rows[level] = row;
      last = String(row);
    }
    return rows;
  };

  it('a warden', () => {
    expect(story('class.warden')).toEqual({
      1: ['heavy_blow', null, 'iron_skin'],
      5: ['heavy_blow', 'hamstring', 'iron_skin'],
      10: ['heavy_blow', 'shield_knock', 'iron_skin'],
    });
  });

  it('a mage', () => {
    expect(story('class.rune_mage')).toEqual({
      1: ['spark_rune', null, 'ward_rune'],
      3: ['spark_rune', 'frost_rune', 'ward_rune'],
      5: ['spark_rune', 'frost_rune', 'mending_rune'],
      8: ['rune_burst', 'frost_rune', 'mending_rune'],
    });
  });

  it('the first button of an answer keeps its place, what it pushed away takes the third one', () => {
    // Hradba and Břit change the same button.
    expect(at('class.warden', 20, 'iron_skin')).toEqual([
      'iron_skin',
      'shield_knock',
      'heavy_blow',
    ]);
    // Blesk lies there anyway, Lucerna comes from the bar.
    expect(at('class.rune_mage', 23, 'rune_burst')).toEqual([
      ...['rune_burst', 'frost_rune', 'mending_rune'],
    ]);
    expect(at('class.rune_mage', 23, 'snare_rune')).toEqual([
      ...['snare_rune', 'frost_rune', 'rune_burst'],
    ]);
  });

  it('on a small page two remain, and the button of an answer is always one of them', () => {
    expect(at('class.warden', 23, null, null, 2)).toEqual(['heavy_blow', 'shield_knock', null]);
    expect(at('class.warden', 23, 'iron_skin', null, 2)).toEqual([
      ...['iron_skin', 'shield_knock', null],
    ]);
    // Who answered while it lay on the third place: there it stays, a small page has it on the first one.
    const late = short(withAnswer(wish('class.warden', 23), 'skill.iron_skin'));
    expect(late).toEqual([null, null, 'iron_skin']);
    expect(at('class.warden', 23, 'iron_skin', late)).toEqual([
      ...['heavy_blow', 'shield_knock', 'iron_skin'],
    ]);
    expect(at('class.warden', 23, 'iron_skin', late, 2)).toEqual([
      ...['iron_skin', 'shield_knock', null],
    ]);
    // There he puts another one in its place, and on a large page only that one is new.
    const mine = short(
      withSkill(wish('class.warden', 23, 'iron_skin', late, 2), 0, 'skill.second_wind'),
    );
    expect(at('class.warden', 23, 'iron_skin', mine, 2)).toEqual([
      ...['second_wind', 'shield_knock', null],
    ]);
    expect(at('class.warden', 23, 'iron_skin', mine)).toEqual([
      ...['second_wind', 'shield_knock', 'iron_skin'],
    ]);
  });

  it('a choice goes before everything, and nothing lies on two places', () => {
    const mine = ['charge', null, null];
    expect(at('class.warden', 23, null, mine)).toEqual(['charge', 'shield_knock', 'iron_skin']);
    // Over the button of an answer: what that one pushed away stays on the third place.
    expect(at('class.warden', 23, 'iron_skin', mine)).toEqual([
      ...['charge', 'shield_knock', 'heavy_blow'],
    ]);
    expect(at('class.rune_mage', 23, 'snare_rune', ['spark_rune', null, null])).toEqual([
      ...['spark_rune', 'frost_rune', 'rune_burst'],
    ]);
    expect(at('class.warden', 23, null, [null, null, 'heavy_blow'])).toEqual([
      ...[null, 'shield_knock', 'heavy_blow'],
    ]);
    // Not known (any more): as if nothing was chosen.
    expect(at('class.warden', 10, null, mine)).toEqual(['heavy_blow', 'shield_knock', 'iron_skin']);
  });

  it('a choice changes its circle and the one it swaps with, never another one', () => {
    let seed = 7;
    const roll = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    const answers = {
      'class.warden': [null, 'iron_skin'],
      'class.rune_mage': [null, 'snare_rune', 'rune_burst'],
    };
    const wrong: string[] = [];
    let looked = 0;
    /** Puts a skill on a circle that is there; what the player sees then, and what is stored. */
    const put = (now: ThumbWish, place: number, skillId: string): ThumbRow => {
      const before = thumbRow(now);
      const chosen = withSkill(now, place, skillId);
      const after = thumbRow({ ...now, chosen });
      const due = before.map((id, n) =>
        n === place ? skillId : id === skillId ? before[place] : id,
      );
      looked++;
      if (String(after) !== String(due))
        wrong.push(`${now.answer} of ${now.room}: ${String(before)} -> ${String(after)}`);
      return chosen;
    };
    for (const [classId, all] of Object.entries(answers))
      for (const answer of all)
        for (const room of [2, 3])
          for (const isLate of [false, true]) {
            const level = answer === null ? 1 + roll(23) : 20;
            const first = wish(classId, level, null, null, 3);
            const isUnder = answer !== null && thumbRow(first).includes(`skill.${answer}`);
            if (isLate && !isUnder) continue;
            const chosen = isLate ? withAnswer(first, `skill.${answer}`) : null;
            const start = { ...wish(classId, level, answer, null, room), chosen };
            const known = (catalog?.classes[classId] ?? []).filter(start.isKnown);
            const circles = (now: ThumbWish) =>
              thumbRow(now).flatMap((id, place) => (id === null ? [] : [place]));
            for (const place of circles(start)) for (const id of known) put(start, place, id);
            // One choice after another, on pages of both sizes.
            for (let game = 0; game < 40; game++) {
              let now = start;
              for (let step = 0; step < 8; step++) {
                const places = circles(now);
                const row = put(now, places[roll(places.length)]!, known[roll(known.length)]!);
                now = { ...now, chosen: row, room: roll(4) === 0 ? 2 + roll(2) : now.room! };
              }
            }
          }
    expect(wrong).toEqual([]);
    expect(looked).toBeGreaterThan(2000);
  });
});

it('a skill put on a place changes with the one it takes, the rest stays with the class', () => {
  const now = (chosen: ThumbRow | null): ThumbWish => ({
    ...{ wanted: [['a'], ['b'], ['c']], isKnown: () => true, answer: null, chosen },
  });
  expect(withSkill(now(null), 0, 'd')).toEqual(['d', null, null]);
  expect(withSkill(now([null, 'b', null]), 0, 'c')).toEqual(['c', 'b', 'a']);
  expect(withSkill(now(null), 2, 'a')).toEqual(['c', null, 'a']);
});
