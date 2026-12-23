/**
 * M6 (docs/milestones/M6.md §8.1): the content hash of the loaded bundle and the join check. A
 * client built from other content is refused like an outdated one, but only when enforced.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONTENT_HASH_PATTERN, ERROR_CODES, PROTOCOL_VERSION } from '@ronnage/protocol';
import { contentHashOf, loadContent, loadContentBundle } from '../src/content';
import { authenticateZoneJoin } from '../src/rooms/ZoneRoom';
import { emptyContent, testDeps } from './fixtures';

const SERVER_HASH = '0123456789abcdef';
const JOIN = {
  protocolVersion: PROTOCOL_VERSION,
  accessToken: 'x',
  characterId: '0b8e2c4a-6f1d-4c1e-9a7b-3d5f8e2a1c90',
};

describe('loadContent', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ronnage-content-hash-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('hashes exactly the bytes of the file (16 hex digits of the SHA-256)', async () => {
    const path = join(dir, 'content.bundle.json');
    const text = `${JSON.stringify(emptyContent(), null, 2)}\n`;
    await writeFile(path, text, 'utf8');
    const { bundle, hash } = await loadContent(path);
    expect(hash).toMatch(CONTENT_HASH_PATTERN);
    expect(hash).toBe(createHash('sha256').update(text).digest('hex').slice(0, 16));
    expect(hash).not.toBe(contentHashOf(Buffer.from(text.trimEnd())));
    expect(bundle).toEqual(await loadContentBundle(path));
  });
});

describe('join option contentHash', () => {
  /** The test deps know no token, so a join that passed the hash check ends with 4004. */
  const codeOf = async (options: object, enforceContentHash: boolean) => {
    const deps = testDeps({ contentHash: SERVER_HASH, enforceContentHash });
    const code = await authenticateZoneJoin(deps, options).then(
      () => 0,
      (error: { code: number }) => error.code,
    );
    const { values } = await deps.metrics.joinRejectedContent.get();
    return { code, refused: values[0]?.value ?? 0 };
  };
  const PASSED = { code: ERROR_CODES.unauthorized.code, refused: 0 };

  it('refuses another hash with 4001 in production, also for an automatic rejoin', async () => {
    const refused = { code: ERROR_CODES.outdated_client.code, refused: 1 };
    const other = { ...JOIN, contentHash: 'fedcba9876543210' };
    expect(await codeOf(other, true)).toEqual(refused);
    expect(await codeOf({ ...other, resume: true }, true)).toEqual(refused);
  });

  it('lets the same or a missing hash in, and only logs a difference outside production', async () => {
    expect(await codeOf({ ...JOIN, contentHash: SERVER_HASH }, true)).toEqual(PASSED);
    expect(await codeOf(JOIN, true)).toEqual(PASSED);
    expect(await codeOf({ ...JOIN, contentHash: 'fedcba9876543210' }, false)).toEqual(PASSED);
  });
});
