/**
 * i18n keys of the desktop app offer (ADR 0054, docs/modules/desktop.md): block `ui.desktop` of
 * content/i18n/cs.desktop.yaml. Required by content-build; the client test `desktop-model.test.ts`
 * checks that the interface uses exactly these.
 */
export const DESKTOP_I18N_KEYS = [
  'ui.desktop.button',
  'ui.desktop.title',
  'ui.desktop.package.mac_arm64',
  'ui.desktop.package.mac_x64',
  'ui.desktop.package.win_x64',
  'ui.desktop.package_hint.mac_arm64',
  'ui.desktop.package_hint.mac_x64',
  'ui.desktop.package_hint.win_x64',
  'ui.desktop.size',
  'ui.desktop.download',
  'ui.desktop.download_label',
  'ui.desktop.version',
  'ui.desktop.first_start.mac',
  'ui.desktop.first_start.win',
  'ui.desktop.close',
  'ui.desktop.about',
  'ui.desktop.about_version',
  'ui.desktop.update',
  'ui.desktop.update_hint',
  'ui.desktop.other_system',
  'ui.desktop.unavailable',
] as const;
