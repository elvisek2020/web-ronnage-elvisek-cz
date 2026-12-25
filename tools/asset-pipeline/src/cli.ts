/**
 * Usage: tsx src/cli.ts <build|check|credits> [--only <recipe>,...] [--allow-planned]
 *        tsx src/cli.ts icons --from <dir> --kind item|skill|portrait
 *        tsx src/cli.ts wardrobe [--assets <dir>] [--only <id>,...] [--check]
 *        tsx src/cli.ts voices [--from <dir>] [--probe <recording>] [--check]
 * `pnpm assets:build` (local, needs assets/vendor), `pnpm assets:check` (CI), `pnpm assets:credits`,
 * `pnpm assets:icons` (local, painted icons from a folder of PNG files, M4.15), `pnpm assets:wardrobe`
 * (local, visible armour and weapons, M6.5; `--check` only compares with the committed files),
 * `pnpm assets:voices` (local, macOS, spoken greetings from the recordings, M6.5; `--probe` only shows pauses and cuts).
 * `check` fails on `planned: true` manifest entries unless `--allow-planned` (or
 * `RONNAGE_ALLOW_PLANNED_ASSETS=1`) is given for the parallel-writer phase (ADR 0017 §5).
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  buildAssets,
  checkAssets,
  checkVoices,
  generateWardrobe,
  ICON_KINDS,
  importIcons,
  makeVoices,
  misplacedWords,
  plannedAssetIds,
  probeRecording,
  staleWardrobe,
  VOICES_DIR,
  writeCredits,
  writeVoices,
  writeWardrobe,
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
    assets: { type: 'string' },
    check: { type: 'boolean' },
    probe: { type: 'string' },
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
} else if (command === 'wardrobe') {
  const from = process.env.INIT_CWD ?? process.cwd();
  const generated = await generateWardrobe({
    assetsDir: values.assets ? resolve(from, values.assets) : resolve(REPO_ROOT, 'assets'),
    scratchDir: DEFAULT_SCRATCH_DIR,
    log: (line) => console.log(line),
  });
  if (values.check === true) {
    const stale = await staleWardrobe(generated.outputs);
    if (stale.length > 0) console.error(`Not what the generator makes: ${stale.join(', ')}`);
    else console.log(`Wardrobe OK: ${generated.outputs.length} files, byte for byte.`);
    // wasm-vips keeps its workers alive.
    process.exit(stale.length > 0 ? 1 : 0);
  }
  const only = values.only?.split(',');
  const report = await writeWardrobe(generated, only ? { only } : {});
  console.log(
    `Wardrobe written: ${report.written.length} files, group wear ${report.totalBytes} B.`,
  );
  process.exit(0);
} else if (command === 'voices' && values.probe !== undefined) {
  console.log(await probeRecording(resolve(process.env.INIT_CWD ?? process.cwd(), values.probe)));
} else if (command === 'voices') {
  const from = values.from
    ? resolve(process.env.INIT_CWD ?? process.cwd(), values.from)
    : VOICES_DIR;
  const made = await makeVoices({ from });
  const problems = await misplacedWords(made.script);
  if (values.check === true) problems.push(...(await checkVoices(made)));
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  if (values.check === true) {
    console.log(`Voices OK: ${made.clips.length} clips.`);
  } else {
    const report = await writeVoices(made);
    console.log(
      `Voices: ${made.clips.length} clips, ${report.totalBytes} B, ${report.written.length} written.`,
    );
  }
} else {
  console.error(
    'Usage: asset-pipeline <build|check|credits|icons|wardrobe|voices> [--only <id>,...] [--allow-planned] [--from <dir> --kind item|skill|portrait] [--assets <dir>] [--probe <recording>] [--check]',
  );
  process.exit(2);
}
