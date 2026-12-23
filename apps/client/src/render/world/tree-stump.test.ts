import { BoxGeometry, CylinderGeometry, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { sectionLoops, withStumpLid } from './tree-stump';

/** A hollow stem from y = −1 to 1, drawn twice as large and one metre up. */
const stem = () => new CylinderGeometry(0.2, 0.3, 2, 8, 1, true);
const drawn = new Matrix4().makeScale(2, 2, 2).setPosition(0, 1, 0);

describe('stump of a hidden tree (M6.3)', () => {
  it('finds the closed outline of the stem at the cut', () => {
    const loops = sectionLoops(stem(), drawn, 0.5);
    expect(loops).toHaveLength(1);
    for (const p of loops[0]!) {
      expect(p.y).toBeCloseTo(0.5, 5);
      expect(Math.hypot(p.x, p.z)).toBeGreaterThan(0.45);
      expect(Math.hypot(p.x, p.z)).toBeLessThan(0.6);
    }
    expect(sectionLoops(stem(), drawn, 9)).toEqual([]);
  });

  it('closes it with a level lid that looks up, whatever way the outline runs', () => {
    for (const source of [stem(), new BoxGeometry(0.5, 2, 0.5)]) {
      const before = source.getAttribute('position').count;
      const lidded = withStumpLid(source, drawn, 0.5);
      expect(source.getAttribute('position').count).toBe(before);
      const position = lidded.getAttribute('position');
      const normal = lidded.getAttribute('normal');
      expect(position.count).toBeGreaterThan(before + 3);
      for (let i = before; i < position.count; i++) {
        expect(new Vector3().fromBufferAttribute(position, i).applyMatrix4(drawn).y).toBeCloseTo(
          0.5,
        );
        expect(normal.getY(i)).toBeCloseTo(1);
      }
      const index = lidded.getIndex()!;
      const lid = (index.count - (source.getIndex()?.count ?? before)) / 3;
      expect(lid).toBeGreaterThanOrEqual(3);
      for (let t = index.count - lid * 3; t < index.count; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) =>
          new Vector3().fromBufferAttribute(position, index.getX(t + k)),
        ) as [Vector3, Vector3, Vector3];
        expect(b.sub(a).cross(c.sub(a)).y).toBeGreaterThan(0);
      }
    }
  });

  it('leaves a part alone that the plane does not touch', () => {
    const source = stem();
    expect(withStumpLid(source, drawn, 9)).toBe(source);
  });
});
