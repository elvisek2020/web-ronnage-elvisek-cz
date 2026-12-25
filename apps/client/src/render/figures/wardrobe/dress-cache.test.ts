import { BufferGeometry, Texture } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DressCache, type DressedShape } from './dress-cache';

function shape(layers = 1): { shape: DressedShape; freed: ReturnType<typeof vi.fn> } {
  const freed = vi.fn();
  const list = Array.from({ length: layers }, () => {
    const geometry = new BufferGeometry();
    geometry.addEventListener('dispose', freed);
    return { atlas: new Texture(), dress: { geometry, tones: [] } };
  });
  return { shape: { layers: list, heads: null }, freed };
}

describe('DressCache', () => {
  it('makes a shape once and keeps it while somebody wears it', () => {
    const cache = new DressCache(undefined, 0);
    const { shape: made, freed } = shape();
    const make = vi.fn(() => made);
    const [a, b] = [cache.wear('guild', make), cache.wear('guild', make)];
    expect(make).toHaveBeenCalledOnce();
    expect(b.shape).toBe(a.shape);
    a.release();
    a.release();
    expect(freed).not.toHaveBeenCalled();
    expect(cache.has('guild')).toBe(true);
    b.release();
    expect(freed).toHaveBeenCalledOnce();
    expect(cache.has('guild')).toBe(false);
  });

  it('keeps the shapes taken off last and frees the oldest', () => {
    const cache = new DressCache(undefined, 2);
    const shapes = ['a', 'b', 'c'].map((key) => ({ key, ...shape() }));
    const leases = shapes.map(({ key, shape: made }) => cache.wear(key, () => made));
    for (const lease of leases) lease.release();
    expect(['a', 'b', 'c'].map((key) => cache.has(key))).toEqual([false, true, true]);
    // Worn again it is not old any more.
    cache.wear('b', () => expect.fail('made again')).release();
    cache.wear('d', () => shape().shape).release();
    expect(['b', 'c', 'd'].map((key) => cache.has(key))).toEqual([true, false, true]);
    expect(shapes.map(({ freed }) => freed.mock.calls.length)).toEqual([1, 0, 1]);
  });

  it('counts geometries, not people: clothes of two classes are two', () => {
    const cache = new DressCache(undefined, 2);
    const mixed = shape(2);
    cache.wear('mixed', () => mixed.shape).release();
    expect(mixed.freed).not.toHaveBeenCalled();
    cache.wear('plain', () => shape().shape).release();
    expect(mixed.freed).toHaveBeenCalledTimes(2);
    expect(cache.size).toBe(1);
  });

  it('remembers nothing of a shape that could not be made', () => {
    const cache = new DressCache();
    expect(() =>
      cache.wear('broken', () => {
        throw new Error('no joint');
      }),
    ).toThrow('no joint');
    expect(cache.has('broken')).toBe(false);
  });
});
