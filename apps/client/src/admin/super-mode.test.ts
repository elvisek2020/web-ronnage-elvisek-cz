import { describe, expect, it } from 'vitest';
import type { Translate } from '../i18n/translator';
import { superResultText } from './super-mode';

const t: Translate = (key, params) => `${key} ${JSON.stringify(params ?? {})}`;
const ok = { cmd: 'super_mode', ok: true } as const;

describe('superResultText', () => {
  it('names only the switch that was changed, or the whole mode', () => {
    expect(superResultText(t, ok, { cmd: 'super_mode', oneHit: true })).toBe(
      'ui.admin.super.changed {"what":"one_hit","state":"on"}',
    );
    expect(
      superResultText(t, ok, { cmd: 'super_mode', speed: false, health: false, oneHit: false }),
    ).toBe('ui.admin.super.changed {"what":"all","state":"off"}');
  });

  it('leaves refusals and other commands to their own text', () => {
    const refused = { cmd: 'super_mode', ok: false } as const;
    expect(superResultText(t, refused, { cmd: 'super_mode', speed: true })).toBeNull();
    expect(superResultText(t, { cmd: 'who', ok: true }, { cmd: 'who' })).toBeNull();
    expect(superResultText(t, ok, null)).toBeNull();
  });
});
