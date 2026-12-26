import { type BufferGeometry, type Mesh, Scene, type ShaderMaterial } from 'three';
import { expect, it } from 'vitest';
import { SecondShadows, type ShadowOwner } from './second-shadow';

const owner = (id: number, over: Partial<ShadowOwner> = {}): ShadowOwner => ({
  ...{ id, answer: 'go', x: 0, z: 0, heading: 0, own: false },
  ...over,
});
function setup(owners: ShadowOwner[]) {
  const scene = new Scene();
  const layer = new SecondShadows(
    { scene },
    { owners: () => owners, palette: { deep: '#25c9b8', matter: '#0b1418' } },
  );
  const mesh = scene.getObjectByName('second-shadows') as Mesh<BufferGeometry, ShaderMaterial>;
  const update = (dtS = 0.05) =>
    layer.update({ dtS, focus: { x: 0, z: 0 }, heightAt: (x) => x * 0.1 });
  /** Middle of the far end of the first shadow. */
  const end = () => {
    const at = mesh.geometry.getAttribute('position');
    return { x: (at.getX(14) + at.getX(15)) / 2, z: (at.getZ(14) + at.getZ(15)) / 2 };
  };
  return { scene, layer, mesh, update, end };
}

it('long and ahead of who goes, short and behind who stays, and it lies on the ground', () => {
  const owners = [owner(1, { own: true })];
  const { end, mesh, update } = setup(owners);
  update();
  expect(mesh.visible).toBe(true);
  const long = end().z;
  expect(long).toBeGreaterThan(3);
  owners[0] = owner(1, { own: true, answer: 'stay' });
  update();
  expect(end().z).toBeLessThan(-1);
  expect(-end().z).toBeLessThan(long * 0.6);
  const at = mesh.geometry.getAttribute('position');
  for (let i = 0; i < 16; i += 1) expect(at.getY(i)).toBeCloseTo(at.getX(i) * 0.1 + 0.045, 5);
  // Under every ring and mark.
  expect(mesh.renderOrder).toBeLessThan(1);
});

it('turns after its owner the short way, follows others, and leaps with them', () => {
  const owners = [owner(1, { heading: 0.1 })];
  const { end, update } = setup(owners);
  update();
  owners[0] = owner(1, { heading: Math.PI * 2 - 0.1, x: 2 });
  update();
  expect(end().x).toBeLessThan(2);
  for (let i = 0; i < 100; i += 1) update();
  expect(end().x).toBeCloseTo(2 + Math.sin(-0.1) * 3.4, 2);
  owners[0] = owner(1, { x: 30 });
  update();
  expect(end().x).toBeGreaterThan(29);
});

it('nobody with an answer near: nothing is drawn; the nearest come first', () => {
  const owners: ShadowOwner[] = [];
  const { layer, mesh, scene, update } = setup(owners);
  update();
  expect(mesh.visible).toBe(false);
  owners.push(owner(99, { x: 60 }));
  update();
  expect(mesh.visible).toBe(false);
  for (let id = 1; id <= 30; id += 1) owners.push(owner(id, { x: id }));
  update();
  expect(mesh.geometry.drawRange.count).toBe(24 * 7 * 6);
  layer.dispose();
  expect(scene.children).toEqual([]);
});
