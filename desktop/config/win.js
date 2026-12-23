import { baseConfig } from './base.js';

export default {
  // Windows ties the key to the user's account (DPAPI), not to a signature of the app.
  ...baseConfig({ encryptCookies: true }),
  win: {
    icon: 'build/icon.ico',
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'zip', arch: ['x64'] },
    ],
  },
  nsis: {
    // Into the user's folder, without administrator rights.
    oneClick: true,
    perMachine: false,
    packElevateHelper: false,
    differentialPackage: false,
    installerLanguages: ['cs_CZ'],
    language: '1029',
    uninstallDisplayName: 'RonnAge',
    deleteAppDataOnUninstall: false,
    artifactName: 'RonnAge-${version}-win-${arch}-setup.${ext}',
  },
  artifactName: 'RonnAge-${version}-win-${arch}.${ext}',
};
