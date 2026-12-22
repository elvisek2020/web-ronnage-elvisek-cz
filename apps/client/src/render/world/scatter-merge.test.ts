import { BoxGeometry, Color, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { mergeSector } from './scatter-merge';
import { WIND_ANCHOR_ATTRIBUTE } from './wind';

describe('vegetation sector merge (M6.2 §10.6)', () => {
  it('bakes every plant into one indexed mesh with anchors and shaded colours', () => {
    const box = new BoxGeometry(1, 2, 1);
    const merged = mergeSector([
      {
        geometry: box,
        matrix: new Matrix4().makeTranslation(10, 0, 0),
        shade: 1,
        color: new Color(1, 0, 0),
        anchor: [10, 0, 0],
        wind: 1,
      },
      {
        geometry: box,
        matrix: new Matrix4().makeTranslation(0, 0, 20),
        shade: 0.5,
        color: null,
        anchor: [0, 0, 20],
        wind: 0,
      },
    ])!;
    const count = box.getAttribute('position').count;
    expect(merged.getAttribute('position').count).toBe(count * 2);
    expect(merged.index!.count).toBe(box.index!.count * 2);
    const p = new Vector3().fromBufferAttribute(merged.getAttribute('position'), count);
    expect(p.z).toBeGreaterThan(19);
    const anchor = merged.getAttribute(WIND_ANCHOR_ATTRIBUTE);
    expect(anchor.getX(0)).toBe(10);
    expect(anchor.getZ(count)).toBe(20);
    expect(anchor.getW(count)).toBe(0);
    const color = merged.getAttribute('color');
    expect(color.getX(0)).toBeCloseTo(1, 2);
    expect(color.getY(0)).toBeCloseTo(0, 2);
    expect(color.getX(count)).toBeCloseTo(0.5, 2);
    expect(mergeSector([])).toBeNull();
    merged.dispose();
    box.dispose();
  });
});
