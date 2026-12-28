/**
 * Usage: tsx src/cli.ts <check|build> [--content <dir>] [--out <file>]
 * Defaults resolve from the repo root: content/ and content/dist/content.bundle.json.
 */
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CONTENT_COLLECTIONS, type ContentBundle } from '@ronnage/content-schema';
import { buildContent, checkContent, formatIssues } from './index';
import { missingPaintedIcons } from './painted-icons';
import { unusedQuestTexts } from './quest-texts';
import { silentVoiceLines, unrecordedGreetings } from './voices';

const repoRoot = resolve(import.meta.dirname, '../../..');
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    content: { type: 'string', default: resolve(repoRoot, 'content') },
    out: { type: 'string', default: resolve(repoRoot, 'content/dist/content.bundle.json') },
  },
});

const command = positionals[0];
if (command !== 'check' && command !== 'build') {
  console.error('Usage: content-build <check|build> [--content <dir>] [--out <file>]');
  process.exit(2);
}

const contentDir = resolve(values.content);
const outFile = resolve(values.out);
const result =
  command === 'check'
    ? await checkContent(contentDir)
    : await buildContent({ contentDir, outFile });

if (!result.ok) {
  console.error(
    `Content ${command} failed with ${result.issues.length} issue(s) in ${contentDir}:`,
  );
  console.error(formatIssues(result.issues));
  process.exit(1);
}

const summary = (bundle: ContentBundle) =>
  (Object.keys(CONTENT_COLLECTIONS) as (keyof typeof CONTENT_COLLECTIONS)[])
    .map((key) => `${Object.keys(bundle[key]).length} ${key}`)
    .concat(`${Object.keys(bundle.maps).length} maps`)
    .join(', ');
console.log(`Content OK: ${summary(result.bundle)}.`);
const unpainted = missingPaintedIcons(result.bundle);
if (unpainted.length > 0) {
  console.warn(
    `Warning: ${unpainted.length} without a painted icon (the vector icon is shown, see docs/assets.md): ${unpainted.join(', ')}`,
  );
}
// M6.1: allowed, so a release can leave a quest file out; also what a mistyped key looks like.
const { companions, i18n, quests } = result.bundle;
const unused = unusedQuestTexts(quests, i18n.cs, companions);
if (unused.length > 0) {
  console.warn(`Warning: ${unused.length} quest texts without an owner: ${unused.join(', ')}`);
}
// M6.5: allowed, so a text may be released before its recording.
const silent = silentVoiceLines(result.bundle);
if (silent.length > 0) {
  console.warn(
    `Warning: ${silent.length} spoken lines without a clip (the person is silent, see docs/assets.md): ${silent.join(', ')}`,
  );
}
const unrecorded = unrecordedGreetings(result.bundle);
if (unrecorded.greetings > 0) {
  console.warn(
    `Warning: ${unrecorded.greetings} greetings of ${unrecorded.people.length} people not recorded yet (they are silent): ${unrecorded.people.join(', ')}`,
  );
}
if (command === 'build')
  console.log(`Bundle written to ${relative(process.cwd(), outFile) || outFile}`);
