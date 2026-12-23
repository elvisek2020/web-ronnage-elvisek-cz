import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** M4.15 H10: headings asked for 'Cinzel', a family no `@font-face` registered. */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const read = (file: string) => readFileSync(join(SRC, file), 'utf8');
const sheets = (readdirSync(SRC, { recursive: true }) as string[]).filter((file) =>
  file.endsWith('.css'),
);

describe('heading font', () => {
  it('--shell-serif names first a family fonts.css registers', () => {
    const first = /--shell-serif:\s*'([^']+)'/.exec(read('ui/styles/shell.css'))?.[1];
    expect(first).toBeDefined();
    const fonts = read('ui/styles/fonts.css');
    const face = fonts.split('@font-face').find((part) => part.includes(`font-family: '${first}'`));
    const url = /url\('([^']+)'\)/.exec(face ?? '')?.[1];
    expect(url).toBeDefined();
    // Preloaded under the same URL, else the browser downloads it twice.
    expect(read('../index.html')).toContain(`<link rel="preload" href="${url}" as="font"`);
  });

  it('no sheet repeats the stack', () => {
    for (const file of sheets) {
      if (file.endsWith('shell.css') || file.endsWith('fonts.css')) continue;
      const rules = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
      expect(rules, file).not.toMatch(/Cinzel'|Cinzel,|Georgia|--shell-serif,/);
    }
  });
});
