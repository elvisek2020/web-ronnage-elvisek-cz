import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Group, type Mesh, MeshLambertMaterial } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { goesHow } from './mob-person';
import { catalogFixture } from './catalog-fixture';
import { DreamFigure } from './dream-figure';
import { forgetEmbers, setEmber } from './ember-state';
import { dreamOf, DREAMS } from './mob-dream';

const FADE = { kneel_s: 1, out_s: 2, rise_s: 2 };
const make = () => {
  const catalog = catalogFixture();
  Object.assign(catalog.visuals.characters, {
    people: { fade: { ...FADE, vein: '#ff7a24', vein_late: '#ffae4a', hem: '#fff0c0' } },
  });
  const figure = new DreamFigure('fox', '#2a2422', {
    ...{ registry: {} as never, catalog, models: false, id: 9 },
    look: dreamOf('mob.dream_hlaska')!,
  });
  new Group().add(figure.root);
  const step = (nowMs: number) => figure.update(0.1, nowMs, 0, false, 1.3, true);
  return { figure, step, bowl: figure.root.getObjectByName('dream:bowl') as Mesh };
};
afterEach(() => forgetEmbers());

describe('V1: a dream', () => {
  it('is known by its template, or by the warm ground that calls it', () => {
    expect(dreamOf('mob.wolf')).toBeNull();
    vi.stubGlobal('__ENCOUNTER_GUIDE__', [
      { mob: 'mob.dream_gate', object: { model: 'warm_ground' } },
      { mob: 'mob.guardian', object: { model: 'fire_bowl' } },
    ]);
    expect(dreamOf('mob.dream_gate')).toEqual({ thing: null, body: null });
    expect(dreamOf('mob.guardian')).toBeNull();
    vi.unstubAllGlobals();
    expect(goesHow(null, { templateId: 'mob.dream_hlaska' })).toBe('sleeps');
  });

  it('gets ready in the very body the content gives it', () => {
    for (const [id, { body }] of Object.entries(DREAMS)) {
      const file = join(
        import.meta.dirname,
        `../../../../../content/mobs/${id.replace('mob.', '')}.yaml`,
      );
      expect(readFileSync(file, 'utf8')).toContain(
        `appearance: { model: ${body!.model}, color: '${body!.color}'`,
      );
    }
  });

  it('is cinder with seams, and carries its thing over its back', () => {
    const { figure, step, bowl } = make();
    figure.setDead(false, 0);
    step(100);
    const materials: MeshLambertMaterial[] = [];
    figure.root.traverse((node) => {
      const { material } = node as Mesh;
      if (material instanceof MeshLambertMaterial && node !== bowl) materials.push(material);
    });
    expect(materials.length).toBeGreaterThan(0);
    expect(materials.every(({ userData }) => userData.ember === true)).toBe(true);
    expect(bowl.visible).toBe(true);
    expect(bowl.position.y).toBeGreaterThan(0.3);
    expect(figure.height).toBeGreaterThan(bowl.position.y);
  });

  it('comes out of the ground from the feet up, the thing with its back', () => {
    setEmber(9, { risesAtMs: 1000 });
    const { figure, step, bowl } = make();
    figure.setDead(false, 1000);
    step(1500);
    expect(bowl.visible).toBe(false);
    step(3100);
    expect(bowl.visible).toBe(true);
  });

  it('settled it goes out where it stands, only the thing is left on the ground', () => {
    const { figure, step, bowl } = make();
    figure.setDead(false, 0);
    step(100);
    const high = bowl.position.y;
    figure.setDead(true, 1000);
    step(1500);
    expect(figure.out).toBe(false);
    expect(bowl.position.y).toBeGreaterThan(high * 0.6);
    step(3000);
    step(4100);
    expect(figure.out).toBe(true);
    expect(bowl.visible).toBe(true);
    expect(bowl.position.y).toBeLessThan(0.05);
    // Whoever comes later finds nothing: it was never seen.
    const late = make();
    late.figure.setDead(true, 0);
    late.step(10);
    expect(late.figure.out).toBe(true);
    expect(late.bowl.visible).toBe(false);
  });
});
