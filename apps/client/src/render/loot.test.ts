/**
 * M5 ground drops × M4.8 mouse (render/loot.ts): the click pick only offers drops the own
 * character may pick up, and a drop label lets right presses bubble to the world pointer handler
 * (with its drop id) while it keeps left presses to itself. Node environment: a minimal fake
 * `document` stands in for the label elements.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Scene, type Object3D } from 'three';
import { TEST_ITEM_CATALOG } from '../inventory/item-catalog';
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
    expiring: false,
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

describe('LootFigures markers (M4.10)', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { createElement: () => new FakeElement() });
  });
  afterEach(() => vi.unstubAllGlobals());

  const catalog = TEST_ITEM_CATALOG;
  const ground = () => 0;

  it('draws a beam per drop on medium/high, none on low, and switches at runtime', () => {
    const figures = new LootFigures(new Scene(), (key) => key, {
      catalog,
      keyTarget: null,
      quality: { beams: false, motion: false },
    });
    figures.setSelf(SELF);
    figures.upsert(drop(1));
    figures.upsert(drop(2, { rarity: 'epic' }));
    expect(figures.beamCount).toBe(0);
    figures.setQuality({ beams: true, motion: true });
    expect(figures.beamCount).toBe(2);
    figures.upsert(drop(3));
    expect(figures.beamCount).toBe(3);
    figures.setQuality({ beams: false, motion: false });
    expect(figures.beamCount).toBe(0);
    figures.dispose();
  });

  it('knows a drop whose time is over from one that somebody takes', () => {
    const figures = new LootFigures(new Scene(), (key) => key, { catalog: null, keyTarget: null });
    figures.upsert(drop(1));
    figures.upsert(drop(1, { expiring: true }));
    figures.update(1, () => 0, null);
    expect(figures.expired(1)).toBe(false);
    figures.update(3.8, () => 0, null);
    expect(figures.expired(1)).toBe(true);
    expect(figures.expired(2)).toBe(false);
    figures.dispose();
  });

  it('dims another player’s protected drop and blinks an expiring one', () => {
    const figures = new LootFigures(new Scene(), (key) => key, { catalog, keyTarget: null });
    figures.setSelf(SELF);
    figures.upsert(drop(1, { isProtected: true, ownerId: OTHER }));
    figures.upsert(drop(2, { isProtected: true, ownerId: SELF }));
    expect(figures.toneOf(1)).toBe('dim');
    expect(figures.toneOf(2)).toBe('normal');
    // Protection ends, then the drop starts expiring.
    figures.upsert(drop(1, { isProtected: false, ownerId: 0 }));
    expect(figures.toneOf(1)).toBe('normal');
    figures.upsert(drop(1, { isProtected: false, ownerId: 0, expiring: true }));
    expect(figures.toneOf(1)).toBe('expiring');
    figures.dispose();
  });

  it('lays the ring on the slope, again when the terrain arrives later, and keeps the beam upright', () => {
    const scene = new Scene();
    const figures = new LootFigures(scene, (key) => key, { catalog, keyTarget: null });
    figures.upsert(drop(1, { x: 10, z: 5 }));
    const marker = (name: string) => scene.getObjectByName(name) as Object3D;
    let samples = 0;
    figures.update(0.016, ground, null);
    expect(marker('loot-ring').quaternion.w).toBeCloseTo(1);
    const slope = (x: number) => {
      samples += 1;
      return 3 + x * 0.15;
    };
    figures.update(0.016, slope, null);
    expect(marker('loot-ring').rotation.z).toBeCloseTo(Math.atan(0.15));
    expect(marker('loot-beam').rotation.z).toBe(0);
    // A resting drop is laid once: afterwards one height sample per frame.
    samples = 0;
    figures.update(0.016, slope, null);
    expect(samples).toBe(1);
    figures.dispose();
  });

  it('shows labels of every drop near the own character without Alt', () => {
    const figures = new LootFigures(new Scene(), (key) => key, { catalog, keyTarget: null });
    figures.setSelf(SELF);
    // Another player's protected drop: 2 m away (near) and 20 m away (far).
    figures.upsert(drop(1, { x: 2, isProtected: true, ownerId: OTHER }));
    figures.upsert(drop(2, { x: 20, isProtected: true, ownerId: OTHER }));
    figures.update(0.016, ground, { x: 0, z: 0 });
    expect(figures.labelVisible(1)).toBe(true);
    expect(figures.labelVisible(2)).toBe(false);
    figures.setAltHeld(true);
    figures.update(0.016, ground, { x: 0, z: 0 });
    expect(figures.labelVisible(2)).toBe(true);
    figures.dispose();
  });
});
