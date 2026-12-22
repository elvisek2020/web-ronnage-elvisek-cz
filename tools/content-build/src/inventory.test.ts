/**
 * M5 content checks (docs/milestones/M5.md §5.5) against copies of the real content with one file
 * changed.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkContent, type ContentIssue } from './index';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function issuesWith(file: string, edit: (source: string) => string): Promise<ContentIssue[]> {
  const dir = await mkdtemp(join(tmpdir(), 'ronnage-m5-'));
  dirs.push(dir);
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  const path = join(dir, file);
  await writeFile(path, edit(await readFile(path, 'utf8')), 'utf8');
  const result = await checkContent(dir);
  return result.ok ? [] : result.issues;
}

const messages = (issues: ContentIssue[]) => issues.map((i) => `${i.file} ${i.path} ${i.message}`);

describe('M5 content checks', () => {
  it('accepts the real content', async () => {
    expect(await issuesWith('balance.yaml', (s) => s)).toEqual([]);
  });

  it('requires a gear mount for an item visual', async () => {
    const issues = await issuesWith('items/linen_hood.yaml', (s) => `${s}visual: asset.staff_x\n`);
    expect(messages(issues).join('\n')).toMatch(/linen_hood.*visual/);
  });

  it('requires rank rare for a rare spawn and a normal base mob', async () => {
    const issues = await issuesWith('mobs/greyfang_elder.yaml', (s) =>
      s.replace('rank: rare', 'rank: normal'),
    );
    expect(messages(issues).join('\n')).toMatch(/must have rank: rare/);
  });

  it('refuses equipment dropped in stacks and incoherent loot rules', async () => {
    const drops = await issuesWith('drop_tables/grey_wolf.yaml', (s) =>
      s.replace('item.wolfhide_hood, min: 1, max: 1', 'item.wolfhide_hood, min: 1, max: 2'),
    );
    expect(messages(drops).join('\n')).toMatch(/does not stack/);
    const loot = await issuesWith('balance.yaml', (s) =>
      // M4.10: content/balance.yaml has protect_s 10, despawn_s 15.
      s.replace('despawn_s: 15', 'despawn_s: 8'),
    );
    expect(messages(loot).join('\n')).toMatch(/greater than loot.protect_s/);
  });
});

describe('M4.10 loot rule checks', () => {
  const lootIssues = async (edit: (source: string) => string) =>
    messages(await issuesWith('balance.yaml', edit)).join('\n');

  it('accepts the content numbers (protect 10 s, lifetime 15 s, radius 3.5 m, warning 5 s)', async () => {
    const source = await readFile(join(REAL_CONTENT, 'balance.yaml'), 'utf8');
    for (const line of [
      'protect_s: 10',
      'despawn_s: 15',
      'auto_pickup_radius_m: 3.5',
      'expiry_warning_s: 5',
    ]) {
      expect(source).toContain(line);
    }
    expect(await lootIssues((s) => s)).toBe('');
  });

  it('keeps the auto pickup radius between pickup_range_m and nearest_radius_m', async () => {
    expect(
      await lootIssues((s) => s.replace('auto_pickup_radius_m: 3.5', 'auto_pickup_radius_m: 2')),
    ).toMatch(/loot\.auto_pickup_radius_m must be >= loot\.pickup_range_m/);
    expect(
      await lootIssues((s) => s.replace('auto_pickup_radius_m: 3.5', 'auto_pickup_radius_m: 13')),
    ).toMatch(/loot\.auto_pickup_radius_m must be <= loot\.nearest_radius_m/);
    // The edges are allowed.
    expect(
      await lootIssues((s) => s.replace('auto_pickup_radius_m: 3.5', 'auto_pickup_radius_m: 2.5')),
    ).toBe('');
    expect(
      await lootIssues((s) => s.replace('auto_pickup_radius_m: 3.5', 'auto_pickup_radius_m: 12')),
    ).toBe('');
  });

  it('starts the expiry warning inside the lifetime', async () => {
    expect(
      await lootIssues((s) => s.replace('expiry_warning_s: 5', 'expiry_warning_s: 15')),
    ).toMatch(/loot\.expiry_warning_s must be less than loot\.despawn_s/);
    expect(
      await lootIssues((s) => s.replace('expiry_warning_s: 5', 'expiry_warning_s: 14.5')),
    ).toBe('');
  });
});
