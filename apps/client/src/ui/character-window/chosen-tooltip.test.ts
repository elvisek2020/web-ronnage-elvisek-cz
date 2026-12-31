/** M6.7: for a finger the tooltip belongs to the chosen thing and lies over a column of the window; a mouse keeps its hover. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DragLayer, DragSource, DropTarget } from '../drag';
import { bindTouchMode } from '../../input/touch-mode';
import { TEST_ITEM_CATALOG } from '../../inventory/item-catalog';
import { InventoryModel } from '../../inventory/inventory-model';
import { byAttr, byClass, FakeElement, find, installFakeDocument } from '../admin/test-dom';
import { phoneTooltipWidthOver, tooltipWidthOver } from '../inventory/item-tooltip';
import { createCharacterWindow, type CharacterWindowOptions } from './character-window';

/** Left edge and width of the columns, as on an 11″. */
const COLUMNS: Record<string, readonly [number, number]> = {
  'character-window__stats': [24, 229],
  'character-window__figure': [267, 288],
  'character-window__bag': [570, 397],
};
const rectOf = (node: FakeElement) => {
  const name = Object.keys(COLUMNS).find((one) => node.classList.contains(one)) ?? '';
  const [left, width] = COLUMNS[name] ?? [0, 1180];
  // The room itself starts at the top.
  const [top, height] = name === '' ? [0, 514] : [158, 350];
  return { left, width, right: left + width, top, height, bottom: top + height };
};

let sized: (() => void)[] = [];

beforeEach(() => {
  installFakeDocument();
  sized = [];
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(run: () => void) {
        sized.push(run);
      }
      observe() {}
      disconnect() {}
    },
  );
  Object.assign(FakeElement.prototype, {
    getBoundingClientRect(this: FakeElement) {
      return rectOf(this);
    },
    matches: () => false,
    offsetWidth: 1180,
    offsetHeight: 200,
    blur: () => undefined,
  });
});
afterEach(() => {
  mode(false);
  vi.unstubAllGlobals();
});

function mode(touch: boolean): void {
  bindTouchMode({
    touchPoints: touch ? 5 : 0,
    finePointer: !touch,
    search: '',
    root: new FakeElement('html') as unknown as HTMLElement,
    window: new EventTarget() as Window,
    gameKey: () => false,
    isTyping: () => false,
  });
}

function open() {
  const model = new InventoryModel();
  const full = (bagSlots: number, revision = 1) => ({
    revision,
    bagSlots,
    currency: 0,
    items: [
      { instanceId: 'a', itemId: 'item.test_club', qty: 1, slot: 'bag:0' },
      { instanceId: 'b', itemId: 'item.test_draught', qty: 3, slot: 'bag:1' },
    ],
  });
  model.applyFull(full(40));
  const sources = new Map<FakeElement, DragSource>();
  const targets = new Map<FakeElement, DropTarget>();
  const drag = {
    source: (node: unknown, source: DragSource) => {
      sources.set(node as FakeElement, source);
      return () => undefined;
    },
    target: (node: unknown, target: DropTarget) => {
      targets.set(node as FakeElement, target);
      return () => undefined;
    },
    cancel: () => undefined,
  } as unknown as DragLayer;
  const window = createCharacterWindow({
    t: (key: string) => key,
    catalog: TEST_ITEM_CATALOG,
    model,
    net: { busy: false, move: () => undefined },
    characterName: 'Lada',
    classId: 'class.warden',
    viewer: () => ({ classId: 'class.warden', level: 8 }),
    hotbar: { entryOf: () => null },
    drag,
    cooldown: () => null,
    figureSubject: () => null,
    settings: { get: () => ({ interface: { hideHead: false } }), subscribe: () => () => undefined },
  } as unknown as CharacterWindowOptions);
  window.toggle('bag');
  const root = window.element as unknown as FakeElement;
  const slot = (key: string) => find(root, byAttr('data-slot', key));
  const tooltip = find(root, byClass('item-tooltip'));
  /** Carries the thing of one place to another one. */
  const carry = (from: string, to: string) => {
    const source = sources.get(slot(from));
    const payload = source?.payload();
    if (!source || !payload) throw new Error('nothing to carry');
    source.started?.(payload);
    targets.get(slot(to))?.drop(payload);
    source.ended?.();
  };
  const grow = (bagSlots: number) => model.applyFull(full(bagSlots, 2));
  return { root, slot, tooltip, sources, window, carry, grow };
}

const styleOf = (node: FakeElement) => node.style as unknown as Record<string, string>;

describe('the tooltip of the bag', () => {
  it('for a finger is that of the chosen thing, over the stats when the figure tries the thing on', () => {
    mode(true);
    const { slot, tooltip } = open();
    slot('bag:0').dispatch('pointerenter');
    expect(tooltip.hidden).toBe(true);
    slot('bag:0').click();
    expect(tooltip.hidden).toBe(false);
    expect(tooltip.textContent).toContain('item.test_club.name');
    expect(styleOf(tooltip)).toMatchObject({ width: '245px', left: '16px', top: '158px' });
    // The finger is gone, the words stay.
    slot('bag:0').dispatch('pointerleave');
    expect(tooltip.hidden).toBe(false);
    slot('bag:1').click();
    expect(tooltip.textContent).toContain('item.test_draught.name');
    expect(styleOf(tooltip)).toMatchObject({ width: '280px', left: '271px' });
  });

  it('goes away by a tap on it, the thing stays chosen and a tap on the thing brings it back', () => {
    mode(true);
    const { root, slot, tooltip } = open();
    slot('bag:0').click();
    tooltip.click();
    expect(tooltip.hidden).toBe(true);
    expect(slot('bag:0').classList.contains('inv-slot--selected')).toBe(true);
    expect(find(root, byClass('cw-bag__selected')).textContent).toBe('item.test_club.name');
    slot('bag:0').click();
    expect(tooltip.hidden).toBe(false);
  });

  it('put away for one thing comes back with the next one that is chosen, also by carrying it', () => {
    mode(true);
    const { slot, tooltip, carry } = open();
    slot('bag:0').click();
    tooltip.click();
    carry('bag:0', 'bag:7');
    expect(tooltip.hidden).toBe(true);
    carry('bag:1', 'bag:8');
    expect(tooltip.hidden).toBe(false);
    expect(tooltip.textContent).toContain('item.test_draught.name');
  });

  it('of a mouse still follows the pointer and stands beside the place', () => {
    mode(false);
    const { slot, tooltip } = open();
    slot('bag:0').click();
    expect(tooltip.hidden).toBe(true);
    slot('bag:1').dispatch('pointerenter');
    expect(tooltip.textContent).toContain('item.test_draught.name');
    expect(styleOf(tooltip).width).toBe('');
    slot('bag:1').dispatch('pointerleave');
    expect(tooltip.hidden).toBe(true);
  });

  it('is never wider than 280 px and never too slim to read', () => {
    expect([150, 229, 288, 500].map(tooltipWidthOver)).toEqual([220, 245, 280, 280]);
  });

  it('on a phone leaves the places beside the numbers free', () => {
    expect([150, 186, 400].map(phoneTooltipWidthOver)).toEqual([156, 192, 280]);
  });
});

it('a finger lifts a thing to the side only out of a bag that scrolls, a mouse asks nobody', () => {
  mode(true);
  const { root, slot, sources } = open();
  const bag = sources.get(slot('bag:0'));
  const grid = find(root, byClass('character-window__grid'));
  expect(bag?.finger).toBe('move');
  Object.assign(grid, { scrollHeight: 400, clientHeight: 250 });
  for (const run of sized) run();
  // The class character-window.css gives `touch-action: pan-y` to.
  expect(grid.classList.contains('is-long')).toBe(true);
  expect(bag?.finger).toBe('aside');
  expect(sources.get(slot('equip:head'))?.finger).toBe('move');

  mode(false);
  sized = [];
  open();
  expect(sized).toEqual([]);
});

it('a bag that gets more places while it is open is measured again, its own box does not change', () => {
  mode(true);
  const { root, slot, sources, grow } = open();
  const grid = find(root, byClass('character-window__grid'));
  Object.assign(grid, { scrollHeight: 300, clientHeight: 250 });
  grow(48);
  expect(sources.get(slot('bag:47'))?.finger).toBe('aside');
});
