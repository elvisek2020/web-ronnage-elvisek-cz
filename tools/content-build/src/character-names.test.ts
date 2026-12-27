/** Security review 2026-12-27, GAP-2: the rules of names in content/balance.yaml against the words the game uses for its staff and for itself. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BalanceSchema } from '@ronnage/content-schema';
import { characterNameRules, foldCharacterName, validateNewCharacterName } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const read = (file: string): unknown =>
  parse(readFileSync(resolve(import.meta.dirname, '../../../content', file), 'utf8'));

describe('names of new characters', () => {
  const rules = characterNameRules(BalanceSchema.parse(read('balance.yaml')).character);
  const isAllowed = (name: string) => validateNewCharacterName(name, rules).ok;

  it.each([
    ...['Správa', 'SprávaHry', 'SpravaServeru', 'SpravceHry', 'Moderatorka', 'AdminTym'],
    ...['Systém', 'SystemAdmin', 'ServerAdmin', 'PodporaHry', 'GMPetr'],
  ])('nobody is called %s', (name) => {
    expect(isAllowed(name)).toBe(false);
  });

  it.each(['Spravedlnost', 'Sprcha', 'Serafin', 'Sysel', 'Adam', 'Modrava', 'Ronja'])(
    '%s is a name like any other',
    (name) => {
      expect(isAllowed(name)).toBe(true);
    },
  );

  it('neither is any of the bots', () => {
    const { roster } = read('bots.yaml') as { roster: { names: string[] } };
    const folded = roster.names.map(foldCharacterName);
    const { reservedBeginnings = [] } = rules;
    expect(reservedBeginnings.length).toBeGreaterThan(0);
    expect(folded.filter((name) => reservedBeginnings.some((w) => name.startsWith(w)))).toEqual([]);
  });
});
