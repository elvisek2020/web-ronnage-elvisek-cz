import { Box3, Group, Mesh, MeshLambertMaterial, type BufferGeometry, type Material } from 'three';
import { describe, expect, it } from 'vitest';
import { FALLBACK_CLASS_COLOR } from '../util/color';
import {
  CHARACTER_MODEL_HEIGHT,
  IDLE_BOB_AMPLITUDE_M,
  IDLE_BOB_PERIOD_S,
  buildCharacterModel,
  idleBobOffset,
} from './character-model';

function meshesOf(model: ReturnType<typeof buildCharacterModel>): Mesh[] {
  const meshes: Mesh[] = [];
  model.root.traverse((node) => {
    if (node instanceof Mesh) meshes.push(node as Mesh);
  });
  return meshes;
}

function materialOf(mesh: Mesh): MeshLambertMaterial {
  const material = mesh.material;
  if (!(material instanceof MeshLambertMaterial)) throw new Error('unexpected material');
  return material;
}

describe('buildCharacterModel', () => {
  it('builds the world figure from four primitives, feet on the ground, facing +Z', () => {
    const model = buildCharacterModel('#3366cc');
    const meshes = meshesOf(model);
    expect(meshes).toHaveLength(4);
    const box = new Box3().setFromObject(model.root);
    expect(box.min.y).toBeCloseTo(0, 5);
    expect(box.max.y).toBeCloseTo(CHARACTER_MODEL_HEIGHT, 1);
    expect(CHARACTER_MODEL_HEIGHT).toBeGreaterThan(1.7);
    expect(CHARACTER_MODEL_HEIGHT).toBeLessThan(1.9);
    // The nose reaches further forward (+Z) than the back of the body.
    expect(box.max.z).toBeGreaterThan(Math.abs(box.min.z));
  });

  it('tints the body with the class colour and the trim darker', () => {
    const model = buildCharacterModel('#3366cc');
    const [torso, shoulders, head] = meshesOf(model) as [Mesh, Mesh, Mesh];
    expect(materialOf(torso).color.getHexString()).toBe('3366cc');
    const trim = materialOf(shoulders).color;
    expect(trim.r).toBeLessThan(materialOf(torso).color.r);
    expect(materialOf(head).color.getHexString()).toBe('e2c29f');

    model.setColor('#cc3333');
    expect(materialOf(torso).color.getHexString()).toBe('cc3333');
    model.setColor('not-a-colour');
    expect(materialOf(torso).color.getHexString()).toBe(FALLBACK_CLASS_COLOR.slice(1));
  });

  it('owns its geometries and materials (two models share nothing)', () => {
    const a = meshesOf(buildCharacterModel('#808080'));
    const b = meshesOf(buildCharacterModel('#808080'));
    for (let i = 0; i < a.length; i += 1) {
      expect(a[i]?.geometry).not.toBe(b[i]?.geometry);
      expect(a[i]?.material).not.toBe(b[i]?.material);
    }
  });

  it('disposes every geometry and material once and detaches from the parent', () => {
    const model = buildCharacterModel('#808080');
    const resources = new Set<BufferGeometry | Material>();
    for (const mesh of meshesOf(model)) {
      resources.add(mesh.geometry);
      resources.add(materialOf(mesh));
    }
    const disposed = new Set<BufferGeometry | Material>();
    let events = 0;
    for (const resource of resources) {
      resource.addEventListener('dispose', () => {
        disposed.add(resource);
        events += 1;
      });
    }
    const parent = new Group();
    parent.add(model.root);
    model.dispose();
    model.dispose();
    // 4 geometries + 3 materials (body, trim, skin), each exactly once.
    expect(disposed.size).toBe(7);
    expect(events).toBe(7);
    expect(model.root.parent).toBeNull();
  });

  it('bobs gently (≤ 2 cm) without moving the feet', () => {
    const model = buildCharacterModel('#808080');
    const body = model.root.children[0];
    model.animate(IDLE_BOB_PERIOD_S / 2);
    expect(body?.position.y).toBeCloseTo(2 * IDLE_BOB_AMPLITUDE_M, 6);
    expect(model.root.position.y).toBe(0);
    model.animate(IDLE_BOB_PERIOD_S);
    expect(body?.position.y).toBeCloseTo(0, 6);
  });
});

describe('idleBobOffset', () => {
  it('starts at rest, stays within 0 … 2 cm and ignores bad input', () => {
    expect(idleBobOffset(0)).toBe(0);
    for (let t = 0; t < 10; t += 0.1) {
      const y = idleBobOffset(t);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(0.02);
    }
    expect(idleBobOffset(Number.NaN)).toBe(0);
    expect(idleBobOffset(Number.POSITIVE_INFINITY)).toBe(0);
  });
});
