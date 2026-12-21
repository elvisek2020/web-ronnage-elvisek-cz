/**
 * Usage: tsx src/cli.ts <build|check|credits> [--only <recipe>,...]
 * `pnpm assets:build` (local, needs assets/vendor), `pnpm assets:check` (CI), `pnpm assets:credits`.
 */
import { parseArgs } from 'node:util';
import { buildAssets, checkAssets, writeCredits } from './index';
import { DEFAULT_SCRATCH_DIR, REPO_ROOT } from './paths';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { only: { type: 'string' } },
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
  const issues = await checkAssets({ repoRoot: REPO_ROOT });
  if (issues.length > 0) {
    console.error(`Asset check failed with ${issues.length} issue(s):`);
    for (const issue of issues) console.error(`${issue.file}: ${issue.message}`);
    process.exit(1);
  }
  console.log('Assets OK: shipped files match content/assets.yaml.');
} else if (command === 'credits') {
  await writeCredits();
  console.log('CREDITS.md regenerated from content/assets.yaml.');
} else {
  console.error('Usage: asset-pipeline <build|check|credits> [--only <recipe>,...]');
  process.exit(2);
}
