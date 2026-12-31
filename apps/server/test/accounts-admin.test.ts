/** U1 (ADR 0106): the in-memory AccountsAdminRepository against the shared cases, the pure times and the desk without a room. */
import { describe, expect, it, vi } from 'vitest';
import {
  type AccountsCommand,
  AccountsDesk,
  accountsAdminRulesOf,
  accountsAuditParams,
} from '../src/accounts-admin';
import { loginAtOf } from '../src/accounts-admin/times';
import { createMemoryAccountsAdminRepository } from '../src/persistence';
import {
  ago,
  describeAccountsAdmin,
  key,
  newPerson,
  PEOPLE_NOW,
  PEOPLE_RULES,
} from './accounts-admin-cases';
import { testContent } from './fixtures';
import { TEST_GUESTS } from './support-guests';

describeAccountsAdmin('memory AccountsAdminRepository', () => {
  const repo = createMemoryAccountsAdminRepository(PEOPLE_RULES);
  return Promise.resolve({ repo, add: (account) => repo.add(account) });
});

describe('accounts: rules and times', () => {
  it('without guests in the content nobody knows when one goes', async () => {
    const rules = accountsAdminRulesOf(testContent(), 60);
    expect(rules).toEqual({
      refreshTokenTtlMs: 60_000,
      noviceKeepMs: null,
      places: { bag: 20, chest: 0, shared: 0 },
    });
    const withGuests = { ...testContent(), guests: TEST_GUESTS };
    expect(accountsAdminRulesOf(withGuests, 60).noviceKeepMs).toBe(3 * 24 * 3_600_000);
    const repo = createMemoryAccountsAdminRepository(rules);
    const guest = newPerson({ kind: 'guest', sessions: [key(1)] });
    repo.add(guest);
    expect(await repo.show(guest.id, PEOPLE_NOW)).toMatchObject({ leavesAt: null });
  });

  it('a sign-in is never in the future, also after a shorter lifetime of keys', () => {
    expect(loginAtOf(key(1), 10 * 24 * 3_600_000, PEOPLE_NOW)).toEqual(PEOPLE_NOW);
    expect(loginAtOf(key(1), 90 * 24 * 3_600_000, PEOPLE_NOW)).toEqual(ago(1));
  });
});

describe('AccountsDesk', () => {
  const ends = { bannedUntil: () => null, mutedUntil: () => null };
  const nobody = { members: () => [], levelOf: () => undefined };
  const command: Extract<AccountsCommand, { cmd: 'accounts_list' }> = {
    cmd: 'accounts_list',
    kind: 'player',
    order: 'seen',
    offset: 0,
    limit: 25,
    query: 'secret@ronnage.test',
  };

  it('the audit of a list says only that there was a search', () => {
    const base = { kind: 'player', order: 'seen', offset: 0 };
    expect(accountsAuditParams(command)).toEqual({ ...base, search: true });
    const { query: _query, ...all } = command;
    expect(accountsAuditParams(all)).toEqual({ ...base, search: false });
  });

  it('reads one after another and refuses a crowd; a failed read holds nobody up', async () => {
    const repo = createMemoryAccountsAdminRepository(PEOPLE_RULES);
    let running = 0;
    let most = 0;
    const gate = Promise.withResolvers<void>();
    repo.before = vi.fn(async () => {
      running += 1;
      most = Math.max(most, running);
      await gate.promise;
      running -= 1;
      if (vi.mocked(repo.before).mock.calls.length === 1) throw new Error('lost');
    });
    const desk = new AccountsDesk(repo, nobody, ends, () => PEOPLE_NOW.getTime());
    const answers = Promise.allSettled(Array.from({ length: 7 }, () => desk.answer(command)));
    gate.resolve();
    const states = (await answers).map(({ status }) => status);
    // The first fails, four more wait for their turn, the rest is refused at once.
    expect(states.filter((status) => status === 'fulfilled')).toHaveLength(4);
    expect(states[0]).toBe('rejected');
    expect(states.slice(5)).toEqual(['rejected', 'rejected']);
    expect(most).toBe(1);
    await expect(desk.answer(command)).resolves.toMatchObject({ type: 'gm_accounts', count: 0 });
  });
});
