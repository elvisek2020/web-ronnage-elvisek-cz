import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** M6-UI.md §3, §5, §17: rules of the „Runová kniha“ sheets that a browser would not complain about. */
const dir = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const read = (path: string) => readFileSync(dir(path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const SHEETS = [
  './ledger.css',
  '../npc/npc-dialogue.css',
  '../shop/shop.css',
  // M6.1
  '../quests/quest-parts.css',
  '../quests/quest-page.css',
  '../quests/quest-window.css',
  '../quests/quest-hud.css',
  // M4.19
  '../fame/fame.css',
];

describe('sheets of the dialogue and trade windows', () => {
  it('switch by the room only and never use viewport units (UI scale)', () => {
    for (const sheet of SHEETS) {
      const css = read(sheet);
      // A length of the whole screen is in local px only after the division by the UI scale.
      expect(css.replaceAll('100vh / var(--ui-scale, 1)', ''), sheet).not.toMatch(
        /\d(?:vw|vh|dvh|svh)\b/,
      );
      expect(css.match(/@media [^{]+/g) ?? [], sheet).toEqual(
        expect.arrayContaining([expect.stringContaining('prefers-reduced-motion')]),
      );
      for (const media of css.match(/@media [^{]+/g) ?? []) {
        expect(media, sheet).toContain('prefers-reduced-motion');
      }
      for (const query of css.match(/@container [^{]+/g) ?? []) {
        expect(query, sheet).toMatch(/rl-room|quest-moments|hud-right/);
      }
    }
  });

  it('use nothing that is slow over the running world', () => {
    for (const sheet of SHEETS) {
      expect(read(sheet), sheet).not.toMatch(/(?:^|[\s;{])(?:backdrop-)?filter:|mix-blend-mode/);
    }
  });

  it('animate only for players who want motion', () => {
    for (const sheet of SHEETS) {
      const css = read(sheet);
      const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
      expect(css.slice(0, start), sheet).not.toMatch(/\banimation:/);
    }
  });

  it('hold their size against the shared frame, whatever order the sheets load in', () => {
    expect(read('../npc/npc-dialogue.css')).toContain('.rl-frame.npc-dialogue {');
    expect(read('../shop/shop.css')).toContain('.rl-frame.shop-window {');
    expect(read('../quests/quest-window.css')).toContain('.rl-frame.quest-window {');
    expect(read('../fame/fame.css')).toContain('.rl-frame.fame-window {');
  });

  /** M6.5: the fourth tab makes the window higher, never the portrait smaller; where „Odejít“ goes, × is a finger wide. */
  it('the talk has room for the tab of a keeper', () => {
    const css = read('../npc/npc-dialogue.css');
    expect(css).toMatch(/\.is-keeper \{\s*--fourth: calc\(var\(--tap\) \+ 5px\);/);
    for (const height of ['--min-h', '--page-h']) {
      expect(css).toContain(`min(var(${height}) + var(--fourth), `);
    }
    expect(css).toMatch(/\.dlg-tab\[hidden\] \{\s*display: none;/);
    expect(css).toMatch(/> \.rl-close::after \{[^}]*width: max\(100%, var\(--tap\)\);/);
  });

  /** M4.20: `--tap` is a finger at every size of the interface. */
  it('a finger hits the tabs, the rows and the buttons of the talk', () => {
    const block = (sheet: string, selector: string) =>
      read(sheet).split(`\n${selector} {`)[1]?.split('}')[0] ?? '';
    const talk = '../npc/npc-dialogue.css';
    expect(block(talk, '.rl-frame.npc-dialogue')).toContain(
      '--tap: calc(48px / var(--ui-scale, 1));',
    );
    expect(read(talk).match(/--tap:/g)).toHaveLength(1);
    for (const [sheet, selector] of [
      [talk, '.dlg-tab'],
      [talk, '.rl-choice'],
      ['../quests/quest-page.css', '.dlg-actions .rl-btn'],
    ] as const) {
      expect(block(sheet, selector), selector).toContain('min-height: var(--tap);');
    }
  });

  it('no script writes markup or style attributes (CSP)', () => {
    for (const folder of ['.', '../npc', '../shop', '../quests', '../fame']) {
      const files = readdirSync(dir(folder)).filter((file) => /(?<!\.test)\.ts$/.test(file));
      for (const file of files) {
        const code = read(`${folder}/${file}`);
        expect(code, file).not.toMatch(/innerHTML|insertAdjacentHTML|\bstyle:|'style'/);
      }
    }
  });
});
