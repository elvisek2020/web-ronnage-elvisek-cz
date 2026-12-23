/** Common packaging rules of electron-builder; `mac.js`, `win.js` and `mac-dev.js` use them. */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Texts of the Electron template for devices the app never asks for, and its http exception. */
const UNUSED_PLIST_KEYS = [
  'NSAudioCaptureUsageDescription',
  'NSBluetoothAlwaysUsageDescription',
  'NSBluetoothPeripheralUsageDescription',
  'NSCameraUsageDescription',
  'NSMicrophoneUsageDescription',
  'NSAppTransportSecurity',
];

/** Before the fuses and the signature. @param {import('electron-builder').AfterPackContext} context */
function cleanInfoPlist({ appOutDir, packager, electronPlatformName }) {
  if (electronPlatformName !== 'darwin') return;
  const app = join(appOutDir, `${packager.appInfo.productFilename}.app`);
  const plist = join(app, 'Contents', 'Info.plist');
  if (!existsSync(plist)) throw new Error(`missing ${plist}`);
  const keys = Object.keys(
    JSON.parse(
      execFileSync('plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' }),
    ),
  );
  for (const key of UNUSED_PLIST_KEYS.filter((name) => keys.includes(name))) {
    execFileSync('plutil', ['-remove', key, plist]);
  }
}

/**
 * @param {{ development?: boolean, encryptCookies: boolean }} options
 * @returns {import('electron-builder').Configuration}
 */
export function baseConfig({ development = false, encryptCookies }) {
  return {
    appId: development ? 'cz.elvisek.ronnage.dev' : 'cz.elvisek.ronnage',
    productName: development ? 'RonnAge Dev' : 'RonnAge',
    copyright: 'RonnAge, elvisek.cz',
    directories: { buildResources: 'build', output: 'dist' },
    files: ['src/**/*', 'package.json'],
    asar: true,
    // The only difference in the code. `package.json` says "development" (for `npm start`), so a
    // package is a release only because of this line.
    extraMetadata: { ronnage: { channel: development ? 'development' : 'release' } },
    electronLanguages: ['cs', 'en', 'en-US'],
    npmRebuild: false,
    publish: null,
    afterPack: cleanInfoPlist,
    electronFuses: {
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: development,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      grantFileProtocolExtraPrivileges: false,
      enableCookieEncryption: encryptCookies,
    },
  };
}

/** @param {boolean} development @returns {import('electron-builder').MacConfiguration} */
export function macConfig(development) {
  return {
    category: 'public.app-category.role-playing-games',
    icon: 'build/icon.icns',
    // No Developer ID yet: an ad-hoc signature, without which the app does not start on arm64.
    // The hardened runtime would then refuse Electron's own frameworks.
    identity: '-',
    hardenedRuntime: false,
    gatekeeperAssess: false,
    notarize: false,
    target: development
      ? [{ target: 'dir', arch: ['arm64'] }]
      : [
          { target: 'dmg', arch: ['arm64', 'x64'] },
          { target: 'zip', arch: ['arm64', 'x64'] },
        ],
    extendInfo: { CFBundleDevelopmentRegion: 'cs' },
  };
}
