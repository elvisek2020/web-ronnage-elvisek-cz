import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseContentBundle } from '@ronnage/content-schema';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildContent,
  checkContent,
  checkIcuMessage,
  flattenCatalog,
  formatIssues,
  type ContentIssue,
} from './index';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const BROKEN_FIXTURE = resolve(import.meta.dirname, '../fixtures/broken');

const tempDirs: string[] = [];
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ronnage-content-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Copy of the real content with one file replaced. */
async function contentWith(file: string, source: string): Promise<string> {
  const dir = await tempDir();
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  await writeFile(join(dir, file), source, 'utf8');
  return dir;
}

async function issuesOf(contentDir: string): Promise<ContentIssue[]> {
  const result = await checkContent(contentDir);
  if (result.ok) throw new Error('expected content check to fail');
  return result.issues;
}

describe('checkContent on the real content', () => {
  it('passes and resolves every collection', async () => {
    const result = await checkContent(REAL_CONTENT);
    if (!result.ok) throw new Error(formatIssues(result.issues));
    expect(Object.keys(result.bundle.mobs).length).toBeGreaterThan(0);
    expect(result.bundle.i18n.cs['app.title']).toBe('RonnAge');
    expect(result.bundle.balance.currency.id).toBe('currency.gold');
  });
});

describe('checkContent on the broken fixture', () => {
  it('reports schema, reference and i18n errors with file, line and path', async () => {
    const issues = await issuesOf(BROKEN_FIXTURE);
    const expected: [file: string, path: string | undefined, message: string][] = [
      ['classes/ghost_class.yaml', 'starting_zone', 'unknown zones reference "zone.missing"'],
      [
        'drop_tables/ghost_hound.yaml',
        'groups.0.items.1.item',
        'unknown items reference "item.missing_item"',
      ],
      ['i18n/cs.yaml', undefined, 'missing required key "ui.version"'],
      ['i18n/cs.yaml', 'ui.players_online', 'must have an "other" branch'],
      ['i18n/cs.yaml', 'item.Bad_Key', 'key must be dotted snake_case'],
      ['mobs/ghost_hound.yaml', 'name_key', 'i18n key "mob.ghost_hound.name" is missing'],
      ['mobs/ghost_hound.yaml', 'level', 'exceeds balance xp_curve.max_level (10)'],
      ['mobs/ghost_hound.yaml', 'drop_table', 'unknown drop_tables reference'],
      ['mobs/invalid_stats.yaml', 'colour', 'Unrecognized key'],
      ['mobs/invalid_stats.yaml', 'stats.hp', 'Too small'],
      ['mobs/misnamed.yaml', 'id', 'id "mob.other_name" must be "mob.misnamed" (file name)'],
      ['shops/ghost_shop.yaml', 'items.0.item', 'unknown items reference'],
      ['skills/ghost_bite.yaml', 'classes.0', 'unknown classes reference "class.missing"'],
      ['zones/ghost_marsh.yaml', 'spawns.0.mob', 'unknown mobs reference "mob.missing"'],
      ['zones/ghost_marsh.yaml', 'npcs.0.shop', 'unknown shops reference "shop.missing"'],
      ['zones/ghost_marsh.yaml', 'npcs.0.name_key', 'i18n key "npc.missing.name" is missing'],
    ];
    expect(issues).toHaveLength(expected.length);
    for (const [file, path, message] of expected) {
      const match = issues.find(
        (issue) => issue.file === file && issue.path === path && issue.message.includes(message),
      );
      expect(match, `${file} @ ${path}: ${message}`).toBeDefined();
    }
  });

  it('points at the source line', async () => {
    const issues = await issuesOf(BROKEN_FIXTURE);
    const lineOf = (file: string, path: string) =>
      issues.find((issue) => issue.file === file && issue.path === path)?.line;
    expect(lineOf('mobs/invalid_stats.yaml', 'colour')).toBe(5);
    expect(lineOf('mobs/invalid_stats.yaml', 'stats.hp')).toBe(7);
    expect(lineOf('drop_tables/ghost_hound.yaml', 'groups.0.items.1.item')).toBe(6);
  });

  it('formats issues as readable lines', async () => {
    const output = formatIssues(await issuesOf(BROKEN_FIXTURE));
    expect(output).toContain(
      'mobs/invalid_stats.yaml:7 @ stats.hp: Too small: expected number to be >0',
    );
    expect(output).toContain('i18n/cs.yaml: missing required key "ui.version"');
  });
});

describe('checkContent edge cases', () => {
  it('reports YAML syntax errors and duplicate keys with a line', async () => {
    const dir = await contentWith('items/boar_hide.yaml', 'id: item.boar_hide\nid: again\n');
    expect(await issuesOf(dir)).toEqual([
      {
        file: 'items/boar_hide.yaml',
        line: 2,
        message: 'YAML syntax error: Map keys must be unique',
      },
    ]);
    const broken = await contentWith('items/boar_hide.yaml', 'id: [unclosed\n');
    // The drop table referencing the broken item is not reported again.
    const issues = await issuesOf(broken);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toMatch(/^YAML syntax error/);
  });

  it('requires balance.yaml and i18n catalogs', async () => {
    const dir = await tempDir();
    expect(await issuesOf(dir)).toEqual([
      { file: 'balance.yaml', message: 'required file is missing' },
      { file: 'i18n/cs.yaml', message: 'required file is missing' },
    ]);
  });
});

describe('buildContent', () => {
  it('writes a deterministic bundle that parses with the bundle schema', async () => {
    const dir = await tempDir();
    const outFile = join(dir, 'nested/content.bundle.json');
    await buildContent({ contentDir: REAL_CONTENT, outFile });
    const first = await readFile(outFile, 'utf8');
    await buildContent({ contentDir: REAL_CONTENT, outFile });
    expect(await readFile(outFile, 'utf8')).toBe(first);
    const bundle = parseContentBundle(JSON.parse(first));
    expect(Object.keys(bundle.items)).toEqual([...Object.keys(bundle.items)].sort());
  });

  it('does not write anything when the check fails', async () => {
    const dir = await tempDir();
    const outFile = join(dir, 'content.bundle.json');
    const result = await buildContent({ contentDir: BROKEN_FIXTURE, outFile });
    expect(result.ok).toBe(false);
    await expect(readFile(outFile)).rejects.toThrow();
  });
});

describe('i18n helpers', () => {
  it('flattens nested catalogs to dotted keys', () => {
    expect(flattenCatalog({ ui: { a: 'A', b: { c: 'C' } }, 'x.y': 'XY' })).toEqual([
      { key: 'ui.a', value: 'A', yamlPath: ['ui', 'a'] },
      { key: 'ui.b.c', value: 'C', yamlPath: ['ui', 'b', 'c'] },
      { key: 'x.y', value: 'XY', yamlPath: ['x.y'] },
    ]);
  });

  it.each([
    ['verze {version}', undefined],
    ['{count, plural, one {# hráč} few {# hráči} other {# hráčů}}', undefined],
    ["Use '{' braces", undefined],
    ['{count, plural, one {# hráč}}', 'plural/select argument must have an "other" branch'],
    ['missing {close', 'unclosed "{"'],
    [
      '{count, plural, one {# hráč} one {# hráči} other {#}}',
      'invalid ICU message (DUPLICATE_PLURAL_ARGUMENT_SELECTOR)',
    ],
  ])('checkIcuMessage(%j)', (message, error) => {
    expect(checkIcuMessage(message)).toBe(error);
  });
});
