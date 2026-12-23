import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** M6.1 (docs/milestones/M6-UI.md §11): layout rules of the tracker and the completion lane. */
const css = readFileSync(new URL('./quest-hud.css', import.meta.url), 'utf8').replace(/\s+/gu, ' ');

describe('quest-hud.css (M6.1)', () => {
  it('ends the right column 4 px above the vitals row, on the tokens of the bottom cluster', () => {
    expect(css).toContain(
      'bottom: calc( 40px + var(--cluster-stacked, 0px) * 8 + var(--bar-h, 60px) + var(--vital-bar-gap, 7px) + var(--medal, 42px) + 4px );',
    );
    expect(css).toContain(
      'width: clamp(216px, calc(var(--hud-width, 1280px) * 0.15), 280px); min-height: 28px;',
    );
  });

  it('folds the tracker under the waystone panel and hides it behind the windows', () => {
    expect(css).toContain(
      '.hud__right:has(.travel-panel:not([hidden])) .quest-tracker__list { display: none; }',
    );
    expect(css).toContain(
      '.screen--world:has(.rl-frame:not([hidden])) .quest-tracker, .quest-tracker.is-covered { visibility: hidden; }',
    );
  });

  it('leaves one line of the first quest at a waystone, also in the column of 1280 × 720', () => {
    expect(css).toContain(
      '.hud__right:has(.travel-panel:not([hidden])) .has-lead .quest-tracker__brief { display: flex; }',
    );
    expect(css).toContain(
      '@container hud-right (height < 300px) { .hud__right > .travel-panel:not([hidden]) ~ .quest-tracker { display: none; } }',
    );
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
