import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Static guards for the M4.5 UI scale (`.hud { zoom: var(--ui-scale) }`). Viewport units inside the
 * zoomed HUD are not divided by the zoom, so widths that must fit the screen divide them by
 * `--ui-scale` themselves (M4.8.1 review F1, F2). M4.9: the 10-slot bar (styles/gauges.css)
 * stacks under the lifted chat column when the room beside it is too small. M4.11: horizontal HP /
 * MP bars above the bar, window buttons beside it, the top-left column and its `--topleft-bottom`
 * token (styles/hud-layout.css). M4.13: the vitals row over the bar and the window buttons, the
 * bigger chat of a fixed size. The layout itself is checked in the browser.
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

const flat = (text: string) => text.replace(/\s+/g, ' ');

/** M6.7 (docs/milestones/M6.7.md §5 B): the numbers of the layout for fingers; how they lie shows `tools/touch-check`. */
describe('HUD for fingers', () => {
  const TOUCH = 'html.is-touch .screen--world';
  const gauges = flat(rule(css('./styles/gauges.css'), TOUCH));

  it('the height is what one sees, without the bars and tabs of Safari', () => {
    expect(gauges).toContain('--hud-height: calc(100dvh / var(--ui-scale, 1) - ');
  });

  it('the switch of the pages stands beside the bar, the two basic actions under the thumbs', () => {
    expect(gauges).toContain('--basics-block: 0px;');
    expect(gauges).toContain('--left-floor: calc(var(--tap) + 26px - var(--safe-b, 0px));');
    const pages = css('./styles/hotbar-pages.css');
    expect(rule(pages, 'html.is-touch .bar-page')).toContain(
      'width: calc(var(--page-switch) - 4px);',
    );
  });

  it('the round buttons are a third larger than first drawn and none lies on another', () => {
    const grid = css('./touch/action-grid.css');
    const sizeOf = (block: string) => Number(/--size: calc\((\d+) \*/.exec(block)?.[1] ?? 77);
    const circle = (id: string) => {
      const block = rule(grid, `.round--${id}`);
      const at = (side: string) =>
        Number(new RegExp(`${side}: (?:calc\\()?(\\d+)`).exec(block)?.[1]);
      const size = sizeOf(block);
      return { size, x: at('right') + size / 2, y: at('bottom') + size / 2 };
    };
    expect(sizeOf(rule(grid, '.round'))).toBe(77);
    const all = ['attack', 'next', 'take'].map(circle);
    expect(all.map(({ size }) => size)).toEqual([101, 77, 77]);
    for (const [n, a] of all.entries())
      for (const b of all.slice(n + 1))
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual((a.size + b.size) / 2 + 8);
    // 101 → 93 and 77 → 71 on an 11″ iPad and upright.
    expect(gauges).toContain('--thumb: calc(1px - 0.08 * var(--touch-small)');
    expect(flat(grid)).toContain('calc( var(--grid-bottom) + 221 * var(--thumb) + min(');
  });

  it('nothing to tap stands in the corner of iPadOS, whatever the size of the interface', () => {
    // Measured in the simulator: 48 px of the screen; 12 px is where the row (`.hud__meta`) begins.
    expect(flat(rule(css('./touch/stance-row.css'), '.stance'))).toContain(
      'calc(52px / var(--ui-scale, 1) - 12px - var(--safe-l, 0px) - 1000 * var(--cluster-stacked))',
    );
    // The row under the chat is as high as its buttons, so nothing of it reaches the chat at another size.
    expect(flat(css('./styles/controls.css'))).toContain(
      'bottom: calc(var(--left-floor) + var(--cluster-lift, 0px) - var(--tap) - 6px);',
    );
  });

  it('the round buttons step beside the minimap where they do not fit under it', () => {
    const grid = flat(css('./touch/action-grid.css'));
    expect(grid).toContain(
      '(var(--topright-bottom) + 8px + var(--grid-bottom) + 195 * var(--thumb) - var(--hud-height)) * 1000',
    );
    expect(grid).toContain('--grid-right: calc(12px + 220 * var(--grid-beside));');
  });

  it('the first steps stay readable over the area of the stick, which gives way first', () => {
    const stick = css('./touch/stick.css');
    expect(rule(stick, 'html.is-touch .stick-area')).toContain('flex: 0 100000 max(200px');
    // 48 px were left of a card of 105 on an iPad mini with the monitor on.
    expect(
      rule(stick, 'html.is-touch .hud__left:has(> .hud__tutorial:not(:empty)) > .stick-area'),
    ).toContain('min-height: 96px;');
  });

  it('the offer of a lower quality leaves the first steps free also upright', () => {
    // Frame 240 px in the middle, the card ends 20 px beside it (`.hud__tutorial`).
    expect(flat(css('./touch/slow-offer.css'))).toContain(
      '@media (orientation: portrait) { .hud__toast.slow-offer { max-width: 240px; }',
    );
    expect(flat(rule(css('./hud.css'), '.hud__tutorial'))).toContain('/ 2 - 140px)');
  });

  it('the chat is smaller only on a small page', () => {
    expect(gauges).toContain('clamp(0px, calc((1240px - var(--hud-width)) * 1000), 1px)');
    expect(gauges).toContain('clamp(0px, calc((720px - var(--hud-height)) * 1000), 1px)');
    expect(gauges).toContain('calc(360px - 40 * var(--touch-small))');
    expect(flat(rule(css('./styles/hud-layout.css'), TOUCH))).toContain(
      '--chat-h-max: calc(480px - 270 * var(--touch-small));',
    );
    // Lines are 19 px high: a place that reaches over the next one opens the menu of the wrong player.
    expect(flat(css('./chat/chat.css'))).toMatch(
      /button\.chat__name::before \{[^}]*inset: 0 -8px;/,
    );
  });
});

describe('HUD sizes under the UI scale', () => {
  const gauges = css('./styles/gauges.css');
  const tokens = flat(rule(gauges, '.screen--world'));

  it('sizes the cluster from the local HUD width (tokens shared on the world screen)', () => {
    // M6.7: without the edges a tablet keeps for itself (zero elsewhere, touch/page.css).
    expect(tokens).toContain(
      '--hud-width: calc(100vw / var(--ui-scale, 1) - var(--safe-l, 0px) - var(--safe-r, 0px));',
    );
    expect(tokens).toContain(
      '--hud-height: calc(100vh / var(--ui-scale, 1) - var(--safe-t, 0px) - var(--safe-b, 0px));',
    );
    expect(tokens).toContain('--cluster-floor: calc(40px - var(--safe-b, 0px));');
    expect(tokens).toContain('--left-floor: calc(50px - var(--safe-b, 0px));');
    // The full size itself is a token, so a touch layout can ask for bigger slots.
    expect(tokens).toContain('--slot-full: 46;');
    expect(tokens).toContain('--slot-gap-full: 5;');
    // Fix round 4: the stacking test asks for 8 px of air next to the chat (the cluster sits 14 px
    // inside the right edge), not the full 24 px of `--chat-air`.
    expect(tokens).toContain(
      '--cluster-room: calc(var(--hud-width) - var(--chat-w-legacy) - 34px);',
    );
    expect(tokens).toMatch(
      /--fit: calc\(\(var\(--hud-width\) - var\(--cluster-edge\) - var\(--cluster-air\)\) \/ var\(--cluster-full\)\);/,
    );
    const sized = [
      ['--slot-size', 'var\\(--slot-min\\)', '--slot-max', 'var\\(--slot-full\\)'],
      ['--slot-gap', '\\d+px', '--slot-gap-max', 'var\\(--slot-gap-full\\)'],
      ['--bar-pad', '\\d+px', '--bar-pad-max', '\\d+'],
    ];
    for (const [token, floor, max, full] of sized) {
      expect(tokens, token).toMatch(
        new RegExp(
          `${token}: max\\(${floor}, min\\(var\\(${max}\\), ${full} \\* var\\(--fit\\)\\)\\);`,
        ),
      );
    }
    // M4.11: the vitals row and the window buttons follow the slots too.
    expect(tokens).toContain('--bar-h: calc(var(--slot-size) + 2 * var(--bar-pad) + 2px);');
    // Round 2: the maxima are tokens, raised for big windows (media queries).
    expect(tokens).toContain('--vital-h: max(16px, min(var(--vital-max), 24 * var(--fit)));');
    expect(tokens).toContain('--medal: max(30px, min(var(--medal-max), 42 * var(--fit)));');
    expect(tokens).toContain('--menu-btn: calc(var(--slot-size) * 0.87);');
    expect(gauges).toMatch(
      /@media \(width >= 1600px\) \{\s+\.screen--world \{\s+--slot-max: \d+px;[\s\S]*?--vital-max: \d+px;/,
    );
    expect(gauges).toMatch(
      /@media \(width >= 1900px\) \{\s+\.screen--world \{\s+--slot-max: \d+px;/,
    );
    // 24 px of air between the chat and the cluster.
    expect(tokens).toContain('--chat-air: 24px;');
    expect(tokens).toContain('--chat-edge: calc(12px + var(--chat-w) + var(--chat-air));');
    expect(tokens).not.toContain('--gauge-h');
    expect(tokens).not.toContain('--gauge-w');
  });

  it('counts the window buttons in the full cluster width (M4.11)', () => {
    // M6.1: 519 px bar + a 10 px gap + the 189 px box of four (4 × 40 + 3 × 5 + 2 × 6 + 2).
    // M4.18: + the 109 px group of the basic actions (10 + 2 × 40 + 5 + 2 × 6 + 2).
    // R2.1: + the 22 px switch of the two pages at the end of the bar.
    expect(tokens).toContain('--cluster-full: 849;');
    expect(tokens).toContain('--cluster-min: calc(16.09 * var(--slot-min) + 78px);');
    expect(tokens).toContain('--page-switch: max(18px, min(22px, 22 * var(--fit)));');
    expect(tokens).toContain('--basics-count: 2;');
    expect(tokens).toContain(
      '--basics-block: calc( var(--menu-gap) + var(--basics-count) * var(--menu-btn) + (var(--basics-count) - 1) * var(--slot-gap) + 2 * var(--bar-pad) + 2px );',
    );
    expect(tokens).toContain('--menu-count: 4;');
    expect(tokens).toContain('--menu-gap: max(6px, min(10px, 10 * var(--fit)));');
    expect(tokens).toContain(
      '--menu-block: calc( var(--page-switch) + var(--menu-gap) + var(--menu-count) * var(--menu-btn) + (var(--menu-count) - 1) * var(--slot-gap) + 2 * var(--bar-pad) + 2px );',
    );
    expect(tokens).not.toContain('--cluster-gap');
    expect(tokens).toContain('--vital-bar-gap: 7px;');
    expect(tokens).toContain(
      'calc( var(--cluster-floor) + 53px - var(--left-floor) + var(--bar-h) + var(--medal) - (1px - var(--cluster-stacked)) * 100000 )',
    );
  });

  it('keeps one row of 10 slots, stacking under the chat when the room beside it is too small', () => {
    expect(tokens).toContain('--bar-slots: 10;');
    // M4.18: at a big UI scale the slots may go under 30 local px, never under 34 px of the screen.
    // R2.1: 29 instead of 30, so that the switch of the pages stacks no window that did not stack before.
    expect(tokens).toContain('--slot-min: clamp(24px, calc(34px / var(--ui-scale, 1)), 29px);');
    const least = (slot: number, rest: number) => 16.09 * slot + rest;
    expect(least(29, 78)).toBeLessThan(least(30, 60) + 3);
    // 1280 × 720 at UI scale 1.4: 914 px of HUD, the chat 400, 34 px of air.
    expect(least(34 / 1.4, 78)).toBeLessThan(1280 / 1.4 - 400 - 34);
    expect(tokens).toContain(
      '--cluster-stacked: clamp(0px, calc((var(--cluster-min) - var(--cluster-room)) * 1000), 1px);',
    );
    expect(tokens).toContain(
      '--cluster-edge: max(8px, calc(var(--chat-edge) - var(--cluster-stacked) * 100000));',
    );
    const cluster = flat(rule(gauges, '.combat-hud'));
    // M4.11, M4.18: the bar's centre is the anchor, the basic actions are attached on its left, the
    // window button frame on its right.
    // Round 2: the right-edge limit wins (the window buttons never leave the screen).
    expect(cluster).toContain(
      'left: min( max(50%, calc(var(--cluster-edge) + var(--cluster-left))), calc(100% - var(--cluster-right) - var(--cluster-air)) );',
    );
    expect(cluster).toContain('--cluster-left: calc(var(--basics-block) + var(--bar-width) / 2);');
    expect(cluster).toContain('--cluster-right: calc(var(--bar-width) / 2 + var(--menu-block));');
    expect(cluster).not.toContain('gap:');
    expect(cluster).toContain('transform: translateX(calc(-1 * var(--cluster-left)));');
    expect(cluster).toContain('var(--bar-slots) * var(--slot-size)');
    expect(cluster).not.toMatch(/\b5 \* var\(--slot-size\)/);
    // The left column and the chat list rise by the same lift while stacked.
    expect(rule(css('./hud.css'), '.hud__left')).toContain(
      'bottom: calc(var(--left-floor, 50px) + var(--left-lift, 0px));',
    );
    const layout = flat(css('./styles/hud-layout.css'));
    expect(layout).toContain('--left-lift: calc(var(--cluster-lift, 0px) + var(--perf-h, 0px));');
    expect(layout).toContain('var(--hud-height) - var(--left-floor) - var(--left-lift)');
  });

  it('runs the vitals row over the bar and the groups beside it (M4.13, M4.18)', () => {
    expect(flat(rule(gauges, '.combat-hud'))).toContain(
      '--row-width: calc(var(--basics-block) + var(--bar-width) + var(--row-tail));',
    );
    const center = flat(rule(gauges, '.combat-hud__center'));
    expect(center).toContain('width: var(--row-width);');
    // The window buttons keep their place next to the bar, under the row's right end.
    expect(center).toContain('margin-right: calc(-1 * var(--row-tail));');
    // Under fingers it ends with the switch of the pages instead.
    expect(tokens).toContain('--row-tail: var(--menu-block);');
    expect(tokens).toContain('--cluster-air: 14px;');
    expect(center).toContain('margin-left: calc(-1 * var(--basics-block));');
    expect(center).toContain('flex: none;');
    expect(center).toContain('align-items: center;');
    const bar = rule(gauges, '.combat-hud__center > .action-bar');
    expect(bar).toContain('align-self: flex-start;');
    expect(bar).toContain('margin-left: var(--basics-block);');
    expect(rule(gauges, '.vitals')).toContain('width: 100%;');
    // The own effect icons take the 28 % of the same row left of the centred 44 % cast bar.
    expect(flat(rule(css('./styles/skills.css'), '.effect-row--self'))).toContain(
      'calc(var(--row-width) * 0.28)',
    );
    const layout = css('./styles/hud-layout.css');
    // The window button tooltips open above the row, never over the MP bar.
    expect(flat(rule(layout, '.hud-menu__tip'))).toContain(
      'bottom: calc( 100% + (var(--bar-h, 60px) - var(--menu-btn, 40px)) / 2 + var(--vital-bar-gap, 7px) + var(--medal, 42px) + 4px );',
    );
  });

  it('turns the page without a change of size or place (R2.1)', () => {
    const pages = css('./styles/hotbar-pages.css');
    // Switch and dots hang on the bar, they take no part in its row.
    for (const part of ['.bar-page', '.bar-dots'])
      expect(rule(pages, `\n${part}`)).toContain('position: absolute;');
    const second = rule(pages, ".action-bar[data-page='2']");
    expect(second.match(/^\s+[\w-]+(?=:)/gm)?.map((name) => name.trim())).toEqual([
      'border-color',
      'background',
    ]);
    // The dots stand in the 7 px under the vitals row.
    expect(rule(pages, '\n.bar-dots')).toContain('height: 4px;');
  });

  it('widens the chat only into the room left of the centred bar (M4.13)', () => {
    expect(tokens).toContain('--chat-w-legacy: max(260px, min(400px, 40vw));');
    expect(tokens).toContain(
      '--chat-w: max( var(--chat-w-legacy), min( 640px, calc(var(--hud-width) / 2 - var(--bar-width-max) / 2 - var(--basics-block-max) - 36px) ) );',
    );
    expect(tokens).toContain(
      '--bar-width-max: calc( var(--bar-slots) * var(--slot-max) + (var(--bar-slots) - 1) * var(--slot-gap-max) + 2 * var(--bar-pad-max) + 2px );',
    );
    // The stacking test never reads the new width (no cycle, no flip).
    expect(/--cluster-room: [^;]+;/.exec(tokens)?.[0]).not.toMatch(/--chat-(?:w|edge)\)/);
    // Small windows keep the released size.
    expect(flat(gauges)).toContain(
      '--chat-w-legacy: max(260px, min(300px, 60vw)); --chat-w: var(--chat-w-legacy);',
    );
    expect(rule(css('./chat/chat.css'), '.chat')).toContain('width: var(--chat-w, 400px);');
  });

  it('ends the chat left of the open character window without moving the bar (M4.13 + M4.14)', () => {
    const chat = css('./chat/chat.css');
    expect(
      flat(
        rule(
          chat,
          '.screen--world:has(.character-window:not([hidden])) .chat:not(.chat--collapsed)',
        ),
      ),
    ).toContain(
      'width: min(var(--chat-w, 400px), max(232px, calc(var(--character-window-left, 100vw) - 20px)));',
    );
    // The cluster reads `--chat-w`, never the narrowed width.
    expect(tokens).not.toContain('--character-window-left');
  });

  it('gives a chat full of lines the dense background, a collapsed one none (M4.13)', () => {
    const chat = css('./chat/chat.css');
    const dense = chat.indexOf('\n.chat.chat--full,');
    expect(dense).toBeGreaterThan(0);
    expect(flat(chat.slice(dense, chat.indexOf('}', dense)))).toContain(
      '.chat[data-open] { background: var(--hud-bg);',
    );
    // Same specificity: the collapsed rule has to come later.
    expect(chat.indexOf('\n.chat.chat--collapsed {')).toBeGreaterThan(dense);
  });

  it('gives the chat a fixed 480 px height that yields to its neighbours (M4.13)', () => {
    const chat = css('./chat/chat.css');
    const layout = css('./styles/hud-layout.css');
    expect(flat(layout)).toContain('--chat-h-max: 480px;');
    expect(flat(layout)).toMatch(/@media \(width <= 720px\) \{[^}]*--chat-h-max: 174px;/);
    const slot = flat(rule(chat, '.hud__chat'));
    // The chat shrinks before the guide card, which keeps up to 190 px.
    expect(slot).toContain('flex: 0 100000 var(--chat-h, 480px);');
    expect(slot).toContain('min-height: min(118px, var(--chat-h, 118px));');
    expect(flat(rule(layout, '.hud__left > .hud__tutorial'))).toContain(
      'max-height: max(190px, calc(100% - var(--chat-h) - 8px));',
    );
    // The list takes the rest of the panel.
    for (const part of ['.chat__body', '.chat__list']) {
      expect(rule(chat, part), part).toContain('flex: 1 1 0;');
      expect(rule(chat, part), part).toContain('min-height: 0;');
    }
    // Few lines sit right above the input; `margin-top: auto` keeps a full list scrollable.
    expect(rule(chat, '.chat__list')).toContain('flex-direction: column;');
    expect(rule(chat, '.chat__line:first-child')).toContain('margin-top: auto;');
    // The player does not want to resize it: no handle, no `resize`, nothing stored.
    expect(rule(chat, '.chat')).not.toContain('resize');
    expect(chat).not.toContain('-resize');
    expect(css('./chat/chat-panel.ts')).not.toMatch(/setPointerCapture|chat__resize/);
    expect(css('../chat/chat-settings.ts')).not.toMatch(/\bsize:/);
  });

  it('hides world labels under the HUD completely, also over an inline opacity (M4.13)', () => {
    expect(rule(css('./hud.css'), '.labels .label--under-hud')).toContain('opacity: 0 !important;');
  });

  it('sizes the bar text by the bar width (container queries), not by the window width', () => {
    expect(rule(gauges, '.gauge')).toContain('container-type: inline-size;');
    expect(gauges).toMatch(
      /@container \(width < \d+px\) \{\s+\.gauge__text \{\s+font-size: \d+px;/,
    );
  });

  it('draws horizontal mirrored bars (M4.11), not orbs, with a static low-HP glow', () => {
    const gauge = flat(rule(gauges, '.gauge'));
    expect(gauge).toContain('height: var(--vital-h);');
    expect(gauge).toContain('flex: 1 1 0;');
    expect(gauge).not.toContain('border-radius');
    // HP drains towards the medallion on its right, MP (mirrored) towards the left.
    expect(flat(rule(gauges, '.gauge__fill,\n.gauge__trail'))).toContain(
      'clip-path: inset(0 calc((1 - var(--gauge-level, 0)) * 100%) 0 0);',
    );
    expect(flat(rule(gauges, '.gauge--mp .gauge__fill,\n.gauge--mp .gauge__trail'))).toContain(
      'clip-path: inset(0 0 0 calc((1 - var(--gauge-level, 0)) * 100%));',
    );
    // The damage trail lags behind the liquid.
    expect(gauges).toMatch(
      /\n\.gauge__trail \{\s+z-index: 0;\s+transition: clip-path [\d.]+s ease-out [\d.]+s;/,
    );
    expect(gauges).not.toMatch(/\.orb\b/);
    expect(gauges).not.toContain('--gauge-shape');
    expect(rule(gauges, '.vitals')).toContain('height: var(--medal);');
    expect(gauges).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*\.gauge--low \{\s+animation: none;/,
    );
    expect(gauges).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s+\.gauge__fill,\s+\.gauge__trail,/,
    );
  });

  it('keeps the low-HP screen tint on the edges and light (round 3)', () => {
    const vignette = flat(rule(gauges, '.low-hp-vignette--on'));
    const opacity = Number(/opacity: ([\d.]+);/.exec(vignette)?.[1]);
    expect(opacity).toBeGreaterThan(0);
    expect(opacity).toBeLessThanOrEqual(0.45);
    const base = flat(rule(gauges, '.low-hp-vignette'));
    // Only the outer band is tinted: every gradient is transparent in the middle.
    expect(base).not.toContain('radial-gradient');
    expect(base).not.toContain('box-shadow');
    expect(base.match(/transparent 1\d%, transparent 8\d%/g)?.length).toBe(2);
    expect(rule(gauges, '.gauge--low .gauge__core')).toContain('inset 0 0 0 1px');
  });

  it('puts the menu button and the status box in one top-left column (M4.11)', () => {
    const layout = css('./styles/hud-layout.css');
    expect(flat(rule(layout, '.screen--world'))).toContain('--topleft-bottom: 184px;');
    expect(rule(layout, ".screen--world[data-status-box='off']")).toContain(
      '--topleft-bottom: 58px;',
    );
    // Narrow by the local (zoomed) width, like the bottom cluster.
    expect(flat(rule(layout, '.screen--world'))).toContain(
      '--menu-wide: clamp(0px, calc((var(--hud-width, 100vw) - 640px) * 1000), 1px);',
    );
    // Hidden status box: visually hidden, never display: none (it stays a live region).
    const off = rule(layout, '.hud__topleft > .hud__info--off');
    expect(off).toContain('clip-path: inset(50%);');
    expect(off).not.toContain('display: none');
    // Consumers start below the column; the minimap takes the top-right corner.
    expect(rule(css('./hud.css'), '.hud__left')).toContain('top: var(--topleft-bottom, 160px);');
    expect(rule(css('./hud.css'), '.hud__info')).not.toContain('top:');
    expect(css('./hud.css')).not.toMatch(/\n\.hud__menu \{/);
    expect(rule(css('./styles/tutorial.css'), '.tutorial-panel')).toContain(
      'top: var(--topleft-bottom, 136px);',
    );
    // Round 2: the guide card sits at the top of the bottom-aligned left column.
    expect(rule(layout, '.hud__left > .hud__tutorial')).toContain('margin-bottom: auto;');
    // Polish round 1: 8 px from the corner, the name and buttons on a plinth under the ring
    // (round 3: tucked deeper, so ring and plinth read as one piece).
    const minimap = flat(rule(css('./styles/nav.css'), '.nav-minimap'));
    expect(minimap).toContain('top: 8px;');
    expect(minimap).toContain('right: 8px;');
    expect(flat(rule(css('./styles/nav.css'), '.nav-minimap__plinth'))).toContain(
      'margin-top: -22px;',
    );
  });

  it('puts the window buttons in a separate group beside the bar, in the bar look (round 3)', () => {
    const layout = css('./styles/hud-layout.css');
    const menu = flat(rule(layout, '.hud-menu'));
    expect(menu).toContain('display: flex;');
    expect(menu).toContain('height: var(--bar-h, 60px);');
    // Its own pill a gap right of the bar, so the buttons never read as skill slots 11–14.
    // R2.1: behind the switch of the pages, which hangs on the end of the bar.
    expect(menu).toContain('margin-left: calc(var(--page-switch, 22px) + var(--menu-gap, 10px));');
    // Round 3: the bar's own bronze box and square sockets.
    expect(menu).toContain('border-radius: 8px;');
    expect(menu).not.toContain('border-left: 0;');
    expect(rule(css('./styles/gauges.css'), '.action-bar')).toContain('border-radius: 8px;');
    const buttonRule = flat(rule(layout, '.hud-menu__button'));
    expect(buttonRule).toContain('width: var(--menu-btn, 40px);');
    expect(buttonRule).toContain('height: var(--menu-btn, 40px);');
    expect(buttonRule).toContain('border-radius: 5px;');
    // The tooltip stays inside the screen: the last two buttons open it leftwards.
    expect(rule(layout, '.hud-menu__tip')).toContain('left: 0;');
    expect(layout).toContain('.hud-menu__button:nth-last-child(-n + 2) .hud-menu__tip {');
    // Key badge like the slots, the game's own tooltip.
    expect(layout).toContain('\n.hud-menu__key {');
    expect(layout).toContain('\n.hud-menu__tip {');
    // The own effect row sits above the vitals row, beside the 44 % own cast bar.
    const skills = css('./styles/skills.css');
    expect(flat(rule(skills, '.effect-row--self'))).toContain(
      'bottom: calc(var(--bar-h) + var(--vital-bar-gap, 7px) + var(--medal) + 4px);',
    );
    expect(rule(skills, '.cast-bar--own')).toContain('width: 44%;');
  });

  it('keeps the top-left column clear at the highest UI scale (M4.11 fix round 4)', () => {
    const layout = flat(css('./styles/hud-layout.css'));
    // A too short left column shrinks the guide card instead of overflowing over the status box.
    expect(layout).toContain('.hud__left > .hud__tutorial { min-height: 0; }');
    // The card starts under the top-centre stack when the event banner reaches below the column.
    expect(layout).toContain(
      'calc(52px + var(--events-top, 0px) + var(--event-stack-h, 0px) + 6px - var(--topleft-bottom))',
    );
    // The chat stops under a visible target frame and under the banners while they share columns.
    expect(layout).toContain(
      '.screen--world:has(.hud__target:not([hidden])) { --chat-under-target:',
    );
    expect(layout).toContain(
      'calc((var(--chat-right) + 8px - (var(--hud-width) / 2 - 120px)) * 1000)',
    );
    expect(layout).toContain(
      '.screen--world:is([data-maintenance-banner], [data-event-banner], [data-event-reward]) { --chat-under-banner:',
    );
    expect(layout).toContain('max(var(--chat-under-target), var(--chat-under-banner))');
    // The maintenance banner is sized in local px like the event banner and reserves a second
    // details line on narrow local widths.
    const maintenance = flat(css('./styles/maintenance.css'));
    expect(maintenance).toContain(
      'max-width: min(440px, calc(100vw / var(--ui-scale, 1) - 440px));',
    );
    expect(maintenance).not.toContain('calc(100vw - 440px)');
    expect(maintenance).toContain(
      '54px + 18 * clamp(0px, calc((830px - var(--hud-width, 100vw)) * 1000), 1px)',
    );
  });

  it('moves the run pill and ping down once the controls hint line is gone (M4.9)', () => {
    expect(rule(css('./styles/controls.css'), '.hud__meta')).toContain(
      'bottom: calc(22px - var(--safe-b, 0px));',
    );
    expect(css('./hud.css')).not.toContain('.hud__hint');
    expect(css('./styles/gauges.css')).not.toContain('.hud__rest');
  });

  it('fits the world atlas into the window at every UI scale (M6.2)', () => {
    const atlas = css('./atlas/atlas.css');
    // Every viewport unit of the file is divided by the scale.
    const units = atlas.match(/\d+(?:vw|vh)\b(?: \/ var\(--ui-scale, 1\))?/g) ?? [];
    expect(units.length).toBeGreaterThan(0);
    for (const unit of units) expect(unit).toContain('/ var(--ui-scale, 1)');
    expect(rule(atlas, '.world-atlas')).toContain(
      'height: min(calc(92vh / var(--ui-scale, 1)), 1300px);',
    );
  });

  it('puts the travel bar above the action bar, right of the chat (M6.2 review)', () => {
    const channel = flat(rule(css('./travel/travel.css'), '.travel-channel'));
    // The same axis as `.combat-hud`, from the same tokens.
    expect(channel).toContain(
      '--channel-axis: min( max(50%, calc(var(--cluster-edge, 436px) + var(--basics-block, 109px) + var(--bar-width) / 2)), calc(100% - var(--bar-width) / 2 - var(--menu-block, 199px) - var(--cluster-air, 14px)) );',
    );
    expect(channel).toContain(
      'var(--bar-h, 60px) + var(--vital-bar-gap, 7px) + var(--medal, 42px) + 62px',
    );
    // Never over the chat column, also while the cluster is stacked under it.
    expect(channel).toContain(
      'left: max( calc(var(--chat-edge, 436px) + var(--channel-width) / 2),',
    );
    expect(channel).toContain('width: var(--channel-width);');
    expect(channel).not.toMatch(/\d(?:vw|vh)\b(?!\))/);
  });

  it('keeps the area banner and the discovery toast below the event stack', () => {
    const nav = css('./styles/nav.css');
    const tokens = flat(rule(nav, '.screen--world'));
    expect(tokens).toContain(
      '--area-banner-top: max( calc(20vh / var(--ui-scale, 1)), calc(60px + var(--events-top, 0px) + var(--event-stack-h, 0px) + var(--target-frame-h)) );',
    );
    expect(rule(nav, '.nav-banner')).toContain('top: var(--area-banner-top, 20vh);');
    expect(flat(rule(css('./travel/travel.css'), '.discovery-toasts'))).toContain(
      'top: min( max( calc(6vh / var(--ui-scale, 1)), calc(56px + var(--events-top, 0px) + var(--event-stack-h, 0px) + var(--target-frame-h, 0px)) ),',
    );
  });

  it('covers the whole HUD with the maintenance screen (P1.2 + M6.2)', () => {
    // The minimap ring keeps its z-index to itself; the travel layers are 4 and 5.
    expect(rule(css('./styles/nav.css'), '.nav-minimap')).toContain('isolation: isolate;');
    const z = Number(
      /z-index: (\d+);/.exec(rule(css('./styles/maintenance.css'), '.hud__maintenance'))?.[1],
    );
    const layers = [...css('./travel/travel.css').matchAll(/z-index: (\d+);/g)].map((m) =>
      Number(m[1]),
    );
    expect(z).toBeGreaterThan(Math.max(...layers));
  });

  it('keeps the waystone panel in the minimap column at every UI scale (M6.2 + M4.11)', () => {
    const slot = flat(rule(css('./travel/travel.css'), '.travel-slot'));
    const panel = flat(rule(css('./travel/travel.css'), '.travel-panel'));
    // Under the minimap and its plinth, 8 + 184 = 192 px from the right edge: the skill book
    // (right 204 px) and the inventory (right 200 px) never meet it.
    // M6.1: the place belongs to the right column, the tracked quests stand under the panel.
    const column = flat(rule(css('./quests/quest-hud.css'), '.hud__right'));
    expect(column).toContain('top: var(--topright-bottom, 250px);');
    expect(column).toContain('right: 8px;');
    expect(column).toContain('flex-direction: column;');
    expect(column).toContain('pointer-events: none;');
    expect(slot).toContain('position: relative;');
    expect(panel).toContain('width: 184px;');
    expect(panel).toContain('overflow-y: auto;');
    // Ends above the bottom cluster, the window height divided by the scale.
    expect(slot).toContain(
      'var(--cluster-floor, 40px) + var(--cluster-stacked, 0px) * 8 + var(--bar-h, 60px) + var(--vital-bar-gap, 7px) + var(--medal, 42px) + 10px',
    );
    expect(slot).toContain(
      '--travel-room: calc( var(--hud-height, 100vh) - var(--topright-bottom, 250px) - var(--travel-cluster) );',
    );
    expect(panel).toContain(
      'max-height: max( 5em, calc(var(--travel-room) - 2px - clamp(0px, (var(--travel-room) - 294px) * 1000, 28px)) );',
    );
    // M6.3: the slot only keeps the place; the world under it stays clickable.
    expect(slot).toContain('pointer-events: none;');
    const layout = css('./styles/hud-layout.css');
    expect(rule(layout, '.screen--world')).toContain('--topright-bottom: 250px;');
    expect(rule(layout, '.screen--world:has(.nav-minimap--label-only)')).toContain(
      '--topright-bottom: 44px;',
    );
  });

  it('keeps the title and the buttons of a shell panel still, only the body scrolls', () => {
    const shell = css('./styles/shell.css');
    expect(rule(shell, '.overlay__dialog:has(> .shell-panel--fixed)')).toContain(
      'overflow: hidden;',
    );
    const body = rule(shell, '.shell-panel--fixed .shell-panel__body');
    expect(body).toContain('min-height: 0;');
    expect(body).toContain('overflow-y: auto;');
  });

  it('fits every overlay dialog into the window at every UI scale', () => {
    const dialogs: [string, string][] = [
      ['./styles/shell.css', '.overlay__dialog'],
      ['./styles/shell.css', '.overlay--menu .overlay__dialog'],
      ['./styles/settings.css', '.settings'],
      ['./styles/settings-tabs.css', '.overlay__dialog:has(> .settings--tabbed)'],
      ['./styles/settings-tabs.css', '.overlay--side .overlay__dialog:has(> .settings--tabbed)'],
      ['./styles/lobby.css', '.overlay__dialog:has(> .delete-dialog)'],
      ['./styles/nav.css', '.overlay--fullscreen .overlay__dialog'],
      ['./admin/admin.css', '.overlay .overlay__dialog:has(> .admin)'],
      ['./admin/admin.css', '.overlay .overlay__dialog:has(> .admin-dialog)'],
    ];
    for (const [file, selector] of dialogs) {
      const units = flat(rule(css(file), selector)).match(
        /\d+(?:vw|d?vh)\b(?: \/ var\(--ui-scale, 1\))?/g,
      );
      expect(units?.length, `${file} ${selector}`).toBeGreaterThan(0);
      for (const unit of units ?? []) {
        expect(unit, `${file} ${selector}`).toContain('/ var(--ui-scale, 1)');
      }
    }
    // `vh` would count what the bars of a tablet browser cover.
    expect(rule(css('./styles/shell.css'), '.overlay__dialog')).toContain('max-height: min(88dvh');
    // A wide players table scrolls in its tab, the header with „Zavřít“ keeps its width.
    expect(rule(css('./admin/admin.css'), '.admin')).toContain(
      'grid-template-columns: minmax(0, 1fr);',
    );
  });

  it('hangs the character window above the bottom cluster in its own size container (M4.14)', () => {
    const file = css('./character-window/character-window.css');
    const slot = flat(rule(file, '.hud__character-slot'));
    expect(slot).toContain(
      'var(--cluster-floor, 40px) + var(--cluster-stacked, 0px) * 8 + var(--bar-h, 60px) + var(--vital-bar-gap, 7px) + var(--medal, 42px) + 8px',
    );
    expect(slot).toContain('container: character-room rl-room / size;');
    // The room beside the window stays with the world.
    expect(slot).toContain('pointer-events: none;');
    const panel = flat(rule(file, '.character-window'));
    expect(panel).toContain('--slot: clamp(32px, min(6.4cqh, 3.5cqw), 48px);');
    expect(panel).toContain('max-height: calc(100cqh - 36px);');
    expect(panel).toContain('right: 200px;');
    // Local units only: viewport units and media widths ignore the UI scale.
    expect(file).not.toMatch(/\d(?:vw|vh)\b/);
    expect(file).not.toMatch(/@media \((?:min-|max-)?(?:width|height)/);
    // Layers: travel (4–5) < window < notices while it is open < death panel < maintenance (10).
    const z = (selector: string) => Number(/z-index: (\d+);/.exec(rule(file, selector))?.[1]);
    const travel = [...css('./travel/travel.css').matchAll(/z-index: (\d+);/g)].map((m) =>
      Number(m[1]),
    );
    const window = z('.hud__character-slot');
    const notices = z(
      '.screen--world:has(.character-window:not([hidden]), .rl-frame) :is(.hud__notice, .hud__toast)',
    );
    const death = z('.screen--world > .hud__death');
    expect(window).toBeGreaterThan(Math.max(...travel));
    expect(notices).toBeGreaterThan(window);
    expect(death).toBeGreaterThan(notices);
    expect(death).toBeLessThan(10);
  });

  it('keeps loot toasts, the selection ring and the last bag column of the window in sight (M4.14)', () => {
    const file = css('./character-window/character-window.css');
    const toasts = flat(
      rule(file, '.screen--world:has(.character-window:not([hidden])) .loot-toasts'),
    );
    expect(toasts).toContain('z-index: 7;');
    expect(toasts).toContain('var(--character-window-h, 330px)');
    // The own character stands above the window with the notices on its right.
    expect(
      rule(file, '.screen--world:has(.hud__character-slot--raised) .loot-toasts.loot-toasts'),
    ).toContain('right: calc(50% + 56px);');
    // `overflow` cuts at the padding box: the ring (2 px) and the focus outline (3 px) need it.
    const grid = rule(file, '.character-window__grid');
    expect(grid).toContain('padding: 3px;');
    expect(grid).toContain('margin: -3px;');
    // Three columns at the smallest place need 704 px, the margins 16 px, a scrollbar up to 16 px.
    expect(file).toContain('@container character-room (width < 736px)');
  });

  it('covers the whole lobby with its art wherever the stage is (M4.14)', () => {
    const file = css('./styles/lobby.css');
    const art = flat(rule(file, '.hud:has(.screen--lobby) .backdrop--lobby .backdrop__art'));
    // Right edge of the art: 68 + 32 × scale + shift ≥ 100 (% of the width).
    expect(art).toContain(
      'max(calc(var(--stage-x) - 68cqw), calc(-32cqw * (var(--art-scale) - 1)))',
    );
    expect(art).toContain('scale: var(--art-scale);');
  });

  it('the offer of a lower quality fits between the first steps and their mirror image', () => {
    const offer = flat(rule(css('./quality-offer/bar.css'), '.hud__toast.quality-offer'));
    expect(offer).toContain('max-width: clamp(240px, calc(var(--hud-width) - 640px), 440px);');
    // 12 px from the edge and 300 px wide on both sides leave 8 px of air; 240 px is what a narrower card leaves.
    expect(rule(css('./hud.css'), '.hud__left')).toContain('left: 12px;');
    expect(flat(rule(css('./hud.css'), '.hud__tutorial'))).toContain('min(300px, calc(');
  });

  it('shows notices under the target frame, not behind it', () => {
    const messages = rule(
      css('./hud.css'),
      '.screen--world:has(.hud__target:not([hidden])) :is(.hud__notice, .hud__toast)',
    );
    // R2.1: a cast bar takes the row of the target line and adds nothing.
    expect(messages).toContain(
      'margin-top: max(50px + var(--target-effects, 0px), var(--under-area, 0px));',
    );
    expect(messages).toContain('z-index: 1;');
    // M4.13: the frame grows with one or two rows of effect icons.
    const hud = flat(css('./hud.css'));
    expect(hud).toContain(
      '.screen--world:has(.hud__target:not([hidden]) .effect-row--target:not([hidden])) { --target-effects: 28px; }',
    );
    expect(hud).toMatch(/> \.effect-icon:nth-child\(9\) \) \{ --target-effects: 53px; \}/);
  });

  it('widens the skill book (M4.9) and keeps the --skills-top contract of the event stack', () => {
    const skills = css('./styles/skills.css');
    const book = flat(rule(skills, '.hud__skills'));
    expect(book).toContain('--skills-fit: calc(50vw / var(--ui-scale, 1) - 120px - 12px - 204px);');
    // Below the target frame the book takes the room between the chat column and the minimap.
    expect(book).toContain('100vw / var(--ui-scale, 1) - 204px - var(--chat-edge,');
    // It drops when the room beside the frame gives no two columns (or is under the M7 floor).
    expect(book).toContain(
      'calc((max(260px, min(540px, var(--skills-wide))) - var(--skills-fit)) * 1000)',
    );
    expect(book).toContain('max(var(--skills-fit), var(--skills-narrow) * 100000)');
    expect(book).toContain('max(var(--skills-wide), (1px - var(--skills-narrow)) * 100000)');
    expect(book).toContain('top: var(--skills-top);');
    expect(book).toContain('right: calc(12px + 180px + 12px);');
    expect(book).toContain('- var(--skills-top) - 190px');
    expect(book).toContain('container: skill-book / inline-size;');
    expect(skills).toMatch(
      /@container skill-book \(width >= 516px\) \{\s+\.skill-book__grid \{\s+grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/,
    );
    expect(skills).not.toContain('.skill-book__row');
  });
});
