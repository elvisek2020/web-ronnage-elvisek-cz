import type { Translate } from '../i18n';
import type { ConnectionStatus } from '../net';

export interface Hud {
  setStatus(status: ConnectionStatus): void;
  /** Shows a persistent error notice (i18n key), e.g. when WebGL is unavailable. */
  showError(i18nKey: string): void;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  parent: HTMLElement,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  parent.append(el);
  return el;
}

const STATUS_KEYS: Record<ConnectionStatus['kind'], string> = {
  connecting: 'ui.connecting',
  connected: 'ui.connected',
  disconnected: 'ui.disconnected',
};

/** HTML overlay above the canvas: connection status, error notices and the build version. */
export function createHud(root: HTMLElement, t: Translate, version: string): Hud {
  root.classList.add('hud');

  const status = element('div', 'hud__panel hud__status', root);
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  element('span', 'hud__dot', status).setAttribute('aria-hidden', 'true');
  const statusText = element('span', 'hud__status-text', status);

  const notice = element('div', 'hud__panel hud__notice', root);
  notice.setAttribute('role', 'alert');
  notice.hidden = true;

  const versionLabel = element('footer', 'hud__version', root);
  versionLabel.textContent = t('ui.version', { version });

  // Keys of errors that outlive connection changes (render failure) vs. those that clear on rejoin.
  let persistentError: string | null = null;
  const showNotice = (key: string | null) => {
    const shown = persistentError ?? key;
    notice.hidden = shown === null;
    notice.textContent = shown === null ? '' : t(shown);
  };

  return {
    setStatus(next) {
      status.dataset.state = next.kind;
      statusText.textContent = t(STATUS_KEYS[next.kind]);
      showNotice(next.kind === 'disconnected' ? next.errorKey : null);
      if (next.kind === 'connected' && next.serverVersion) {
        versionLabel.dataset.serverVersion = next.serverVersion;
      }
    },
    showError(key) {
      persistentError = key;
      showNotice(null);
    },
  };
}
