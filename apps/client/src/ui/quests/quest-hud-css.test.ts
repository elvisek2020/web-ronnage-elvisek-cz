import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** M6.1 (docs/milestones/M6-UI.md §11): layout rules of the tracker and the completion lane. */
const css = readFileSync(new URL('./quest-hud.css', import.meta.url), 'utf8').replace(/\s+/gu, ' ');

describe('quest-hud.css (M6.1)', () => {
  it('ends the right column 4 px above the vitals row, on the tokens of the bottom cluster', () => {
    expect(css).toContain(
      'bottom: max( var(--topright-floor, 0px), calc( var(--cluster-floor, 40px) + var(--cluster-stacked, 0px) * 8 + var(--bar-h, 60px) + var(--vital-bar-gap, 7px) + var(--medal, 42px) + 4px ) );',
    );
    expect(css).toContain('width: var(--tracker-w, 216px); min-height: 28px;');
  });

  it('shows one line of the first quest in every place but the list, and never hides it (M4.18)', () => {
    for (const place of ['line', 'dock', 'foot']) {
      const rules = (part: string, body: string) =>
        new RegExp(
          `\\.quest-tracker:is\\([^)]*\\[data-place='${place}'\\][^)]*\\)[^{]*${part} \\{ ${body}; \\}`,
          'u',
        ).test(css);
      expect(rules('\\.quest-tracker__brief', 'display: flex')).toBe(true);
      expect(rules('\\.quest-tracker__list', 'display: none')).toBe(true);
    }
    // Only the rows above the bars go behind a window; the tracker itself never does.
    expect(css.match(/[^}]*\{ visibility: hidden; \}/gu)?.map((rule) => rule.trim())).toEqual([
      expect.stringMatching(/\.loot-toasts \{ visibility: hidden; \}$/u),
    ]);
    expect(css).not.toContain('is-covered');
  });

  it('scrolls what does not fit after the last rows folded, nothing is cut away', () => {
    expect(css).toContain('.qt.is-short .qt__goals { display: none; }');
    expect(css).toMatch(/\.quest-tracker__list \{[^}]*overflow-x: hidden;/u);
    expect(css).not.toMatch(/\.quest-tracker__list \{[^}]*overflow: hidden;/u);
    const tracker = readFileSync(new URL('./tracker.ts', import.meta.url), 'utf8');
    expect(tracker).toContain("'quest-tracker__list rl-scroll'");
    expect(tracker).not.toContain('row.element.hidden = ');
  });

  it('leaves the line its place at a waystone in the column of 1280 × 720', () => {
    const travel = readFileSync(new URL('../travel/travel.css', import.meta.url), 'utf8');
    expect(travel.replace(/\s+/gu, ' ')).toContain(
      '@container hud-right (300px <= height < 342px) { .travel-panel__map { display: none; } }',
    );
  });

  it('ends the band of a finished quest above the portrait of an open talk', () => {
    expect(css).toMatch(
      /\.screen--world:has\(\.rl-frame:not\(\[hidden\]\)\) \.quest-complete \{ top: 56px; flex-direction: row;/u,
    );
  });

  it('never takes a click for a finished quest', () => {
    expect(css).toMatch(/\.quest-moments \{[^}]*pointer-events: none; \}/u);
  });
});
