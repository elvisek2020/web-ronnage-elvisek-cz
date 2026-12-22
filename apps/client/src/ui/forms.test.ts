import { AUTH_LIMITS, type MetaResponse } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { FALLBACK_CLASS_COLOR, safeColor } from '../util/color';
import { PASSWORDS_MISMATCH_KEY, errorOf, validateAuthForm, validateCharacterForm } from './forms';

const META: MetaResponse = {
  serverVersion: 's1',
  protocolVersion: 2,
  classes: [
    {
      id: 'class.rune_mage',
      nameKey: 'class.rune_mage.name',
      descriptionKey: 'class.rune_mage.description',
      color: '#3f6fb5',
      appearanceDefaults: {},
    },
    {
      id: 'class.warden',
      nameKey: 'class.warden.name',
      descriptionKey: 'class.warden.description',
      color: '#b5532f',
      appearanceDefaults: {},
    },
  ],
  character: {
    maxPerAccount: 1,
    nameMinLength: 3,
    nameMaxLength: 16,
    reservedNames: ['admin', 'spravce'],
  },
  emailVerification: { required: true, resendCooldownS: 60, linkTtlS: 86400 },
  appearance: { slots: [] },
  passwordReset: { enabled: true, linkTtlS: 3600, resendCooldownS: 60 },
  maintenance: null,
};

const GOOD_PASSWORD = 'dlouhe-heslo-42';

describe('validateAuthForm', () => {
  it('normalises the e-mail and keeps the password as typed', () => {
    expect(
      validateAuthForm('register', {
        email: '  Hrac@Example.TEST ',
        password: ` ${GOOD_PASSWORD}`,
        passwordConfirm: ` ${GOOD_PASSWORD}`,
      }),
    ).toEqual({ ok: true, email: 'hrac@example.test', password: ` ${GOOD_PASSWORD}` });
  });

  it('applies the registration policy with the protocol limits', () => {
    expect(
      validateAuthForm('register', {
        email: 'nope',
        password: GOOD_PASSWORD,
        passwordConfirm: GOOD_PASSWORD,
      }),
    ).toEqual({ ok: false, error: { i18nKey: 'error.email_invalid' } });
    expect(
      validateAuthForm('register', {
        email: 'a@b.test',
        password: 'kratke',
        passwordConfirm: 'kratke',
      }),
    ).toEqual({
      ok: false,
      error: {
        i18nKey: 'error.password_too_short',
        params: { min: AUTH_LIMITS.passwordMinLength },
      },
    });
  });

  it('requires the password confirmation to match', () => {
    expect(
      validateAuthForm('register', {
        email: 'a@b.test',
        password: GOOD_PASSWORD,
        passwordConfirm: `${GOOD_PASSWORD}x`,
      }),
    ).toEqual({ ok: false, error: { i18nKey: PASSWORDS_MISMATCH_KEY } });
  });

  it('login only requires both fields (no policy hints)', () => {
    expect(validateAuthForm('login', { email: ' ', password: 'x' })).toMatchObject({
      ok: false,
      error: { i18nKey: 'error.email_invalid' },
    });
    expect(validateAuthForm('login', { email: 'a@b.test', password: '' })).toEqual({
      ok: false,
      error: { i18nKey: 'error.invalid_credentials' },
    });
    expect(validateAuthForm('login', { email: 'not-an-email', password: 'x' })).toEqual({
      ok: true,
      email: 'not-an-email',
      password: 'x',
    });
  });
});

describe('validateCharacterForm', () => {
  it('accepts Czech names and returns the display form', () => {
    expect(validateCharacterForm('  bořivoj ', 'class.warden', META)).toEqual({
      ok: true,
      name: 'Bořivoj',
      classId: 'class.warden',
    });
  });

  it('rejects invalid names with the length limits from /api/meta', () => {
    for (const name of ['Bo', 'Jméno s mezerou', 'R2D2', 'A'.repeat(17)]) {
      expect(validateCharacterForm(name, 'class.warden', META)).toEqual({
        ok: false,
        field: 'name',
        error: { i18nKey: 'error.character_name_invalid', params: { min: 3, max: 16 } },
      });
    }
  });

  it('rejects reserved names regardless of case and diacritics', () => {
    expect(validateCharacterForm('Správce', 'class.warden', META)).toEqual({
      ok: false,
      field: 'name',
      error: { i18nKey: 'error.character_name_reserved' },
    });
  });

  it('requires a class offered by the server', () => {
    expect(validateCharacterForm('Bořek', null, META)).toMatchObject({ ok: false, field: 'class' });
    expect(validateCharacterForm('Bořek', 'class.unknown', META)).toEqual({
      ok: false,
      field: 'class',
      error: { i18nKey: 'error.class_unknown' },
    });
  });
});

describe('errorOf', () => {
  it('uses the key and params of API errors and a generic key otherwise', () => {
    expect(
      errorOf(new ApiError(429, 'rate_limited', 'error.too_many_attempts', { retryAfterS: 5 })),
    ).toEqual({
      i18nKey: 'error.too_many_attempts',
      params: { retryAfterS: 5 },
    });
    expect(errorOf(new ApiError(401, 'invalid_credentials', 'error.invalid_credentials'))).toEqual({
      i18nKey: 'error.invalid_credentials',
    });
    expect(errorOf(new Error('boom'))).toEqual({ i18nKey: 'error.server_error' });
  });
});

describe('safeColor', () => {
  it('accepts #rrggbb only', () => {
    expect(safeColor('#B5532f')).toBe('#B5532f');
    expect(safeColor('red')).toBe(FALLBACK_CLASS_COLOR);
    expect(safeColor('url(x)')).toBe(FALLBACK_CLASS_COLOR);
    expect(safeColor(undefined)).toBe(FALLBACK_CLASS_COLOR);
  });
});
