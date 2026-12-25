/**
 * The window „Stáhnout aplikaci“ (ADR 0054, docs/modules/desktop.md): one row with a button per
 * package, the detected system first, and nothing else (the owner's decision). How to open an app
 * without a paid signature appears only after a click on its button. Opened from the title screen and
 * from „O hře“, never inside the app.
 */
import type { DesktopSystem } from '../../desktop/client-system';
import type { DesktopRelease } from '../../desktop/release';
import type { Translate } from '../../i18n/translator';
import { button, el } from '../dom';
import type { OverlayHandle, OverlayHost } from '../overlay';
import { fixedShellPanel } from '../shell-panel';
import { packageModels, type PackageModel } from './desktop-model';
import './desktop.css';

export interface DesktopPanelOptions {
  t: Translate;
  overlays: OverlayHost;
  release: DesktopRelease;
  system: DesktopSystem;
}

function packageRow(
  item: PackageModel,
  first: boolean,
  t: Translate,
  onDownload: () => void,
): HTMLElement {
  const link = el('a', {
    className: first ? 'button button--primary' : 'button',
    text: t('ui.desktop.download'),
    attrs: {
      href: item.url,
      download: item.file,
      'aria-label': `${item.label}, ${item.size}`,
      tabindex: '0', // else Tab in Safari skips a link
    },
  });
  link.addEventListener('click', onDownload);
  return el(
    'li',
    { className: 'desktop-app__package' },
    el(
      'span',
      { className: 'desktop-app__name' },
      el('strong', { text: item.name }),
      el('span', { className: 'desktop-app__hint', text: `${item.hint} · ${item.size}` }),
    ),
    link,
  );
}

export function openDesktopPanel(options: DesktopPanelOptions): OverlayHandle {
  const { t, release } = options;
  const title = t('ui.desktop.title');
  let handle: OverlayHandle | null = null;
  const firstStart = el('p', {
    className: 'desktop-app__first-start',
    attrs: { role: 'status' },
  });
  const close = button(t('ui.desktop.close'), () => handle?.close());
  close.tabIndex = 0; // like the links: Tab in Safari reaches only what says so
  const packages = el(
    'ul',
    { className: 'desktop-app__packages' },
    ...packageModels(release, options.system, t).map((item, index) =>
      packageRow(item, index === 0, t, () => {
        firstStart.textContent = item.firstStart;
      }),
    ),
  );
  const element = fixedShellPanel(
    'desktop-app',
    packages,
    el('h2', {
      className: 'shell-panel__title desktop-app__title',
      text: title,
      attrs: { tabindex: '-1', 'data-autofocus': '' },
    }),
    packages,
    firstStart,
    el(
      'div',
      { className: 'shell-panel__actions desktop-app__actions' },
      el('span', {
        className: 'shell-panel__muted',
        text: t('ui.desktop.version', { version: release.version }),
      }),
      close,
    ),
  );
  handle = options.overlays.open({ content: element, label: title });
  return handle;
}
