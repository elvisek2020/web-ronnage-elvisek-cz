import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  CHAT_GUEST_WHISPER_KEY,
  CHAT_REJECT_REASONS,
  GM_COMMAND_NAMES,
  GM_SUCCESS_KEYS,
  GmCommandSchema,
  SOCIAL_REJECT_REASONS,
} from './chat';
import { ERROR_CODES } from './errors';
import { type GmGuestsMessage, GUESTS_QUIET_GM_COMMANDS } from './gm-guests';
import {
  characterNamePath,
  GuestAccountRequestSchema,
  GuestAccountResponseSchema,
  GuestRequestSchema,
  GuestResponseSchema,
  NameCharacterRequestSchema,
} from './guest';
import {
  AccountViewSchema,
  API_ROUTES,
  CharacterListResponseSchema,
  CharacterSummarySchema,
  HTTP_ERRORS,
  type HttpErrorName,
} from './http';
import type { ServerMessages } from './server-messages';
import { PROTOCOL_VERSION } from './version';

const ID = '3f0f5a3e-5b0c-4c39-9a53-0a4f2b7f6d11';
const player = { id: ID, email: 'nekdo@example.test', emailVerified: true };
const guest = { id: ID, email: '', emailVerified: false, guest: true };
const character = {
  id: ID,
  name: 'HostTichýRys',
  classId: 'class.warden',
  level: 1,
  zoneId: 'zone.greenhollow',
  nameGiven: true,
};

describe('G1: guests on the wire', () => {
  it('is additive: the version stays', () => {
    expect(PROTOCOL_VERSION).toBe(11);
  });

  it('asks a new guest for a class and a look, never for a name', () => {
    expect(GuestRequestSchema.safeParse({ classId: 'class.warden' }).success).toBe(true);
    expect(
      GuestRequestSchema.safeParse({ classId: 'class.mage', appearance: { body: 'sturdy' } })
        .success,
    ).toBe(true);
    for (const bad of [{}, { classId: 'x'.repeat(200) }, { classId: 'class.mage', name: 'Eliška' }])
      expect(GuestRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it('answers like a login, with the character', () => {
    const answer = { accessToken: 'x', expiresInS: 900, account: guest, character };
    expect(GuestResponseSchema.parse(answer)).toMatchObject({
      account: { guest: true, email: '' },
      character: { nameGiven: true },
    });
    expect(GuestResponseSchema.safeParse({ ...answer, character: undefined }).success).toBe(false);
  });

  it('knows a guest and a given name only when the server says so', () => {
    expect(AccountViewSchema.parse(player)).toEqual(player);
    expect(AccountViewSchema.safeParse({ ...player, guest: false }).success).toBe(false);
    const { nameGiven: _, ...own } = character;
    expect(CharacterSummarySchema.parse(own)).not.toHaveProperty('nameGiven');
    expect(
      CharacterListResponseSchema.safeParse({ characters: [character], maxCharacters: 1 }).success,
    ).toBe(true);
  });

  it('asks for an account with an e-mail and a password and says where the link went', () => {
    const body = { email: 'nekdo@example.test', password: 'x' };
    expect(GuestAccountRequestSchema.safeParse(body).success).toBe(true);
    expect(GuestAccountRequestSchema.safeParse({ ...body, name: 'Eliška' }).success).toBe(false);
    const account = { ...guest, pendingEmail: body.email };
    expect(GuestAccountResponseSchema.parse({ account })).toEqual({ account });
  });

  it('gives a character its own name', () => {
    expect(NameCharacterRequestSchema.safeParse({ name: 'Eliška' }).success).toBe(true);
    expect(NameCharacterRequestSchema.safeParse({}).success).toBe(false);
    expect(characterNamePath(ID)).toBe(`/api/characters/${ID}/name`);
    expect(characterNamePath('a/b')).toBe('/api/characters/a%2Fb/name');
    // The cookie has the path /api/auth and never reaches these.
    expect([API_ROUTES.guest, API_ROUTES.guestAccount]).toEqual([
      '/api/guest',
      '/api/guest/account',
    ]);
  });

  it('refuses with its own errors', () => {
    const statusOf = (name: HttpErrorName) => HTTP_ERRORS[name].status;
    expect(
      (['guest_closed', 'guest_limit', 'guest_not_allowed', 'not_a_guest'] as const).map(statusOf),
    ).toEqual([403, 429, 403, 409]);
    expect(statusOf('name_already_chosen')).toBe(409);
    expect([
      ERROR_CODES.guest_full.code,
      ERROR_CODES.guest_closed.code,
      ERROR_CODES.guest_idle.code,
    ]).toEqual([4011, 4012, 4013]);
    expect(CHAT_REJECT_REASONS.guest.i18nKey).toBe('chat.rejected.guest');
    expect(CHAT_GUEST_WHISPER_KEY).toBe('ui.guest.whisper');
    expect(SOCIAL_REJECT_REASONS.guest.i18nKey).toBe('ui.moderation.result.guest');
  });

  it('lets the staff read the door and move it', () => {
    expect(GM_COMMAND_NAMES).toContain('guests');
    expect(GM_SUCCESS_KEYS.guests).toBe('ui.gm.result.guests');
    expect(GUESTS_QUIET_GM_COMMANDS).toEqual(['guests']);
    for (const good of [{}, { open: true }, { open: false }])
      expect(GmCommandSchema.safeParse({ cmd: 'guests', ...good }).success).toBe(true);
    for (const bad of [{ open: 1 }, { open: null }, { max: 3 }])
      expect(GmCommandSchema.safeParse({ cmd: 'guests', ...bad }).success).toBe(false);
    expectTypeOf<ServerMessages['gm_guests']>().toEqualTypeOf<GmGuestsMessage>();
  });
});
