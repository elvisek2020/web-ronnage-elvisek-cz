/** Names of guests (G1, ADR 0098): `checkGuests` on hand-made lists, and what the real one promises. */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type Balance,
  type ChatFilter,
  type GuestsContent,
  GuestsContentSchema,
} from '@ronnage/content-schema';
import { characterNameRules, guestNamesOf, validateNewCharacterName } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkGuests } from './guests';
import { checkContent } from './index';

const contentDir = join(fileURLToPath(new URL('.', import.meta.url)), '../../../content');

const balance = {
  character: {
    max_per_account: 3,
    name: { min_length: 3, max_length: 16 },
    reserved_names: ['hostrudykos'],
    reserved_beginnings: ['spravce'],
  },
} as unknown as Balance;
const filter: ChatFilter = {
  leet: {},
  blocked: ['zlobr*'],
  profanity: ['fuj', 'mrdat*'],
  allow: [],
  links: { block: true, tlds: ['cz'] },
};

function messages(
  adjectives: string[],
  nouns: string[],
  over: { kept_max?: number; botNames?: string[]; prefix?: string } = {},
) {
  const { prefix = 'Host', kept_max = 1, botNames = [] } = over;
  const value = { names: { prefix, adjectives, nouns }, kept_max } as GuestsContent;
  const source = { file: 'guests.yaml', data: null, lineOf: () => undefined };
  return checkGuests({ guests: { value, source }, balance, filter, botNames }).map(
    ({ path, message }) => `${path}: ${message}`,
  );
}

describe('checkGuests', () => {
  it('is content with words that make names of new characters', () => {
    expect(messages(['Tichý', 'Ranní'], ['Rys', 'Čáp'])).toEqual([]);
  });

  it.each([
    ['Nejtišší', 'Rys', 'HostNejtiššíRys', null],
    ['Toulavý', 'Medvěd', 'HostToulavýMedvěd', 'is invalid for a player'],
    ['Rudý', 'Kos', 'HostRudýKos', 'is reserved for a player'],
    // A capital Í among small letters reads as a small l.
    ['Tichý', 'Íbis', 'HostTichýÍbis', 'is reserved for a player'],
    ['Zlobrý', 'Rys', 'HostZlobrýRys', 'contains a word of the chat filter'],
    // Where two words meet.
    ['Samr', 'Datel', 'HostSamrDatel', 'contains a word of the chat filter'],
  ])('%s %s', (adjective, noun, name, why) => {
    expect(messages([adjective, 'Lesní'], [noun, 'Dub'])).toEqual(
      why === null ? [] : expect.arrayContaining([`names.adjectives.0: name "${name}" ${why}`]),
    );
  });

  it('refuses doubles, look-alikes and names of the bots', () => {
    expect(messages(['Letní', 'Lesní'], ['Rys', 'Kapr'])).toEqual([
      'names.adjectives.1: name "HostLesníRys" looks like "HostLetníRys"',
      'names.adjectives.1: name "HostLesníKapr" looks like "HostLetníKapr"',
    ]);
    expect(messages(['Tichý', 'Tichý'], ['Rys', 'Kapr'])).toHaveLength(2);
    expect(messages(['Tichý', 'Ranní'], ['Rys'], { botNames: ['Hosttichyrys'] })).toEqual([
      'names.adjectives.0: name "HostTichýRys" looks like "Hosttichyrys"',
    ]);
  });

  it('needs a name for every guest that is kept, and is short about a word that spoils a row', () => {
    expect(messages(['Tichý'], ['Rys', 'Čáp'], { kept_max: 2 })).toEqual([
      'kept_max: 2 names are not enough for so many guests',
    ]);
    const nouns = Array.from({ length: 26 }, (_, i) => `Abc${String.fromCharCode(97 + i)}`);
    const all = messages(['Nejnenasytnější'], nouns);
    expect(all).toHaveLength(21);
    expect(all.at(-1)).toMatch(/^names: and \d+ more wrong names$/);
  });

  it('takes only capitalised words, so that they can be told apart', () => {
    const shape = GuestsContentSchema.shape.names;
    const words = { prefix: 'Host', adjectives: ['Tichý'], nouns: ['Rys'] };
    expect(shape.safeParse(words).success).toBe(true);
    for (const bad of ['tichý', 'TICHÝ', 'Tichý rys', 'Tichý1', ''])
      expect(shape.safeParse({ ...words, adjectives: [bad] }).success, bad).toBe(false);
  });
});

describe('content/guests.yaml', () => {
  let content: Awaited<ReturnType<typeof checkContent>>;
  beforeAll(async () => {
    content = await checkContent(contentDir);
  });

  it('has 1 600 different names for 1 000 guests, each one a name a character may have', () => {
    expect(content.issues).toEqual([]);
    if (!content.ok) return;
    const { guests, balance: real } = content.bundle;
    expect(guests).toMatchObject({
      kept_max: 1000,
      idle_s: 900,
      novice_keep_days: 3,
      ledger: { burst: 240, per_s: 0.1 },
    });
    const { all } = guestNamesOf(guests);
    expect(new Set(all.map(({ key }) => key)).size).toBe(1600);
    const rules = characterNameRules(real.character);
    for (const { name, key } of all)
      expect(validateNewCharacterName(name, rules)).toEqual({ ok: true, name, key });
  });
});
