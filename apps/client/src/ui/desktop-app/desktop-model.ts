/** Texts and numbers of the desktop app offer (ADR 0054, docs/modules/desktop.md). Pure, no DOM. */
import type { ClientSystem, DesktopSystem } from '../../desktop/client-system';
import {
  isNewerVersion,
  packageUrl,
  type DesktopPackageId,
  type DesktopRelease,
} from '../../desktop/release';
import type { Translate } from '../../i18n/translator';

export type DesktopOffer =
  /** A browser: the button with the panel. */
  | { kind: 'download'; system: DesktopSystem; release: DesktopRelease }
  /** The app itself is older than what the server has. */
  | { kind: 'update'; version: string };

export function desktopOffer(
  release: DesktopRelease | null,
  client: ClientSystem,
): DesktopOffer | null {
  if (!release) return null;
  if (client.kind === 'browser') return { kind: 'download', system: client.system, release };
  if (client.kind === 'shell' && isNewerVersion(release.version, client.version)) {
    return { kind: 'update', version: release.version };
  }
  return null;
}

/**
 * What `/#download` says on the title screen when there is no panel to open: the address is handed out
 * and many open it on a phone. Null = the panel opens, or the app itself asks.
 */
export function desktopNoteKey(
  release: DesktopRelease | null,
  client: ClientSystem,
): string | null {
  if (client.kind === 'other') return 'ui.desktop.other_system';
  return client.kind === 'browser' && !release ? 'ui.desktop.unavailable' : null;
}

/** No browser says reliably which chip a Mac has, so the likelier one comes first. */
const SYSTEM_PACKAGES: Record<DesktopSystem, readonly DesktopPackageId[]> = {
  mac: ['mac-arm64', 'mac-x64'],
  win: ['win-x64'],
};

export interface PackageModel {
  id: DesktopPackageId;
  name: string;
  hint: string;
  size: string;
  url: string;
  label: string;
  file: string;
  /** How to open an app without a paid signature for the first time. */
  firstStart: string;
}

/** Every package, those of the detected system first. */
export function packageModels(
  release: DesktopRelease,
  detected: DesktopSystem,
  t: Translate,
): PackageModel[] {
  const order: DesktopSystem[] = detected === 'win' ? ['win', 'mac'] : ['mac', 'win'];
  return order.flatMap((system) =>
    SYSTEM_PACKAGES[system].map((id) => {
      const { file, size } = release.packages[id];
      const key = id.replace('-', '_');
      const name = t(`ui.desktop.package.${key}`);
      return {
        id,
        name,
        hint: t(`ui.desktop.package_hint.${key}`),
        size: t('ui.desktop.size', { size: Math.max(1, Math.round(size / 1_000_000)) }),
        url: packageUrl(file),
        label: t('ui.desktop.download_label', { name }),
        file,
        firstStart: t(`ui.desktop.first_start.${system}`),
      };
    }),
  );
}
