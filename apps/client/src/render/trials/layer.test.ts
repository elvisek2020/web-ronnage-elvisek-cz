import type { InstancedMesh, Mesh, Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { NO_RULES, type TrialNow } from '../../encounters/encounter-store';
import { TEST_ARMOUR, TEST_STAG } from '../../encounters/trials-fixture';
import { nightLightSources } from '../atmosphere/night-lights';
import { layerContext, pass, picksOf, stubPlates } from '../layer-test-kit';
import { PICK_IDS } from '../pick-ids';
import type { RingMesh } from './ring';
import { ROPE_LABEL_M, TrialStage, type HalberdRow } from '.';

stubPlates();

// Every frame of the kit is at 0 ms.

const [west, east] = TEST_ARMOUR.drops!.places;
const up = { readyAtMs: 0, downAtMs: null };

function make() {
  const context = layerContext();
  const state = {
    rules: { ...NO_RULES, drops: [up, up] } as TrialNow | null,
    at: null as { x: number; z: number } | null,
    rows: [] as HalberdRow[],
    pulled: null as number | null,
    barred: false,
  };
  const layer = new TrialStage(context, {
    label: 'pull',
    rules: () => state.rules,
    creature: () => state.at,
    atHand: () => null,
    pulled: () => state.pulled,
    barred: () => state.barred,
    halberds: () => state.rows,
    calm: true,
  });
  const seen = () => {
    const found: string[] = [];
    context.scene.traverseVisible((node: Object3D) => {
      if ((node as Mesh).isMesh) found.push(node.name.replace('trials:', ''));
    });
    return found.sort();
  };
  const all = (name: string) => {
    const found: Object3D[] = [];
    context.scene.traverseVisible(
      (node) => void (node.name === `trials:${name}` && found.push(node)),
    );
    return found;
  };
  const plates = () => {
    const out: unknown[] = [];
    layer.collectPlates(out as never);
    return out.length;
  };
  return { all, layer, plates, seen, state };
}

describe('what hangs over Nikdo (HN)', () => {
  it('is there only while the own fight runs, and leaves nothing behind', () => {
    const lights = nightLightSources().size;
    const { layer, seen } = make();
    pass(layer, 0.1, west!.rope);
    expect([seen(), picksOf(layer)]).toEqual([[], []]);
    layer.setFight(TEST_ARMOUR);
    pass(layer, 0.1, west!.rope);
    const each = ['chain', 'handle', 'lamp', 'ring', 'rope'].flatMap((name) => [name, name]);
    expect(seen()).toEqual([...each, 'masts'].sort());
    expect(picksOf(layer)).toEqual([PICK_IDS.rope.id(0), PICK_IDS.rope.id(1)]);
    expect(nightLightSources().size).toBe(lights + 2);
    layer.setFight(null);
    pass(layer, 0.1, west!.rope);
    expect([seen(), picksOf(layer), nightLightSources().size]).toEqual([[], [], lights]);
    // The stag has no ropes.
    layer.setFight(TEST_STAG);
    pass(layer, 0.1, west!.rope);
    expect(seen()).toEqual([]);
    layer.dispose();
  });

  it('the ring says when the creature stands under it, also while the lamp falls', () => {
    const { all, layer, state } = make();
    layer.setFight(TEST_ARMOUR);
    const under = () => {
      for (let i = 0; i < 4; i += 1) pass(layer, 0.1, west!.rope);
      return all('ring').map((ring) => (ring as RingMesh).material.uniforms.uUnder.value);
    };
    state.at = { x: west!.x + 3.2, z: west!.z };
    expect(under()).toEqual([1, 0]);
    state.at = { x: west!.x + 3.4, z: west!.z };
    expect(under()).toEqual([0, 0]);
    // One that is on its way up has only a part of its ring, and nobody is called to it.
    state.at = { x: west!.x, z: west!.z };
    state.rules = { ...NO_RULES, drops: [{ readyAtMs: 9_000, downAtMs: null }, up] };
    expect(under()).toEqual([0, 0]);
    // In the moment it falls one wants to see just that.
    const falls = { readyAtMs: 20_000, downAtMs: 300 };
    state.rules = { ...NO_RULES, drops: [falls, up] };
    expect(under()).toEqual([1, 0]);
  });

  it('comes down on the head of whoever stands in its ring, not beside him, and straight when nobody does', () => {
    const { all, layer, state } = make();
    layer.setFight(TEST_ARMOUR);
    const lampAt = () => {
      pass(layer, 0.1, west!.rope);
      // The group of the wheel.
      const { x, z } = all('lamp')[0]!.parent!.position;
      return [x - west!.x, z - west!.z].map((m) => Math.round(m * 10) / 10);
    };
    state.at = { x: west!.x + 1, z: west!.z - 2 };
    expect(lampAt()).toEqual([0, 0]);
    state.rules = { ...NO_RULES, drops: [{ readyAtMs: 20_000, downAtMs: 1 }, up] };
    expect(lampAt()).toEqual([1, -2]);
    state.at = { x: west!.x + 6, z: west!.z };
    expect(lampAt()).toEqual([0, 0]);
  });

  it('the nearest rope says what to do, not one that slips from the hands or is pulled', () => {
    const { all, layer, plates, state } = make();
    layer.setFight(TEST_ARMOUR);
    pass(layer, 0.1, { x: west!.rope.x, z: west!.rope.z + ROPE_LABEL_M + 1 });
    expect(plates()).toBe(0);
    pass(layer, 0.1, { x: west!.rope.x, z: west!.rope.z + 2 });
    expect(plates()).toBe(1);
    const [hangs] = all('handle').map(({ position }) => position.y);
    state.rules = { ...state.rules!, slippedUntilMs: 60_000 };
    for (let i = 0; i < 4; i += 1) pass(layer, 0.1, west!.rope);
    expect(plates()).toBe(0);
    expect(all('handle')[0]!.position.y).toBeGreaterThan(hangs! + 0.5);
    state.rules = { ...NO_RULES, drops: [up, up] };
    state.pulled = 0;
    pass(layer, 0.1, west!.rope);
    expect(plates()).toBe(0);
    // Nor one an attack is about to strike.
    state.pulled = null;
    pass(layer, 0.1, west!.rope);
    expect(plates()).toBe(1);
    state.barred = true;
    pass(layer, 0.1, west!.rope);
    expect(plates()).toBe(0);
  });

  it('halberds stand along their line inside of the arena, one draw call for all rows', () => {
    const { layer, seen, state, all } = make();
    layer.setFight(TEST_ARMOUR);
    const { arena } = TEST_ARMOUR;
    const row = (id: number, side: number): HalberdRow => ({
      ...{ id, x: arena.x - 14, z: arena.z + side * 7, heading: Math.PI / 2, len: 28 },
      ...{ bornAtMs: -2_000, struckAtMs: null },
    });
    state.rows = [row(1, -1), row(2, 1)];
    pass(layer, 0.1, east!.rope);
    expect(seen().filter((name) => name === 'halberds')).toHaveLength(1);
    const { count } = all('halberds')[0] as InstancedMesh;
    // The corners of a round arena have none.
    expect(count).toBeGreaterThan(24);
    expect(count).toBeLessThan(44);
    state.rows = [];
    pass(layer, 0.1, east!.rope);
    expect(seen()).not.toContain('halberds');
  });
});
