import { describe, expect, it } from 'vitest';
import {
  botCharacterName,
  type CharacterNameRules,
  foldCharacterName,
  validateCharacterName,
  validateNewCharacterName,
} from './index';

const rules: CharacterNameRules = { minLength: 3, maxLength: 16, reservedNames: ['spravce'] };

describe('validateCharacterName', () => {
  it('accepts Czech letters, trims and capitalises', () => {
    expect(validateCharacterName('  bořivoj ', rules)).toEqual({
      ok: true,
      name: 'Bořivoj',
      key: 'bořivoj',
    });
  });

  it('NFC-normalises decomposed input', () => {
    const decomposed = 'Ru\u030Az\u030Ce'; // "Růže" with combining marks
    expect(validateCharacterName(decomposed, rules)).toMatchObject({ ok: true, name: 'Růže' });
  });

  it.each(['Al', 'A'.repeat(17), 'Jan Novák', 'Hráč1', 'Ölaf', 'bad-name', ''])(
    'rejects %j as invalid',
    (name) => {
      expect(validateCharacterName(name, rules)).toEqual({ ok: false, reason: 'invalid' });
    },
  );

  it('rejects reserved names regardless of case and diacritics', () => {
    expect(validateCharacterName('SPRÁVCE', rules)).toEqual({ ok: false, reason: 'reserved' });
    expect(foldCharacterName('Správce')).toBe('spravce');
  });

  it('gives case-insensitive keys', () => {
    const a = validateCharacterName('ŽOFIE', rules);
    const b = validateCharacterName('žofie', rules);
    expect(a.ok && b.ok && a.key === b.key).toBe(true);
  });
});

/** Security review 2026-12-27, GAP-2. */
describe('validateNewCharacterName', () => {
  const strict = { ...rules, reservedBeginnings: ['admin', 'sprava', 'spravce', 'gm'] };
  const refused = { ok: false, reason: 'reserved' };

  it.each(['AdminTym', 'SpravceHry', 'Správcehry', 'adminek', 'GMPetr', 'gmPetr', 'Spravce'])(
    'refuses %s, which begins like the staff',
    (name) => {
      expect(validateNewCharacterName(name, strict)).toEqual(refused);
    },
  );

  it.each(['EIvisek', 'eIvisek', 'PaveI', 'KareÍ', 'MlLOS', 'MARCEl'])(
    'refuses %s, which reads like another name',
    (name) => {
      expect(validateNewCharacterName(name, strict)).toEqual(refused);
    },
  );

  it.each([
    ...['Elvisek', 'Ivana', 'ilja', 'ŽOFIE', 'MILOS', 'Karel', 'DarkLord', 'McKenna', 'Lilie'],
    ...['Hradil', 'Badminton', 'Vladmin'],
  ])('lets %s through', (name) => {
    expect(validateNewCharacterName(name, strict)).toEqual(validateCharacterName(name, strict));
    expect(validateNewCharacterName(name, strict).ok).toBe(true);
  });

  it('says the same of a bad name, and what was allowed before still is for whoever has it', () => {
    expect(validateNewCharacterName('Hráč1', strict)).toEqual({ ok: false, reason: 'invalid' });
    for (const name of ['AdminTym', 'EIvisek']) {
      expect(validateCharacterName(name, strict).ok).toBe(true);
    }
  });

  it('never stands in the way of the names the load test makes up', () => {
    for (let index = 0; index < 2000; index++) {
      expect(validateNewCharacterName(botCharacterName('load', index), strict).ok).toBe(true);
    }
  });
});
