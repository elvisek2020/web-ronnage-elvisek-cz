import { describe, expect, it } from 'vitest';
import { creditLineParams, creditsFileUrl } from './about-panel';

describe('about panel credits (M4.3)', () => {
  it('lists one line per pack, sorted by title', () => {
    expect(
      creditLineParams([
        { id: 'b', title: 'Zvuky lesa', author: 'Autor B', license: 'CC0-1.0', url: 'https://b' },
        { id: 'a', title: 'Árie', author: 'Autor A', license: 'OFL-1.1', url: 'https://a' },
        { id: 'c', title: 'Modely', author: 'Autor C', license: 'CC0-1.0', url: 'https://c' },
      ]),
    ).toEqual([
      { title: 'Árie', author: 'Autor A', license: 'OFL-1.1' },
      { title: 'Modely', author: 'Autor C', license: 'CC0-1.0' },
      { title: 'Zvuky lesa', author: 'Autor B', license: 'CC0-1.0' },
    ]);
    expect(creditLineParams([])).toEqual([]);
  });

  it('links the generated credits file under the site base', () => {
    expect(creditsFileUrl('/')).toBe('/CREDITS.md');
    expect(creditsFileUrl('/hra')).toBe('/hra/CREDITS.md');
    expect(creditsFileUrl(undefined)).toBe('/CREDITS.md');
  });
});
