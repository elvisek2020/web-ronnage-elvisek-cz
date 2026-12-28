/** G1 (ADR 0098): the in-memory GuestRepository against the shared cases. */
import {
  createMemoryAccountRepository,
  createMemoryCharacterRepository,
  createMemoryEmailVerificationRepository,
  createMemoryGuestRepository,
  createMemorySessionRepository,
} from '../src/persistence';
import { describeGuestRepository, GUEST_START } from './guests-repository-cases';

describeGuestRepository('memory GuestRepository', () => {
  let nowMs = GUEST_START.getTime();
  const clock = { now: () => nowMs };
  const accounts = createMemoryAccountRepository(clock);
  const characters = createMemoryCharacterRepository({ ...clock, accounts });
  const sessions = createMemorySessionRepository({ ...clock, accounts });
  const links = createMemoryEmailVerificationRepository(accounts, clock);
  const reported = new Set<string>();
  const repo = createMemoryGuestRepository({
    accounts,
    characters,
    sessions,
    emailVerifications: links,
    hasOpenReport: (accountId) => reported.has(accountId),
  });
  return Promise.resolve({
    repo,
    accounts,
    characters,
    sessions,
    links,
    async played(characterId, level, at) {
      const owner = accounts
        .guests()
        .map(({ id }) => characters.listByAccount(id))
        .map(async (list) => (await list).find(({ id }) => id === characterId));
      const record = (await Promise.all(owner)).find((found) => found !== undefined);
      if (!record) throw new Error('unknown character');
      nowMs = at.getTime();
      const { version: expectedVersion, zoneId, x, z, heading, hp, mp } = record;
      const place = { zoneId, x, z, heading, hp, mp, level };
      const saved = await characters.saveState({
        ...place,
        characterId,
        expectedVersion,
        leftWorld: true,
      });
      if (!saved.ok) throw new Error(saved.reason);
    },
    report(accountId, open) {
      if (open) reported.add(accountId);
      return Promise.resolve();
    },
    linksOf: (accountId) =>
      Promise.resolve(
        links
          .all()
          .filter((row) => row.accountId === accountId)
          .map(({ usedAt, claim }) => ({
            used: usedAt !== null,
            claims: claim ? [claim.email, claim.passwordHash] : [],
          })),
      ),
  });
});
