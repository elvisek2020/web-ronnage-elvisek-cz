import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** The rules of the „Runová kniha“ sheets (`ui/ledger/ledger-css.test.ts`) for the window of the chests. */
const dir = fileURLToPath(new URL('.', import.meta.url));
const read = (file: string) =>
  readFileSync(`${dir}/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const css = read('chest.css');

describe('sheet of the window of the chests', () => {
  it('goes by the room, not by the screen, and by nothing that is slow over the world', () => {
    expect(css).not.toMatch(/\d(?:vw|vh|dvh|svh)\b/);
    expect(css).not.toMatch(/(?:^|[\s;{])(?:backdrop-)?filter:|mix-blend-mode|\banimation:/);
    for (const media of css.match(/@media [^{]+/g) ?? [])
      expect(media).toContain('prefers-reduced-motion');
    const queries = css.match(/@container [^{]+/g) ?? [];
    expect(queries.length).toBeGreaterThan(3);
    for (const query of queries) expect(query).toContain('rl-room');
    // Against the size of the frame and of the shop, whatever order the sheets load in.
    expect(css).toContain('.rl-frame.chest-window {');
  });

  it('a finger gets places of 44 px, and never a hidden button by its display', () => {
    // `--tap` itself and the parts of every window are in ../touch/touch.css.
    expect(css.match(/min-height: var\(--tap\)/g)).toHaveLength(2);
    expect(css).toMatch(
      /\.is-touch \.chest-window \.shop-bag \.shop-grid \{[^}]*max\(44px, var\(--tap\)\)/,
    );
    // Whatever is laid out as a flex box must still obey `hidden`.
    for (const name of ['.chest-rule', '.chest-gold', '.chest-search__wipe'])
      expect(css).toContain(`${name}[hidden]`);
  });

  it('says where a thing goes also where the bag covers the chest, and fits the width of a phone', () => {
    const narrow = css.slice(css.indexOf('@container rl-room (max-width: 1000px) {'));
    expect(narrow).toMatch(/^@[^@]*\.chest-window \.deal-kind \{\s*display: block;/);
    // The layout of an upright tablet would tear a phone apart.
    expect(css).toContain('(min-width: 561px) and (max-width: 1000px) and (min-height: 760px)');
    expect(css).toContain("'head' auto 'strip' auto 'wares'");
  });

  it('no script writes markup or style attributes (CSP)', () => {
    for (const file of readdirSync(dir).filter((name) => /(?<!\.test)\.ts$/.test(name)))
      expect(read(file), file).not.toMatch(/innerHTML|insertAdjacentHTML|\bstyle:|'style'/);
  });
});
