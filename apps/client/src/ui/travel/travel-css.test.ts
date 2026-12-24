import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** M4.13 (docs/milestones/M4.13.md §5.1, §5.2): layout rules of travel.css (measured in a browser). */
const css = readFileSync(new URL('./travel.css', import.meta.url), 'utf8').replace(/\s+/gu, ' ');

describe('travel.css (M4.13)', () => {
  it('waystone panel: up to 300 px, the 184 px column beside the skill book or the character window', () => {
    expect(css).toContain(
      '.screen--world:not(:has(.character-window:not([hidden]))):not(:has(.hud__skills:not([hidden]))) .travel-panel { width: clamp(184px, calc(var(--hud-width, 100vw) * 0.235), 300px); }',
    );
    expect(css).toMatch(/\.travel-panel__map \{[^}]*align-self: center;/u);
  });

  it('waystone panel: away while a dialogue or trade window is open (M6)', () => {
    expect(css).toContain(
      '.screen--world:has(.rl-frame:not([hidden])) .travel-panel { display: none; }',
    );
  });

  it('waystone panel: a short column hides the hint and lowers the rows; all rows share one box', () => {
    expect(css).toContain(
      '--travel-roomy: clamp(0px, calc((var(--travel-room) - 430px) * 1000), 1px);',
    );
    expect(css).toMatch(
      /\.travel-panel__hint \{[^}]*max-height: min\(6em, calc\(var\(--travel-roomy\) \* 1000\)\);/u,
    );
    expect(css).toMatch(
      /\.travel-panel__go \{[^}]*padding: var\(--travel-row-y\) var\(--travel-row-x\); border: 1px solid/u,
    );
    expect(css).toMatch(
      /\.travel-panel__more \{[^}]*padding: var\(--travel-row-y\) var\(--travel-row-x\); border: 1px solid/u,
    );
  });

  it('waystone panel: a target stays readable while the stones recharge (M6.3)', () => {
    const disabled = /\.travel-panel__go:disabled \{([^}]*)\}/u.exec(css)?.[1] ?? '';
    expect(disabled).toContain('cursor: default;');
    expect(disabled).not.toContain('opacity');
  });

  it('waystone panel: with hardly any room the map button leaves its place to the stones (M6.3)', () => {
    expect(css).toMatch(
      /@container hud-right \(height < 226px\) \{ \.travel-panel__map \{ display: none; \}/u,
    );
  });

  it('waystone panel: only the narrow, short column hides the kind in the title, visually', () => {
    expect(css).toMatch(
      /\.travel-panel__kind \{ display: inline-block; max-width: max\(1px, calc\(var\(--travel-roomy\) \* 1000\)\);/u,
    );
    expect(css).toContain(
      '.screen--world:not(:has(.character-window:not([hidden]))):not(:has(.hud__skills:not([hidden]))) .travel-panel__kind { display: inline; max-width: none; margin: 0; clip-path: none; white-space: normal; }',
    );
  });

  it('channel bar: centred on the bottom block (action bar and window buttons)', () => {
    expect(css).toContain(
      'calc(var(--channel-axis) + (var(--menu-block, 199px) - var(--basics-block, 109px)) / 2)',
    );
  });

  it('nameplate of a stone: never takes the mouse, undiscovered has a hollow mark', () => {
    expect(css).toMatch(/\.nameplate\.nameplate--waystone \{[^}]*pointer-events: none;/u);
    expect(css).toMatch(
      /\.nameplate--waystone-unknown \.nameplate__waystone::before \{ background: transparent; \}/u,
    );
  });
});
