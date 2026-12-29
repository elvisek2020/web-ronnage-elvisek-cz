/** D2 (docs/milestones/D2.md §3, §8): what a companion does, in small worlds. The real one over the whole zone: tools/sim-runner/src/companion.test.ts. */
import type { Companion, CompanionRules, ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import {
  contextOf,
  createTestMap,
  createTestSimulation,
  TEST_ARENA_M,
  TEST_COMPANION_QUEST_ID,
  TEST_ENCOUNTER_ID,
  TEST_ENCOUNTER_QUEST_ID,
  TEST_FOOD_RULES,
  TEST_FRIEND_AT,
  TEST_FRIEND_ID,
  TEST_HAZARD_RULES,
  TEST_MARK_RULES,
  withTestCompanion,
  withTestEncounter,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { questWorld, type QuestWorld } from '../../testing/quest-world';
import { TEST_PARTY_RULES } from '../../testing/party-fixture';
import { placeDrop, TRADE_MOB } from '../../testing/trade-fixture';
import { mayMeet } from '../aoi';
import { AutoAttack, SwingTimer } from '../combat';
import { applyEffect, isStaggered, isStopped } from '../effects';
import { ENCOUNTERS_COMMANDS } from '../encounters';
import { EventMob } from '../events';
import { GM_COMMANDS } from '../gm';
import { inventoryOf } from '../inventory';
import { Loot, LOOT_COMMANDS } from '../loot';
import { GroundMark, layMark } from '../marks';
import { MOVEMENT_COMMANDS, ride, teleport } from '../movement';
import { NPC_COMMANDS, npcSessionOf } from '../npc';
import { PARTY_COMMANDS, partyInviteOf, partyOf } from '../party';
import { PRESENCE_COMMANDS, Private } from '../presence';
import { GAME_MODULES } from '../registry';
import { isWalkable, navGridFor, Position } from '../spatial';
import { Mob } from '../spawn';
import { applyDamage, Dead, Faction, Health, markInCombat, VITALS_COMMANDS } from '../vitals';
import {
  companionOf,
  COMPANIONS_COMMANDS,
  hasCompany,
  registerCompany,
  type CompanionOrderName,
} from './index';

const START = { x: 60, z: 120 };
const FINISHED = { done: [TEST_COMPANION_QUEST_ID] };

interface Options {
  refuses?: Companion['refuses'];
  rules?: Partial<CompanionRules>;
  /** 200 × 200 m of cells of half a metre: `#` = wall, `~` = ember. */
  cellAt?: (x: number, z: number) => '#' | '~' | '.';
  change?: (content: ContentBundle) => ContentBundle;
  bagSlots?: number;
  /** How long a commit takes. */
  delayTicks?: number;
}

function companionWorld({ refuses, rules, cellAt, change, ...trade }: Options = {}) {
  const rows =
    cellAt &&
    Array.from({ length: 400 }, (_, row) =>
      Array.from({ length: 400 }, (_, col) => cellAt(col / 2 + 0.25, row / 2 + 0.25)).join(''),
    );
  const world: QuestWorld = questWorld({
    companions: true,
    ...trade,
    ...(rows ? { map: createTestMap('map.test_companion', rows) } : {}),
    change: (base) => {
      const content = withTestCompanion(
        { ...base, balance: { ...base.balance, hazards: { ...TEST_HAZARD_RULES } } },
        WORLD_TEST_ZONE_ID,
        { ...(refuses ? { refuses } : {}), ...(rules ? { rules } : {}) },
      );
      return change?.(content) ?? content;
    },
  });
  const { sim } = world;
  const join = (id = 'a', at = START) => world.join(id, { at, rows: FINISHED });
  const order = (entity: EntityId, what: CompanionOrderName) =>
    world.run(COMPANIONS_COMMANDS.order, entity, { do: what });
  const view = (id = 'a') => companionOf(sim.world, id);
  const steps = (seconds: number, each?: () => void) => {
    for (let i = 0; i < Math.round((seconds * 1000) / sim.tickMs); i++) {
      sim.step();
      each?.();
    }
  };
  const his = (id = 'a') => {
    const entity = view(id)?.entity ?? null;
    return entity === null ? null : sim.world.require(entity, Position);
  };
  const metres = (friend: EntityId, id = 'a') => {
    const at = his(id);
    const own = sim.world.require(friend, Position);
    return at ? Math.hypot(at.x - own.x, at.z - own.z) : Infinity;
  };
  const walk = (friend: EntityId, to: { x: number; z: number }) =>
    world.run(MOVEMENT_COMMANDS.moveTo, friend, to);
  /** Whistled, there and beside his friend. */
  const together = (id = 'a', at = START) => {
    const friend = join(id, at);
    // Read a tick after the log.
    sim.step();
    expect(order(friend, 'whistle')).toEqual({ ok: true });
    steps(8);
    expect(view(id)?.mood).toBe('with');
    expect(metres(friend, id)).toBeLessThanOrEqual(5);
    return friend;
  };
  const said = (type: 'companions.changed' | 'companions.rejected') =>
    world.log.flatMap((event) => (event.type === type ? [event.payload] : []));
  return { ...world, world, join, order, view, steps, his, metres, walk, together, said };
}

describe('the hook of „Družina“', () => {
  it('without anybody registered nobody has company; then whoever registered decides', () => {
    const { world } = createTestSimulation({ modules: GAME_MODULES });
    expect(companionOf(world, 'a')).toBeNull();
    expect(hasCompany(world, 'a')).toBe(false);
    registerCompany(world, (id) => id === 'a');
    expect(hasCompany(world, 'a')).toBe(true);
    expect(hasCompany(world, 'b')).toBe(false);
    // Another zone knows nothing of it.
    expect(hasCompany(createTestSimulation({ modules: GAME_MODULES }).world, 'a')).toBe(false);
  });

  it('with a second member present he goes to sit; left alone, his friend may whistle again until the other one is back', () => {
    const w = companionWorld({
      change: (content) => ({
        ...content,
        balance: { ...content.balance, party: TEST_PARTY_RULES },
      }),
    });
    const { world } = w.sim;
    const friend = w.together();
    let other = w.world.join('other');
    const run: QuestWorld['run'] = (type, actor, payload) => w.world.run(type, actor, payload);
    run(PARTY_COMMANDS.invite, friend, { characterId: 'other' });
    // A card is no company yet.
    expect(w.view()).toMatchObject({ mood: 'with' });
    run(PARTY_COMMANDS.answer, other, { id: partyInviteOf(world, 'other')!.id, yes: true });
    // In the very step of the yes.
    expect(w.view()).toMatchObject({ mood: 'home', entity: null });
    expect(w.said('companions.changed').at(-1)).toEqual({ owner: friend, reason: 'company' });
    expect(w.order(friend, 'whistle')).toEqual({ ok: false, reason: 'company' });

    // He has left the game: his place in the bond waits, but nobody goes along.
    run(PRESENCE_COMMANDS.despawn, null, { characterId: 'other', reason: 'leave' });
    expect(partyOf(world, 'a')).toHaveLength(2);
    expect(w.order(friend, 'whistle').ok).toBe(true);
    other = w.world.join('other');
    w.sim.step();
    expect(w.view()).toMatchObject({ mood: 'home', entity: null });

    run(PARTY_COMMANDS.leave, other, {});
    expect(partyOf(world, 'a')).toEqual([]);
    // Nobody calls him but his friend.
    expect(w.view()).toMatchObject({ mood: 'home' });
    expect(w.order(friend, 'whistle').ok).toBe(true);
  });
});

describe('orders', () => {
  it('are refused in this order, each with one event: asleep, quest, dead, fight, full, not here', () => {
    const asleep = companionWorld({
      change: (content) => ({
        ...content,
        balance: {
          ...content.balance,
          companions: { ...content.balance.companions!, enabled: false },
        },
      }),
    });
    const sleeper = asleep.join();
    expect(asleep.order(sleeper, 'whistle')).toEqual({ ok: false, reason: 'unavailable' });
    expect(asleep.view()).toBeNull();

    const w = companionWorld({ rules: { max_in_zone: 1 } });
    const stranger = w.world.join('stranger');
    expect(w.order(stranger, 'whistle')).toEqual({ ok: false, reason: 'unknown' });
    const friend = w.join('a');
    for (const what of ['wait', 'come', 'home'] as const) {
      expect(w.order(friend, what)).toEqual({ ok: false, reason: 'not_here' });
    }
    markInCombat(contextOf(w.sim), friend);
    expect(w.order(friend, 'whistle')).toEqual({ ok: false, reason: 'in_combat' });
    w.steps(9);
    w.sim.world.add(friend, Dead, { sinceMs: 0, killerId: null } as never);
    expect(w.order(friend, 'whistle')).toEqual({ ok: false, reason: 'dead' });
    w.sim.world.remove(friend, Dead);
    const other = w.join('b');
    expect(w.order(other, 'whistle').ok).toBe(true);
    expect(w.order(friend, 'whistle')).toEqual({ ok: false, reason: 'full' });
    expect(w.said('companions.rejected')).toHaveLength(7);
    expect(w.said('companions.rejected').at(-1)).toEqual({
      owner: friend,
      order: 'whistle',
      reason: 'full',
    });
  });

  it('never from a bot, and nobody gives him a trusted command', () => {
    const w = companionWorld();
    w.run(PRESENCE_COMMANDS.spawn, null, {
      characterId: 'bot',
      name: 'Bot',
      classId: Object.keys(w.sim.content.classes)[0],
      zoneId: WORLD_TEST_ZONE_ID,
      position: { ...START, heading: 0 },
      bot: true,
    });
    const bot = w.sim.world
      .query(Position)
      .find((entity) => w.sim.world.require(entity, Position).z === START.z)!;
    w.restore(bot, FINISHED);
    w.sim.step();
    expect(w.order(bot, 'whistle')).toEqual({ ok: false, reason: 'invalid' });
    expect(w.view('bot')).toBeNull();
    const friend = w.together();
    const payload = { entity: friend, away: true };
    expect(w.run(COMPANIONS_COMMANDS.away, friend, payload).ok).toBe(false);
    expect(w.run(COMPANIONS_COMMANDS.leave, friend, { entity: friend }).ok).toBe(false);
  });

  it('wait, come, home; one that changes nothing says the state again', () => {
    const w = companionWorld();
    const friend = w.together();
    const entity = w.view()!.entity!;
    const last = () => w.said('companions.changed').at(-1);
    expect(w.order(friend, 'come').ok).toBe(true);
    expect(last()).toEqual({ owner: friend });
    expect(w.order(friend, 'wait').ok).toBe(true);
    expect(last()).toEqual({ owner: friend, reason: 'order' });
    const at = w.his();
    w.walk(friend, { x: 90, z: 120 });
    w.steps(10);
    expect(w.view()).toMatchObject({ mood: 'waits', entity });
    expect(w.his()).toEqual(at);
    // He is still near enough to run.
    expect(w.order(friend, 'come').ok).toBe(true);
    w.steps(8);
    expect(w.view()).toMatchObject({ mood: 'with', entity });
    expect(w.metres(friend)).toBeLessThanOrEqual(5);
    // Too far: on foot, without counting as lost.
    w.order(friend, 'wait');
    w.place(friend, { x: 90, z: 20 });
    expect(w.order(friend, 'whistle').ok).toBe(true);
    expect(w.view()?.mood).toBe('comes');
    expect(last()).toEqual({ owner: friend, reason: 'on_foot' });
    w.steps(10);
    expect(w.metres(friend)).toBeLessThanOrEqual(5);
    expect(w.order(friend, 'home').ok).toBe(true);
    expect(w.view()).toMatchObject({ mood: 'home', entity: null });
    expect(w.sim.world.query(Private)).toEqual([]);
  });

  it('while he goes along nobody sits at home for his friend: a talk with him ends and none begins', () => {
    const w = companionWorld();
    const friend = w.join('a', { x: TEST_FRIEND_AT.x + 1, z: TEST_FRIEND_AT.z });
    const other = w.join('b', { x: TEST_FRIEND_AT.x, z: TEST_FRIEND_AT.z + 1 });
    expect(w.talk(friend, TEST_FRIEND_ID).ok).toBe(true);
    expect(npcSessionOf(w.sim.world, friend)).toBeDefined();
    w.order(friend, 'whistle');
    expect(npcSessionOf(w.sim.world, friend)).toBeUndefined();
    expect(w.run(NPC_COMMANDS.interact, friend, { npcId: TEST_FRIEND_ID }).ok).toBe(false);
    // For everybody else he is there.
    expect(w.talk(other, TEST_FRIEND_ID).ok).toBe(true);
    w.order(friend, 'home');
    expect(w.talk(friend, TEST_FRIEND_ID).ok).toBe(true);
  });
});

describe('a whistle beside his home', () => {
  const BESIDE = { x: TEST_FRIEND_AT.x + 4, z: TEST_FRIEND_AT.z };

  it('he gets up and comes at once, from where he sits', () => {
    const w = companionWorld();
    const friend = w.join('a', BESIDE);
    w.sim.step();
    expect(w.order(friend, 'whistle').ok).toBe(true);
    expect(w.said('companions.changed').at(-1)).toEqual({ owner: friend, reason: 'order' });
    expect(w.view()?.mood).toBe('with');
    expect(Math.hypot(w.his()!.x - TEST_FRIEND_AT.x, w.his()!.z - TEST_FRIEND_AT.z)).toBeLessThan(
      0.5,
    );
    w.walk(friend, { x: 80, z: 46 });
    w.steps(9);
    expect(w.metres(friend)).toBeLessThanOrEqual(5);
  });

  it('not from behind a wall without a gate, nor from far away: then he comes on foot', () => {
    const w = companionWorld({ cellAt: (x) => (x > 48 && x < 49 ? '#' : '.') });
    const friend = w.join('a', BESIDE);
    const other = w.join('b', { x: 40, z: TEST_FRIEND_AT.z + 21 });
    w.sim.step();
    for (const [id, one] of [
      ['a', friend],
      ['b', other],
    ] as const) {
      expect(w.order(one, 'whistle').ok).toBe(true);
      expect(w.view(id)).toMatchObject({ mood: 'comes', entity: null });
    }
  });
});

describe('a mark on the ground', () => {
  const marked = () =>
    companionWorld({
      change: (content) => ({
        ...content,
        balance: { ...content.balance, marks: TEST_MARK_RULES },
      }),
    });

  it('drawn for his friend: he steps out, waits outside and comes back; a second one the same', () => {
    const w = marked();
    const friend = w.together();
    const { world } = w.sim;
    const [mob] = world.query(Mob) as [EntityId];
    for (let i = 0; i < 2; i++) {
      const at = w.his()!;
      const middle = { x: at.x + 1, z: at.z };
      world.add(mob, Position, { ...middle, heading: 0 });
      const mark = layMark(contextOf(w.sim), {
        ...{ source: mob, skillId: 'skill.test', heading: 0, warnMs: 2000, leaves: undefined },
        ...{ ...middle, shape: { kind: 'circle', r: 4 } },
      })!;
      const metres = () => Math.hypot(w.his()!.x - middle.x, w.his()!.z - middle.z);
      w.steps(1);
      expect(metres()).toBeGreaterThan(4);
      const outside = w.his();
      w.steps(0.7);
      expect(world.has(mark, GroundMark)).toBe(true);
      expect(w.his()).toEqual(outside);
      world.destroyEntity(mark);
      w.steps(3);
      expect(w.metres(friend)).toBeLessThanOrEqual(5);
    }
  });

  it('of a player or of somebody else’s private fight is none of his business', () => {
    const w = marked();
    const friend = w.together();
    const { world } = w.sim;
    const at = w.his()!;
    const [mob] = world.query(Mob) as [EntityId];
    world.add(mob, Private, { characterIds: ['stranger'] });
    for (const source of [friend, mob]) {
      layMark(contextOf(w.sim), {
        ...{ source, skillId: 'skill.test', heading: 0, warnMs: 2000, leaves: undefined },
        ...{ x: at.x, z: at.z, shape: { kind: 'circle', r: 4 } },
      });
    }
    w.steps(1);
    expect(w.his()).toEqual(at);
  });
});

describe('all places are taken', () => {
  it('whoever does nothing for five minutes, or lies there, gives his to the next one', () => {
    const w = companionWorld({ rules: { max_in_zone: 2 } });
    const idle = w.together('a');
    w.order(idle, 'wait');
    const busy = w.together('b', { x: 90, z: 120 });
    const next = w.join('c', { x: 20, z: 150 });
    let left = true;
    w.steps(270, () => {
      if (w.sim.clock.tick % 50 !== 0) return;
      left = !left;
      w.walk(busy, { x: left ? 90 : 96, z: 120 });
    });
    expect(w.order(next, 'whistle')).toEqual({ ok: false, reason: 'full' });
    w.walk(busy, { x: 100, z: 120 });
    w.steps(30);
    expect(w.order(next, 'whistle').ok).toBe(true);
    expect([w.view('a')?.mood, w.view('b')?.mood, w.view('c')?.mood]).toEqual([
      ...['home', 'with', 'comes'],
    ]);
    // Nobody else has been idle for so long.
    expect(w.order(idle, 'whistle')).toEqual({ ok: false, reason: 'full' });
  });
});

describe('on the way', () => {
  it('is nobody: private to his friend, no creature, no health, no side, and nobody else has him in sight', () => {
    const w = companionWorld();
    const other = w.join('b', { x: START.x + 1, z: START.z });
    const friend = w.together();
    const { world } = w.sim;
    const entity = w.view()!.entity!;
    for (const def of [Mob, Health, Faction, Loot]) expect(world.has(entity, def)).toBe(false);
    expect(mayMeet(world, friend, entity)).toBe(true);
    expect(mayMeet(world, other, entity)).toBe(false);
  });

  it('comes from behind, keeps close to a friend who runs and does not walk into him', () => {
    const w = companionWorld();
    const friend = w.join();
    w.sim.step();
    w.order(friend, 'whistle');
    expect(w.view()).toMatchObject({ mood: 'comes', entity: null });
    w.steps(1.8);
    expect(w.view()?.entity).toBeNull();
    w.steps(0.5);
    // The heading of a new character is 0 = +Z.
    expect(w.his()!.z).toBeLessThan(START.z - 10);
    w.steps(6);
    w.walk(friend, { x: 60, z: 40 });
    w.steps(12, () => {
      expect(w.metres(friend)).toBeLessThanOrEqual(12);
    });
    w.walk(friend, { x: 140, z: 40 });
    w.steps(4);
    w.steps(8, () => expect(w.metres(friend)).toBeLessThanOrEqual(7));
    w.steps(6);
    expect(w.metres(friend)).toBeGreaterThan(1);
    expect(w.metres(friend)).toBeLessThanOrEqual(5);
    const at = w.his();
    w.steps(3);
    expect(w.his()).toEqual(at);
  });

  it('goes round a wall and round ember, and stands at the edge when his friend is in the middle of it', () => {
    const w = companionWorld({
      cellAt: (x, z) => {
        if (z > 100 && z < 101 && x < 80) return '#';
        return x > 100 && x < 125 && z > 110 && z < 135 ? '~' : '.';
      },
    });
    const friend = w.together();
    const nav = navGridFor(w.sim.content, WORLD_TEST_ZONE_ID);
    const never = () => {
      const at = w.his();
      if (!at) return;
      expect(isWalkable(nav, at.x, at.z)).toBe(true);
      expect(at.x > 100 && at.x < 125 && at.z > 110 && at.z < 135, JSON.stringify(at)).toBe(false);
    };
    w.walk(friend, { x: 60, z: 97 });
    w.steps(20, never);
    expect(w.metres(friend)).toBeLessThanOrEqual(5);
    w.walk(friend, { x: 98, z: 97 });
    w.steps(12, never);
    // Straight across.
    w.place(friend, { x: 98, z: 120 });
    w.steps(8, never);
    w.place(friend, { x: 102, z: 120 });
    w.steps(2, never);
    w.place(friend, { x: 112, z: 122 });
    w.steps(5, never);
    expect(w.view()?.mood).toBe('with');
    w.place(friend, { x: 128, z: 120 });
    w.steps(20, never);
    expect(w.metres(friend)).toBeLessThanOrEqual(5);
  });

  it('turns up after a stone, a portal, the staff and a revival, but runs after a blink', () => {
    const w = companionWorld();
    const friend = w.together();
    const ctx = contextOf(w.sim);
    const far = { x: 160, z: 40 };
    teleport(ctx, friend, START.x + 10, START.z, 'blink');
    w.sim.step();
    expect(w.view()?.mood).toBe('with');
    w.steps(3);
    const journeys: (() => void)[] = [
      () => void teleport(ctx, friend, far.x, far.z, 'travel'),
      () => void teleport(ctx, friend, 60, 100, 'jump'),
      () => void w.run(GM_COMMANDS.teleport, null, { entity: friend, ...far }),
    ];
    for (const journey of journeys) {
      journey();
      w.sim.step();
      expect(w.view()).toMatchObject({ mood: 'comes', entity: null });
      expect(w.said('companions.changed').at(-1)).toEqual({ owner: friend, reason: 'on_foot' });
      w.steps(8);
      expect(w.metres(friend)).toBeLessThanOrEqual(5);
    }
    w.sim.world.add(friend, Health, { hp: 1, maxHp: 200 });
    applyDamage(ctx, friend, 1000, null);
    w.steps(2);
    expect(w.view()?.mood).toBe('with');
    expect(w.run(VITALS_COMMANDS.respawn, friend, {}).ok).toBe(true);
    w.sim.step();
    expect(w.view()?.mood).toBe('comes');
    w.steps(8);
    expect(w.metres(friend)).toBeLessThanOrEqual(5);
  });

  it('nobody carries him: after a ride of his friend he comes on foot', () => {
    const w = companionWorld();
    const friend = w.together();
    const line = [
      { x: 60, z: 120 },
      { x: 180, z: 120 },
    ];
    expect(ride(contextOf(w.sim), friend, line, { speedMps: 12, by: 'tide' }).ok).toBe(true);
    w.steps(5, () => expect(w.view()).toMatchObject({ mood: 'comes', entity: null }));
    w.steps(5);
    expect(w.view()?.mood).toBe('comes');
    w.steps(10);
    expect(w.metres(friend)).toBeLessThanOrEqual(5);
  });

  it('refuses ground: stands outside, and is there again when his friend is', () => {
    const w = companionWorld({ refuses: [{ id: 'hole', areas: ['hidden'] }] });
    // `hidden` is 100–110 × 100–110, and he keeps 10 m off.
    const isInside = () => {
      const at = w.his();
      const off = (m: number) => Math.max(100 - m, 0, m - 110);
      return at !== null && Math.hypot(off(at.x), off(at.z)) < 9.5;
    };
    const friend = w.together('a', { x: 70, z: 105 });
    const entity = w.view()!.entity;
    w.walk(friend, { x: 105, z: 105 });
    w.steps(12, () => expect(isInside()).toBe(false));
    expect(w.view()).toMatchObject({ mood: 'stays_out', refusal: 'hole', entity });
    expect(w.said('companions.changed').at(-1)).toEqual({ owner: friend, reason: 'refuses' });
    w.walk(friend, { x: 70, z: 105 });
    w.steps(12);
    expect(w.view()).toMatchObject({ mood: 'with', refusal: null, entity });
    expect(w.said('companions.changed').at(-1)).toEqual({ owner: friend, reason: 'back' });
    // From far away by a stone: he is nowhere near, and not to be seen.
    w.walk(friend, { x: 20, z: 105 });
    w.steps(16);
    teleport(contextOf(w.sim), friend, 105, 105, 'travel');
    w.sim.step();
    expect(w.view()).toMatchObject({ mood: 'stays_out', entity: null });
    // And out of it by a stone: on foot, as after every journey.
    teleport(contextOf(w.sim), friend, 20, 40, 'travel');
    w.sim.step();
    expect(w.view()).toMatchObject({ mood: 'comes', entity: null });
    expect(w.said('companions.changed').at(-1)).toEqual({ owner: friend, reason: 'on_foot' });
    w.steps(8);
    expect(w.metres(friend)).toBeLessThanOrEqual(5);
    // Straight into it before he is there: nobody there either, and he turns up when it is over.
    w.order(friend, 'home');
    w.place(friend, { x: 105, z: 105 });
    w.order(friend, 'whistle');
    w.steps(3);
    expect(w.view()).toMatchObject({ mood: 'stays_out', entity: null });
    w.walk(friend, { x: 105, z: 150 });
    w.steps(14, () => expect(isInside()).toBe(false));
    expect(w.view()?.mood).toBe('with');
    expect(w.metres(friend)).toBeLessThanOrEqual(5);
  });

  it('camps of a band are such ground too', () => {
    const w = companionWorld({
      refuses: [{ id: 'camp', bands: ['test_band'] }],
      change: (content) => ({
        ...content,
        mobs: Object.fromEntries(
          Object.values(content.mobs).map((mob) => [
            mob.id,
            { ...mob, ai: { ...mob.ai, pack_call: { radius_m: 6, band: 'test_band' } } },
          ]),
        ),
      }),
    });
    const friend = w.together();
    // The creatures of the fixture stand at (60, 60).
    w.walk(friend, { x: 60, z: 66 });
    w.steps(14);
    expect(w.view()).toMatchObject({ mood: 'stays_out', refusal: 'camp' });
    expect(w.his()!.z).toBeGreaterThan(69.5);
  });
});

describe('the friend is gone', () => {
  it('without a connection he stands still, throws and brings nothing; back, he goes on', () => {
    const w = companionWorld();
    const friend = w.together();
    w.run(COMPANIONS_COMMANDS.away, null, { entity: friend, away: true });
    const at = w.his();
    w.place(friend, { x: START.x + 25, z: START.z });
    w.steps(5);
    expect(w.his()).toEqual(at);
    expect(w.view()?.mood).toBe('with');
    w.run(COMPANIONS_COMMANDS.away, null, { entity: friend, away: false });
    w.steps(6);
    expect(w.metres(friend)).toBeLessThanOrEqual(5);
  });

  it('gone at once with the friend and with `leave`; nothing is left, a new join finds him at home', () => {
    const w = companionWorld();
    const friend = w.together();
    w.run(COMPANIONS_COMMANDS.leave, null, { entity: friend });
    expect(w.sim.world.query(Private)).toEqual([]);
    expect(w.view()?.mood).toBe('home');
    w.order(friend, 'whistle');
    w.steps(6);
    w.leave('a');
    expect(w.sim.world.query(Private)).toEqual([]);
    expect(w.view()).toBeNull();
    w.join('a');
    w.sim.step();
    expect(w.view()).toMatchObject({ mood: 'home', entity: null });
  });
});

const AT = { x: START.x + 6, z: START.z };
/** A creature of the fixture at the friend, who is in trouble. */
function trouble(options: Options = {}) {
  const w = companionWorld(options);
  const friend = w.together();
  const { world } = w.sim;
  const [mob, other] = world.query(Mob) as [EntityId, EntityId];
  const attack = (one: EntityId, at = AT) => {
    world.add(one, Position, { ...at, heading: 0 });
    world.add(one, AutoAttack, { target: friend, seq: 0, repathAtMs: 0, goal: null });
  };
  const hurt = (share: number) => world.add(friend, Health, { hp: 200 * share, maxHp: 200 });
  const thrown = () =>
    w.log.flatMap((event) => (event.type === 'companions.pebble' ? [event.payload] : []));
  return { ...w, friend, mob, other, attack, hurt, thrown };
}

describe('the pebble', () => {
  it('staggers the nearest one below 40 %, once a minute, without a blow or a credit', () => {
    const t = trouble();
    const { world, clock } = t.sim;
    t.hurt(0.5);
    t.attack(t.mob);
    t.sim.step();
    expect(t.thrown()).toEqual([]);
    t.hurt(0.39);
    t.attack(t.other, { x: AT.x + 4, z: AT.z });
    t.sim.step();
    const entity = t.view()!.entity!;
    expect(t.thrown()).toEqual([{ owner: t.friend, entity, target: t.mob }]);
    expect(isStopped(world, t.mob)).toBe(true);
    expect(world.require(t.mob, Health)).toEqual({ hp: 1000, maxHp: 1000 });
    expect(world.get(t.mob, SwingTimer)).toBeDefined();
    expect(t.view()?.pebbleAtMs).toBe(clock.nowMs + 60_000);
    t.steps(30, () => t.hurt(0.39));
    expect(t.thrown()).toHaveLength(1);
    // A new join does not fill his pocket.
    t.leave('a');
    const again = t.join('a');
    t.sim.step();
    expect(t.view()?.pebbleAtMs).toBeGreaterThan(clock.nowMs);
    t.order(again, 'whistle');
    t.steps(40);
    world.add(again, Health, { hp: 50, maxHp: 200 });
    world.add(t.mob, AutoAttack, { target: again, seq: 0, repathAtMs: 0, goal: null });
    world.add(t.mob, Position, { ...AT, heading: 0 });
    t.sim.step();
    expect(t.thrown()).toHaveLength(2);
  });

  it('nobody gains by it: it is no stagger, tells nobody, and a real one follows at once', () => {
    const t = trouble();
    const { world } = t.sim;
    const stranger = t.join('b', { x: AT.x + 2, z: AT.z });
    const spec = {
      ...{ index: 0, kind: 'debuff' as const, modifiers: [], root: false },
      ...{ perTick: 0, ticks: 0, intervalMs: 0 },
    };
    applyEffect(contextOf(t.sim), t.mob, {
      ...{ ...spec, skillId: 'skill.test_wound', source: stranger },
      ...{ modifiers: [{ stat: 'patk', factor: 0.9 }], durationMs: 8000, tells: true },
    });
    t.hurt(0.3);
    t.attack(t.mob);
    t.sim.step();
    expect(t.thrown()).toHaveLength(1);
    expect([isStopped(world, t.mob), isStaggered(world, t.mob)]).toEqual([true, false]);
    const told = () => t.log.filter(({ type }) => type === 'effects.bearer_down').length;
    expect(told()).toBe(0);
    t.steps(0.5);
    expect(
      applyEffect(contextOf(t.sim), t.mob, {
        ...{ ...spec, skillId: 'skill.test_knock', source: t.friend },
        ...{ durationMs: 2000, stagger: true },
      }),
    ).toBe(true);
    expect([isStaggered(world, t.mob), told()]).toEqual([true, 1]);
  });

  it('never at one that rests, is out of reach, belongs to an event, or fights somebody else', () => {
    const t = trouble();
    const { world } = t.sim;
    t.hurt(0.3);
    t.attack(t.mob, { x: START.x + 40, z: START.z });
    t.sim.step();
    t.attack(t.mob);
    applyEffect(contextOf(t.sim), t.mob, {
      ...{ skillId: 'skill.test_jab', index: 0, kind: 'debuff', source: t.friend },
      ...{ durationMs: 100, modifiers: [], root: false, stagger: true },
      ...{ perTick: 0, ticks: 0, intervalMs: 0 },
    });
    t.steps(0.5);
    world.remove(t.mob, AutoAttack);
    t.attack(t.other);
    world.add(t.other, EventMob, {} as never);
    t.sim.step();
    world.remove(t.other, EventMob);
    world.add(t.other, AutoAttack, { target: t.mob, seq: 0, repathAtMs: 0, goal: null });
    t.sim.step();
    expect(t.thrown()).toEqual([]);
    t.attack(t.other);
    t.sim.step();
    expect(t.thrown()).toHaveLength(1);
  });

  it('never at a strong one', () => {
    const t = trouble({
      change: (content) => ({
        ...content,
        mobs: { ...content.mobs, [TRADE_MOB.id]: { ...content.mobs[TRADE_MOB.id]!, rank: 'rare' } },
      }),
    });
    t.hurt(0.3);
    t.attack(t.mob);
    t.steps(1);
    expect(t.thrown()).toEqual([]);
  });

  it('nothing in a private fight, and he keeps off the middle of its arena', () => {
    const FIRE = { x: 66, z: 120 };
    const t = trouble({
      rules: { waits_off_m: 10, food: TEST_FOOD_RULES },
      change: (content) =>
        withTestEncounter(
          { ...content, balance: { ...content.balance, marks: TEST_MARK_RULES } },
          WORLD_TEST_ZONE_ID,
          FIRE,
        ),
    });
    t.restore(t.friend, {
      ...FINISHED,
      active: [{ questId: TEST_ENCOUNTER_QUEST_ID, period: '', stage: 0, counts: {}, points: {} }],
    });
    t.place(t.friend, { x: FIRE.x + 1, z: FIRE.z });
    t.steps(3);
    expect(t.run(ENCOUNTERS_COMMANDS.start, t.friend, { id: TEST_ENCOUNTER_ID })).toEqual({
      ok: true,
    });
    t.steps(6, () => t.hurt(0.3));
    const at = t.his()!;
    expect(Math.hypot(at.x - FIRE.x, at.z - FIRE.z)).toBeGreaterThanOrEqual(
      Math.min(10, TEST_ARENA_M),
    );
    expect(t.view()).toMatchObject({ mood: 'with', watches: true });
    expect(t.thrown()).toEqual([]);
    expect(t.log.filter(({ type }) => type === 'companions.food')).toEqual([]);
  });
});

describe('what he brings', () => {
  function drops(options: Options = {}) {
    const w = companionWorld(options);
    const friend = w.together();
    const { world, clock } = w.sim;
    const drop = (at: { x: number; z: number }, change: Partial<Loot> = {}): EntityId => {
      const entity = placeDrop(w, at);
      world.add(entity, Loot, {
        ...world.require(entity, Loot),
        ownerCharacterId: 'a',
        ownerEntity: friend,
        protectUntilMs: clock.nowMs + 30_000,
        protectionEnded: false,
        ...change,
      });
      return entity;
    };
    const pelts = () =>
      Object.values(inventoryOf(world, friend)?.items ?? {})
        .filter(({ itemId }) => itemId === 'item.trade_pelt')
        .reduce((sum, { qty }) => sum + qty, 0);
    const brought = () => w.log.filter(({ type }) => type === 'companions.brought').length;
    return { ...w, friend, drop, pelts, brought };
  }

  it('the own drops of a friend who stands, one after the other, straight into the bag, and comes back', () => {
    const w = drops();
    w.drop({ x: START.x + 10, z: START.z });
    w.drop({ x: START.x + 8, z: START.z + 6 });
    w.drop({ x: START.x + 2, z: START.z });
    w.steps(12);
    expect(w.pelts()).toBe(3);
    // The one beside the friend is the business of the friend.
    expect(w.brought()).toBe(2);
    expect(w.metres(w.friend)).toBeLessThanOrEqual(5);
    expect(w.sim.world.query(Loot)).toEqual([]);
  });

  it('never what is free for all, somebody else’s or too far, nor while the friend walks or picks up by hand', () => {
    const w = drops();
    const free = w.drop({ x: START.x + 9, z: START.z }, { protectUntilMs: 0 });
    const foreign = w.drop({ x: START.x - 9, z: START.z }, { ownerCharacterId: 'b' });
    const far = w.drop({ x: START.x, z: START.z + 14 });
    w.steps(6);
    expect(w.sim.world.query(Loot)).toEqual([free, foreign, far]);
    w.run(LOOT_COMMANDS.setAuto, w.friend, { on: false });
    w.place(w.friend, { x: START.x, z: START.z + 5 });
    w.steps(5);
    expect(w.sim.world.exists(far)).toBe(true);
    w.run(LOOT_COMMANDS.setAuto, w.friend, { on: true });
    w.steps(5);
    expect(w.sim.world.exists(far)).toBe(false);
    expect(w.pelts()).toBe(1);
  });

  it('a full bag and a drop in the ember are left alone; he owns nothing at any moment', () => {
    const w = drops({
      cellAt: (x, z) => (x > 68 && x < 72 && z > 118 && z < 122 ? '~' : '.'),
    });
    const hot = w.drop({ x: 70, z: 120 });
    const open = w.drop({ x: 60, z: 130 });
    w.steps(8, () => {
      const entity = w.view()?.entity;
      if (entity != null) {
        expect(inventoryOf(w.sim.world, entity)).toBeUndefined();
        expect(
          w.sim.world.query(Loot).map((id) => w.sim.world.require(id, Loot).ownerEntity),
        ).not.toContain(entity);
      }
    });
    expect(w.sim.world.exists(hot)).toBe(true);
    expect(w.sim.world.exists(open)).toBe(false);
    expect(w.metres(w.friend)).toBeLessThanOrEqual(5);
  });

  it('goes for nothing that does not fit into the bag, and for everything again once there is room', () => {
    const w = drops({ bagSlots: 1 });
    const { world } = w.sim;
    const first = w.drop({ x: START.x + 9, z: START.z });
    w.steps(5);
    expect(world.exists(first)).toBe(false);
    const cap = w.drop({ x: START.x + 9, z: START.z }, { itemId: 'item.trade_cap' });
    const at = w.his();
    w.steps(3);
    expect(world.exists(cap)).toBe(true);
    expect(w.his()).toEqual(at);
    // More of the same still fits.
    const pelt = w.drop({ x: START.x + 9, z: START.z + 2 });
    w.steps(5);
    expect(world.exists(pelt)).toBe(false);
    expect(w.pelts()).toBe(2);
    // Nobody had to be told of a bag he did not run into.
    expect(w.log.filter(({ type }) => type === 'loot.pickup_failed')).toEqual([]);
  });

  it('a storm of drops, slow and failing commits, orders in between: everything is in the ledger once', () => {
    const w = drops({ delayTicks: 3 });
    const { world } = w.sim;
    const all: EntityId[] = [];
    for (let i = 0; i < 40; i++) {
      const angle = i * 2.4;
      const m = 4 + (i % 8);
      all.push(w.drop({ x: START.x + m * Math.sin(angle), z: START.z + m * Math.cos(angle) }));
      if (i % 9 === 4) w.db.failNext('db_error');
      if (i % 13 === 6) w.order(w.friend, 'wait');
      if (i % 13 === 7) w.order(w.friend, 'come');
      if (i === 20) w.place(w.friend, { x: START.x + 2, z: START.z });
      w.steps(0.8);
    }
    w.steps(10);
    const left = all.filter((drop) => world.exists(drop)).length;
    const failed = w.log.filter(({ type }) => type === 'loot.pickup_failed').length;
    expect(w.brought()).toBeGreaterThan(20);
    expect(w.pelts()).toBe(all.length - left);
    const booked = w.db
      .ledgerOf('a')
      .filter(({ itemId }) => itemId === 'item.trade_pelt')
      .reduce((sum, { qtyDelta }) => sum + qtyDelta, 0);
    expect(booked).toBe(w.pelts());
    expect(new Set(w.db.lootKeys()).size).toBe(w.db.lootKeys().length);
    expect(left).toBeGreaterThanOrEqual(failed > 0 ? 1 : 0);
  });

  it('a claim that failed is not tried again', () => {
    const w = drops();
    w.db.failNext('db_error');
    const failed = w.drop({ x: START.x + 9, z: START.z });
    w.steps(8);
    expect(w.sim.world.exists(failed)).toBe(true);
    expect(w.pelts()).toBe(0);
    expect(w.log.filter(({ type }) => type === 'loot.pickup_failed')).toHaveLength(1);
    expect(w.metres(w.friend)).toBeLessThanOrEqual(5);
    // By hand it is the work of the friend.
    w.place(w.friend, { x: START.x + 9, z: START.z });
    expect(w.run(LOOT_COMMANDS.pickup, w.friend, { lootId: failed }).ok).toBe(true);
    w.steps(1);
    expect([w.pelts(), w.brought()]).toEqual([1, 0]);
  });

  it('nor did he bring what somebody else took after his claim had failed', () => {
    const w = drops();
    const other = w.join('b', { x: START.x + 40, z: START.z });
    w.db.failNext('db_error');
    const soon = { protectUntilMs: w.sim.clock.nowMs + 5000 };
    const failed = w.drop({ x: START.x + 9, z: START.z }, soon);
    w.steps(7);
    w.place(other, { x: START.x + 9, z: START.z });
    w.steps(2);
    expect(w.sim.world.exists(failed)).toBe(false);
    expect([w.pelts(), w.brought()]).toEqual([0, 0]);
  });
});

describe('something to eat (K1)', () => {
  const FED: Options = { rules: { food: TEST_FOOD_RULES } };
  /** `trouble` with a friend who strikes back, and what he got. */
  function hungry(options: Options = FED) {
    const t = trouble(options);
    const { bus, world } = t.sim;
    const blow = { crit: false, miss: true, killed: false, dmg: 0 };
    const deed = (dst = t.mob) =>
      bus.emit('combat.attack_resolved', { ...blow, src: t.friend, dst });
    const eaten = () =>
      t.log.flatMap((event) => (event.type === 'companions.food' ? [event.payload] : []));
    const hp = () => world.require(t.friend, Health).hp;
    /** At `share` of his health for one tick, with a deed before it. */
    const at = (share: number) => {
      t.hurt(share);
      deed();
      t.sim.step();
    };
    const stay = (seconds: number, share: number) => {
      for (let i = 0; i < Math.round((seconds * 1000) / t.sim.tickMs); i++) at(share);
    };
    return { ...t, deed, eaten, hp, at, stay };
  }
  const kinds = (t: { eaten: () => { kind: string }[] }) => t.eaten().map(({ kind }) => kind);

  it('a bun while a creature is at his friend, once in ten seconds; a loaf when it gets bad, once a minute', () => {
    const t = hungry();
    t.attack(t.mob);
    t.at(0.85);
    expect(t.eaten()).toEqual([]);
    t.at(0.7);
    const entity = t.view()!.entity!;
    expect(t.eaten()).toEqual([{ owner: t.friend, entity, kind: 'bun', amount: 16 }]);
    expect(t.hp()).toBe(156);
    t.stay(9.5, 0.7);
    expect(kinds(t)).toEqual(['bun']);
    // It got bad: the loaf does not wait for the next bun.
    t.at(0.3);
    expect(kinds(t)).toEqual(['bun', 'loaf']);
    expect(t.eaten().at(-1)).toMatchObject({ amount: 60 });
    t.stay(29, 0.3);
    expect(kinds(t)).toEqual(['bun', 'loaf', 'bun', 'bun']);
  });

  it('is nobody’s heal and no fight: no source, no hand, nothing in the clock of the fight', () => {
    const t = hungry();
    t.attack(t.mob);
    t.at(0.3);
    const healed = t.log.flatMap((event) =>
      event.type === 'vitals.healed' ? [event.payload.source] : [],
    );
    expect(healed).toEqual([null]);
    expect(t.log.some(({ type }) => type === 'skills.healed')).toBe(false);
  });

  it('one thing at a time: the pebble flies a moment after the loaf', () => {
    const t = hungry();
    t.attack(t.mob);
    t.at(0.3);
    expect([kinds(t), t.thrown().length]).toEqual([['loaf'], 0]);
    t.stay(0.8, 0.3);
    expect(t.thrown()).toEqual([]);
    t.stay(0.4, 0.3);
    expect(t.thrown()).toHaveLength(1);
  });

  it('nothing for whoever does nothing himself, and nothing when nobody is at him', () => {
    const t = hungry();
    t.attack(t.mob);
    // Struck without a break, he only stands there.
    t.steps(8, () => {
      t.hurt(0.3);
      markInCombat(contextOf(t.sim), t.friend, t.mob);
    });
    expect(t.eaten()).toEqual([]);
    t.at(0.3);
    expect(kinds(t)).toEqual(['loaf']);
    // Its last blow was long ago.
    t.sim.world.remove(t.mob, AutoAttack);
    t.steps(9, () => t.hurt(0.7));
    t.stay(4, 0.7);
    expect(kinds(t)).toEqual(['loaf']);
  });

  it('nor for the dead, through a wall, from far away, nor while he waits or his friend has no connection', () => {
    const t = hungry({
      ...FED,
      cellAt: (x, z) => (x > 69 && x < 70 && z > 100 && z < 140 ? '#' : '.'),
    });
    t.attack(t.mob);
    t.order(t.friend, 'wait');
    t.stay(1, 0.3);
    expect(t.eaten()).toEqual([]);
    t.hurt(1);
    t.order(t.friend, 'come');
    t.run(COMPANIONS_COMMANDS.away, null, { entity: t.friend, away: true });
    t.stay(1, 0.3);
    t.hurt(1);
    t.run(COMPANIONS_COMMANDS.away, null, { entity: t.friend, away: false });
    // Behind the wall, eleven metres from him.
    t.place(t.friend, { x: 72, z: START.z });
    t.at(0.3);
    expect(t.eaten()).toEqual([]);
    t.hurt(1);
    t.place(t.friend, START);
    t.steps(4);
    applyDamage(contextOf(t.sim), t.friend, 1000, null);
    t.deed();
    t.steps(1);
    expect(t.eaten()).toEqual([]);
  });

  const strong = (content: ContentBundle): ContentBundle => ({
    ...content,
    mobs: { ...content.mobs, [TRADE_MOB.id]: { ...content.mobs[TRADE_MOB.id]!, rank: 'rare' } },
  });
  it('beside a strong one only half a loaf', () => {
    const t = hungry({ ...FED, change: strong });
    t.attack(t.mob);
    t.stay(2, 0.6);
    expect(t.eaten()).toEqual([]);
    t.at(0.3);
    expect(t.eaten()).toMatchObject([{ kind: 'loaf', amount: 30 }]);
  });

  it('a strong one counts also while somebody else holds it, as long as his friend strikes it', () => {
    const t = hungry({ ...FED, change: strong });
    markInCombat(contextOf(t.sim), t.friend, t.mob);
    t.stay(2, 0.6);
    expect(t.eaten()).toEqual([]);
  });

  it('nothing on burning ground: first he has to step out of it', () => {
    const t = hungry({ ...FED, cellAt: (x) => (x > 66 && x < 69 ? '~' : '.') });
    t.attack(t.mob);
    t.place(t.friend, { x: 67.5, z: START.z });
    // Nobody burns in the first moments at a new place.
    t.stay(5, 1);
    t.stay(2, 0.3);
    expect(t.eaten()).toEqual([]);
    t.place(t.friend, { x: 65, z: START.z });
    t.stay(3, 0.3);
    expect(kinds(t)).toEqual(['loaf']);
  });

  it('creatures of an event: he only watches, says so once, and helps again after it', () => {
    const t = hungry();
    const { world } = t.sim;
    // A pebble says the state again, too.
    const changes = () => t.said('companions.changed').length - t.thrown().length;
    world.add(t.mob, EventMob, {} as never);
    t.attack(t.mob);
    t.at(0.3);
    expect(t.view()?.watches).toBe(false);
    const before = changes();
    markInCombat(contextOf(t.sim), t.friend, t.mob);
    t.stay(5, 0.3);
    expect([t.eaten(), t.view()?.watches, changes() - before]).toEqual([[], true, 1]);
    // An ordinary one beside it changes nothing.
    t.attack(t.other);
    t.stay(1, 0.3);
    expect(t.eaten()).toEqual([]);
    world.destroyEntity(t.mob);
    world.remove(t.other, AutoAttack);
    t.steps(10);
    expect([t.view()?.watches, changes() - before]).toEqual([false, 2]);
    t.attack(t.other);
    t.at(0.3);
    expect(kinds(t)).toEqual(['loaf']);
  });

  it('a new join does not fill his bag', () => {
    const t = hungry();
    t.attack(t.mob);
    t.at(0.3);
    t.leave('a');
    const again = t.join('a');
    t.sim.step();
    t.order(again, 'whistle');
    t.steps(8);
    const { bus, world } = t.sim;
    world.add(t.mob, AutoAttack, { target: again, seq: 0, repathAtMs: 0, goal: null });
    world.add(again, Health, { hp: 50, maxHp: 200 });
    bus.emit('combat.attack_resolved', {
      ...{ src: again, dst: t.mob, dmg: 0, crit: false, miss: true, killed: false },
    });
    t.steps(1);
    expect(kinds(t).filter((kind) => kind === 'loaf')).toHaveLength(1);
  });

  it('a content without it: only pebbles, and no fight he would only watch', () => {
    const t = hungry({});
    t.sim.world.add(t.other, EventMob, {} as never);
    t.attack(t.other);
    t.stay(2, 0.3);
    expect([t.eaten(), t.view()?.watches]).toEqual([[], false]);
    t.attack(t.mob);
    t.at(0.3);
    expect(t.thrown()).toHaveLength(1);
  });
});

it('the same orders give the same steps', () => {
  const run = () => {
    const w = companionWorld();
    const friend = w.together();
    w.walk(friend, { x: 140, z: 60 });
    const places: unknown[] = [];
    w.steps(20, () => places.push(w.his()));
    return places;
  };
  expect(run()).toEqual(run());
});
