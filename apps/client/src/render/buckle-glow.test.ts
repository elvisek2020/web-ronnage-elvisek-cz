/** V3: which buckles glow, where on the shipped bodies and clothes they lie, and that nobody pays for them who has none. */
import {
  type InstancedBufferGeometry,
  Mesh,
  Scene,
  type ShaderMaterial,
  SkinnedMesh,
  Vector3,
} from 'three';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installFakeDocument } from '../ui/admin/test-dom';
import { BUCKLE_SPOTS, BuckleGlow, GlowingBuckles } from './buckle-glow';
import { buildCharacterModel, CHARACTER_MODEL_HEIGHT } from './character-model';
import { equippedGearOf, resolveLook } from './figures/appearance-render';
import { CharacterFigure } from './figures/character-figure';
import { dressCacheOf } from './figures/wardrobe/dress-cache';
import { piecesOfWorn } from './figures/wardrobe/pieces';
import {
  hasContent,
  shippedCatalogs,
  shippedRegistry,
  type ShippedRegistry,
} from './figures/wardrobe/shipped-fixture';
import type { Halo } from './halos';
import { setWorldCover } from './world-cover';

const ALL = '3333333';
const pawn = (height = CHARACTER_MODEL_HEIGHT) => {
  const { body, root } = buildCharacterModel('#808080');
  return { figure: { bodyNow: body, carrierOf: () => body, height, modelShown: false }, root };
};
const litOf = (glowing: GlowingBuckles | null): Halo[] => {
  const out: Halo[] = [];
  glowing?.collect(out, 1, null);
  return out;
};

describe('buckles that glow (V3)', () => {
  it('only those of step III; nothing for whoever has none, and nothing for nonsense', () => {
    const { figure } = pawn();
    const count = (text: string | undefined) => litOf(GlowingBuckles.of(text, figure)).length;
    expect([undefined, '', '2222222', 'nonsense', '3000000', '3021300', ALL].map(count)).toEqual([
      ...[0, 0, 0, 0, 1, 2, 7],
    ]);
  });

  it('seven places on seven spots, also on the procedural figure, whose spots sink with it when it sits', () => {
    const { figure, root } = pawn();
    root.position.set(10, 2, 20);
    const lit = litOf(GlowingBuckles.of(ALL, figure));
    expect(new Set(lit.map(({ x, y, z }) => `${x} ${y} ${z}`)).size).toBe(7);
    for (const { x, y, z } of lit) {
      expect(Math.hypot(x - 10, z - 20)).toBeLessThan(0.55);
      expect(y - 2).toBeGreaterThan(0);
      expect(y - 2).toBeLessThan(CHARACTER_MODEL_HEIGHT);
    }
    const seated = litOf(GlowingBuckles.of(ALL, pawn(CHARACTER_MODEL_HEIGHT - 0.6).figure));
    seated.forEach(({ y }, i) => expect(y).toBeLessThan(lit[i]!.y - 2));
    expect(Math.min(...seated.map(({ y }) => y))).toBeGreaterThan(0);
  });

  it('everybody together is one draw call, and none while nobody glows; on low without a soft edge', () => {
    const scene = new Scene();
    const glow = new BuckleGlow(scene, true);
    const wearers = Array.from({ length: 30 }, () => GlowingBuckles.of(ALL, pawn().figure)!);
    glow.draw(wearers, 0);
    const meshes = scene.children.filter((node) => node instanceof Mesh) as Mesh[];
    expect(meshes).toHaveLength(1);
    expect((meshes[0]!.geometry as InstancedBufferGeometry).instanceCount).toBe(210);
    const { uniforms } = meshes[0]!.material as ShaderMaterial;
    expect(uniforms.uSoft!.value).toBeGreaterThan(0);
    glow.setModels(false);
    expect(uniforms.uSoft!.value).toBe(0);
    glow.draw([], 0);
    expect(meshes[0]!.visible).toBe(false);
    glow.dispose();
    expect(scene.children).toEqual([]);
  });
});

describe.skipIf(!hasContent)('the spots on the shipped clothes', () => {
  const { render, items } = hasContent ? shippedCatalogs() : ({} as never);
  let registry: ShippedRegistry;
  beforeAll(() => {
    registry = shippedRegistry(render);
    dressCacheOf(registry);
  });
  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
    setWorldCover('none');
  });
  const FAMILIES = ['', 'guild', 'beacon', 'keeper'];
  const cases = ['class.warden', 'class.rune_mage'].flatMap((classId) =>
    ['sturdy', 'slender'].flatMap((body) => FAMILIES.map((family) => ({ classId, body, family }))),
  );

  it.each(cases)('$classId, $body, „$family“: on the cloth, not in the air', async (one) => {
    const { body, classId, family } = one;
    installFakeDocument();
    setWorldCover('build');
    const worn = ['head', 'chest', 'legs', 'hands', 'feet'].map((slot) => {
      const piece = Object.values(items?.items ?? {}).find(
        (item) =>
          family !== '' &&
          item.slot === slot &&
          item.id.startsWith(`item.${family}_`) &&
          (item.classes?.includes(classId) ?? true),
      );
      return piece?.id.replace('item.', '') ?? '';
    });
    const look = resolveLook(
      render,
      classId,
      '#888888',
      { body },
      equippedGearOf('', '', items),
      piecesOfWorn(worn.join(','), classId, render.visuals.wardrobe, items),
    );
    const figure = new CharacterFigure(look, { registry, catalog: render, models: true });
    await vi.waitFor(() => expect(figure.modelShown).toBe(true));
    figure.update(0, 0, { walkedM: 0, moving: false, full: true });
    figure.root.updateMatrixWorld(true);
    const skin: Vector3[] = [];
    figure.root.traverse((node) => {
      if (!(node instanceof SkinnedMesh)) return;
      const mesh = node as SkinnedMesh;
      const { count } = mesh.geometry.getAttribute('position');
      for (let i = 0; i < count; i += 1)
        skin.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
    });
    const spots = litOf(GlowingBuckles.of(ALL, figure));
    expect(spots).toHaveLength(Object.keys(BUCKLE_SPOTS).length);
    for (const [i, slot] of Object.keys(BUCKLE_SPOTS).entries()) {
      const at = new Vector3(spots[i]!.x, spots[i]!.y, spots[i]!.z);
      const near = Math.min(...skin.map((point) => point.distanceTo(at)));
      expect(near, slot).toBeLessThan(0.1);
    }
    figure.dispose();
  });
});
