#!/usr/bin/env node
// How many places of foreign files one feature had to open (M4.20, docs/milestones/M4.20.md §5).
//
//   node tools/coupling/count.mjs <base> [own globs …]          the working tree (staged or not) against <base>
//   node tools/coupling/count.mjs <base>..<head> [own globs …]  two commits
//
// A place = one hunk of `git diff -U0`: one spot a person has to find, or to merge. Own globs name the area of the
// feature itself. Run it at every merge; the numbers go into the milestone document.
import { execFileSync } from 'node:child_process';
import { matchesGlob } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BIG_FILES = ['apps/client/src/app.ts', 'apps/server/src/rooms/ZoneRoom.ts'];

/** First match wins; what is left is source: code, content, styles, configuration. */
const KINDS = [
  ['golden', ['**/__golden__/**', '**/__traces__/**']],
  [
    'generated',
    [
      'content/maps/**',
      'content/assets.yaml',
      'content/licenses/**',
      'apps/client/public/**',
      'apps/server/drizzle/**',
      'pnpm-lock.yaml',
      'version.json',
    ],
  ],
  ['docs', ['docs/**', '**/*.md']],
  [
    'tests',
    [
      '**/*.test.{ts,js}',
      '**/test/**',
      '**/fixtures/**',
      '**/*-fixture.ts',
      '**/fake-*.ts',
      'tools/e2e/**',
    ],
  ],
];

export function kindOf(path, own = []) {
  const kind = KINDS.find(([, globs]) => globs.some((glob) => matchesGlob(path, glob)))?.[0];
  if (kind !== undefined) return kind;
  return own.some((glob) => matchesGlob(path, glob)) ? 'own' : 'source';
}

/** `git diff -U0` → one entry per file with its number of places and changed lines. */
export function parseDiff(text) {
  const files = [];
  let file = null;
  let inHunks = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      // Only binary, renamed and empty files are left with this name: the others have `---` and `+++` lines.
      file = {
        path: line.slice(line.lastIndexOf(' b/') + 3),
        existed: true,
        places: 0,
        added: 0,
        removed: 0,
      };
      files.push(file);
      inHunks = false;
    } else if (file === null) continue;
    else if (line.startsWith('@@ ')) {
      file.places++;
      inHunks = true;
    } else if (inHunks) {
      if (line.startsWith('+')) file.added++;
      else if (line.startsWith('-')) file.removed++;
    } else if (line.startsWith('new file mode')) file.existed = false;
    else if (line.startsWith('--- a/') || line.startsWith('+++ b/'))
      file.path = line.slice(6).replace(/\t$/, '');
  }
  return files;
}

export function count(files, own = []) {
  const groups = {};
  for (const file of files) {
    const kind = file.existed ? kindOf(file.path, own) : 'new';
    const group = (groups[kind] ??= { files: 0, places: 0, added: 0, removed: 0, list: [] });
    group.files++;
    group.places += file.places;
    group.added += file.added;
    group.removed += file.removed;
    group.list.push(file);
  }
  for (const { list } of Object.values(groups))
    list.sort((a, b) => b.places - a.places || (a.path < b.path ? -1 : 1));
  return groups;
}

function main([range, ...own]) {
  if (range === undefined || range.startsWith('-')) {
    process.stderr.write('usage: node tools/coupling/count.mjs <base>[..<head>] [own globs …]\n');
    process.exit(2);
  }
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      encoding: 'utf8',
      maxBuffer: 1 << 30,
      // Never take the index lock: the tool also reads trees somebody else works in.
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    });
  const top = git('rev-parse', '--show-toplevel').trim();
  const inTop = (...args) => git('-C', top, ...args);
  // Everything a personal git configuration could change is said here, so two people get the same numbers.
  const diff = inTop(
    'diff',
    '-U0',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '--find-renames',
    '--inter-hunk-context=0',
    '--diff-algorithm=myers',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    range,
    '--',
  );
  const groups = count(parseDiff(diff), own);
  const of = (kind) => groups[kind] ?? { files: 0, places: 0, added: 0, removed: 0, list: [] };
  const [base, head] = range.split(/\.{2,3}/);
  const linesOf = (file) => {
    const at = (rev) => {
      try {
        return inTop('show', `${rev}:${file}`).split('\n').length - 1;
      } catch {
        return 0;
      }
    };
    const before = at(base);
    if (head) return [before, at(head)];
    const { added = 0, removed = 0 } =
      Object.values(groups)
        .flatMap(({ list }) => list)
        .find(({ path }) => path === file) ?? {};
    return [before, before + added - removed];
  };
  const out = [`${range}${own.length > 0 ? `, own: ${own.join(' ')}` : ''}`, ''];
  out.push('| Number | Value |', '| --- | --- |');
  for (const file of BIG_FILES) {
    const touched = Object.values(groups)
      .flatMap(({ list }) => list)
      .find(({ path }) => path === file);
    const [before, now] = linesOf(file);
    out.push(`| ${file} | ${touched?.places ?? 0} places, ${before} → ${now} lines |`);
  }
  const row = (name, { files, places, added, removed }) =>
    out.push(`| ${name} | ${files} files, ${places} places, +${added} −${removed} |`);
  row('**existing source files outside the own area**', of('source'));
  row('existing source files of the own area', of('own'));
  row('traces and golden lists', of('golden'));
  row('tests', of('tests'));
  row('docs', of('docs'));
  row('generated', of('generated'));
  row('new files', of('new'));
  if (!head) {
    const loose = inTop('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean);
    out.push(`| not in git yet (not counted above) | ${loose.length} files |`);
  }
  out.push('', 'Existing source files outside the own area:');
  for (const { path, places } of of('source').list)
    out.push(`${String(places).padStart(4)}  ${path}`);
  process.stdout.write(`${out.join('\n')}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
