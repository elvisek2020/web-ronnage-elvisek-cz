import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Static guards for the M4.5 UI scale (`.hud { zoom: var(--ui-scale) }`). Viewport units inside the
 * zoomed HUD are not divided by the zoom, so widths that must fit the screen divide them by
 * `--ui-scale` themselves (M4.8.1 review F1, F2). M4.9: the 10-slot bar (styles/gauges.css)
 * stacks under the lifted chat column when the room beside it is too small. M4.11: horizontal HP /
 * MP bars above the bar, window buttons beside it, the top-left column and its `--topleft-bottom`
 * token (styles/hud-layout.css). The layout itself is checked in the browser.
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

describe('HUD sizes under the UI scale', () => {
  const gauges = css('./styles/gauges.css');
  const tokens = flat(rule(gauges, '.screen--world'));

  it('sizes the cluster from the local HUD width (tokens shared on the world screen)', () => {
    expect(tokens).toContain('--hud-width: calc(100vw / var(--ui-scale, 1));');
    // Fix round 4: the stacking test asks for 8 px of air next to the chat (the cluster sits 14 px
    // inside the right edge), not the full 24 px of `--chat-air`.
    expect(tokens).toContain(
      '--cluster-room: calc(var(--hud-width) - var(--chat-edge) + var(--chat-air) - 22px);',
    );
    expect(tokens).toMatch(
      /--fit: calc\(\(var\(--hud-width\) - var\(--cluster-edge\) - 14px\) \/ var\(--cluster-full\)\);/,
    );
    const sized = [
      ['--slot-size', 'var\\(--slot-min\\)', '--slot-max'],
      ['--slot-gap', '\\d+px', '--slot-gap-max'],
      ['--bar-pad', '\\d+px', '--bar-pad-max'],
    ];
    for (const [token, floor, max] of sized) {
      expect(tokens, token).toMatch(
        new RegExp(
          `${token}: max\\(${floor}, min\\(var\\(${max}\\), \\d+ \\* var\\(--fit\\)\\)\\);`,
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
    expect(tokens).toContain(
      '--chat-edge: calc(12px + max(260px, min(400px, 40vw)) + var(--chat-air));',
    );
    expect(tokens).not.toContain('--gauge-h');
    expect(tokens).not.toContain('--gauge-w');
  });

  it('counts the window buttons in the full cluster width (M4.11)', () => {
    // Round 3: 519 px bar + a 10 px gap + the 189 px box (4 × 40 + 3 × 5 + 2 × 6 + 2).
    expect(tokens).toContain('--cluster-full: 718;');
    expect(tokens).toContain('--cluster-min: 476px;');
    expect(tokens).toContain('--menu-count: 4;');
    expect(tokens).toContain('--menu-gap: max(6px, min(10px, 10 * var(--fit)));');
    expect(tokens).toContain(
      '--menu-block: calc( var(--menu-gap) + var(--menu-count) * var(--menu-btn) + (var(--menu-count) - 1) * var(--slot-gap) + 2 * var(--bar-pad) + 2px );',
    );
    expect(tokens).not.toContain('--cluster-gap');
    expect(tokens).toContain('--vital-bar-gap: 7px;');
    expect(tokens).toContain(
      'calc(var(--bar-h) + var(--medal) + 43px - (1px - var(--cluster-stacked)) * 100000)',
    );
  });

  it('keeps one row of 10 slots, stacking under the chat when the room beside it is too small', () => {
    expect(tokens).toContain('--bar-slots: 10;');
    expect(tokens).toContain('--slot-min: 30px;');
    expect(tokens).toContain(
      '--cluster-stacked: clamp(0px, calc((var(--cluster-min) - var(--cluster-room)) * 1000), 1px);',
    );
    expect(tokens).toContain(
      '--cluster-edge: max(8px, calc(var(--chat-edge) - var(--cluster-stacked) * 100000));',
    );
    const cluster = flat(rule(gauges, '.combat-hud'));
    // M4.11: the bar's centre is the anchor, the window button frame is attached on its right.
    // Round 2: the right-edge limit wins (the window buttons never leave the screen).
    expect(cluster).toContain(
      'left: min( max(50%, calc(var(--cluster-edge) + var(--cluster-left))), calc(100% - var(--cluster-right) - 14px) );',
    );
    expect(cluster).toContain('--cluster-right: calc(var(--bar-width) / 2 + var(--menu-block));');
    expect(cluster).not.toContain('gap:');
    expect(cluster).toContain('transform: translateX(calc(-1 * var(--cluster-left)));');
    expect(cluster).toContain('var(--bar-slots) * var(--slot-size)');
    expect(cluster).not.toMatch(/\b5 \* var\(--slot-size\)/);
    // The left column and the chat list rise by the same lift while stacked.
    expect(rule(css('./hud.css'), '.hud__left')).toContain(
      'bottom: calc(50px + var(--cluster-lift, 0px));',
    );
    expect(flat(rule(css('./chat/chat.css'), '.chat__list'))).toContain(
      '- 194px - var(--topleft-bottom, 160px) - var(--cluster-lift, 0px)',
    );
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
    expect(rule(css('./styles/controls.css'), '.hud__stats')).toContain(
      'top: var(--topleft-bottom, 140px);',
    );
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
    expect(menu).toContain('margin-left: var(--menu-gap, 10px);');
    // Round 3: the bar's own bronze box and square sockets.
    expect(menu).toContain('border-radius: 8px;');
    expect(menu).not.toContain('border-left: 0;');
    expect(rule(css('./styles/gauges.css'), '.action-bar')).toContain('border-radius: 8px;');
    const buttonRule = flat(rule(layout, '.hud-menu__button'));
    expect(buttonRule).toContain('width: var(--menu-btn, 40px);');
    expect(buttonRule).toContain('height: var(--menu-btn, 40px);');
    expect(buttonRule).toContain('border-radius: 5px;');
    // The tooltip never opens left over the vitals row: the last two buttons open it leftwards.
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
    // The chat list stops under a visible target frame while the two share columns.
    expect(layout).toContain('.screen--world:has(.hud__target:not([hidden])) .chat__list {');
    expect(layout).toContain(
      'calc((var(--chat-edge) - var(--chat-air) + 8px - (var(--hud-width) / 2 - 120px)) * 1000)',
    );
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
    expect(rule(css('./styles/controls.css'), '.hud__meta')).toContain('bottom: 22px;');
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
      'height: min(calc(92vh / var(--ui-scale, 1)), 1120px);',
    );
  });

  it('puts the travel bar above the action bar, right of the chat (M6.2 review)', () => {
    const channel = flat(rule(css('./travel/travel.css'), '.travel-channel'));
    // The same axis as `.combat-hud`, from the same tokens.
    expect(channel).toContain(
      '--channel-axis: min( max(50%, calc(var(--cluster-edge, 436px) + var(--bar-width) / 2)), calc(100% - var(--bar-width) / 2 - var(--menu-block, 199px) - 14px) );',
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

  it('stacks the discovery toast below the area banner and both below the event stack', () => {
    const nav = css('./styles/nav.css');
    const tokens = flat(rule(nav, '.screen--world'));
    expect(tokens).toContain(
      '--area-banner-top: max( calc(20vh / var(--ui-scale, 1)), calc(60px + var(--events-top, 0px) + var(--event-stack-h, 0px) + var(--target-frame-h)) );',
    );
    expect(rule(nav, '.nav-banner')).toContain('top: var(--area-banner-top, 20vh);');
    expect(flat(rule(css('./travel/travel.css'), '.discovery-toasts'))).toContain(
      'top: min( calc(var(--area-banner-top, 20vh) + var(--area-banner-h, 92px)),',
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
    const panel = flat(rule(css('./travel/travel.css'), '.travel-panel'));
    // Under the minimap and its plinth, 8 + 184 = 192 px from the right edge: the skill book
    // (right 204 px) and the inventory (right 200 px) never meet it.
    expect(panel).toContain('top: var(--topright-bottom, 250px);');
    expect(panel).toContain('right: 8px;');
    expect(panel).toContain('width: 184px;');
    expect(panel).toContain('overflow-y: auto;');
    // Ends above the bottom cluster, the window height divided by the scale.
    expect(panel).toContain(
      '40px + var(--cluster-stacked, 0px) * 8 + var(--bar-h, 60px) + var(--vital-bar-gap, 7px) + var(--medal, 42px) + 10px',
    );
    expect(panel).toContain(
      '--travel-room: calc( 100vh / var(--ui-scale, 1) - var(--topright-bottom, 250px) - var(--travel-cluster) );',
    );
    expect(panel).toContain('max-height: max(5em, var(--travel-room));');
    const layout = css('./styles/hud-layout.css');
    expect(rule(layout, '.screen--world')).toContain('--topright-bottom: 250px;');
    expect(rule(layout, '.screen--world:has(.nav-minimap--label-only)')).toContain(
      '--topright-bottom: 44px;',
    );
  });

  it('fits the character panel and every overlay dialog into the window at every UI scale', () => {
    const stats = flat(rule(css('./styles/controls.css'), '.hud__stats'));
    expect(stats).toContain(
      'max-height: calc( 100vh / var(--ui-scale, 1) - var(--topleft-bottom, 140px) - 90px - var(--cluster-lift, 0px) );',
    );
    // Above the chat list of the same column.
    expect(stats).toContain('z-index: 2;');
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
        /\d+(?:vw|vh)\b(?: \/ var\(--ui-scale, 1\))?/g,
      );
      expect(units?.length, `${file} ${selector}`).toBeGreaterThan(0);
      for (const unit of units ?? []) {
        expect(unit, `${file} ${selector}`).toContain('/ var(--ui-scale, 1)');
      }
    }
    // A wide players table scrolls in its tab, the header with „Zavřít“ keeps its width.
    expect(rule(css('./admin/admin.css'), '.admin')).toContain(
      'grid-template-columns: minmax(0, 1fr);',
    );
  });

  it('shows notices under the target frame, not behind it', () => {
    const messages = rule(
      css('./hud.css'),
      '.screen--world:has(.hud__target:not([hidden])) :is(.hud__notice, .hud__toast)',
    );
    expect(messages).toContain('margin-top: 50px;');
    expect(messages).toContain('z-index: 1;');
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
