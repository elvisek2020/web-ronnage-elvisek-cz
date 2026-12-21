import { describe, expect, it } from 'vitest';
import {
  AppearanceIdSchema,
  AppearanceSelectionSchema,
  CharacterSummarySchema,
  CreateCharacterRequestSchema,
  HTTP_ERRORS,
  MetaResponseSchema,
  PlayableClassSchema,
  PROTOCOL_LIMITS,
  PROTOCOL_VERSION,
  decodeAppearance,
  encodeAppearance,
  httpErrorBody,
} from './index';

const ORDER = ['body', 'skin', 'hair', 'hair_color', 'beard', 'outfit_color'];
const SAMPLE = {
  outfit_color: 'natural',
  beard: 'full',
  hair_color: 'chestnut',
  hair: 'short',
  skin: 'fair',
  body: 'sturdy',
};

describe('protocol v5 (M4.3)', () => {
  it('bumped the protocol version for PlayerState.appearance', () => {
    expect(PROTOCOL_VERSION).toBeGreaterThanOrEqual(5); // v6 (M4.5) kept the M4.3 limits
    expect(PROTOCOL_LIMITS.maxAppearanceSlots).toBe(12);
    expect(PROTOCOL_LIMITS.maxAppearanceIdLength).toBe(32);
    expect(PROTOCOL_LIMITS.maxAppearanceLength).toBe(400);
  });
});

describe('encodeAppearance', () => {
  it('writes slot=option pairs in the given slot order', () => {
    expect(encodeAppearance(SAMPLE, ORDER)).toBe(
      'body=sturdy;skin=fair;hair=short;hair_color=chestnut;beard=full;outfit_color=natural',
    );
  });

  it('puts slots missing from the order last, sorted by id', () => {
    expect(encodeAppearance({ zeta: 'a', skin: 'fair', alpha: 'b', body: 'x' }, ORDER)).toBe(
      'body=x;skin=fair;alpha=b;zeta=a',
    );
    expect(encodeAppearance({ b: 'b', a: 'a' })).toBe('a=a;b=b');
  });

  it('encodes an empty selection as an empty string', () => {
    expect(encodeAppearance({}, ORDER)).toBe('');
  });

  it('is deterministic regardless of key insertion order', () => {
    const reversed = Object.fromEntries(Object.entries(SAMPLE).reverse());
    expect(encodeAppearance(reversed, ORDER)).toBe(encodeAppearance(SAMPLE, ORDER));
  });
});

describe('decodeAppearance', () => {
  it('round-trips an encoded selection', () => {
    expect(decodeAppearance(encodeAppearance(SAMPLE, ORDER))).toEqual(SAMPLE);
  });

  it('returns an empty selection for an empty or non-string value', () => {
    expect(decodeAppearance('')).toEqual({});
    expect(decodeAppearance(undefined as never)).toEqual({});
    expect(decodeAppearance(42 as never)).toEqual({});
  });

  it('drops malformed pairs, bad ids and duplicate slots (first one wins)', () => {
    expect(
      decodeAppearance(
        'body=sturdy;;=x;skin;hair=Long;beard=a=b;Skin=fair;body=slender;x-y=z;hair_color=black',
      ),
    ).toEqual({ body: 'sturdy', hair_color: 'black' });
    expect(decodeAppearance(`hair=${'a'.repeat(33)};skin=fair`)).toEqual({ skin: 'fair' });
    expect(decodeAppearance('__proto__=x;constructor=y')).toEqual({ constructor: 'y' });
  });

  it('ignores strings longer than the protocol limit', () => {
    const long = `body=sturdy;skin=${'a'.repeat(PROTOCOL_LIMITS.maxAppearanceLength)}`;
    expect(decodeAppearance(long)).toEqual({});
  });

  it('keeps at most maxAppearanceSlots pairs', () => {
    const pairs = Array.from({ length: 20 }, (_, index) => `s${index}=o`).join(';');
    expect(Object.keys(decodeAppearance(pairs))).toHaveLength(PROTOCOL_LIMITS.maxAppearanceSlots);
  });

  it('never throws on seeded random strings', () => {
    let state = 0x4d343300;
    const random = () => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
      return state / 4_294_967_296;
    };
    const alphabet = 'ab_z09=;; =\u0000\u00e9_ABx';
    for (let round = 0; round < 3000; round++) {
      const length = Math.floor(random() * 120);
      let text = '';
      for (let index = 0; index < length; index++) {
        text += alphabet[Math.floor(random() * alphabet.length)] ?? '';
      }
      const decoded = decodeAppearance(text);
      for (const [slot, option] of Object.entries(decoded)) {
        expect(AppearanceIdSchema.safeParse(slot).success).toBe(true);
        expect(AppearanceIdSchema.safeParse(option).success).toBe(true);
      }
      // Re-encoding what was decoded and decoding again is stable.
      expect(decodeAppearance(encodeAppearance(decoded))).toEqual(decoded);
    }
  });
});

describe('AppearanceSelectionSchema / CreateCharacterRequestSchema', () => {
  it('accepts snake_case ids and up to 12 slots', () => {
    const twelve = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`s${i}`, 'o']));
    expect(AppearanceSelectionSchema.safeParse(SAMPLE).success).toBe(true);
    expect(AppearanceSelectionSchema.safeParse(twelve).success).toBe(true);
  });

  it('rejects 13 slots, non-snake ids, long ids and non-string values', () => {
    const thirteen = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`s${i}`, 'o']));
    expect(AppearanceSelectionSchema.safeParse(thirteen).success).toBe(false);
    expect(AppearanceSelectionSchema.safeParse({ Body: 'sturdy' }).success).toBe(false);
    expect(AppearanceSelectionSchema.safeParse({ body: 'Sturdy' }).success).toBe(false);
    expect(AppearanceSelectionSchema.safeParse({ body: 'a'.repeat(33) }).success).toBe(false);
    expect(AppearanceSelectionSchema.safeParse({ body: 1 }).success).toBe(false);
    expect(AppearanceSelectionSchema.safeParse(['body']).success).toBe(false);
  });

  it('makes appearance optional in the create request and stays strict', () => {
    expect(
      CreateCharacterRequestSchema.safeParse({ name: 'Brana', classId: 'warden' }).success,
    ).toBe(true);
    expect(
      CreateCharacterRequestSchema.safeParse({
        name: 'Brana',
        classId: 'warden',
        appearance: SAMPLE,
      }).success,
    ).toBe(true);
    expect(
      CreateCharacterRequestSchema.safeParse({ name: 'Brana', classId: 'warden', look: SAMPLE })
        .success,
    ).toBe(false);
  });
});

describe('HTTP shapes (M4.3)', () => {
  it('has the appearance_invalid error with a slot parameter', () => {
    expect(HTTP_ERRORS.appearance_invalid).toEqual({
      status: 400,
      i18nKey: 'error.appearance_invalid',
    });
    expect(httpErrorBody('appearance_invalid', { slot: 'hair' })).toEqual({
      error: {
        code: 'appearance_invalid',
        i18nKey: 'error.appearance_invalid',
        params: { slot: 'hair' },
      },
    });
  });

  it('defaults the new response fields for older payloads', () => {
    const summary = CharacterSummarySchema.parse({
      id: '00000000-0000-4000-8000-000000000000',
      name: 'Brana',
      classId: 'warden',
      level: 1,
      zoneId: 'zone.valley',
    });
    expect(summary.appearance).toEqual({});
    expect(
      PlayableClassSchema.parse({ id: 'warden', nameKey: 'a', descriptionKey: 'b', color: '#fff' })
        .appearanceDefaults,
    ).toEqual({});
    const meta = MetaResponseSchema.parse({
      serverVersion: 'dev',
      protocolVersion: 5,
      classes: [],
      character: { maxPerAccount: 3, nameMinLength: 3, nameMaxLength: 16, reservedNames: [] },
      emailVerification: { required: true, resendCooldownS: 60, linkTtlS: 86_400 },
    });
    expect(meta.appearance).toEqual({ slots: [] });
  });
});
