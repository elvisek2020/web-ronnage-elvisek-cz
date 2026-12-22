/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Static guards of the M5.1 banner stacking (styles/events.css): the event banner sits below the
 * P1.2 maintenance banner, and the target frame and the notices move below both. The layout itself
 * is checked in the browser (docs/modules/client-events.md).
 */
const css = readFileSync(new URL('./styles/events.css', import.meta.url), 'utf8');

/** The declaration block of the first rule whose selector starts with `selector {`. */
function rule(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('\n}', start));
}

describe('event banner stacking (M5.1)', () => {
  it('starts the event stack below the maintenance banner when it is visible', () => {
    expect(rule('.screen--world[data-maintenance-banner]')).toContain(
      '--events-top: var(--maintenance-banner-h);',
    );
    expect(rule('.event-banner')).toContain('top: calc(52px + var(--events-top));');
    expect(rule('.screen--world[data-event-banner][data-event-reward]')).toContain(
      '--event-stack-h: calc(var(--event-banner-h) + var(--event-reward-h));',
    );
  });

  it('moves the target frame and the notices below the maintenance banner and the event stack', () => {
    const selector = '.screen--world:is([data-event-banner], [data-event-reward])';
    expect(rule(`${selector} .hud__target.hud__target`)).toContain(
      'top: calc(52px + var(--events-top) + var(--event-stack-h));',
    );
    expect(css).toContain(`${selector} .hud__notice.hud__notice,`);
    expect(css).toContain('top: calc(84px + var(--events-top) + var(--event-stack-h));');
    expect(css).toContain('top: calc(144px + var(--events-top) + var(--event-stack-h));');
  });

  it('moves the skill book below the event stack and, when narrow, below the target frame', () => {
    const selector = '.screen--world:is([data-event-banner], [data-event-reward])';
    expect(rule(`${selector} .hud__skills.hud__skills`)).toContain(
      '52px + var(--events-top) + var(--event-stack-h) + 6px + var(--skills-narrow) * 142',
    );
  });

  it('keeps the banner height constant (the reserved height matches)', () => {
    expect(rule('.event-banner')).toContain('height: calc(var(--event-banner-h) - 6px);');
    expect(rule('.event-banner__contribution--empty')).toContain('visibility: hidden;');
  });
});
