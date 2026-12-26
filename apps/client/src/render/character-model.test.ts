import {
  Box3,
  Color,
  Group,
  Mesh,
  MeshLambertMaterial,
  type BufferGeometry,
  type Material,
} from 'three';
import { describe, expect, it } from 'vitest';
import { FALLBACK_CLASS_COLOR } from '../util/color';
import {
  CHARACTER_MODEL_HEIGHT,
  IDLE_BOB_AMPLITUDE_M,
  IDLE_BOB_PERIOD_S,
  PROCEDURAL_SKIN,
  buildCharacterModel,
  idleBobOffset,
  proceduralSitDrop,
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
  it('builds the world figure from primitives, feet on the ground, facing +Z', () => {
    const model = buildCharacterModel('#3366cc');
    const meshes = meshesOf(model);
    // Crossed legs, only for somebody who sits on them, and:
    // Body, shoulders, head, nose + the hair cap (hidden without hair).
    expect(meshes).toHaveLength(6);
    expect(meshes.filter((mesh) => mesh.visible)).toHaveLength(4);
    const visible = new Box3();
    for (const mesh of meshes) if (mesh.visible) visible.expandByObject(mesh);
    expect(visible.min.y).toBeCloseTo(0, 5);
    expect(visible.max.y).toBeCloseTo(CHARACTER_MODEL_HEIGHT, 1);
    expect(CHARACTER_MODEL_HEIGHT).toBeGreaterThan(1.7);
    expect(CHARACTER_MODEL_HEIGHT).toBeLessThan(1.9);
    // The nose reaches further forward (+Z) than the back of the body.
    expect(visible.max.z).toBeGreaterThan(Math.abs(visible.min.z));
  });

  it('tints the body with the class colour and the trim darker', () => {
    const model = buildCharacterModel('#3366cc');
    const [torso, shoulders, head] = meshesOf(model) as [Mesh, Mesh, Mesh];
    expect(materialOf(torso).color.getHexString()).toBe('3366cc');
    const trim = materialOf(shoulders).color;
    expect(trim.r).toBeLessThan(materialOf(torso).color.r);
    expect(materialOf(head).color.getHexString()).toBe(PROCEDURAL_SKIN.slice(1));

    model.setColor('#cc3333');
    expect(materialOf(torso).color.getHexString()).toBe('cc3333');
    model.setColor('not-a-colour');
    expect(materialOf(torso).color.getHexString()).toBe(FALLBACK_CLASS_COLOR.slice(1));
  });

  it('shows the appearance colours (M4.3): outfit tint, skin, hair cap', () => {
    const model = buildCharacterModel({
      classColor: '#808080',
      outfitTint: '#ff8000',
      skin: '#5a3b2c',
      hair: '#cfac68',
    });
    const [torso, , head, , hair] = meshesOf(model) as [Mesh, Mesh, Mesh, Mesh, Mesh];
    // Class colour multiplied by the outfit tint.
    expect(materialOf(torso).color.getHexString()).toBe(
      new Color('#808080').multiply(new Color('#ff8000')).getHexString(),
    );
    expect(materialOf(head).color.getHexString()).toBe('5a3b2c');
    expect(hair.visible).toBe(true);
    expect(materialOf(hair).color.getHexString()).toBe('cfac68');

    model.setColors({ classColor: '#808080', outfitTint: '#ffffff', skin: 'bad', hair: null });
    expect(materialOf(torso).color.getHexString()).toBe('808080');
    expect(materialOf(head).color.getHexString()).toBe(PROCEDURAL_SKIN.slice(1));
    expect(hair.visible).toBe(false);
  });

  it('wears the colours of armour on low (M6.5), simple clothes keep the class and the chosen colour', () => {
    const base = { classColor: '#808080', outfitTint: '#ff8000', skin: '#5a3b2c', hair: null };
    const model = buildCharacterModel({
      ...base,
      armour: { cloth: '#000000', trim: '#c0a060', head: '#445566' },
    });
    const [torso, shoulders, , nose, hair] = meshesOf(model) as [Mesh, Mesh, Mesh, Mesh, Mesh];
    // 85 % of the armour over the class colour; the colour chosen for the simple clothes is under it.
    expect(materialOf(torso).color.getHexString()).toBe('131313');
    expect(materialOf(shoulders).color.getHexString()).toBe('c0a060');
    expect(materialOf(nose)).toBe(materialOf(shoulders));
    // Something on the head shows also without hair and hides its colour.
    expect(hair.visible).toBe(true);
    expect(materialOf(hair).color.getHexString()).toBe('445566');

    model.setColors({ ...base, hair: '#cfac68', armour: { cloth: null, trim: null, head: null } });
    const cloth = new Color('#808080').multiply(new Color('#ff8000'));
    expect(materialOf(torso).color.getHexString()).toBe(cloth.getHexString());
    expect(materialOf(shoulders).color.getHexString()).toBe(
      cloth.clone().multiplyScalar(0.6).getHexString(),
    );
    expect(materialOf(hair).color.getHexString()).toBe('cfac68');
  });

  it('owns its materials (two models share none) and shares the geometries', () => {
    const a = meshesOf(buildCharacterModel('#808080'));
    const b = meshesOf(buildCharacterModel('#808080'));
    for (let i = 0; i < a.length; i += 1) {
      expect(a[i]?.geometry).toBe(b[i]?.geometry);
      expect(a[i]?.material).not.toBe(b[i]?.material);
    }
  });

  it('disposes every own material once, keeps the shared geometries and detaches', () => {
    const model = buildCharacterModel('#808080', true);
    expect(meshesOf(model).every((mesh) => mesh.castShadow)).toBe(true);
    const materials = new Set<Material>(meshesOf(model).map(materialOf));
    const geometries = new Set<BufferGeometry>(meshesOf(model).map((mesh) => mesh.geometry));
    let events = 0;
    const disposed = new Set<BufferGeometry | Material>();
    for (const resource of [...materials, ...geometries]) {
      resource.addEventListener('dispose', () => {
        disposed.add(resource);
        events += 1;
      });
    }
    const parent = new Group();
    parent.add(model.root);
    model.dispose();
    model.dispose();
    // 4 materials (body, trim, skin, hair), each exactly once; geometries are shared.
    expect(disposed.size).toBe(4);
    expect(events).toBe(4);
    expect(model.materials).toHaveLength(4);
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

describe('procedural seated pose (M4.8)', () => {
  it('scales the GLB drop to the procedural height and caps it', () => {
    expect(proceduralSitDrop(0, 0.72, 1.8)).toBe(0);
    expect(proceduralSitDrop(1, 0.4, 1.8)).toBeCloseTo((0.4 * CHARACTER_MODEL_HEIGHT) / 1.8);
    expect(proceduralSitDrop(0.5, 0.4, 1.8)).toBeCloseTo((0.2 * CHARACTER_MODEL_HEIGHT) / 1.8);
    // The torso keeps 45 % of its 1.25 m height.
    expect(proceduralSitDrop(1, 0.72, 1.8)).toBeCloseTo(1.25 * 0.55);
    expect(proceduralSitDrop(1, 1.5, 1.8)).toBeCloseTo(1.25 * 0.55);
    expect(proceduralSitDrop(1, 0.72, 0)).toBe(0);
    expect(proceduralSitDrop(Number.NaN, 0.72, 1.8)).toBe(0);
  });

  it('lowers the head onto a shorter, wider torso and stands back up exactly', () => {
    const model = buildCharacterModel('#3366cc');
    const top = () => {
      model.root.updateMatrixWorld(true);
      return Math.max(...meshesOf(model).map((mesh) => mesh.position.y));
    };
    const standing = top();
    model.setSit(1, 0.5);
    expect(top()).toBeCloseTo(standing - 0.5);
    model.setSit(0, 0);
    expect(top()).toBeCloseTo(standing);
    model.dispose();
  });

  it('has crossed legs only while it sits on them, in front of the body and on the ground', () => {
    const model = buildCharacterModel('#3366cc');
    const shown = () => meshesOf(model).filter((mesh) => mesh.visible).length;
    const standing = shown();
    model.setSit(1, 0.6, false);
    expect(shown()).toBe(standing);
    model.setSit(1, 0.6, true);
    expect(shown()).toBe(standing + 1);
    model.root.updateMatrixWorld(true);
    const legs = new Box3().setFromObject(meshesOf(model).at(-1)!);
    expect(legs.max.z).toBeGreaterThan(0.45);
    expect(legs.min.y).toBeGreaterThan(-0.05);
    expect(legs.max.y).toBeLessThan(0.45);
    model.setSit(0, 0, true);
    expect(shown()).toBe(standing);
    model.dispose();
  });
});
