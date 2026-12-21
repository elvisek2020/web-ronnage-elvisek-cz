import { describe, expect, it } from 'vitest';
import { foldCharacterName, validateCharacterName, type CharacterNameRules } from './index';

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
