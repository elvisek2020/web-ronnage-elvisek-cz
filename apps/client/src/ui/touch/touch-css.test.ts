/** The sheets of the touch control (docs/modules/client-touch.md): nothing of them may reach a computer. */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../../', import.meta.url));
const read = (file: string) =>
  readFileSync(`${src}/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every selector of a sheet, those in media and container queries, too. */
const selectors = (css: string): string[] =>
  [...css.matchAll(/([^{};]+)\{/g)]
    .map(([, head = '']) => head.trim())
    .filter((head) => !head.startsWith('@'))
    .flatMap((head) => head.split(/,(?![^(]*\))/))
    .map((one) => one.replace(/\s+/g, ' ').trim());

describe('sheets of the touch control', () => {
  it('stand under the mode, so a computer never sees them', () => {
    const touch = selectors(read('ui/touch/touch.css'));
    expect(touch.length).toBeGreaterThan(5);
    expect(touch.filter((one) => !/^html\.is-touch(?![\w-])/.test(one))).toEqual([]);
    const keyboard = selectors(read('ui/touch/keyboard.css'));
    expect(keyboard.filter((one) => !/^html\.has-keyboard(?![\w-])/.test(one))).toEqual([]);
  });

  it('the mode is a class of the page, never of a window', () => {
    const sheets = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) =>
      file.endsWith('.css'),
    );
    const own = sheets.flatMap((file) =>
      selectors(read(file))
        .filter((one) => one.includes('is-touch'))
        .filter((one) => !/^(?:html)?(?:\.is-touch|:not\(\.is-touch\))/.test(one))
        .map((one) => `${file}: ${one}`),
    );
    expect(own).toEqual([]);
  });

  it('the least size is 44 px of the screen at every size of the interface, and comes last', () => {
    expect(read('ui/touch/touch.css')).toContain(
      '--tap: max(36px, calc(44px / var(--ui-scale, 1)));',
    );
    const imports = [...read('main.ts').matchAll(/^import .*?'(\.[^']+)';$/gm)].map(([, at]) => at);
    // Behind it only the sheets of a phone.
    const after = imports.slice(imports.indexOf('./ui/touch/touch.css') + 1);
    expect(imports).toContain('./ui/touch/touch.css');
    expect(after.filter((file) => !file?.startsWith('./ui/touch/phone/'))).toEqual([]);
    expect(after.at(-1)).toBe('./ui/touch/phone/phone.css');
  });

  it('a sheet of a phone reaches only a phone, or what exists only there', () => {
    const own =
      /^(?:html\.is-phone(?![\w-])|:?(?:is\()?\.(?:phone-|round--outer|round__count|turn-sign))/;
    const sheets = readdirSync(`${src}/ui/touch/phone`).filter((file) => file.endsWith('.css'));
    expect(sheets).toContain('phone.css');
    for (const file of sheets)
      expect(
        selectors(read(`ui/touch/phone/${file}`)).filter(
          (one) => !own.test(one) && !/^(?:\d|from$|to$)/.test(one),
        ),
        file,
      ).toEqual([]);
  });

  it('the edges of a tablet are zero on a computer', () => {
    const page = read('ui/touch/page.css');
    for (const name of ['safe-t', 'safe-r', 'safe-b', 'safe-l', 'kb', 'window-buttons'])
      expect(page, name).toContain(`--${name}: 0px;`);
    // Set only in the mode; every other rule of the sheet stands under it, too.
    expect(page).toContain(
      '--safe-b: calc(env(safe-area-inset-bottom, 0px) / var(--ui-scale, 1));',
    );
    expect(
      selectors(page).filter((one) => !/^(?::root$|html\.is-touch(?![\w-]))/.test(one)),
    ).toEqual([]);
    expect(readFileSync(`${src}/../index.html`, 'utf8')).toMatch(/viewport-fit=cover"/);
    // What covers the whole page goes back out over those edges.
    for (const [file, name] of [
      ['ui/styles/gauges.css', '.low-hp-vignette'],
      ['ui/styles/hazard.css', '.hazard-edge'],
      ['ui/styles/maintenance.css', '.maintenance-screen'],
      ['ui/styles/world-loading.css', '.world-loading'],
      ['ui/ledger/ledger.css', '.rl-scrim'],
      ['ui/travel/travel.css', '.travel-veil'],
    ] as const)
      expect(read(file).replace(/\s+/g, ' '), name).toContain(
        `${name} { position: absolute; inset: var(--whole-page, 0);`,
      );
  });
});
