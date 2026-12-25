/** Names of the bots (docs/modules/bots.md): `checkBots` on hand-made lists, and what the real one promises. */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Balance, BotsContent, ChatFilter } from '@ronnage/content-schema';
import { BOTS_LIMITS } from '@ronnage/protocol';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkBots, looksAlike } from './bots';
import { checkContent } from './index';

const contentDir = join(fileURLToPath(new URL('.', import.meta.url)), '../../../content');

const balance = {
  character: {
    max_per_account: 3,
    name: { min_length: 3, max_length: 16 },
    reserved_names: ['spravce'],
  },
} as unknown as Balance;
const filter: ChatFilter = {
  leet: {},
  blocked: ['zlobr*'],
  profanity: ['fuj'],
  allow: [],
  links: { block: true, tlds: ['cz'] },
};
const catalog = {
  'npc.smith.name': 'Kovář Radim',
  'mob.wolf.name': 'Šedý vlk',
  'area.zone.town': 'Městečko Lipovec',
  'ui.button': 'Houbař',
};

function messages(names: string[] | undefined, timezone = 'Europe/Prague') {
  const value = { timezone, roster: { seed: 'x', ...(names ? { names } : {}) } } as BotsContent;
  const source = { file: 'bots.yaml', data: null, lineOf: () => undefined };
  return checkBots({ bots: { value, source }, balance, filter, catalogs: [catalog] }).map(
    ({ path, message }) => `${path}: ${message}`,
  );
}

describe('checkBots', () => {
  it('is content with names like those of players, or without a list', () => {
    expect(messages(['Houbař', 'Eliška', 'Knedlík'])).toEqual([]);
    expect(messages(undefined)).toEqual([]);
    expect(messages(undefined, 'Europe/Lipovec')).toEqual([
      'timezone: unknown time zone Europe/Lipovec',
    ]);
  });

  it.each([
    ['Ab', 'is invalid for a player'],
    ['Houbař7', 'is invalid for a player'],
    ['Velký houbař', 'is invalid for a player'],
    ['Nejnenasytnějšího', 'is invalid for a player'],
    ['Správce', 'is reserved for a player'],
    ['houbař', 'must be written "Houbař"'],
    ['Zlobřík', 'contains a word of the chat filter'],
    ['Fuj', 'contains a word of the chat filter'],
    ['Radim', 'is a name of the world (person, creature or place)'],
    ['Vlk', 'is a name of the world (person, creature or place)'],
    ['Lipovec', 'is a name of the world (person, creature or place)'],
  ])('refuses %s', (name, why) => {
    expect(messages(['Eliška', name])).toEqual([`roster.names.1: name "${name}" ${why}`]);
  });

  it('refuses doubles and look-alikes', () => {
    expect(messages(['Eliška', 'Knedlík', 'Eliska', 'Knedlíky'])).toEqual([
      'roster.names.2: name "Eliska" looks like "Eliška"',
      'roster.names.3: name "Knedlíky" looks like "Knedlík"',
    ]);
    expect(looksAlike('misa', 'risa')).toBe(true);
    expect(looksAlike('misa', 'mia')).toBe(true);
    expect(looksAlike('barca', 'verca')).toBe(false);
    expect(looksAlike('misa', 'misaci')).toBe(false);
  });
});

describe('content/bots.yaml', () => {
  let content: Awaited<ReturnType<typeof checkContent>>;
  beforeAll(async () => {
    content = await checkContent(contentDir);
  }, 60_000);

  it('has a name for every slot and enough spare ones', () => {
    expect(content.issues).toEqual([]);
    if (!content.ok) return;
    const names = content.bundle.bots?.roster.names ?? [];
    expect(names.length).toBeGreaterThanOrEqual(BOTS_LIMITS.maxBots + 25);
  });
});
