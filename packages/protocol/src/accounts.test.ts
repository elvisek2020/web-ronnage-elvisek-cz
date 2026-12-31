import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ACCOUNTS_ADMIN_ONLY_COMMANDS,
  ACCOUNTS_GM_COMMAND_NAMES,
  ACCOUNTS_GM_COMMAND_SCHEMAS,
  ACCOUNTS_LIMITS,
  ACCOUNTS_QUIET_GM_COMMANDS,
  type AccountsRole,
  type GmAccountItemsMessage,
  type GmAccountMessage,
  type GmAccountsMessage,
} from './accounts';
import {
  type AccountRole,
  GM_COMMAND_NAMES,
  GM_REJECT_REASONS,
  GM_SUCCESS_KEYS,
  GmCommandSchema,
} from './chat';
import { parseClientMessage } from './parse';
import type { ServerMessages } from './server-messages';

const ID = '0b7e3c1a-4c55-4a5e-9d0e-6f1b2a3c4d5e';
const PAGE = { cmd: 'accounts_list', kind: 'player', order: 'seen', offset: 0, limit: 25 };
const accepts = (payload: unknown) => GmCommandSchema.safeParse(payload).success;

describe('U1: accounts on the wire', () => {
  it('are quiet commands for an admin only, with keys of their own', () => {
    expect(ACCOUNTS_GM_COMMAND_SCHEMAS.map((schema) => schema.shape.cmd.value)).toEqual([
      ...ACCOUNTS_GM_COMMAND_NAMES,
    ]);
    expect(ACCOUNTS_ADMIN_ONLY_COMMANDS).toEqual(ACCOUNTS_GM_COMMAND_NAMES);
    expect(ACCOUNTS_QUIET_GM_COMMANDS).toEqual(ACCOUNTS_GM_COMMAND_NAMES);
    for (const name of ACCOUNTS_GM_COMMAND_NAMES) {
      expect(GM_COMMAND_NAMES).toContain(name);
      expect(GM_SUCCESS_KEYS[name]).toMatch(/^ui\.gm\.result\.account/);
    }
    expect(GM_REJECT_REASONS.account_not_found.i18nKey).toBe('ui.gm.result.account_not_found');
  });

  it('a page has a kind, an order and limits', () => {
    expect(accepts(PAGE)).toBe(true);
    expect(accepts({ ...PAGE, kind: 'guest', order: 'level', offset: 50, limit: 50 })).toBe(true);
    for (const bad of [
      { kind: 'bot' },
      { order: 'email' },
      { offset: -1 },
      { offset: ACCOUNTS_LIMITS.maxOffset + 1 },
      { limit: 0 },
      { limit: ACCOUNTS_LIMITS.pageMax + 1 },
      { limit: 2.5 },
      { target: 'Bořivoj' },
    ]) {
      expect(accepts({ ...PAGE, ...bad })).toBe(false);
    }
  });

  it('a search text is trimmed, not empty and counted in code points', () => {
    const typed = parseClientMessage('gm_command', { ...PAGE, query: '  Bořivoj ' });
    expect(typed).toMatchObject({ ok: true, data: { query: 'Bořivoj' } });
    const longest = '\u{1f600}'.repeat(ACCOUNTS_LIMITS.maxQueryCodePoints);
    expect(accepts({ ...PAGE, query: longest })).toBe(true);
    for (const query of [`${longest}a`, '', '   ', null]) {
      expect(accepts({ ...PAGE, query })).toBe(false);
    }
  });

  it('what is refused never repeats the search text', () => {
    const query = `somebody@ronnage.test${'x'.repeat(ACCOUNTS_LIMITS.maxQueryCodePoints)}`;
    const refused = parseClientMessage('gm_command', { ...PAGE, query });
    expect(refused.ok).toBe(false);
    expect(JSON.stringify(refused)).not.toContain('somebody');
  });

  it('an account and a character are whole ids', () => {
    expect(accepts({ cmd: 'account_show', account: ID })).toBe(true);
    expect(accepts({ cmd: 'account_show', account: ID.slice(0, 8) })).toBe(false);
    const items = { cmd: 'account_items', account: ID, character: ID };
    for (const place of ['bag', 'chest', 'shared']) expect(accepts({ ...items, place })).toBe(true);
    expect(accepts({ ...items, place: 'equip' })).toBe(false);
    expect(accepts({ ...items, place: 'bag', character: 'Bořivoj' })).toBe(false);
  });

  it('is answered by messages of its own', () => {
    expectTypeOf<ServerMessages['gm_accounts']>().toEqualTypeOf<GmAccountsMessage>();
    expectTypeOf<ServerMessages['gm_account']>().toEqualTypeOf<GmAccountMessage>();
    expectTypeOf<ServerMessages['gm_account_items']>().toEqualTypeOf<GmAccountItemsMessage>();
    expectTypeOf<AccountsRole>().toEqualTypeOf<AccountRole>();
  });
});
