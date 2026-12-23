/**
 * M4.16 (ADR 0056): behaviour both AccountSettingsRepository implementations share (memory in
 * account-settings-repository.test.ts, Drizzle in account-settings.db.test.ts).
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { AccountSettingInput, AccountSettingsRepository } from '../src/account-settings';

export interface AccountSettingsCase {
  readonly repo: AccountSettingsRepository;
  readonly newAccount: () => Promise<string>;
  readonly newCharacter: (accountId: string) => Promise<string>;
  readonly deleteCharacter: (accountId: string, characterId: string) => Promise<void>;
}

const at = (ms: number) => new Date(Date.UTC(2026, 11, 20) + ms);
export const setting = (patch: Partial<AccountSettingInput> = {}): AccountSettingInput => ({
  section: 'controls',
  characterId: null,
  format: 7,
  data: { runs: true },
  changedAt: at(0),
  ...patch,
});
/** Fog of an 8 × 2 zone from two bytes of base64. */
const fog = (characterId: string, b: string, ms: number) =>
  setting({
    section: 'fog',
    format: 1,
    characterId,
    data: { zones: { 'zone.a': { c: 8, r: 2, b } } },
    changedAt: at(ms),
  });

export function accountSettingsCases(setup: () => AccountSettingsCase): void {
  describe('two devices', () => {
    it('stores sections of the account and of its characters, sorted', async () => {
      const { repo, newAccount, newCharacter } = setup();
      const account = await newAccount();
      expect(await repo.list(account)).toEqual([]);
      const hero = await newCharacter(account);
      const pins = setting({ section: 'pins', characterId: hero, data: { zones: {} } });
      const camera = setting({ section: 'camera', format: 1, data: { zoom: 0.5, ž: ['á', null] } });
      expect(await repo.save(account, [pins, setting(), camera])).toEqual([
        pins,
        setting(),
        camera,
      ]);
      expect(await repo.list(account)).toEqual([camera, setting(), pins]);
    });

    it('the newest change wins in either order, a later request does not', async () => {
      const { repo, newAccount } = setup();
      const old = setting({ data: { from: 'old' }, changedAt: at(1000) });
      const young = setting({ data: { from: 'young' }, changedAt: at(2000) });
      for (const order of [
        [old, young],
        [young, old],
      ]) {
        const account = await newAccount();
        for (const change of order) await repo.save(account, [change]);
        expect(await repo.list(account)).toEqual([young]);
      }
      const account = await newAccount();
      // The answer is what is stored, also for the change that lost.
      await repo.save(account, [young]);
      expect(await repo.save(account, [old])).toEqual([young]);
      expect(await repo.save(account, [old, setting({ section: 'view' })])).toHaveLength(2);
    });

    it('a lower format never replaces a higher one', async () => {
      const { repo, newAccount } = setup();
      const account = await newAccount();
      const newer = setting({ format: 8, data: { from: 'newer client' }, changedAt: at(0) });
      await repo.save(account, [newer]);
      expect(await repo.save(account, [setting({ changedAt: at(9999) })])).toEqual([newer]);
      expect(await repo.list(account)).toEqual([newer]);
    });

    it('fog from both devices is merged, also within one request', async () => {
      const { repo, newAccount, newCharacter } = setup();
      const account = await newAccount();
      const hero = await newCharacter(account);
      await repo.save(account, [fog(hero, 'AQA=', 5000)]);
      const [merged] = await repo.save(account, [fog(hero, 'AIA=', 1000)]);
      expect(merged).toEqual(fog(hero, 'AYA=', 5000));
      const twice = await repo.save(account, [fog(hero, 'AgA=', 1), fog(hero, 'BAA=', 2)]);
      expect(twice).toEqual([fog(hero, 'B4A=', 5000), fog(hero, 'B4A=', 5000)]);
      expect(await repo.list(account)).toEqual([fog(hero, 'B4A=', 5000)]);
    });

    it('parallel writes of two devices lose nothing', async () => {
      const { repo, newAccount, newCharacter } = setup();
      const account = await newAccount();
      const hero = await newCharacter(account);
      await Promise.all([
        repo.save(account, [fog(hero, 'AQA=', 1), setting({ data: { n: 1 }, changedAt: at(1) })]),
        repo.save(account, [fog(hero, 'AIA=', 2), setting({ data: { n: 2 }, changedAt: at(2) })]),
        repo.save(account, [fog(hero, 'AgA=', 3), setting({ data: { n: 3 }, changedAt: at(3) })]),
      ]);
      expect(await repo.list(account)).toEqual([
        setting({ data: { n: 3 }, changedAt: at(3) }),
        fog(hero, 'A4A=', 3),
      ]);
    });
  });

  describe('whose settings', () => {
    it('two accounts never see or touch each other', async () => {
      const { repo, newAccount, newCharacter } = setup();
      const [a, b] = [await newAccount(), await newAccount()];
      const hero = await newCharacter(a);
      await repo.save(a, [setting({ data: { of: 'a' } }), fog(hero, 'AQA=', 0)]);
      await repo.save(b, [setting({ data: { of: 'b' } })]);
      // A character of somebody else, an unknown one: skipped, the rest is stored.
      const stored = await repo.save(b, [
        fog(hero, 'AIA=', 9),
        fog(randomUUID(), 'AIA=', 9),
        setting({ section: 'chat', format: 1 }),
      ]);
      expect(stored).toEqual([setting({ section: 'chat', format: 1 })]);
      expect(await repo.list(a)).toEqual([setting({ data: { of: 'a' } }), fog(hero, 'AQA=', 0)]);
      expect((await repo.list(b)).map(({ section }) => section)).toEqual(['chat', 'controls']);
    });

    it('deleting a character deletes its sections, nothing brings them back', async () => {
      const { repo, newAccount, newCharacter, deleteCharacter } = setup();
      const account = await newAccount();
      const [gone, stays] = [await newCharacter(account), await newCharacter(account)];
      await repo.save(account, [setting(), fog(gone, 'AQA=', 0), fog(stays, 'AIA=', 0)]);
      await deleteCharacter(account, gone);
      expect(await repo.list(account)).toEqual([setting(), fog(stays, 'AIA=', 0)]);
      expect(await repo.save(account, [fog(gone, 'AQA=', 9)])).toEqual([]);
      expect(await repo.list(account)).toHaveLength(2);
    });

    it('nothing to store is fine', async () => {
      const { repo, newAccount } = setup();
      expect(await repo.save(await newAccount(), [])).toEqual([]);
    });
  });
}
