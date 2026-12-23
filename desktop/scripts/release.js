/**
 * What a release of the shell is made of (docs/modules/desktop.md, .github/workflows/desktop.yml):
 *
 *   node scripts/release.js version [desktop-v<version>]   prints the version; a tag must match it
 *   node scripts/release.js manifest <folder> [YYYY-MM-DD]  checks the packages in the folder and writes
 *                                                           latest.json and SHA256SUMS next to them
 *   node scripts/release.js unpublished <image>:<version>   fails when the image exists, and also when
 *                                                           the registry gives no clear answer
 *
 * The game reads latest.json (apps/client/src/desktop/release.ts); `test/latest.example.json` is the
 * shape both sides are tested with.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Platform -> end of the file name (`artifactName` in config/mac.js and config/win.js). */
export const PACKAGES = Object.freeze({
  'mac-arm64': 'mac-arm64.dmg',
  'mac-x64': 'mac-x64.dmg',
  'win-x64': 'win-x64-setup.exe',
});
export const TAG_PREFIX = 'desktop-v';

/** @param {string} version @param {string} [tag] */
export function releaseVersion(version, tag = '') {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`version "${version}" is not x.y.z`);
  if (tag !== '' && tag !== `${TAG_PREFIX}${version}`) {
    throw new Error(`tag ${tag} does not match version ${version} in desktop/package.json`);
  }
  return version;
}

/** Catches an empty, cut or foreign file: `MZ` starts a Windows program, `koly` the end of a dmg. */
async function checkSignature(/** @type {string} */ path) {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const [mark, at] = path.endsWith('.exe') ? ['MZ', 0] : ['koly', size - 512];
    const found = Buffer.alloc(mark.length);
    if (at >= 0) await file.read(found, 0, mark.length, at);
    if (found.toString('latin1') !== mark) throw new Error(`${path} is not a complete package`);
    return size;
  } finally {
    await file.close();
  }
}

/** @param {string} path */
async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * @param {string} folder with exactly the packages of `version` (older results are allowed)
 * @param {string} version @param {string} date YYYY-MM-DD
 */
export async function createManifest(folder, version, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`"${date}" is not YYYY-MM-DD`);
  const names = Object.entries(PACKAGES).map(([id, end]) => ({
    id,
    file: `RonnAge-${version}-${end}`,
  }));
  const allowed = new Set([...names.map(({ file }) => file), 'latest.json', 'SHA256SUMS']);
  const extra = readdirSync(folder).filter((name) => !allowed.has(name));
  if (extra.length > 0) throw new Error(`unexpected files in ${folder}: ${extra.join(', ')}`);

  /** @type {Record<string, { file: string, size: number, sha256: string }>} */
  const packages = {};
  for (const { id, file } of names) {
    const path = join(folder, file);
    packages[id] = { file, size: await checkSignature(path), sha256: await sha256(path) };
  }
  const manifest = { version, date, packages };
  const sums = Object.values(packages).map((entry) => `${entry.sha256}  ${entry.file}\n`);
  writeFileSync(join(folder, 'latest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(folder, 'SHA256SUMS'), sums.join(''));
  return manifest;
}

/**
 * Reads the answer of `docker buildx imagetools inspect <image>`. A version is published once, because
 * players keep its files for a year, so "cannot tell" is an error too, never "new".
 *
 * GHCR answers 403 for a package that does not exist yet (without a login 401 for a private one). The
 * same answer for a package this repository may not use is harmless: the push is refused as well.
 * @param {string} image name:tag @param {{ status: number | null, output: string }} answer
 */
export function checkUnpublished(image, { status, output }) {
  if (status === 0) {
    throw new Error(`${image} already exists, raise the version in desktop/package.json`);
  }
  const missing =
    output.includes(`${image}: not found`) ||
    /\b(?:manifest|name)[ _]unknown\b/i.test(output) ||
    /\bhttps:\/\/ghcr\.io\/\S+: 403 Forbidden/.test(output);
  if (!missing) throw new Error(`the registry did not say whether ${image} exists: ${output}`);
}

async function main(/** @type {string[]} */ [command, argument, date]) {
  const shell = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  if (command === 'version') {
    process.stdout.write(`${releaseVersion(shell.version, argument)}\n`);
  } else if (command === 'manifest' && argument) {
    const today = new Date().toISOString().slice(0, 10);
    const manifest = await createManifest(argument, releaseVersion(shell.version), date ?? today);
    process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
  } else if (command === 'unpublished' && argument) {
    const inspect = ['buildx', 'imagetools', 'inspect', argument];
    const result = spawnSync('docker', inspect, { encoding: 'utf8', timeout: 60_000 });
    const output = result.error?.message ?? `${result.stdout}${result.stderr}`.trim();
    checkUnpublished(argument, { status: result.status, output });
    process.stdout.write(`${argument} is new (${output})\n`);
  } else {
    throw new Error(
      'usage: release.js version [tag] | unpublished <image> | manifest <folder> [YYYY-MM-DD]',
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`release: ${error.message}\n`);
    process.exitCode = 1;
  });
}
