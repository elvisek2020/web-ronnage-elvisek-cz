import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * M4.10 (§8.3) merge review: the rarity edge and icon colour of item slots must beat the base
 * `.action-slot` rule of gauges.css, which loads later in the cascade (combat-hud.ts imports
 * './action-bar', and so hotbar-items.css, before './styles/gauges.css'). Equal specificity would
 * lose, so the item rule needs a higher one. The look itself is checked in the browser.
 */
function css(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

/** Class count of a simple compound selector such as `.a.b` (enough for these rules). */
const classCount = (selector: string) => selector.match(/\.[a-z0-9_-]+/gi)?.length ?? 0;

describe('action bar item slot colours', () => {
  const items = css('./styles/hotbar-items.css');
  const gauges = css('./styles/gauges.css');

  it('loads gauges.css after the action bar styles', () => {
    const hud = css('./combat-hud.ts');
    const bar = hud.indexOf("from './action-bar'");
    const gaugesImport = hud.indexOf("import './styles/gauges.css'");
    expect(bar).toBeGreaterThanOrEqual(0);
    expect(gaugesImport).toBeGreaterThan(bar);
    expect(css('./action-bar.ts')).toContain("import './styles/hotbar-items.css'");
  });

  it('colours the item slot with a selector stronger than the base slot rule', () => {
    expect(gauges).toMatch(/\n\.action-slot \{[^}]*border: 1px solid[^}]*color: var\(--hud-fg\)/);
    const match = /\n([^\n{]*action-slot--item) \{([^}]*)\}/.exec(items);
    expect(match, 'item slot rule').not.toBeNull();
    const [, selector = '', body = ''] = match ?? [];
    expect(classCount(selector)).toBeGreaterThan(classCount('.action-slot'));
    expect(body).toContain('var(--rarity-color');
    expect(body).toMatch(/\bborder-color:/);
    expect(body).toMatch(/\bcolor:/);
  });

  it('points to the stylesheet that really holds the bar layout', () => {
    expect(items).not.toContain('orbs.css');
  });
});
