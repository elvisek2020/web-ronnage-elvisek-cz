import versionFile from '../../../version.json' with { type: 'json' };

/** App version (CalVer RRRRMMDD.HHMM) from the repo root version.json, bundled at build time. */
export const APP_VERSION: string = versionFile.version;
