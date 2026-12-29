import { createFloorField } from '@ronnage/content-schema';
import { CASTLE, CASTLE_FLOORS, castlePlaceAt } from '@ronnage/shared';
import { Vector3, type InstancedMesh } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { layerContext, stubPlates } from '../layer-test-kit';
import { PICK_IDS } from '../pick-ids';
import { tinyScene } from '../scene-fixture';
import { castleHook } from '../town/castle-hooks';
import { sittingSuit, standingSuit } from './armour';
import { ASK_PAUSE_MS, Garrison, type Suit } from './garrison';
import { CastleYield, type CastlePiece } from '../town/castle-cut';
import { GATE_PIECES, isGone, sightPieces } from './hiders';
import { BARE_CASTLE, CastleLife, type CastleLook } from './layer';
import { sightsApart, sightsOf, WATCH_STONES } from './sights';
import { castleSpots } from './spots';
import { thingsGeometry, thingsMaterial } from './things';

/** As `zone.waystones` has them. */
const AT: Readonly<Record<(typeof WATCH_STONES)[number], readonly [number, number]>> = {
  lipovec: [70, 128],
  paseky: [470, 140],
  navrsi: [200, 312],
  rakosna: [400, 416],
  blata: [150, 600],
  hvozd: [700, 170],
  sedlo: [800, 440],
  mohyly: [480, 760],
  hlaska: [830, 762],
};
const stones = WATCH_STONES.map((id) => ({
  ...{ id, nameKey: `waystone.${id}.name` },
  ...{ x: AT[id][0], z: AT[id][1] },
}));
const sights = sightsOf(stones);
const floors = createFloorField([...CASTLE_FLOORS]);
const heightAt = (x: number, z: number) => floors.at(x, z) ?? CASTLE.court;

describe('embrasures (H1)', () => {
  it('nine, each on the line from the court to its stone, never two in one place', () => {
    expect(sights.map(({ id }) => id)).toEqual([...WATCH_STONES]);
    expect(sightsApart(sights)).toBe(true);
    for (const { at, metres, x, z } of sights) {
      const wanted = Math.atan2(z - CASTLE.z, x - CASTLE.x);
      const drawn = Math.atan2(at.z - CASTLE.z, at.x - CASTLE.x);
      expect(Math.abs(wanted - drawn)).toBeLessThan(0.09);
      expect(metres).toBeGreaterThan(150);
    }
  });

  it('a stone the zone does not have has none', () => {
    expect(sightsOf(stones.slice(0, 2))).toHaveLength(2);
    expect(sightsOf([])).toEqual([]);
  });
});

describe('what one can lay a hand on', () => {
  const spots = castleSpots(sights);

  it('one stands before it on open ground, and it has an id of its own', () => {
    expect(spots).toHaveLength(PICK_IDS.castle.count);
    for (const { id, thing, x, z } of spots) {
      expect(castlePlaceAt(x, z), id).not.toBe('solid');
      expect(Math.hypot(thing.x - x, thing.z - z), id).toBeLessThan(3);
    }
  });

  it('nobody uses it from a floor of another height (docs/milestones/H1.md §5)', () => {
    const wrong: string[] = [];
    for (const { id, useRadiusM, x, z } of spots) {
      if (id === 'bell') continue; // On the slope before the ward: no floor near it.
      const own = heightAt(x, z);
      for (let dx = -useRadiusM; dx <= useRadiusM; dx += 0.25)
        for (let dz = -useRadiusM; dz <= useRadiusM; dz += 0.25) {
          if (Math.hypot(dx, dz) > useRadiusM) continue;
          const place = castlePlaceAt(x + dx, z + dz);
          if (place === 'solid' || place === null) continue;
          if (Math.abs(heightAt(x + dx, z + dz) - own) > 2.5) wrong.push(`${id} ${dx},${dz}`);
        }
    }
    expect(wrong).toEqual([]);
  });
});

describe('the garrison', () => {
  const suits: Suit[] = [
    { x: 0, z: 0, yaw: 0 },
    { x: 3, z: 0, yaw: 0 },
    { x: 0, z: 40, yaw: 0, sits: true },
  ];
  const kinds = (moments: ReturnType<Garrison['step']>) =>
    moments.map(({ kind, suit }) => `${kind} ${suit}`);

  it('salutes whoever comes near, once for each time, and only one asks', () => {
    const garrison = new Garrison(suits);
    expect(garrison.step({ x: 0, z: 9 }, 0.1, 0, false)).toEqual([]);
    expect(kinds(garrison.step({ x: 1, z: 2 }, 0.1, 100, false))).toEqual([
      'salutes 0',
      'asks 0',
      'salutes 1',
    ]);
    for (let ms = 200; ms < 1500; ms += 100) {
      expect(garrison.step({ x: 1, z: 2 }, 0.1, ms, false)).toEqual([]);
    }
    expect(garrison.now[0]!.salute).toBeGreaterThan(0.95);
    // A step back and forth on the edge is no new visit.
    garrison.step({ x: 0, z: 4.6 }, 0.1, 1500, false);
    expect(garrison.step({ x: 0, z: 4 }, 0.1, 1600, false)).toEqual([]);
    garrison.step(null, 0.1, 1700, false);
    expect(kinds(garrison.step({ x: 0, z: 2 }, 0.1, 1800, false))).toEqual([
      'salutes 0',
      'salutes 1',
    ]);
    garrison.step(null, 0.1, 1900, false);
    const late = 100 + ASK_PAUSE_MS;
    expect(kinds(garrison.step({ x: 0, z: 2 }, 0.1, late, true))).toEqual([
      'salutes 0',
      'salutes 1',
    ]);
  });

  it('helmets follow to the side and let go of whoever is behind; Nikdo looks and never salutes', () => {
    const garrison = new Garrison(suits);
    garrison.step({ x: 5, z: 5 }, 0.1, 0, true, true);
    expect(garrison.now[0]!.look).toBeCloseTo(Math.PI / 4, 5);
    garrison.step({ x: 0.1, z: -5 }, 0.1, 0, true, true);
    expect(garrison.now[0]!.look).toBe(0);
    expect(garrison.step({ x: 0, z: 42 }, 0.1, 0, false, true)).toEqual([]);
    expect(garrison.now[2]).toEqual({ look: 0, salute: 0 });
  });
});

describe('the pictures', () => {
  it('stay small: the garrison, Nikdo and all things together under 30 000 triangles', () => {
    const [stands, sits, things] = [standingSuit(), sittingSuit(), thingsGeometry({ sights })];
    const triangles = (geometry: typeof stands) => geometry.getAttribute('position').count / 3;
    expect(8 * triangles(stands) + triangles(sits) + triangles(things)).toBeLessThan(30_000);
    for (const geometry of [stands, sits]) {
      geometry.computeBoundingBox();
      const { max, min } = geometry.boundingBox!;
      // Feet on the ground.
      expect(Math.abs(min.y)).toBeLessThan(0.03);
      expect(max.y).toBeLessThan(2.7);
    }
    const salute = stands.getAttribute('aSalute').array;
    expect(Math.max(...salute.map(Math.abs))).toBeGreaterThan(0.2);
    expect(sits.getAttribute('aSalute').array.every((value) => value === 0)).toBe(true);
    for (const geometry of [stands, sits, things]) geometry.dispose();
  });

  it('every thing has a place in the shader', () => {
    const { material, uniforms } = thingsMaterial();
    const geometry = thingsGeometry({ sights });
    const numbers = new Set(geometry.getAttribute('aThing').array);
    expect([...numbers].sort((a, b) => a - b)).toEqual(uniforms.uThere.value.map((_, i) => i));
    material.dispose();
    geometry.dispose();
  });

  it('what hangs on a wall goes with it', () => {
    const lantern = castleHook('gate_lantern');
    const inGate = new Vector3(CASTLE.x, CASTLE.court, CASTLE.z + CASTLE.halfZ);
    const south = new Vector3(inGate.x, CASTLE.court + 32, inGate.z + 18);
    expect(lantern.y).toBeGreaterThan(CASTLE.court + 4);
    const ask = (...[pieces, camera, focus]: [readonly CastlePiece[], Vector3, Vector3]) =>
      isGone(new CastleYield(), pieces, null, camera, focus, 0);
    expect(ask(GATE_PIECES, south, inGate)).toBe(true);
    // Along the passage one sees through under the arch.
    expect(ask(GATE_PIECES, south.clone().setY(CASTLE.court + 16), inGate)).toBe(false);
    const inCourt = new Vector3(CASTLE.x + 20, CASTLE.court, CASTLE.z - 4);
    expect(ask(GATE_PIECES, south.clone().setX(CASTLE.x + 20), inCourt)).toBe(false);
    // Whoever stands at the parapet always sees it (the owner's rule), from the court the whole wall may be in the way.
    const { before } = sights[3]!;
    const onWall = new Vector3(before.x, CASTLE.court + CASTLE.walk, before.z);
    const west = new Vector3(before.x - 20, onWall.y + 5, before.z);
    const pieces = sightPieces(sights[3]!);
    expect(ask(pieces, west, onWall)).toBe(false);
    const below = new Vector3(before.x + 6, CASTLE.court, before.z);
    expect(ask(pieces, west, below)).toBe(true);
    expect(ask(pieces, west.clone().setX(below.x + 20), below)).toBe(false);
  });
});

describe('CastleLife', () => {
  beforeEach(stubPlates);
  afterEach(() => vi.unstubAllGlobals());
  const withCastle = { ...tinyScene(), floors: [...CASTLE_FLOORS] };
  const moments: string[] = [];
  const life = () => {
    moments.length = 0;
    const context = layerContext();
    const layer = new CastleLife(context, {
      ...{ atHand: () => null, calm: true, labelOf: ({ id }) => id, quiet: () => false },
      moment: ({ kind, suit }) => void moments.push(`${kind} ${suit}`),
    });
    layer.setSights(sights);
    return { layer, scene: context.scene };
  };
  const look = (over: Partial<CastleLook>): CastleLook => ({ ...BARE_CASTLE, ...over });
  const frame = (layer: CastleLife, x: number, z: number, nowMs = 0) => {
    const self = { x, z };
    layer.update({ ...{ dtS: 1, nowMs, heightAt, self, focus: self }, keyText: () => 'F' });
  };

  it('nothing is there without the castle, and nothing stays when the zone goes', () => {
    const { layer, scene } = life();
    frame(layer, CASTLE.x, CASTLE.z);
    expect(scene.getObjectByName('castle-life:things')).toBeUndefined();
    layer.setScene(withCastle);
    frame(layer, CASTLE.x, CASTLE.z);
    expect(scene.getObjectByName('castle-life:things')).toBeDefined();
    layer.setScene(null);
    expect(scene.getObjectByName('castle-life:things')).toBeUndefined();
    layer.dispose();
    expect(scene.children.every(({ name }) => name === '')).toBe(true);
  });

  it('shows what the finished quests made of it, the fires of the round by day too', () => {
    const { layer, scene } = life();
    layer.setScene(withCastle);
    const shown = () => {
      frame(layer, CASTLE.x, CASTLE.z + 5);
      const fires = scene.getObjectByName('castle-life:fires') as InstancedMesh | undefined;
      const { instanceCount } = fires!.geometry as unknown as { instanceCount: number };
      return instanceCount;
    };
    expect(shown()).toBe(0);
    layer.setLook(look({ table: true }), true);
    expect(shown()).toBe(1);
    layer.setLook(look({ fires: { nw: 'now', ne: null, sw: 'now', se: null } }), false);
    expect(shown()).toBe(2);
    // By day the baskets of a finished round are cold.
    layer.setLook(
      look({ fires: { nw: 'nightly', ne: 'nightly', sw: 'nightly', se: 'nightly' } }),
      false,
    );
    expect(shown()).toBe(0);
    layer.dispose();
  });

  it('the suits greet whoever is in the court, not on the wall above it', () => {
    const { layer } = life();
    layer.setScene(withCastle);
    frame(layer, CASTLE.x, CASTLE.z - 6);
    expect(moments).toContain('asks 4');
    moments.length = 0;
    frame(layer, CASTLE.x, CASTLE.z - CASTLE.halfZ, 90_000);
    expect(moments).toEqual([]);
    layer.dispose();
  });

  it('a thing of the walls is offered on the walls only', () => {
    const { layer } = life();
    const spots = layer.setSights(sights);
    const sight = spots.find(({ kind }) => kind === 'sight')!;
    expect(layer.isOnFloor(sight, CASTLE.court + CASTLE.walk)).toBe(true);
    expect(layer.isOnFloor(sight, CASTLE.court)).toBe(false);
    layer.dispose();
  });
});
