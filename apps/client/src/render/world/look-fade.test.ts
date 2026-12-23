import { BoxGeometry, Group, Mesh, MeshLambertMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { LookFade } from './look-fade';

const box = (material: MeshLambertMaterial) => new Mesh(new BoxGeometry(), material);

describe('LookFade (M4.15 §5.3)', () => {
  it('fades a look in over a quarter second and leaves its materials as they were', () => {
    const stone = new MeshLambertMaterial();
    const glass = new MeshLambertMaterial({ transparent: true, opacity: 0.6 });
    const fade = new LookFade();
    fade.start(new Group().add(box(stone), box(glass)), []);
    expect([stone.transparent, stone.opacity]).toEqual([true, 0]);
    expect(glass.opacity).toBe(0.6);
    fade.update(1000);
    fade.update(1125);
    expect(stone.opacity).toBeCloseTo(0.5);
    fade.update(1250);
    expect([stone.transparent, stone.opacity, fade.active]).toEqual([false, 1, false]);
  });

  it('never touches a material that something already drawn uses', () => {
    const shared = new MeshLambertMaterial();
    const fade = new LookFade();
    fade.start(new Group().add(box(shared)), [new Group().add(box(shared))]);
    expect([shared.transparent, shared.opacity, fade.active]).toEqual([false, 1, false]);
  });
});
