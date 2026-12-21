import type { Translate } from '../../i18n/translator';
import { createLogo } from '../backdrop';
import { button, el, showError, type Screen } from '../dom';
import { errorOf, type FormError } from '../forms';
import {
  CooldownTicker,
  cooldownAfter,
  resendFailure,
  resendLabel,
  validityMessage,
} from '../verify-model';

export interface VerifyScreenOptions {
  t: Translate;
  /** Address the link was sent to. */
  email: string;
  /** `meta.emailVerification.linkTtlS`. */
  linkTtlS: number;
  /** `meta.emailVerification.resendCooldownS`: countdown after each successful resend. */
  resendCooldownS: number;
  /** Countdown when the screen opens (right after registration the first mail was just sent). */
  initialCooldownS?: number;
  /** Shown when the screen opens (e.g. why the player landed here). */
  notice?: FormError | null;
  /** `POST /api/auth/resend-verification`; rejects with an `ApiError`. */
  resend: () => Promise<void>;
  /**
   * Re-reads the account (`GET /api/auth/me`). Resolves true when the e-mail is confirmed (the app
   * then leaves this screen), false when it is not yet.
   */
  check: () => Promise<boolean>;
  logout: () => void;
  /** Wall clock in ms (tests). */
  now?: () => number;
}

/**
 * "Potvrď e-mail" (M4.1): shown instead of the character list while the account has not
 * confirmed its address. Offers a new link (with a cooldown), a re-check and logging out.
 */
export function createVerifyScreen(options: VerifyScreenOptions): Screen {
  const { t } = options;
  const now = options.now ?? (() => Date.now());

  const notice = el('p', { className: 'panel__message', attrs: { role: 'status' } });
  const setNotice = (message: FormError | null, error = false) => {
    notice.className = error ? 'panel__message panel__message--error' : 'panel__message';
    showError(notice, t, message);
  };
  setNotice(options.notice ?? null, true);

  const validity = validityMessage(options.linkTtlS);
  const resendButton = button('', () => void resend(), 'button');
  const checkButton = button(t('ui.verify.check'), () => void check(), 'button button--primary');
  checkButton.setAttribute('data-autofocus', '');
  const logoutButton = button(t('ui.auth.logout'), options.logout, 'button button--ghost');

  let busy = false;
  let cooling = false;
  const refreshButtons = () => {
    resendButton.disabled = busy || cooling;
    checkButton.disabled = busy;
  };
  const ticker = new CooldownTicker({
    now,
    onChange: (remaining) => {
      cooling = remaining > 0;
      const label = resendLabel(remaining);
      resendButton.textContent = t(label.i18nKey, label.params);
      refreshButtons();
    },
  });

  async function run(action: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    refreshButtons();
    try {
      await action();
    } finally {
      busy = false;
      refreshButtons();
    }
  }

  const resend = () =>
    run(async () => {
      if (cooling) return;
      setNotice(null);
      try {
        await options.resend();
      } catch (error) {
        const failure = resendFailure(error, now());
        if (failure.cooldown) ticker.start(failure.cooldown);
        setNotice(failure.notice, true);
        return;
      }
      ticker.start(cooldownAfter(now(), options.resendCooldownS));
      setNotice({ i18nKey: 'ui.verify.resent' });
    });

  const check = () =>
    run(async () => {
      setNotice(null);
      try {
        if (!(await options.check())) setNotice({ i18nKey: 'ui.verify.not_yet' }, true);
      } catch (error) {
        setNotice(errorOf(error), true);
      }
    });

  ticker.start(cooldownAfter(now(), options.initialCooldownS ?? 0));

  const element = el(
    'section',
    { className: 'screen screen--center screen--shell' },
    el(
      'div',
      { className: 'panel panel--narrow panel--glass verify' },
      createLogo(t, 'small'),
      el('h1', { className: 'panel__title', text: t('ui.verify.title') }),
      el('p', {
        className: 'verify__sent',
        text: t('ui.verify.sent_to', { email: options.email }),
      }),
      el('p', { text: t('ui.verify.explanation') }),
      el('p', { className: 'panel__muted', text: t(validity.key, validity.params) }),
      el('p', { className: 'panel__muted', text: t('ui.verify.spam_hint') }),
      notice,
      el('div', { className: 'verify__actions' }, checkButton, resendButton, logoutButton),
    ),
  );
  return { element, destroy: () => ticker.stop() };
}
