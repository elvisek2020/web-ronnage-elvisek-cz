/**
 * Says inside the process that the password of an account has just changed, so that the zone ends its open connections at once
 * (ADR 0018, addendum). It carries no more than that: what a new join or request may do is decided by
 * `account.credentials_epoch` in the database.
 */
export class PasswordChanges {
  private listener: ((accountId: string) => void) | null = null;
  private told = 0;

  /** How many there have been: whoever read an account compares it before and after (`withCurrentCredentials`). */
  get count(): number {
    return this.told;
  }

  /** The room of the process; a later one takes the place of the one before. */
  listen(listener: (accountId: string) => void): void {
    this.listener = listener;
  }

  tell(accountId: string): void {
    this.told += 1;
    this.listener?.(accountId);
  }
}
