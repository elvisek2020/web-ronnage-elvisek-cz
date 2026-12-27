/**
 * Password reset (P1, ADR 0018): the question for a link, the form behind the link, and a link that does not work. Out of `app.ts` since
 * G1; the screens are in `ui/screens/{forgot,reset}-password-screen.ts`.
 */
import type { FormError } from '../ui/forms';
import { resetLinkProblem } from '../ui/reset-model';
import { createForgotPasswordScreen } from '../ui/screens/forgot-password-screen';
import { createMessageScreen } from '../ui/screens/message-screen';
import { createResetPasswordScreen } from '../ui/screens/reset-password-screen';
import type { ShellHost } from './shell-host';

export class ResetFlow {
  constructor(private readonly shell: ShellHost) {}

  /** "Zapomenuté heslo": asks for a reset link (always 204, no hint whether the account exists). */
  showForgot(email = ''): void {
    const { t, hud, api } = this.shell;
    this.shell.navigate('forgot_password');
    const meta = this.shell.meta();
    if (!meta) {
      this.shell.boot();
      return;
    }
    hud.show(
      createForgotPasswordScreen({
        t,
        initialEmail: email,
        linkTtlS: meta.passwordReset.linkTtlS,
        resendCooldownS: meta.passwordReset.resendCooldownS,
        request: (address) => api.requestPasswordReset(address),
        back: () => this.shell.showAuth(),
      }),
    );
  }

  /**
   * The page was opened from the reset e-mail. A missing or malformed token is answered without a request; otherwise the new-password form
   * POSTs the token with the password (never on mere opening, so link scanners change nothing).
   */
  showReset(token: string | null): void {
    const { t, hud, api, session } = this.shell;
    const nav = this.shell.navigate('reset_password');
    const problem = resetLinkProblem(token);
    if (problem || token === null) {
      this.showDeadLink(problem ?? { i18nKey: 'ui.reset.missing_token' });
      return;
    }
    hud.show(
      createResetPasswordScreen({
        t,
        confirm: async (password) => {
          await api.confirmPasswordReset(token, password);
          if (!this.shell.current(nav)) return;
          // The server revoked every refresh session of the account; if this tab was logged in (as that account or another one), start
          // from a clean login. G1: a guest is never that account, and signing him out would end his character.
          if (session.isAuthenticated && session.account?.guest !== true) {
            await this.shell.signOut();
            if (!this.shell.current(nav)) return;
          }
          hud.show(
            createMessageScreen({
              t,
              message: { i18nKey: 'ui.reset.success' },
              action: { labelKey: 'ui.reset.login', run: () => this.shell.showAuth() },
            }),
          );
        },
        deadLink: (message) => {
          if (this.shell.current(nav)) this.showDeadLink(message);
        },
        back: () => this.shell.showAuth(),
      }),
    );
  }

  /** The reset link cannot be used: why, and "Poslat nový odkaz" (→ the forgot screen). */
  private showDeadLink(message: FormError): void {
    this.shell.hud.show(
      createMessageScreen({
        t: this.shell.t,
        message,
        error: true,
        action: { labelKey: 'ui.reset.request_new', run: () => this.showForgot() },
      }),
    );
  }
}
