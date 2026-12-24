import { describe, expect, it } from 'vitest';
import { newsReleases } from './news-model';

describe('news of the releases', () => {
  const texts: Record<string, string> = {
    'news.v20261223_2200.title': 'Older',
    'news.v20261223_2200.l1': 'a',
    'news.v20261224_0700.l2': 'second',
    'news.v20261224_0700.title': 'Newest',
    'news.v20261224_0700.l1': 'first',
    'news.v20261224_0700.l4': 'after a gap',
    'news.title': 'no release',
    'ui.news.title': 'no release',
  };

  it('lists what the catalog holds, the newest first, lines in order', () => {
    expect(newsReleases(Object.keys(texts), (key) => texts[key] ?? key)).toEqual([
      {
        version: '20261224.0700',
        date: '24. 12. 2026',
        title: 'Newest',
        lines: ['first', 'second'],
      },
      { version: '20261223.2200', date: '23. 12. 2026', title: 'Older', lines: ['a'] },
    ]);
    expect(newsReleases([], (key) => key)).toEqual([]);
  });
});
