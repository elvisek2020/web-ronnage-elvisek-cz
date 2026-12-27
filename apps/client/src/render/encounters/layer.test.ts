import type { Color, InstancedBufferGeometry, Mesh, ShaderMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { TEST_ENCOUNTER, TEST_ENCOUNTERS } from '../../encounters/summit-fixture';
import type { Air } from '../atmosphere/air';
import { nightLightSources } from '../atmosphere/night-lights';
import { layerContext, pass, picksOf, stubPlates } from '../layer-test-kit';
import { PICK_IDS } from '../pick-ids';
import { BOWL_LABEL_M, EncounterStage } from './index';

let airs: (readonly Air[])[] = [];
vi.mock('../atmosphere', async (original) => ({
  ...(await original<object>()),
  atmosphereOf: () => ({ setAir: (next: readonly Air[]) => void airs.push(next) }),
}));
stubPlates();

const { arena, object } = TEST_ENCOUNTERS[0]!;
const FAR = { x: object.x, z: object.z + 60 };

function make() {
  airs = [];
  const context = layerContext();
  const state = {
    others: [] as { id: number; x: number; z: number }[],
    guardian: null as { id: number; x: number; z: number } | null,
    own: null as { fightInMs: number; health: number } | null,
  };
  const layer = new EncounterStage(context, {
    label: () => 'look into the fire',
    own: () => state.own,
    atHand: () => null,
    fighters: () => state.others,
    guardian: () => state.guardian,
    calm: false,
  });
  layer.setEncounters([{ guide: TEST_ENCOUNTERS[0]!, index: 0 }]);
  const meshes = () => {
    const found: Mesh<InstancedBufferGeometry>[] = [];
    context.scene.traverseVisible((node) => {
      if ((node as Mesh).isMesh) found.push(node as Mesh<InstancedBufferGeometry>);
    });
    return found;
  };
  const plate = () => {
    const out: unknown[] = [];
    layer.collectPlates(out as never);
    return out.length;
  };
  return { layer, state, meshes, plate };
}

describe('the stage of a private fight (R2.4)', () => {
  it('a bowl and its fire: two draw calls, and nothing to click until it calls', () => {
    const lights = nightLightSources().size;
    const { layer, meshes, plate } = make();
    pass(layer, 0.1, object);
    expect(meshes()).toHaveLength(2);
    expect(picksOf(layer)).toEqual([]);
    expect(plate()).toBe(0);
    layer.setBowl(TEST_ENCOUNTER, 'calling', true);
    pass(layer, 0.1, { x: object.x, z: object.z + BOWL_LABEL_M + 1 });
    expect(picksOf(layer)).toEqual([PICK_IDS.encounter.id(0)]);
    expect(plate()).toBe(0);
    pass(layer, 0.1, { x: object.x, z: object.z + BOWL_LABEL_M - 1 });
    expect(plate()).toBe(1);
    expect(nightLightSources().size).toBe(lights + 1);
    // The fire is out there in the shape of somebody: the bowl gives no light.
    layer.setBowl(TEST_ENCOUNTER, 'empty', false);
    pass(layer, 0.1, object);
    expect(nightLightSources().size).toBe(lights);
    expect(picksOf(layer)).toEqual([]);
    layer.dispose();
    expect(nightLightSources().size).toBe(lights);
  });

  it('the hem of the arena is there only for the own fight', () => {
    const { layer, meshes } = make();
    const quiet = meshes().length;
    layer.setArena(TEST_ENCOUNTER);
    pass(layer, 0.3, arena);
    expect(meshes()).toHaveLength(quiet + 1);
    layer.setArena(null);
    pass(layer, 3, arena);
    expect(meshes()).toHaveLength(quiet);
    layer.dispose();
  });

  it('the hem flares up with news and at the end, turquoise then, and is gone again', () => {
    const { layer, meshes } = make();
    const quiet = meshes().length;
    const hem = () => {
      const mesh = meshes().find(({ name }) => name === 'encounters:hem');
      const uniforms = (mesh?.material as ShaderMaterial | undefined)?.uniforms;
      return (
        uniforms && {
          surge: uniforms.uSurge!.value as number,
          heat: uniforms.uHeat!.value as number,
        }
      );
    };
    layer.setArena(TEST_ENCOUNTER, 0, true);
    pass(layer, 0.35, arena);
    expect(hem()?.surge).toBeGreaterThan(0.9);
    pass(layer, 3, arena);
    expect(hem()).toEqual({ surge: 0, heat: 0 });
    layer.setArena(TEST_ENCOUNTER, 1, true);
    pass(layer, 0.35, arena);
    expect(hem()?.surge).toBeGreaterThan(0.9);
    expect(hem()?.heat).toBe(1);
    // Back in the own fight: it burns, but nothing new is told.
    pass(layer, 3, arena);
    layer.setArena(TEST_ENCOUNTER, 1);
    pass(layer, 0.1, arena);
    expect(hem()?.surge).toBe(0);
    layer.setArena(null);
    pass(layer, 3, arena);
    expect(meshes()).toHaveLength(quiet);
    layer.release(TEST_ENCOUNTER);
    pass(layer, 0.35, arena);
    expect(hem()?.surge).toBeGreaterThan(0.9);
    pass(layer, 3, arena);
    pass(layer, 3, arena);
    expect(meshes()).toHaveLength(quiet);
    layer.dispose();
  });

  it('he throws light on the ground, more in the last phase, and leaves none behind', () => {
    const { layer, state } = make();
    pass(layer, 0.1, arena);
    const before = new Set(nightLightSources());
    const glow = () => [...nightLightSources()].filter((source) => !before.has(source));
    layer.setArena(TEST_ENCOUNTER);
    state.guardian = { id: 900, x: arena.x + 4, z: arena.z };
    pass(layer, 0.1, arena);
    expect(glow()).toMatchObject([{ x: arena.x + 4, z: arena.z }]);
    const { intensity } = glow()[0]!;
    layer.setArena(TEST_ENCOUNTER, 1, true);
    pass(layer, 0.1, arena);
    expect(glow()).toHaveLength(1);
    expect(glow()[0]!.intensity).toBeGreaterThan(intensity);
    state.guardian = null;
    pass(layer, 0.1, arena);
    expect(glow()).toEqual([]);
    layer.dispose();
  });

  it('the sky closes with the phases, and clears where he was let go', () => {
    const { layer } = make();
    const now = () => airs.at(-1)!.map(({ look, strength }) => [look, strength]);
    expect(now()).toEqual([['summit', undefined]]);
    layer.setArena(TEST_ENCOUNTER, 0, true);
    const [, [, first]] = now() as [unknown, [string, number]];
    layer.setArena(TEST_ENCOUNTER, 1, true);
    expect(now()[1]).toEqual(['guardian', 1]);
    expect(first).toBeLessThan(1);
    layer.setArena(null);
    expect(now()).toEqual([['summit', undefined]]);
    layer.setBowl(TEST_ENCOUNTER, 'quiet', false);
    expect(now()).toEqual([
      ['summit', undefined],
      ['released', undefined],
    ]);
    layer.dispose();
  });

  it('others who fight shimmer in one draw call, the own guardian burns in another one', () => {
    const { layer, meshes, state } = make();
    pass(layer, 0.1, FAR);
    const quiet = meshes().length;
    state.others = [1, 2, 3].map((id) => ({ id, x: arena.x + id, z: arena.z }));
    pass(layer, 0.1, FAR);
    expect(meshes()).toHaveLength(quiet + 1);
    // Threads and a ring for each of them.
    expect(meshes().map(({ geometry }) => geometry.instanceCount)).toContain(6);
    state.guardian = { id: 900, x: arena.x, z: arena.z };
    pass(layer, 0.1, FAR);
    expect(meshes()).toHaveLength(quiet + 2);
    layer.leave();
    expect(meshes()).toHaveLength(quiet);
    layer.dispose();
  });
});

describe('V1: the warm ground', () => {
  const DREAM = {
    ...TEST_ENCOUNTERS[0]!,
    object: { ...object, model: 'warm_ground' as const },
  };

  it('nothing of it is there until it calls, and in the fight its warmth has got up', () => {
    const lights = nightLightSources().size;
    const { layer, meshes, plate } = make();
    layer.setEncounters([{ guide: DREAM, index: 2 }]);
    pass(layer, 0.1, object);
    expect(meshes()).toHaveLength(0);
    expect(picksOf(layer)).toEqual([]);
    expect(plate()).toBe(0);
    layer.setBowl(TEST_ENCOUNTER, 'calling', true);
    pass(layer, 0.1, object);
    // The hem waits without a flame, as round the bowl.
    expect(meshes().map(({ name }) => name)).toEqual([
      ...['warm-ground', 'warm-ground:smoke', 'encounters:hem'],
    ]);
    expect(picksOf(layer)).toEqual([PICK_IDS.encounter.id(2)]);
    expect(plate()).toBe(1);
    // No light of its own.
    expect(nightLightSources().size).toBe(lights);
    layer.setBowl(TEST_ENCOUNTER, 'empty', false);
    pass(layer, 3, object);
    expect(meshes().filter(({ name }) => name.startsWith('warm'))).toEqual([]);
    layer.dispose();
  });

  it('its arena has the hem of a fire: turquoise is where one is safe', () => {
    const { layer, meshes } = make();
    const colorOf = (model: 'fire_bowl' | 'old_lamp' | 'warm_ground') => {
      layer.setEncounters([{ guide: { ...DREAM, object: { ...object, model } }, index: 2 }]);
      layer.setArena(TEST_ENCOUNTER);
      pass(layer, 3, arena);
      const hem = meshes().find(({ name }) => name === 'encounters:hem');
      const { uniforms } = hem!.material as unknown as ShaderMaterial;
      return (uniforms.uColor!.value as Color).getHexString();
    };
    const fire = colorOf('fire_bowl');
    expect(colorOf('warm_ground')).toBe(fire);
    expect(colorOf('old_lamp')).not.toBe(fire);
    layer.dispose();
  });
});
