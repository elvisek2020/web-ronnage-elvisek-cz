/**
 * Usage: tsx src/cli.ts <build|check|credits> [--only <recipe>,...] [--allow-planned]
 *        tsx src/cli.ts icons --from <dir> --kind item|skill|portrait
 * `pnpm assets:build` (local, needs assets/vendor), `pnpm assets:check` (CI), `pnpm assets:credits`,
 * `pnpm assets:icons` (local, painted icons from a folder of PNG files, M4.15).
 * `check` fails on `planned: true` manifest entries unless `--allow-planned` (or
 * `RONNAGE_ALLOW_PLANNED_ASSETS=1`) is given for the parallel-writer phase (ADR 0017 §5).
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  buildAssets,
  checkAssets,
  ICON_KINDS,
  importIcons,
  plannedAssetIds,
  writeCredits,
} from './index';
import { DEFAULT_SCRATCH_DIR, REPO_ROOT } from './paths';

const { positionals, values } = parseArgs({
  // `pnpm assets:icons -- --from …` passes the separator on.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  allowPositionals: true,
  options: {
    only: { type: 'string' },
    'allow-planned': { type: 'boolean' },
    from: { type: 'string' },
    kind: { type: 'string' },
  },
});
const command = positionals[0];

if (command === 'build') {
  const report = await buildAssets({
    scratchDir: DEFAULT_SCRATCH_DIR,
    ...(values.only ? { only: values.only.split(',') } : {}),
  });
  console.log(
    `Assets built: ${report.written.length} files, ${report.totalBytes} B total, first entry ${report.firstEntryBytes} B.`,
  );
} else if (command === 'check') {
  const allowPlanned =
    values['allow-planned'] === true || process.env.RONNAGE_ALLOW_PLANNED_ASSETS === '1';
  const issues = await checkAssets({ repoRoot: REPO_ROOT, allowPlanned });
  if (issues.length > 0) {
    console.error(`Asset check failed with ${issues.length} issue(s):`);
    for (const issue of issues) console.error(`${issue.file}: ${issue.message}`);
    process.exit(1);
  }
  const planned = await plannedAssetIds(REPO_ROOT);
  if (planned.length > 0) {
    console.warn(
      `Warning: ${planned.length} planned asset(s) allowed without a file (--allow-planned): ${planned.join(', ')}`,
    );
  }
  console.log('Assets OK: shipped files match content/assets.yaml.');
} else if (command === 'credits') {
  await writeCredits();
  console.log('CREDITS.md regenerated from content/assets.yaml.');
} else if (command === 'icons') {
  const kind = ICON_KINDS.find((entry) => entry === values.kind);
  if (!values.from || !kind) {
    console.error('Usage: asset-pipeline icons --from <dir> --kind item|skill|portrait');
    process.exit(2);
  }
  // pnpm runs the script in the package folder; a relative path is meant from where it was typed.
  const from = resolve(process.env.INIT_CWD ?? process.cwd(), values.from);
  const report = await importIcons({ from, kind });
  for (const { id, bytes } of report.written) console.log(`${id.padEnd(44)} ${bytes} B`);
  console.log(
    `Images written: ${report.written.length}; the pack has ${report.iconCount}, ${report.iconBytes} B.`,
  );
} else {
  console.error(
    'Usage: asset-pipeline <build|check|credits|icons> [--only <recipe>,...] [--allow-planned] [--from <dir> --kind item|skill|portrait]',
  );
  process.exit(2);
}
