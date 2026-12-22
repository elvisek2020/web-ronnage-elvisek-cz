/**
 * M5 ground drops × M4.8 mouse (render/loot.ts): the click pick only offers drops the own
 * character may pick up, and a drop label lets right presses bubble to the world pointer handler
 * (with its drop id) while it keeps left presses to itself. Node environment: a minimal fake
 * `document` stands in for the label elements.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Scene } from 'three';
import type { LootSnapshot } from '../net/zone-state';
import { LOOT_LABEL_ID_ATTRIBUTE } from '../util/targeting';
import { LootFigures } from './loot';

type Listener = (event: unknown) => void;

class FakeElement {
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, Listener[]>();
  readonly style = { setProperty: () => {} } as unknown as Record<string, string> & {
    setProperty: () => void;
  };
  readonly classList = { toggle: () => {} };
  /** CSS2DObject's `removed` handler checks `instanceof ownerDocument.defaultView.Element`. */
  readonly ownerDocument = { defaultView: { Element: FakeElement } };
  readonly parentNode = null;
  className = '';
  textContent = '';
  title = '';
  tabIndex = 0;
  setAttribute(name: string, value: unknown): void {
    this.attributes.set(name, String(value));
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  removeEventListener(): void {}
  emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const SELF = 7;
const OTHER = 8;

function drop(id: number, overrides: Partial<LootSnapshot> = {}): LootSnapshot {
  return {
    id,
    itemId: 'item.test_club',
    nameKey: 'item.test_club.name',
    rarity: 'common',
    qty: 1,
    x: id,
    z: 0,
    ownerId: 0,
    isProtected: false,
    ...overrides,
  };
}

describe('LootFigures (M5 × M4.8)', () => {
  let created: FakeElement[];
  let figures: LootFigures;

  beforeEach(() => {
    created = [];
    vi.stubGlobal('document', {
      createElement: () => {
        const element = new FakeElement();
        created.push(element);
        return element;
      },
    });
    figures = new LootFigures(new Scene(), (key) => key, { catalog: null, keyTarget: null });
    figures.setSelf(SELF);
  });

  afterEach(() => {
    figures.dispose();
    vi.unstubAllGlobals();
  });

  it('the click pick skips another player’s protected drop (mineOnly), the raycast hook keeps all', () => {
    figures.upsert(drop(1));
    figures.upsert(drop(2, { isProtected: true, ownerId: SELF }));
    figures.upsert(drop(3, { isProtected: true, ownerId: OTHER }));
    figures.upsert(drop(4, { isProtected: true, ownerId: 0 }));
    const ids = (options?: { mineOnly?: boolean }) =>
      [...figures.pickCandidates(options)].map((c) => c.id);
    expect(ids()).toEqual([1, 2, 3, 4]);
    expect(ids({ mineOnly: true })).toEqual([1, 2]);
    // The protection ended: the drop becomes pickable for everybody.
    figures.upsert(drop(3, { isProtected: false, ownerId: 0 }));
    expect(ids({ mineOnly: true })).toEqual([1, 2, 3]);
  });

  it('a label carries its drop id; left presses stop there, right presses bubble', () => {
    figures.upsert(drop(5));
    const label = created.find((e) => e.className === 'loot-label');
    expect(label?.getAttribute(LOOT_LABEL_ID_ATTRIBUTE)).toBe('5');
    const press = (button: number) => {
      const stop = vi.fn();
      label?.emit('pointerdown', { button, stopPropagation: stop });
      return stop.mock.calls.length > 0;
    };
    expect(press(0)).toBe(true);
    expect(press(1)).toBe(true);
    expect(press(2)).toBe(false);
  });

  it('a left click on a label calls the pickup hook', () => {
    const picked: number[] = [];
    figures.setLabelClick((id) => picked.push(id));
    figures.upsert(drop(6));
    const label = created.find((e) => e.className === 'loot-label');
    label?.emit('click', { preventDefault: () => {}, stopPropagation: () => {} });
    expect(picked).toEqual([6]);
  });
});
