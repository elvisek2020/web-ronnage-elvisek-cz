import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Static guards for the M4.5 UI scale (`.hud { zoom: var(--ui-scale) }`). Viewport units inside the
 * zoomed HUD are not divided by the zoom, so widths that must fit the screen divide them by
 * `--ui-scale` themselves (M4.8.1 review F1, F2). The layout itself is checked in the browser.
 */
function css(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

/** The declaration block of the first rule whose selector is exactly `selector`. */
function rule(source: string, selector: string): string {
  const start = source.indexOf(`\n${selector} {`);
  expect(start, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf('\n}', start));
}

describe('HUD sizes under the UI scale', () => {
  it('keeps the controls hint clear of the version label at any scale', () => {
    const hint = rule(css('./hud.css'), '.hud__hint');
    expect(hint).toContain('max-width: min(calc(100vw / var(--ui-scale, 1) - 180px), 780px);');
  });

  it('sizes the orb cluster from the local HUD width and keeps its right edge on screen', () => {
    const cluster = rule(css('./styles/orbs.css'), '.combat-hud');
    expect(cluster).toContain('--hud-width: calc(100vw / var(--ui-scale, 1));');
    expect(cluster).toMatch(/--fit: calc\(\(var\(--hud-width\) - var\(--chat-edge\)/);
    const tokens = [
      ['--orb-size', '--orb-max'],
      ['--slot-size', '--slot-max'],
      ['--slot-gap', '--slot-gap-max'],
      ['--bar-pad', '--bar-pad-max'],
      ['--cluster-gap', '--cluster-gap-max'],
    ];
    for (const [token, max] of tokens) {
      expect(cluster, token).toMatch(
        new RegExp(`${token}: max\\(\\d+px, min\\(var\\(${max}\\), \\d+ \\* var\\(--fit\\)\\)\\);`),
      );
    }
    expect(cluster.replace(/\s+/g, ' ')).toContain(
      'min(calc(var(--chat-edge) + var(--cluster-half)), calc(100% - var(--cluster-half) - 8px))',
    );
  });

  it('wraps the orb text by the orb size (container queries), not by the window width', () => {
    const source = css('./styles/orbs.css');
    expect(rule(source, '.orb')).toContain('container-type: inline-size;');
    expect(source).toMatch(/@container \(width < \d+px\) \{\s+\.orb__label \{\s+display: none;/);
  });
});
