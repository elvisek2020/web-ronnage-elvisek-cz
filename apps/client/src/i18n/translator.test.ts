import { describe, expect, it } from 'vitest';
import { createTranslator } from './translator';

const catalog = {
  'ui.version': 'verze {version}',
  'ui.players_online':
    '{count, plural, one {# hráč online} few {# hráči online} other {# hráčů online}}',
  'ui.broken': '{count, plural, one {unclosed',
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

  it('falls back to the key when a parameter is missing', () => {
    expect(t('ui.version')).toBe('ui.version');
  });
});
