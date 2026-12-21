/**
 * Usage: pnpm map:generate [-- --out <dir>] [--seed <n>]
 * Writes content/maps/greenhollow.tmj and its tileset images (default dir: content/maps).
 * Regenerating overwrites hand edits made in Tiled (docs/maps.md).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_SEED, generateGreenhollow } from './index';

const repoRoot = resolve(import.meta.dirname, '../../..');

try {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: {
      out: { type: 'string', default: resolve(repoRoot, 'content/maps') },
      seed: { type: 'string', default: String(DEFAULT_SEED) },
    },
  });
  const seed = Number(values.seed);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new Error(`--seed must be an integer 0..4294967295 (got "${values.seed}")`);
  }
  const outDir = resolve(values.out);
  const { files, map } = generateGreenhollow(seed);
  await mkdir(outDir, { recursive: true });
  for (const file of files) {
    const target = join(outDir, file.path);
    await writeFile(target, file.contents);
    console.log(`wrote ${relative(process.cwd(), target) || target} (${file.contents.length} B)`);
  }
  const props = map.layers.find((layer) => layer.name === 'props');
  const propCount = props && props.type === 'objectgroup' ? props.objects.length : 0;
  console.log(`Map OK: ${map.width}x${map.height} cells, ${propCount} props, seed ${seed}.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
