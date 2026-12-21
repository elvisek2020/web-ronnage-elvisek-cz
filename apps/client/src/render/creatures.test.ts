import { Box3, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { buildCreature, creatureModelOf, poseLegs, type CreatureModel } from './creatures';
import { clampScale } from './mobs';

const LEGS: Record<CreatureModel, number> = {
  wolf: 4,
  boar: 4,
  spider: 8,
  beetle: 6,
  critter: 4,
};

describe('buildCreature', () => {
  it.each(Object.keys(LEGS) as CreatureModel[])('builds a %s from primitives', (model) => {
    const creature = buildCreature(model, '#806040');
    expect(creature.legs).toHaveLength(LEGS[model]);
    expect(creature.materials).toHaveLength(2);
    expect(creature.materials[0]?.color.getHexString()).toBe('806040');
    const box = new Box3().setFromObject(creature.body);
    // Stands on the ground and fits its declared height (nameplate, picking).
    expect(box.min.y).toBeGreaterThan(-0.1);
    expect(box.max.y).toBeLessThan(creature.height + 0.15);
    // Faces +Z: the head end reaches further forward than the tail end.
    expect(box.max.z).toBeGreaterThan(0.3);
  });

  it('builds the critter as a small long-eared animal (M4.2)', () => {
    const critter = buildCreature('critter', '#b39a72');
    const box = new Box3().setFromObject(critter.body);
    const size = box.getSize(new Vector3());
    // About 0.45 m to the ear tips, much smaller than a wolf.
    expect(size.y).toBeGreaterThan(0.4);
    expect(size.y).toBeLessThan(0.55);
    expect(critter.height).toBeGreaterThanOrEqual(box.max.y - 0.02);
    expect(Math.max(size.x, size.z) / 2).toBeLessThanOrEqual(critter.radius + 0.05);
    const wolf = new Box3().setFromObject(buildCreature('wolf', '#808080').body);
    expect(size.y).toBeLessThan(wolf.getSize(new Vector3()).y * 0.5);
    // The ears are the tallest part: taller than wide.
    const ears: Box3[] = [];
    critter.body.traverse((node) => {
      if (node instanceof Mesh && node.position.y > 0.38) ears.push(new Box3().setFromObject(node));
    });
    expect(ears).toHaveLength(2);
    for (const ear of ears) {
      const earSize = ear.getSize(new Vector3());
      expect(earSize.y).toBeGreaterThan(earSize.x * 2);
    }
    // Feet on the ground.
    expect(box.min.y).toBeCloseTo(0, 2);
    expect(creatureModelOf('critter')).toBe('critter');
  });

  it('shares geometries between creatures of the same model', () => {
    const a = buildCreature('wolf', '#808080');
    const b = buildCreature('wolf', '#404040');
    const geometryOf = (body: typeof a.body) => {
      const list: unknown[] = [];
      body.traverse((node) => {
        if ('geometry' in node) list.push(node.geometry);
      });
      return list;
    };
    expect(geometryOf(a.body)).toEqual(geometryOf(b.body));
    expect(a.materials[0]).not.toBe(b.materials[0]);
  });

  it('falls back to the wolf for an unknown model and clamps the scale', () => {
    expect(creatureModelOf('dragon')).toBe('wolf');
    expect(creatureModelOf('spider')).toBe('spider');
    expect(clampScale(1.4)).toBe(1.4);
    expect(clampScale(100)).toBe(5);
    expect(clampScale(Number.NaN)).toBe(1);
  });
});

describe('poseLegs', () => {
  it('swings legs only while walking', () => {
    const { legs } = buildCreature('wolf', '#808080');
    poseLegs(legs, 1, 0);
    expect(legs.map((leg) => leg.pivot.rotation.x)).toEqual([0, 0, 0, 0]);
    poseLegs(legs, 1, 1);
    const [frontLeft, frontRight] = legs;
    expect(frontLeft?.pivot.rotation.x).not.toBe(0);
    // Diagonal gait: the two front legs swing in opposite directions.
    expect(Math.sign(frontLeft?.pivot.rotation.x ?? 0)).toBe(
      -Math.sign(frontRight?.pivot.rotation.x ?? 0),
    );
  });
});
