/**
 * An access token is good for its 15 minutes only as long as the password it was issued under is (ADR 0018, addendum):
 * whoever verifies one asks the account as well. The room (`onAuth`) and the HTTP API both verify through this.
 */
import type { PasswordChanges } from './password-changes';
import type { AccessTokenService, AccountRepository } from './types';

/**
 * `tokens` whose `verify` also refuses (null, like an expired token) a token of an account that is gone or whose
 * `credentialsEpoch` has moved on, and says whether the account is banned (`AccessClaims.bannedUntil`) and whether it is one of a guest
 * (`AccessClaims.guest`, G1). One read of the account per call; a failure of it rejects. Tokens of bots (no password, 60 s) are not looked up.
 *
 * With `changes` (the room) an answer that was on its way while a password changed is not believed and the account is read again:
 * the room would take the connection for a later one than the reset and let it play on.
 */
export function withCurrentCredentials(
  tokens: AccessTokenService,
  accounts: Pick<AccountRepository, 'findById'>,
  changes?: Pick<PasswordChanges, 'count'>,
): AccessTokenService {
  return {
    issue: (accountId, credentialsEpoch) => tokens.issue(accountId, credentialsEpoch),
    issueBot: (accountId, ttlS) => tokens.issueBot(accountId, ttlS),
    async verify(token) {
      const claims = await tokens.verify(token);
      if (!claims || claims.bot) return claims;
      let account;
      let before;
      do {
        before = changes?.count;
        account = await accounts.findById(claims.accountId);
      } while (changes?.count !== before);
      // A token without the claim is from a server before this rule: nobody knows whether a reset came after it.
      if (!account || account.credentialsEpoch !== (claims.credentialsEpoch ?? 0)) return null;
      const { bannedUntil, kind } = account;
      return { ...claims, bannedUntil, ...(kind === 'guest' ? { guest: true } : {}) };
    },
  };
}
