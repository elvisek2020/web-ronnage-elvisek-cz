/** The files a release consists of, the workflow that builds them and the image that serves them. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import mac from '../config/mac.js';
import win from '../config/win.js';
import { PACKAGES, checkUnpublished, createManifest, releaseVersion } from '../scripts/release.js';
import { GAME_ORIGIN, externalUrl } from '../src/rules.js';

const read = (/** @type {string} */ path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const inRepository = existsSync(new URL('../../apps/client/', import.meta.url));

describe('version', () => {
  it('accepts x.y.z and only its own tag', () => {
    assert.equal(releaseVersion('1.2.3'), '1.2.3');
    assert.equal(releaseVersion('1.2.3', ''), '1.2.3');
    assert.equal(releaseVersion('1.2.3', 'desktop-v1.2.3'), '1.2.3');
    for (const tag of ['desktop-v1.2.4', 'v1.2.3', '1.2.3']) {
      assert.throws(() => releaseVersion('1.2.3', tag), /does not match/);
    }
    for (const version of ['1.2', '1.2.3-beta', '01.x.3', '']) {
      assert.throws(() => releaseVersion(version), /not x\.y\.z/);
    }
  });
});

describe('a version is published once', () => {
  const image = 'ghcr.io/x/y-downloads:1.2.3';
  const check = (/** @type {number | null} */ status, /** @type {string} */ output) => () =>
    checkUnpublished(image, { status, output });
  const token = 'https://ghcr.io/token?scope=repository%3Ax%2Fy-downloads%3Apull&service=ghcr.io';
  const refused = 'ERROR: failed to authorize: unexpected status from GET request to';

  it('continues only when the registry says there is no such image', () => {
    check(1, `ERROR: ${image}: not found`)();
    check(1, 'ERROR: manifest unknown')();
    check(1, 'NAME_UNKNOWN: repository name not known to registry')();
    // GHCR before the very first push: at the token or at the image itself.
    check(1, `${refused} ${token}: 403 Forbidden`)();
    check(1, `ERROR: from HEAD request to https://ghcr.io/v2/x/manifests/1: 403 Forbidden`)();
  });

  it('stops for an existing image and for every unclear answer', () => {
    assert.throws(check(0, `Name: ${image}`), /already exists/);
    for (const output of [
      `${refused} ${token}: 401 Unauthorized`,
      `${refused} ${token}: 503 Service Unavailable`,
      'ERROR: failed to do request: dial tcp: lookup ghcr.io: no such host',
      'ERROR: ghcr.io/x/other:1.2.3: not found',
      'docker: command not found',
      '',
    ]) {
      assert.throws(check(1, output), /did not say/, output);
    }
    assert.throws(check(null, 'spawnSync docker ETIMEDOUT'), /did not say/);
  });
});

describe('manifest', () => {
  let folder = '';
  const dmg = Buffer.concat([Buffer.alloc(100, 1), Buffer.from('koly'), Buffer.alloc(508)]);
  const exe = Buffer.from('MZ and the rest');
  const put = (/** @type {string} */ name, /** @type {Buffer} */ bytes) =>
    writeFileSync(join(folder, name), bytes);

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ronnage-release-'));
    put('RonnAge-1.2.3-mac-arm64.dmg', dmg);
    put('RonnAge-1.2.3-mac-x64.dmg', Buffer.concat([Buffer.alloc(7), dmg]));
    put('RonnAge-1.2.3-win-x64-setup.exe', exe);
  });
  afterEach(() => rmSync(folder, { recursive: true }));

  it('describes every package and writes both files', async () => {
    const manifest = await createManifest(folder, '1.2.3', '2026-12-23');
    const sha256 = createHash('sha256').update(exe).digest('hex');
    const file = 'RonnAge-1.2.3-win-x64-setup.exe';
    assert.deepEqual(manifest.packages['win-x64'], { file, size: exe.length, sha256 });
    assert.deepEqual(JSON.parse(readFileSync(join(folder, 'latest.json'), 'utf8')), manifest);
    const sums = readFileSync(join(folder, 'SHA256SUMS'), 'utf8').split('\n');
    assert.equal(sums.length, 4);
    assert.equal(sums[2], `${sha256}  ${file}`);
    // Once more over its own results.
    assert.deepEqual(await createManifest(folder, '1.2.3', '2026-12-23'), manifest);
  });

  it('has the shape of the example the game is tested with', async () => {
    const manifest = await createManifest(folder, '1.2.3', '2026-12-23');
    const example = JSON.parse(read('latest.example.json'));
    assert.deepEqual(Object.keys(manifest), Object.keys(example));
    assert.deepEqual(Object.keys(manifest.packages), Object.keys(example.packages));
    for (const entry of Object.values(manifest.packages)) {
      assert.deepEqual(Object.keys(entry), ['file', 'size', 'sha256']);
    }
  });

  it('refuses a missing, cut or foreign file', async () => {
    const make = () => createManifest(folder, '1.2.3', '2026-12-23');
    put('RonnAge-1.2.3-mac-x64.dmg', dmg.subarray(0, 300));
    await assert.rejects(make, /not a complete package/);
    put('RonnAge-1.2.3-mac-x64.dmg', Buffer.alloc(0));
    await assert.rejects(make, /not a complete package/);
    put('RonnAge-1.2.3-mac-x64.dmg', dmg);
    put('RonnAge-1.2.3-win-x64-setup.exe', Buffer.from('<!doctype html>'));
    await assert.rejects(make, /not a complete package/);
    put('RonnAge-1.2.3-win-x64-setup.exe', exe);
    put('RonnAge-1.2.2-mac-x64.dmg', dmg);
    await assert.rejects(make, /unexpected files.*1\.2\.2/);
    await assert.rejects(createManifest(folder, '1.2.4', '2026-12-23'));
    await assert.rejects(createManifest(folder, '1.2.3', 'yesterday'), /YYYY-MM-DD/);
  });
});

describe('names of the packages', () => {
  it('come from the packaging', () => {
    const names = Object.values(PACKAGES).map((end) => `RonnAge-\${version}-${end}`);
    const packaged = [
      ...['arm64', 'x64'].map((arch) => mac.artifactName?.replace('${arch}', arch)),
      win.nsis?.artifactName?.replace('${arch}', 'x64'),
    ].map((name, index) => name?.replace('${ext}', index < 2 ? 'dmg' : 'exe'));
    assert.deepEqual(packaged, names);
  });
});

describe('the repository around the shell', { skip: !inRepository }, () => {
  it('is built only by hand or by a desktop-v tag', () => {
    const workflow = read('../../.github/workflows/desktop.yml');
    const triggers = /^on:\n((?: .*\n)+)/m.exec(workflow)?.[1];
    assert.equal(triggers, "  workflow_dispatch:\n  push:\n    tags: ['desktop-v*']\n");
    // A tag of the shell does not run the CI of the game either (a push filter with branches alone ignores
    // tags), nor does `main`: there docker.yml runs it before the images.
    assert.match(
      read('../../.github/workflows/ci.yml'),
      /\n {2}push:\n {4}branches: \['\*\*', '!main'\]\n {2}pull_request:\n/,
    );
  });

  it('is built only from main and asks for a new version before macOS and before the push', () => {
    const workflow = read('../../.github/workflows/desktop.yml');
    const at = (/** @type {string} */ text, from = 0) => {
      const index = workflow.indexOf(text, from);
      assert.notEqual(index, -1, text);
      return index;
    };
    const ask = 'release.js unpublished "$IMAGE:$VERSION"';
    assert.ok(at('/compare/main...$GITHUB_SHA') < at('\n  windows:'));
    assert.ok(at(ask) < at('\n  windows:'));
    assert.ok(at(ask, at('\n  image:')) < at('docker/build-push-action'));
  });

  it('the notice of a newer version leads to the system browser', () => {
    const source = read('../../apps/client/src/desktop/release.ts');
    const page = /DESKTOP_PAGE = '([^']+)'/.exec(source)?.[1] ?? '';
    assert.match(page, /^\/#/);
    // guard.js: every new window becomes `externalUrl` in the system browser.
    assert.equal(externalUrl(new URL(page, GAME_ORIGIN).href), `${GAME_ORIGIN}${page}`);
    const entry = read('../../apps/client/src/ui/desktop-app/desktop-entry.ts');
    assert.match(entry, /target: '_blank'/);
  });
});
