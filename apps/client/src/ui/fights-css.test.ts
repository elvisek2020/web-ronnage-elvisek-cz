import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Static guards for styles/fights.css; how it looks is checked in the browser. */
const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const fights = read('./styles/fights.css');
const block = (source: string, selector: string) => {
  const start = source.indexOf(`\n${selector} {`);
  expect(start, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf('\n}', start));
};

describe('styles of the fights', () => {
  it('a cast of the target moves nothing: it takes the row of „Cílí na tebe!“, which is always kept', () => {
    expect(read('./combat-hud.ts')).toMatch(
      /className: 'target__now' \}, targetLine, targetCast\.element\);/,
    );
    expect(block(fights, '.target__now')).toContain('min-height: 17px;');
    expect(block(fights, '.target__now > *')).toContain('grid-area: 1 / 1;');
    expect(block(fights, '.target__now:has(> .cast-bar:not([hidden])) > .target__line')).toContain(
      'visibility: hidden;',
    );
    // The notices under the frame do not ask for a cast either.
    expect(read('./hud.css')).not.toContain('--target-cast');
  });

  it('the frame grows with a long name, never with what comes and goes in a fight', () => {
    const hud = read('./hud.css');
    // „Prastarý kamenokrunýř“ stood on two lines and its level as well, so the notices lay over the frame.
    const frame = block(hud, '.hud__target');
    for (const line of ['min-width: 240px;', 'width: max-content;', 'max-width: 300px;'])
      expect(frame).toContain(line);
    expect(block(hud, '.target__level')).toContain('white-space: nowrap;');
    expect(block(fights, '.target__now,\n.effect-row--target')).toContain('contain: inline-size;');
  });

  it('the name of an area and the notices never lie over each other in a low window', () => {
    const nav = read('./styles/nav.css');
    const low = nav.slice(nav.indexOf('@media (max-height: 800px)'));
    // 58 px + the target frame + 74 px of the name + 8 px, less the 84 px where a notice stands.
    expect(low).toMatch(
      /:has\(\.nav-banner--visible\) \{\s+--under-area: calc\(56px \+ var\(--target-frame-h\)\);/,
    );
    const hud = read('./hud.css');
    expect(hud).toContain('margin-top: var(--under-area, 0px);');
    expect(hud).toContain(
      'margin-top: max(50px + var(--target-effects, 0px), var(--under-area, 0px));',
    );
  });

  it('a call has one sign: the same diamond over the place and as the dot of the other page', () => {
    const pages = read('./styles/hotbar-pages.css');
    const dot = block(pages, ".bar-dot[data-state='calls']::before");
    const slot = block(fights, '.action-slot.action-slot--skill.action-slot--calls::after');
    for (const line of [
      'width: 8px;',
      'height: 8px;',
      'background: #fff3c4;',
      'transform: rotate(45deg);',
    ]) {
      expect(dot).toContain(line);
      expect(slot).toContain(line);
    }
  });

  it('the diamond of a calling skill stands in the middle, though a painted icon has a ring of its own there', () => {
    // `.action-slot:has(> .art-icon--painted)::after` of gauges.css counts two classes and lays it over the whole place.
    expect(read('./styles/gauges.css')).toContain('.action-slot:has(> .art-icon--painted)::after');
    const selector = /\n(\S*action-slot--calls\S*)::after \{/.exec(fights)![1]!;
    expect(selector.match(/\./g)!.length).toBeGreaterThan(2);
    const notch = block(fights, `${selector}::after`);
    for (const line of ['inset: -5px auto auto calc(50% - 4px);', 'border-radius: 1px;'])
      expect(notch).toContain(line);
    // Its own shadow, not the ring of the icon.
    expect(notch).toContain('box-shadow:');
  });

  it('„Uhni!“ does not move when an own cast begins or ends', () => {
    // The own cast bar is in the flow of the centre, the row of the vitals under it stays where it is.
    const hud = read('./combat-hud.ts');
    expect(/const vitals = el\(([\s\S]*?)\n {2}\);/.exec(hud)![1]).toContain('dodge,');
    expect(block(fights, '.vitals')).toContain('position: relative;');
    // Over the place of the cast bar: 18 px, and its picture stands out of it.
    expect(block(fights, '.dodge-word')).toContain('calc(100% + var(--vital-bar-gap) + 26px)');
  });

  it('a word over a creature clears its name plate from every distance of the camera', () => {
    const words = block(fights, '.floating-text--broken,\n.floating-text--held');
    expect(words).toContain('padding-bottom: 72px;');
    expect(words).toContain('z-index: 9999 !important;');
  });
});
