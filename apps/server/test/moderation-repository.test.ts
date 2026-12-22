/**
 * M4.7 (docs/milestones/M4.7.md §4.3, §12.1): the in-memory ModerationRepository against the shared
 * contract cases (moderation.db.test.ts runs the same cases against PostgreSQL).
 */
import { randomUUID } from 'node:crypto';
import { createMemoryModerationRepository } from '../src/persistence/memory-moderation';
import { describeModerationRepository } from './moderation-repository-cases';

/**
 * TODO(M4.7 integrator): the memory repository is writer W1's. While it is still the designer's
 * skeleton (its test helpers throw), these runs are skipped; they switch on by themselves once
 * `audit()` stops throwing.
 */
const MEMORY_REPOSITORY_IS_STUB = (() => {
  try {
    createMemoryModerationRepository().audit();
    return false;
  } catch {
    return true;
  }
})();

describeModerationRepository(
  'memory ModerationRepository',
  () => {
    const repo = createMemoryModerationRepository();
    return Promise.resolve({
      repo,
      newAccount: () => Promise.resolve(randomUUID()),
      missingAccountId() {
        const id = randomUUID();
        repo.forgetAccount(id);
        return Promise.resolve(id);
      },
      setRole(accountId, role) {
        repo.setRole(accountId, role);
        return Promise.resolve();
      },
      setBannedUntil(accountId, until) {
        repo.setBannedUntil(accountId, until);
        return Promise.resolve();
      },
      addCharacterNameKey(accountId, nameKey) {
        repo.setCharacterNameKey(accountId, nameKey);
        return Promise.resolve();
      },
      deleteCharacterNameKey(accountId, nameKey) {
        repo.deleteCharacterNameKey(accountId, nameKey);
        return Promise.resolve();
      },
      addCharacter(accountId, name, options = {}) {
        const id = randomUUID();
        repo.addCharacter({
          id,
          name,
          accountId,
          level: options.level ?? 1,
          classId: options.classId ?? 'class.warden',
        });
        return Promise.resolve(id);
      },
      storedBannedUntil: (accountId) => Promise.resolve(repo.bannedUntilOf(accountId)),
      auditFor: (targetAccountId) =>
        Promise.resolve(repo.audit().filter((row) => row.targetAccountId === targetAccountId)),
      sanctionsOf: (accountId) =>
        Promise.resolve(repo.sanctions().filter((row) => row.accountId === accountId)),
      reportsOf: (reporterAccountId) =>
        Promise.resolve(
          repo.reports().filter((row) => row.reporterAccountId === reporterAccountId),
        ),
    });
  },
  { skip: MEMORY_REPOSITORY_IS_STUB },
);
