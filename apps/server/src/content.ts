import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseContentBundle, type ContentBundle } from '@ronnage/content-schema';

/** Reads and validates the compiled content bundle (output of `pnpm content:build`). */
export async function loadContentBundle(path: string): Promise<ContentBundle> {
  const file = resolve(path);
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (cause) {
    throw new Error(`Content bundle not found at ${file} (run \`pnpm content:build\`)`, { cause });
  }
  return parseContentBundle(JSON.parse(raw));
}

/** The zone a fresh ZoneRoom simulates until zones are routed per room (M2). */
export function defaultZoneId(content: ContentBundle): string {
  const [first] = Object.keys(content.zones).sort();
  if (first === undefined) throw new Error('Content bundle defines no zones');
  return first;
}
