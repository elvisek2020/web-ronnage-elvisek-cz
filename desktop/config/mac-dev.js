import { baseConfig, macConfig } from './base.js';

/** For tests of the packaged app against a server on this computer (`smoke/`). Never hand it out. */
export default {
  ...baseConfig({ development: true, encryptCookies: false }),
  directories: { buildResources: 'build', output: 'dist-dev' },
  mac: macConfig(true),
};
