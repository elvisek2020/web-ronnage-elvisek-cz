import { describe, expect, it } from 'vitest';
import { mergeFogData } from './fog';

const { btoa } = globalThis as unknown as { btoa: (text: string) => string };

/** The same coding as the client (`ui/nav/fog.ts`). */
function zone(c: number, r: number, cells: [number, number][]) {
  const bits = new Uint8Array(Math.ceil((c * r) / 8));
  for (const [col, row] of cells) {
    const i = row * c + col;
    bits[i >> 3] = (bits[i >> 3] ?? 0) | (1 << (i & 7));
  }
  return { c, r, b: btoa(String.fromCharCode(...bits)) };
}

describe('mergeFogData', () => {
  it('is the union of both, whichever way round', () => {
    const a = { zones: { z: zone(128, 128, [[0, 0], [5, 9]]) } }; // prettier-ignore
    const b = { zones: { z: zone(128, 128, [[5, 9], [127, 127]]) } }; // prettier-ignore
    const both = { zones: { z: zone(128, 128, [[0, 0], [5, 9], [127, 127]]) } }; // prettier-ignore
    expect(mergeFogData(a, b)).toEqual(both);
    expect(mergeFogData(b, a)).toEqual(both);
    expect(mergeFogData(both, both)).toEqual(both);
  });

  it('a zone that has grown keeps every cell in its place', () => {
    const small = { zones: { z: zone(32, 32, [[31, 31]]) } };
    const taller = { zones: { z: zone(32, 64, [[1, 63]]) } };
    const wide = { zones: { z: zone(130, 5, [[129, 4]]) } };
    expect(mergeFogData(small, taller)).toEqual({ zones: { z: zone(32, 64, [[31, 31], [1, 63]]) } }); // prettier-ignore
    expect(mergeFogData(small, wide)).toEqual({ zones: { z: zone(130, 32, [[31, 31], [129, 4]]) } }); // prettier-ignore
  });

  it('keeps zones only one side knows, in the order of their ids', () => {
    const merged = mergeFogData(
      { zones: { b: zone(8, 8, [[1, 1]]) } },
      { zones: { a: zone(8, 8, []) } },
    );
    expect(Object.keys(merged.zones)).toEqual(['a', 'b']);
  });

  it('counts anything broken as not there', () => {
    const good = { zones: { z: zone(8, 8, [[3, 3]]) } };
    const broken = [
      null, 1, 'x', [], {}, { zones: null }, { zones: [] },
      { zones: { z: { c: 8, r: 8, b: '!!' } } },
      { zones: { z: { c: 8, r: 8, b: 'AAAA' } } },
      { zones: { z: { c: 0, r: 8, b: '' } } },
      { zones: { z: { c: 1e9, r: 1e9, b: '' } } },
      { zones: { z: { c: 8, r: 8 } } },
    ]; // prettier-ignore
    for (const bad of broken) {
      expect(mergeFogData(good, bad)).toEqual(good);
      expect(mergeFogData(bad, good)).toEqual(good);
    }
  });
});
