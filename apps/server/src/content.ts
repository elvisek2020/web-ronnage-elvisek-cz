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

/** The zone a fresh ZoneRoom simulates until zones are routed per room (M2). */
export function defaultZoneId(content: ContentBundle): string {
  const [first] = Object.keys(content.zones).sort();
  if (first === undefined) throw new Error('Content bundle defines no zones');
  return first;
}
