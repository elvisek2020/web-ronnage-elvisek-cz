import { describe, expect, it } from 'vitest';
import { createTranslator } from './translator';

const catalog = {
  'ui.version': 'verze {version}',
  'ui.players_online':
    '{count, plural, one {# hráč online} few {# hráči online} other {# hráčů online}}',
  'ui.broken': '{count, plural, one {unclosed',
  // M7 review fix: fractional numbers need the `number` type for the Czech decimal comma.
  'ui.cast.remaining': '{seconds, number} s',
  'ui.bare': '{seconds} s',
};

describe('createTranslator', () => {
  const t = createTranslator('cs', catalog);

  it('interpolates parameters', () => {
    expect(t('ui.version', { version: '20261220.2129' })).toBe('verze 20261220.2129');
  });

  it('uses the three Czech plural forms', () => {
    expect(t('ui.players_online', { count: 1 })).toBe('1 hráč online');
    expect(t('ui.players_online', { count: 3 })).toBe('3 hráči online');
    expect(t('ui.players_online', { count: 5 })).toBe('5 hráčů online');
  });

  it('falls back to the key for missing or broken messages', () => {
    expect(t('ui.missing')).toBe('ui.missing');
    expect(t('ui.broken', { count: 1 })).toBe('ui.broken');
    expect(t('toString')).toBe('toString');
  });

  it('formats `{x, number}` with the Czech decimal comma (a bare `{x}` does not)', () => {
    expect(t('ui.cast.remaining', { seconds: 0.9 })).toBe('0,9 s');
    expect(t('ui.bare', { seconds: 0.9 })).toBe('0.9 s');
  });

  it('falls back to the key when a parameter is missing', () => {
    expect(t('ui.version')).toBe('ui.version');
  });

  it('takes the text for fingers while they are used, and the usual one where there is none (M6.7)', () => {
    let fingers = false;
    const words = createTranslator(
      'cs',
      { 'ui.a': 'Klikni na {name}', 'touch.ui.a': 'Ťukni na {name}', 'ui.b': 'Batoh' },
      () => fingers,
    );
    expect(words('ui.a', { name: 'kámen' })).toBe('Klikni na kámen');
    fingers = true;
    expect(words('ui.a', { name: 'kámen' })).toBe('Ťukni na kámen');
    expect(words('ui.b')).toBe('Batoh');
    expect(words('ui.missing')).toBe('ui.missing');
  });

  it('takes the text of a phone before the one for fingers, and only on a phone', () => {
    let phone = false;
    const words = createTranslator(
      'cs',
      {
        'ui.a': 'Klikni',
        'touch.ui.a': 'Ťukni vlevo dole',
        'phone.ui.a': 'Ťukni vpravo nahoře',
        'ui.b': 'Klikni sem',
        'touch.ui.b': 'Ťukni sem',
        'ui.c': 'Batoh',
        'phone.ui.c': 'Batoh v nabídce',
      },
      () => true,
      () => phone,
    );
    expect(words('ui.a')).toBe('Ťukni vlevo dole');
    expect(words('ui.c')).toBe('Batoh');
    phone = true;
    expect(['ui.a', 'ui.b', 'ui.c', 'ui.d'].map((key) => words(key))).toEqual([
      'Ťukni vpravo nahoře',
      'Ťukni sem',
      'Batoh v nabídce',
      'ui.d',
    ]);
  });
});
