/**
 * P1 (docs/milestones/T1.md §7.3): the finds of the real content and what a character of level 1 can bring home from a trip by boat, without
 * one fight.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FIND_OBJECT_ID, type ContentBundle } from '@ronnage/content-schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIND_TEXT_LIMITS } from './finds';
import { checkContent, formatIssues } from './index';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
let dir: string;
let bundle: ContentBundle;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ronnage-finds-'));
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  const result = await checkContent(dir);
  if (!result.ok) throw new Error(formatIssues(result.issues));
  bundle = result.bundle;
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function issuesOf(file: string, from: string, to: string): Promise<string[]> {
  const path = join(dir, file);
  const source = await readFile(path, 'utf8');
  expect(source).toContain(from);
  await writeFile(path, source.replace(from, to), 'utf8');
  const { issues } = await checkContent(dir);
  await writeFile(path, source, 'utf8');
  return issues.map(({ message }) => message);
}
const zone = () => bundle.zones['zone.greenhollow']!;

describe('Hubertova sbírka', () => {
  it('has sixteen things with a place each, so nobody digs at one place twice in a round', () => {
    const { ids, places } = zone().tide!.finds!;
    expect([ids.length, places.length]).toEqual([16, 16]);
    const texts = bundle.i18n.cs as Readonly<Record<string, string>>;
    expect(new Set(ids.map((id) => texts[`find.${id}.name`])).size).toBe(16);
  });

  it('is not complete without the words of a thing, and they fit the card', async () => {
    expect(
      await issuesOf('i18n/cs.tide.yaml', 'name: Plechový racek', 'title: Plechový racek'),
    ).toEqual([expect.stringMatching(/"find\.tin_gull\.name" is missing/)]);
    expect(
      await issuesOf('i18n/cs.tide.yaml', 'desc: Na klíček.', `desc: ${'Na klíček. '.repeat(20)}`),
    ).toEqual([
      expect.stringMatching(
        new RegExp(
          `"find\\.tin_gull\\.desc" has \\d+ characters, at most ${FIND_TEXT_LIMITS.desc}`,
        ),
      ),
    ]);
  });

  it('shares its object with nobody', () => {
    const objects = bundle.quests!.objects.map(({ id }) => id);
    expect(objects).not.toContain(FIND_OBJECT_ID);
  });
});

describe('a trip by boat', () => {
  it('pays for the places alone: a level 1 comes home with level 3, a level 20 with next to nothing', () => {
    const found = zone().areas.filter(({ rect, discover }) => rect.z >= 1536 && discover);
    expect(found.map(({ id, discover }) => [id, discover!.xp])).toEqual(
      ['nadech', 'world_end', 'ship_meadow', 'long_spit', 'east_bank'].map((id) => [id, 400]),
    );
    const { xp_to_next: xpToNext } = bundle.balance.progression;
    let level = 1;
    let xp = found.reduce((sum, { discover }) => sum + discover!.xp, 0);
    const all = xp;
    while (xp >= xpToNext[level - 1]!) {
      xp -= xpToNext[level - 1]!;
      level += 1;
    }
    expect([all, level]).toEqual([2000, 3]);
    // The design refused one percent of level 20 for a place: level 5 by boat.
    expect(all / xpToNext.at(-1)!).toBeLessThan(0.02);
  });

  it('says for whom the land is, and Příliv II slips out through no text', () => {
    const flats = zone().areas.filter(({ rect }) => rect.z >= 1536);
    const levels = flats.map(({ id, level_range: range }) => [id, range?.min, range?.max]);
    expect(levels).toEqual([
      ['brodec', undefined, undefined],
      ['nadech', 21, 23],
      ['world_end', undefined, undefined],
      ['ship_meadow', 21, 23],
      ['long_spit', 22, 23],
      ['east_bank', 21, 23],
      ['tide_flats', 21, 23],
    ]);
    const texts = Object.values(bundle.i18n.cs as Readonly<Record<string, string>>);
    expect(texts.filter((text) => /Solné ostrovy|Bouřná kosa|utopil/i.test(text))).toEqual([]);
  });

  it('Háta sells what a level 1 and a level 20 may drink, and the set of level 21 (P2)', () => {
    const { stock } = bundle.shops['shop.ferry_chest']!;
    const goods = stock.map(({ item }) => bundle.items[item]!);
    const gear = goods.filter(({ slot }) => slot);
    expect(gear.map(({ id }) => id.startsWith('item.shoal_'))).toEqual(gear.map(() => true));
    expect(gear.map(({ req_level }) => req_level)).toEqual(Array.from({ length: 11 }, () => 21));
    expect(goods.some(({ use, req_level }) => use?.kind === 'restore_hp' && req_level === 1)).toBe(
      true,
    );
    expect(goods.some(({ use, req_level }) => use?.kind === 'restore_hp' && req_level === 14)).toBe(
      true,
    );
  });
});
