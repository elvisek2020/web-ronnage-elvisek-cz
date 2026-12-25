import { PlaneGeometry, ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { FxPool } from './pool';

const pool = (capacity = 4) =>
  new FxPool(capacity, 2, new PlaneGeometry(1, 1), new ShaderMaterial(), 1);

describe('FxPool', () => {
  it('costs nothing until something is in it, and nothing again once its time is over', () => {
    const it = pool();
    it.update(0);
    expect(it.mesh.visible).toBe(false);
    it.take(0, 1);
    it.update(0);
    expect(it.busy).toBe(true);
    expect(it.mesh.visible).toBe(true);
    it.update(1);
    expect(it.busy).toBe(false);
    expect(it.mesh.visible).toBe(false);
  });

  it('gives a free place first, then the one that ends soonest', () => {
    const it = pool(3);
    const [a, b, c] = [it.take(0, 5), it.take(0, 2), it.take(0, 9)];
    expect(new Set([a, b, c]).size).toBe(3);
    expect(it.take(0, 7)).toBe(b);
    expect(it.take(6, 8)).toBe(a);
    expect(it.count).toBe(3);
  });

  it('sends only what was written, and once', () => {
    const it = pool(8);
    const { data } = it.mesh.geometry.getAttribute('i0') as unknown as {
      data: { updateRanges: { start: number; count: number }[]; onUploadCallback(): void };
    };
    const place = it.take(0, 1);
    it.set(place, 1, 1, 2, 3, 4);
    it.update(0);
    expect(data.updateRanges).toEqual([{ start: place * 8 + 4, count: 4 }]);
    // Not drawn (the tab is hidden): the next one is added to it.
    it.set(it.take(0, 1), 0, 1, 1, 1, 1);
    it.update(0);
    expect(data.updateRanges).toEqual([{ start: 4, count: 8 }]);
    data.updateRanges.length = 0;
    data.onUploadCallback();
    it.update(0);
    expect(data.updateRanges).toEqual([]);
  });
});
