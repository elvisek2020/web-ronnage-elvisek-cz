import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BIOMES, GROUND_TYPES, PROP_MODELS, PROP_STYLES } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';

/**
 * Golden lists of M4.20 (docs/milestones/M4.20.md §3). The place of a ground type and of a biome is the number of its
 * tile in `content/maps/*.tmj`: a value put in the middle would silently turn every later one into its neighbour. The
 * two lists of props promise the same in their comments. New values go to the END; then write anew:
 * `pnpm vitest run --project content-build golden -u`.
 * (Here and not in content-schema, which must not read files even in its tests.)
 */
describe('golden lists: map values', () => {
  it.each([
    ['ground-types', GROUND_TYPES],
    ['prop-models', PROP_MODELS],
    ['prop-styles', PROP_STYLES],
    ['biomes', BIOMES],
  ] as const)('%s only grows at its end', async (name, values) => {
    const file = `./__golden__/${name}.txt`;
    const path = fileURLToPath(new URL(file, import.meta.url));
    const known = existsSync(path) ? readFileSync(path, 'utf8').trimEnd().split('\n') : [];
    // Before the snapshot, so that `-u` cannot wave a changed order through.
    expect(values.slice(0, known.length)).toEqual(known);
    await expect(`${values.join('\n')}\n`).toMatchFileSnapshot(file);
  });
});
