import { baseConfig, macConfig } from './base.js';

export default {
  // The key of encrypted cookies lives in the macOS keychain and belongs to one signature. An
  // ad-hoc signature changes with every build, so macOS would ask for the login password after
  // every update and a refusal would lose the login. Turn it on together with a Developer ID.
  ...baseConfig({ encryptCookies: false }),
  mac: macConfig(false),
  dmg: { writeUpdateInfo: false, title: 'RonnAge ${version}' },
  artifactName: 'RonnAge-${version}-mac-${arch}.${ext}',
};
