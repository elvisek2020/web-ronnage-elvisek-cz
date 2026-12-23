import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseContentBundle, type ContentBundle } from '@ronnage/content-schema';

/** A content bundle with the hash clients built from the same bytes send (M6.md §8.1). */
export interface LoadedContent {
  readonly bundle: ContentBundle;
  /** `contentHashOf` of the file. */
  readonly hash: string;
}

/**
 * M6 (protocol v11): the join option `contentHash` = first 16 hex digits of the SHA-256 of the
 * bytes of `content.bundle.json`. apps/client/vite.config.ts computes the same value.
 */
export function contentHashOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 16);
}

/** Reads and validates the compiled content bundle (output of `pnpm content:build`) and hashes it. */
export async function loadContent(path: string): Promise<LoadedContent> {
  const file = resolve(path);
  let raw: Buffer;
  try {
    raw = await readFile(file);
  } catch (cause) {
    throw new Error(`Content bundle not found at ${file} (run \`pnpm content:build\`)`, { cause });
  }
  return { bundle: parseContentBundle(JSON.parse(raw.toString('utf8'))), hash: contentHashOf(raw) };
}

/** `loadContent` without the hash (operator CLIs). */
export async function loadContentBundle(path: string): Promise<ContentBundle> {
  return (await loadContent(path)).bundle;
}

/**
 * The zone the server runs (M4.17, docs/milestones/M4.17.md §G): the one every class starts in. It used to be
 * the first id of the alphabet, so one more file in `content/zones/` could start the server in a
 * wrong world and the next save would overwrite the stored positions. content-build checks the same.
 */
export function startZoneId(content: Pick<ContentBundle, 'classes' | 'zones'>): string {
  const zones = [...new Set(Object.values(content.classes).map((entry) => entry.starting_zone))];
  const [start] = zones;
  if (start === undefined || zones.length > 1) {
    throw new Error(`Content needs exactly one start zone, classes name: ${zones.join(', ')}`);
  }
  if (!Object.hasOwn(content.zones, start)) throw new Error(`Unknown start zone ${start}`);
  return start;
}
