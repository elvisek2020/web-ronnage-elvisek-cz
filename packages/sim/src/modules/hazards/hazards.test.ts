/**
 * Ground that hurts (docs/milestones/M4.18.md §2): a crack one metre wide across a small map, one character. The whole
 * rule: burns by contact on the way, not only at its end; no fight, no credit; shelter; super mode; death.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId, Simulation } from '../../core';
import {
  contextOf,
  createTestClass,
  createTestContent,
  createTestMap,
  createTestSimulation,
  createTestZone,
  runTicks,
} from '../../testing';
import { setImmobile } from '../movement';
import { findPlayerEntity, PRESENCE_COMMANDS, Private } from '../presence';
import { GAME_MODULES } from '../registry';
import { Position } from '../spatial';
import { applyDamage, Dead, Health, isInCombat, setEndless } from '../vitals';
import { livePatches, patchesByCharacter } from './api';
import { HazardShelter, HazardTrace } from './components';
import { crustsByCharacter } from './crusts';
import { addPatch, burningOn, HAZARDS_COMMANDS, layCrust } from './index';

const ZONE = 'zone.crack';
/** Columns 40 and 41 (x 20–21 m) glow; 40 × 10 m. */
const map = createTestMap(
  'map.crack',
  Array.from({ length: 20 }, () => `${'.'.repeat(40)}~~${'.'.repeat(38)}`),
);

function world(change: (content: ContentBundle) => ContentBundle = (content) => content) {
  const base = createTestContent({
    maps: { [map.id]: map },
    zones: { [ZONE]: createTestZone({ id: ZONE, spawn: { x: 5, z: 5 }, map }) },
    classes: { 'class.t': createTestClass({ id: 'class.t', zoneId: ZONE }) },
  });
  const content = change({
    ...base,
    balance: {
      ...base.balance,
      hazards: {
        interval_ms: 500,
        release_ms: 900,
        regen_pause_s: 3,
        grace_s: 30,
        grounds: { ember: { hp_pct_per_s: 0.1, path_cost_m: 6 } },
      },
    },
  });
  const sim = createTestSimulation({ modules: GAME_MODULES, content });
  const burns: number[] = [];
  const states: (string | null)[] = [];
  sim.bus.on('hazards.burned', ({ amount }) => burns.push(amount));
  sim.bus.on('hazards.changed', ({ hazard }) => states.push(hazard));
  sim.enqueue({
    type: PRESENCE_COMMANDS.spawn,
    actor: null,
    payload: {
      characterId: 'c1',
      name: 'Test',
      classId: 'class.t',
      zoneId: ZONE,
      position: { x: 5, z: 5, heading: 0 },
    },
  });
  runTicks(sim, 1);
  const entity = findPlayerEntity(sim.world, 'c1') as EntityId;
  const at = (x: number) => sim.world.add(entity, Position, { x, z: 5, heading: 0 });
  const step = (x: number) => {
    at(x);
    runTicks(sim, 1);
  };
  return { sim, entity, burns, states, at, step, hp: () => hpOf(sim, entity) };
}
const hpOf = (sim: Simulation, entity: EntityId) => sim.world.require(entity, Health).hp;

describe('hazards', () => {
  it('a run over the crack burns once, although no tick ends on it, and is no fight', () => {
    const { sim, entity, burns, states, step } = world();
    const { maxHp } = sim.world.require(entity, Health);
    step(18);
    step(19.7);
    step(21.4);
    expect(burns).toEqual([Math.round(maxHp * 0.05)]);
    for (let x = 22; x < 30; x += 1) step(x);
    runTicks(sim, 10);
    expect(burns).toHaveLength(1);
    expect(states).toEqual(['ember', null]);
    expect(isInCombat(contextOf(sim), entity)).toBe(false);
  });

  it('who runs from far on one side to far on the other within one tick has touched it', () => {
    const { burns, states, step } = world();
    step(15);
    step(18.6); // more than a cell before the glow, …
    step(22.5); // … and more than a cell behind it
    expect(burns).toHaveLength(1);
    expect(states).toEqual(['ember']);
    // Whoever jumps over it has not.
    const jump = world();
    jump.step(15);
    jump.step(30);
    expect([jump.burns, jump.states]).toEqual([[], []]);
  });

  it('who is far from every glow still loses the shelter that is over, and leaves a trace', () => {
    const { sim, entity, step } = world();
    expect(sim.world.has(entity, HazardShelter)).toBe(true);
    step(8);
    expect(sim.world.has(entity, HazardShelter)).toBe(false);
    expect(sim.world.require(entity, HazardTrace)).toMatchObject({ x: 8, z: 5, hazard: null });
  });

  it('standing burns every interval and kills; hopping out and in does not burn sooner', () => {
    const { sim, entity, burns, step, states } = world();
    step(19);
    step(20.5);
    step(19.5);
    step(20.5);
    step(19.5);
    expect(burns).toHaveLength(1);
    const deaths: unknown[] = [];
    sim.bus.on('vitals.died', (event) => deaths.push(event));
    step(20.5);
    runTicks(sim, 200);
    expect(deaths).toEqual([expect.objectContaining({ entity, killer: null, hazard: 'ember' })]);
    expect(sim.world.require(entity, Dead).hazard).toBe('ember');
    expect(burns).toHaveLength(20);
    expect(states.at(-1)).toBeNull();
  });

  it('regeneration rests after a burn and goes on later', () => {
    const { sim, entity, step, hp } = world();
    step(19);
    step(20.5);
    step(22);
    const burnt = hp();
    runTicks(sim, 25);
    expect(hp()).toBe(burnt);
    runTicks(sim, 30);
    expect(hp()).toBeGreaterThan(burnt);
    expect(entity).toBeDefined();
  });

  it('who appears on the crack is safe until it moves, who is away the whole time', () => {
    const { sim, entity, burns, at } = world();
    at(20.5);
    const shelter = (away: boolean) => {
      sim.enqueue({ type: HAZARDS_COMMANDS.shelter, actor: null, payload: { entity, away } });
      runTicks(sim, 1);
    };
    shelter(true);
    runTicks(sim, 400);
    expect(burns).toEqual([]);
    shelter(false);
    runTicks(sim, 290);
    expect(burns).toEqual([]);
    runTicks(sim, 15);
    expect(burns.length).toBeGreaterThan(0);
    shelter(false);
    const before = burns.length;
    runTicks(sim, 10);
    expect(burns).toHaveLength(before);
    at(20.5);
    sim.world.add(entity, Position, { x: 20.5, z: 6, heading: 0 });
    runTicks(sim, 1);
    expect(burns).toHaveLength(before + 1);
  });

  it('a root on the crack does not burn; afterwards there is one interval to step off', () => {
    const { sim, entity, burns, states, step } = world();
    step(19);
    step(20.5);
    expect(burns).toHaveLength(1);
    setImmobile(sim.world, entity, true, 'effects');
    runTicks(sim, 25);
    expect(burns).toHaveLength(1);
    expect(states.at(-1)).toBeNull();
    setImmobile(sim.world, entity, false, 'effects');
    runTicks(sim, 4);
    expect(burns).toHaveLength(1);
    runTicks(sim, 2);
    expect(burns).toHaveLength(2);
  });

  it('super mode with endless health does not burn', () => {
    const { sim, entity, burns, step } = world();
    setEndless(contextOf(sim), entity, true);
    step(19);
    step(20.5);
    runTicks(sim, 20);
    expect(burns).toEqual([]);
    expect(burningOn(sim.world, entity)).toBeNull();
  });

  it('a blow of a creature still is a fight', () => {
    const { sim, entity } = world();
    applyDamage(contextOf(sim), entity, 1, null);
    expect(isInCombat(contextOf(sim), entity)).toBe(true);
  });

  it('without `balance.hazards` every ground is harmless', () => {
    const { burns, step, sim } = world((content) => {
      const { hazards: _, ...balance } = content.balance;
      return { ...content, balance };
    });
    step(19);
    step(20.5);
    runTicks(sim, 20);
    expect(burns).toEqual([]);
  });
});

it('R2.4: embers of a private fight cost only their owner a look: everybody else shares one list', () => {
  const { sim, entity } = world();
  const ctx = contextOf(sim);
  const lay = (characterIds?: string[]) => {
    const source = sim.world.createEntity();
    if (characterIds) sim.world.add(source, Private, { characterIds });
    return addPatch(ctx, {
      ...{ shape: { kind: 'circle', r: 1 }, x: 5, z: 5, heading: 0, zoneId: ZONE },
      ...{ hazard: 'ember', ms: 5000, source, skillId: 'skill.t' },
    })!;
  };
  const listFor = (who: EntityId) => patchesByCharacter(ctx, livePatches(ctx))(who);
  const open = lay();
  const stranger = sim.world.createEntity();
  expect(listFor(entity).map((patch) => patch.entity)).toEqual([open]);
  const own = lay(['c1']);
  lay(['somebody']);
  expect(listFor(entity).map((patch) => patch.entity)).toEqual([open, own]);
  expect(listFor(stranger).map((patch) => patch.entity)).toEqual([open]);
  const of = patchesByCharacter(ctx, livePatches(ctx));
  expect(of(stranger)).toBe(of(sim.world.createEntity()));
});

it('V1: a private fight that ends in the middle of a tick leaves its embers and crusts to nobody else', () => {
  const { sim, entity } = world();
  const ctx = contextOf(sim);
  const lay = (owner: string) => {
    const source = sim.world.createEntity();
    sim.world.add(source, Private, { characterIds: [owner] });
    const at = { x: 5, z: 5, zoneId: ZONE, source, skillId: 'skill.t', ms: 5000 };
    const patch = { ...at, shape: { kind: 'circle' as const, r: 1 }, heading: 0, hazard: 'ember' };
    const rules = { breaks_m: 2.5, clods: { r: 3, near_m: 6, hop_m: 2 } };
    return { fire: addPatch(ctx, patch)!, crust: layCrust(ctx, { ...at, r: 1 }, 5, rules) };
  };
  const theirs = lay('somebody');
  const own = lay('c1');
  // What the system asks once before it goes through everybody.
  const patchesOf = patchesByCharacter(ctx, livePatches(ctx));
  const crustsOf = crustsByCharacter(sim.world);
  sim.world.destroyEntity(theirs.fire);
  sim.world.destroyEntity(theirs.crust);
  expect(patchesOf(entity).map((patch) => patch.entity)).toEqual([own.fire]);
  expect(crustsOf(entity).map((crust) => crust.id)).toEqual([own.crust]);
  // Nor to whom it belonged.
  sim.world.destroyEntity(own.fire);
  sim.world.destroyEntity(own.crust);
  expect([patchesOf(entity), crustsOf(entity)]).toEqual([[], []]);
});

it('V1: on a crust nothing burns, not even the crack below it, and only whoever it belongs to is safe there', () => {
  const layAt = (sim: Simulation, owner: string) => {
    const source = sim.world.createEntity();
    sim.world.add(source, Private, { characterIds: [owner] });
    const rules = { breaks_m: 2.5, clods: { r: 3, near_m: 6, hop_m: 2 } };
    const spec = { x: 20.5, z: 5, r: 2, zoneId: ZONE, source, skillId: 'skill.t', ms: 3000 };
    layCrust(contextOf(sim), spec, 5, rules);
  };
  const own = world();
  own.step(19);
  layAt(own.sim, 'c1');
  own.step(20.5);
  runTicks(own.sim, 25);
  expect(own.burns).toEqual([]);
  // It crumbles by itself: nothing glows here but the crack.
  runTicks(own.sim, 10);
  expect(own.burns.length).toBeGreaterThan(0);

  const other = world();
  other.step(19);
  layAt(other.sim, 'somebody');
  other.step(20.5);
  expect(other.burns).toHaveLength(1);
});
