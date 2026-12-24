import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_SETTINGS_LIMITS,
  ACCOUNT_SETTINGS_SECTIONS,
  CHARACTER_SETTINGS_SECTIONS,
  PutAccountSettingsRequestSchema,
  isCharacterSection,
} from './account-settings';

const characterId = '5b2a1f64-0f5e-4c1b-9d53-2f5a6d4c7e10';
const change = { format: 1, ageMs: 0, data: { on: true } };
const ok = (sections: unknown[]) => PutAccountSettingsRequestSchema.safeParse({ sections }).success;

describe('PUT /api/settings', () => {
  it('takes sections of the account and of a character', () => {
    for (const section of Object.keys(ACCOUNT_SETTINGS_SECTIONS)) {
      expect(ok([{ section, ...change }]), section).toBe(true);
    }
    expect(ok([{ section: 'fog', characterId, ...change }])).toBe(true);
  });

  it('a character section needs its character, an account section refuses one', () => {
    expect(ok([{ section: 'fog', ...change }])).toBe(false);
    expect(ok([{ section: 'fog', characterId: 'x', ...change }])).toBe(false);
    expect(ok([{ section: 'controls', characterId, ...change }])).toBe(false);
  });

  it('refuses unknown sections, extra fields, bad numbers and data that is no object', () => {
    for (const bad of [
      { section: 'graphics', ...change }, // stays on the device
      { section: 'controls', ...change, more: 1 },
      { section: 'controls', ...change, format: 0 },
      { section: 'controls', ...change, ageMs: -1 },
      { section: 'controls', ...change, ageMs: 0.5 },
      { section: 'controls', ...change, ageMs: ACCOUNT_SETTINGS_LIMITS.maxAgeMs + 1 },
      { section: 'controls', ...change, data: [] },
      { section: 'controls', ...change, data: 'x' },
    ]) {
      expect(ok([bad]), JSON.stringify(bad)).toBe(false);
    }
    expect(ok([])).toBe(false);
    const many = Array.from({ length: ACCOUNT_SETTINGS_LIMITS.maxSections + 1 }, () => ({
      section: 'camera',
      ...change,
    }));
    expect(ok(many)).toBe(false);
  });

  it('every single section fits the body limit', () => {
    const sizes = { ...ACCOUNT_SETTINGS_SECTIONS, ...CHARACTER_SETTINGS_SECTIONS };
    for (const bytes of Object.values(sizes)) {
      expect(bytes + 512).toBeLessThan(ACCOUNT_SETTINGS_LIMITS.bodyLimitBytes);
    }
    expect(Object.keys(sizes).filter(isCharacterSection)).toEqual(
      Object.keys(CHARACTER_SETTINGS_SECTIONS),
    );
  });
});
