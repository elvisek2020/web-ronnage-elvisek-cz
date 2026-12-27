/**
 * The confirmation of an e-mail (M4.1, ADR 0011): „Potvrď e-mail“ instead of the characters of a player who did not confirm his, and the
 * page behind the link. Out of `app.ts` since G1; a guest has his own screen for it (`guest-flow.ts`).
 */
import { isEmailVerificationTokenFormat } from '@ronnage/protocol';
import { isApiError } from '../api';
import { errorOf, type FormError } from '../ui/forms';
import { createMessageScreen } from '../ui/screens/message-screen';
import { createVerifyScreen } from '../ui/screens/verify-screen';
import { TURNED, type GuestFlow, type GuestHost } from './guest-flow';

/** Same i18n key as `HTTP_ERRORS.verification_token_invalid`, for a token of the wrong shape. */
const INVALID_LINK: FormError = { i18nKey: 'error.verification_token_invalid' };

export interface VerifyHost extends GuestHost {
  /** The login, or „Jak chceš hrát?“ for a guest, with the reason why the session ended. */
  readonly showSignIn: () => void;
  readonly signedIn: () => boolean;
  /** Where a signed-in player goes: this flow, or the lobby. */
  readonly showAccount: () => void;
  readonly askLogout: () => void;
  /** Says why something failed and does it again later while the screen stays. */
  readonly retryLater: (nav: number, message: FormError, run: () => void) => void;
  /** The server answered: the next failure starts with a short wait again. */
  readonly answered: () => void;
}

export class VerifyFlow {
  constructor(
    private readonly shell: VerifyHost,
    private readonly guests: GuestFlow,
  ) {}

  /** The server requires a confirmed e-mail and this player has not confirmed his. */
  needed(): boolean {
    const { account } = this.shell.session;
    return (
      this.shell.meta()?.emailVerification.required === true &&
      account?.emailVerified === false &&
      // G1: it is false for a guest and means nothing.
      account.guest !== true
    );
  }

  /** "Potvrď e-mail" (M4.1) instead of the character list. */
  show(notice: FormError | null = null, initialCooldownS = 0): void {
    const { shell } = this;
    const { session, api } = shell;
    const nav = shell.navigate('verify');
    const meta = shell.meta();
    const { account } = session;
    if (!meta) {
      shell.boot();
      return;
    }
    if (!shell.signedIn() || !account) {
      shell.showSignIn();
      return;
    }
    shell.hud.show(
      createVerifyScreen({
        t: shell.t,
        email: account.email,
        linkTtlS: meta.emailVerification.linkTtlS,
        resendCooldownS: meta.emailVerification.resendCooldownS,
        initialCooldownS,
        notice,
        resend: () => session.withAccessToken((token) => api.resendVerification(token)),
        check: async () => {
          const me = await session.withAccessToken((token) => api.me(token));
          if (!shell.current(nav)) return false;
          session.updateAccount(me.account);
          if (!me.account.emailVerified) return false;
          shell.showLobby();
          return true;
        },
        logout: () => shell.askLogout(),
      }),
    );
  }

  /**
   * The page was opened from the verification e-mail: POST the token (never a GET) and show the
   * outcome. Works logged in or not; the action continues to the game or to the login.
   */
  async follow(token: string | null): Promise<void> {
    const { shell } = this;
    const { session, api } = shell;
    const nav = shell.navigate('verify_link');
    if (token === null || !isEmailVerificationTokenFormat(token)) {
      this.showOutcome(
        token === null ? { i18nKey: 'ui.verify.missing_token' } : INVALID_LINK,
        true,
      );
      return;
    }
    shell.hud.show(
      createMessageScreen({ t: shell.t, message: { i18nKey: 'ui.verify.verifying' } }),
    );

    let status;
    try {
      ({ status } = await api.verifyEmail(token));
    } catch (error) {
      if (!shell.current(nav)) return;
      if (isTransient(error)) {
        shell.retryLater(nav, errorOf(error), () => void this.follow(token));
      } else {
        shell.answered();
        this.showOutcome(errorOf(error), true);
      }
      return;
    }
    if (!shell.current(nav)) return;
    shell.answered();
    if (session.isAuthenticated) {
      const { playing } = this.guests;
      // Logged in (possibly as another account): refresh the cached state for the gate.
      try {
        const me = await session.withAccessToken((accessToken) => api.me(accessToken));
        session.updateAccount(me.account);
      } catch {
        // The character list or the verify screen re-checks with the server anyway.
      }
      if (!shell.current(nav)) return;
      if (playing && session.isAuthenticated && !this.guests.playing) {
        this.showOutcome({ i18nKey: TURNED.key }, false);
        return;
      }
    }
    this.showOutcome(
      { i18nKey: status === 'verified' ? 'ui.verify.success' : 'ui.verify.already' },
      false,
    );
  }

  /** Result of the verify link with "Pokračovat" (logged in) or "Přihlásit se". */
  private showOutcome(message: FormError, error: boolean): void {
    const { shell } = this;
    // G1: a guest who opens his link on another device cannot sign in there, and only the browser he plays in can ask for a new one.
    const isElsewhere = error && !shell.signedIn() && shell.meta()?.guests !== undefined;
    shell.hud.show(
      createMessageScreen({
        t: shell.t,
        message,
        error,
        ...(isElsewhere ? { noteKey: 'ui.guest.dead_link' } : {}),
        action: shell.signedIn()
          ? { labelKey: 'ui.verify.continue', run: () => shell.showAccount() }
          : { labelKey: 'ui.verify.login', run: () => shell.showAuth() },
      }),
    );
  }
}

/** The server was unreachable, failed or throttled: worth retrying (not a dead link). */
function isTransient(error: unknown): boolean {
  if (!isApiError(error)) return true;
  return error.status === 0 || error.status === 429 || error.status >= 500;
}
