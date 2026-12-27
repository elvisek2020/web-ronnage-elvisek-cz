/** G1 (ADR 0098): the step of housekeeping that removes guests (guests/removal.ts), over the memory repositories. */
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CharacterDeletionGate } from '../src/characters/presence-gate';
import { GUESTS_PER_PASS, removeGuests } from '../src/guests/removal';
import { type Housekeeping, startHousekeeping } from '../src/housekeeping';
import { later, newClaim, newGuest, newHash, ruleAt } from './guests-repository-cases';
import { counterValue, createApiHarness } from './support-http';

/** Day on which every guest of these cases has a dead key. */
const LATE = 40;
const NOVICE_DAYS = 3;

function setup(present = new Set<string>()) {
  const { guests: repository, accounts, sessions, metrics } = createApiHarness();
  const gate = new CharacterDeletionGate();
  gate.attach(() => ({
    isCharacterPresent: (id) => present.has(id),
    enteredAtMs: () => null,
  }));
  const deps = { repository, gate, noviceKeepDays: NOVICE_DAYS };
  return { repository, accounts, sessions, metrics, gate, deps, present };
}

describe('removeGuests', () => {
  it('removes who may go and leaves whoever stands in the world', async () => {
    const { repository, deps, present, accounts } = setup();
    const inside = await newGuest(repository);
    const gone = await newGuest(repository);
    const young = await newGuest(repository, later(LATE - 1));
    present.add(inside.character.id);
    expect(await removeGuests(deps, later(LATE))).toEqual({ removed: 1, error: null });
    expect(accounts.guests().map(({ id }) => id)).toEqual([inside.id, young.id]);
    expect(await accounts.findById(gone.id)).toBeNull();
    present.clear();
    expect(await removeGuests(deps, later(LATE))).toEqual({ removed: 1, error: null });
  });

  it('refuses a join that races it, before and after, and lets one in who stays after all', async () => {
    const { repository, deps, gate } = setup();
    const { character } = await newGuest(repository);
    const readAt = Date.now() - 1;
    const remove = vi.spyOn(repository, 'remove');
    remove.mockImplementationOnce(() => {
      expect(gate.isDeletedSince(character.id, Date.now() + 1000)).toBe(true);
      return Promise.resolve(false);
    });
    expect((await removeGuests(deps, later(LATE))).removed).toBe(0);
    expect(gate.isDeletedSince(character.id, readAt)).toBe(false);
    expect((await removeGuests(deps, later(LATE))).removed).toBe(1);
    expect(gate.isDeletedSince(character.id, readAt)).toBe(true);
  });

  it('asks the reason again: a link that was sent meanwhile keeps him', async () => {
    const { repository, deps, accounts } = setup();
    const { id } = await newGuest(repository);
    // Found before he asked for an account.
    vi.spyOn(repository, 'removable').mockResolvedValueOnce([{ accountId: id, characterId: null }]);
    const link = { accountId: id, tokenHash: newHash(), expiresAt: later(LATE + 1) };
    await repository.claim(link, newClaim(), later(LATE));
    expect(await removeGuests(deps, later(LATE))).toEqual({ removed: 0, error: null });
    expect(await accounts.findById(id)).toMatchObject({ kind: 'guest' });
  });

  it('one broken row does not keep the others, a dead database ends the pass', async () => {
    const { repository, deps } = setup();
    for (let i = 0; i < 6; i++) await newGuest(repository, later(i / 100));
    const remove = vi.spyOn(repository, 'remove');
    remove.mockRejectedValueOnce(new Error('broken'));
    const partly = await removeGuests(deps, later(LATE));
    expect(partly).toEqual({ removed: 5, error: new Error('broken') });

    for (let i = 0; i < 6; i++) await newGuest(repository, later(i / 100));
    remove.mockClear().mockRejectedValue(new Error('away'));
    expect((await removeGuests(deps, later(LATE))).error).toEqual(new Error('away'));
    expect(remove).toHaveBeenCalledTimes(3);
  });

  it('takes a bounded number at once', async () => {
    const { repository, deps } = setup();
    const removable = vi.spyOn(repository, 'removable');
    await removeGuests(deps, later(LATE));
    expect(removable).toHaveBeenCalledWith(ruleAt(LATE), GUESTS_PER_PASS);
  });
});

describe('housekeeping of guests', () => {
  let housekeeping: Housekeeping | undefined;
  afterEach(() => housekeeping?.stop());
  const start = ({ deps, metrics }: ReturnType<typeof setup>, noviceKeepDays = NOVICE_DAYS) =>
    startHousekeeping({
      bugReports: { deleteOlderThan: () => Promise.resolve(0) },
      passwordResets: { deleteStale: () => Promise.resolve(0) },
      retentionDays: 90,
      playerReports: { deleteResolvedReportsBefore: () => Promise.resolve(0) },
      playerReportRetentionDays: 180,
      guests: { ...deps, noviceKeepDays },
      intervalMs: 3_600_000,
      now: () => later(LATE).getTime(),
      logger: pino({ level: 'silent' }),
      metrics,
    });

  it('removes them, forgets dead claims and tells how many are kept', async () => {
    const env = setup();
    const { repository, metrics } = env;
    await newGuest(repository);
    const claims = async (expires: number) => {
      const { id } = await newGuest(repository, later(LATE - 0.5));
      const link = { accountId: id, tokenHash: newHash(), expiresAt: later(expires) };
      await repository.claim(link, newClaim(), later(LATE - 3));
    };
    await claims(LATE - 1.1);
    await claims(LATE - 0.9);
    housekeeping = start(env);
    const result = { guestsDeleted: 1, guestClaimsDeleted: 1 };
    expect(await housekeeping.runOnce()).toMatchObject(result);
    const deleted = (kind: string) => counterValue(metrics, 'housekeepingDeleted', { kind });
    expect([await deleted('guest'), await deleted('guest_claim')]).toEqual([1, 1]);
    expect((await metrics.guestsKept.get()).values[0]?.value).toBe(2);
    expect(await counterValue(metrics, 'housekeepingRuns', { result: 'ok' })).toBe(1);
  });

  it('counts those who went also when another one failed, and says that something is wrong', async () => {
    const env = setup();
    await newGuest(env.repository);
    await newGuest(env.repository);
    vi.spyOn(env.repository, 'remove').mockRejectedValueOnce(new Error('broken'));
    housekeeping = start(env);
    await housekeeping.runOnce();
    expect(await counterValue(env.metrics, 'housekeepingDeleted', { kind: 'guest' })).toBe(1);
    expect(await counterValue(env.metrics, 'housekeepingRuns', { result: 'error' })).toBe(1);
  });

  it('needs a time to keep them', () => {
    expect(() => start(setup(), 0)).toThrow(RangeError);
  });
});
