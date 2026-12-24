/** „Novinky“: every release tells the players what is new. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const catalog = parse(read('content/i18n/cs.news.yaml')) as {
  news: Record<string, Record<string, string>>;
};
const { version } = JSON.parse(read('version.json')) as { version: string };
const ids = Object.keys(catalog.news);

describe('news of the releases', () => {
  it('starts with the current release and goes back in time', () => {
    expect(ids[0]).toBe(`v${version.replace('.', '_')}`);
    expect(ids).toEqual([...ids].sort().reverse());
    expect(ids.filter((id) => !/^v\d{8}_\d{4}$/.test(id))).toEqual([]);
  });

  it('has a title and one to eight short lines without a gap in every block', () => {
    for (const [id, { title, ...lines }] of Object.entries(catalog.news)) {
      expect(title?.length ?? 0, id).toBeGreaterThan(3);
      const keys = Object.keys(lines);
      expect(keys, id).toEqual(keys.map((_, i) => `l${i + 1}`));
      expect(keys.length, id).toBeGreaterThan(0);
      expect(keys.length, id).toBeLessThanOrEqual(8);
      for (const line of Object.values(lines)) expect(line.length, line).toBeLessThanOrEqual(170);
    }
  });
});
