/** Logged-in E2E account (own module so `api.ts` and `verify.ts` do not import each other). */
export interface E2eSession {
  accountId: string;
  /** Account e-mail as the server reports it. */
  email: string;
  /** M4.1: `account.emailVerified` of the login (updated by `ensureVerified`). */
  emailVerified: boolean;
  accessToken: string;
  /** Current value of the refresh cookie (never logged). */
  refreshCookie: string;
}
