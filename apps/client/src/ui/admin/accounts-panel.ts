/**
 * The place of the tab „Uživatelé“ in „Správa hry“ (docs/modules/client-admin.md), for an admin only. The tab itself (`accounts-tab.ts`) comes with the
 * first look at it; what it has learned is gone once the panel closes, the role is lost or the room is another one.
 */
import type { GmCommandPayload, GmGuestsMessage } from '@ronnage/protocol';
import { el } from '../dom';
import type { AccountsTab, AccountsTabOptions } from './accounts-tab';
import { adminButton, muted } from './admin-dom';

/** S→C messages that only this tab hears. */
export const ACCOUNTS_MESSAGES = ['gm_accounts', 'gm_account', 'gm_account_items'] as const;

export interface AccountsPanelOptions extends AccountsTabOptions {
  guests: () => GmGuestsMessage | null;
}

export interface AccountsPanel {
  readonly element: HTMLElement;
  /** The tab is on screen, or another one is. */
  show(on: boolean): void;
  hear: AccountsTab['hear'];
  answered: AccountsTab['answered'];
  renderGuests(): void;
  /** Somebody was changed: asks again, once the tab is on screen. */
  changed(): void;
  /** Forgets everything; on screen it starts anew, unless there is nobody to ask. */
  restart(canAsk: boolean): void;
  dispose(): void;
}

export function createAccountsPanel(options: AccountsPanelOptions): AccountsPanel {
  const { t } = options;
  const element = el('div', { className: 'admin__tab-panel' });
  let tab: AccountsTab | null = null;
  let isShown = false;
  let isOld = false;
  /** Counts up with everything that makes an import on its way worthless. */
  let life = 0;

  const forget = () => {
    life += 1;
    tab?.dispose();
    tab = null;
    isOld = false;
    element.replaceChildren();
  };
  const start = async (): Promise<void> => {
    const own = (life += 1);
    element.replaceChildren(muted(t('ui.loading')));
    const module = await import('./accounts-tab').catch(() => null);
    if (own !== life) return;
    if (!module) {
      element.replaceChildren(
        muted(t('ui.admin.accounts.failed')),
        el(
          'div',
          { className: 'admin__row-actions' },
          adminButton(t('ui.admin.accounts.retry'), () => void start()),
        ),
      );
      return;
    }
    tab = module.createAccountsTab(options);
    tab.renderGuests(options.guests());
    element.replaceChildren(tab.element);
  };

  return {
    element,
    show(on) {
      const isNew = on && !isShown;
      isShown = on;
      if (!isNew) return;
      if (!tab) void start();
      else if (isOld) {
        isOld = false;
        tab.refresh();
      }
    },
    hear: (type, payload, asked) => tab?.hear(type, payload, asked),
    answered: (command: GmCommandPayload, ok, text) => tab?.answered(command, ok, text),
    renderGuests: () => tab?.renderGuests(options.guests()),
    changed() {
      if (isShown) tab?.refresh();
      else isOld = true;
    },
    restart(canAsk) {
      forget();
      if (isShown && canAsk) void start();
    },
    dispose() {
      isShown = false;
      forget();
    },
  };
}
