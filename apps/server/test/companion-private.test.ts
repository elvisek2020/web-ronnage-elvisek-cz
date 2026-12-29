/**
 * D2 (ADR 0100): only his friend knows of a companion. Over real sockets others stand beside the two, look at the very creature his pebble strikes, at the drop he
 * fetches and at the friend he gives something to eat (K1), come in the middle of it, are taken over and come back, and never decode him: not in the state, not in any message. The friend is the counter-proof.
 */
import type { SelfMessage } from '@ronnage/protocol';
import {
  companionsOut,
  EventMob,
  type EntityId,
  Health,
  isStopped,
  Mob,
  PEBBLE_SKILL_ID,
  Position,
} from '@ronnage/sim';
import { TEST_COMPANION_ID, TEST_COMPANION_QUEST_ID, TEST_FOOD_RULES } from '@ronnage/sim/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  createMemoryQuestRepository,
  createMemoryQuestStore,
  memoryQuestKey,
} from '../src/persistence/memory-quests';
import { testDeps } from './fixtures';
import { simOf } from './support-quests';
import { eventually, joinAs, type Player, type RoomHarness, startRoomServer } from './support-room';
import {
  AT_BRUTE,
  BRUTE,
  TRACE_CONTENT,
  TRACE_ZONE_ID,
  withBrute,
  withCompanion,
} from './support-trace-world';

/** So many entities come and go first: afterwards no id can be mistaken for damage, health or a time in ms. */
const ID_GAP = 100_000;

let harness: RoomHarness;
const store = createMemoryQuestStore();
beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: TRACE_ZONE_ID,
      content: withCompanion(withBrute(TRACE_CONTENT), { food: TEST_FOOD_RULES }),
      quests: createMemoryQuestRepository(store),
      reconnectWindowS: 5,
    }),
  );
});
afterAll(async () => {
  await harness.colyseus.cleanup();
  await harness.colyseus.shutdown();
});

/** Every number and text somewhere in a message. */
function* leavesOf(value: unknown): Generator<string | number> {
  if (typeof value === 'string' || typeof value === 'number') yield value;
  else if (typeof value === 'object' && value !== null) {
    for (const [key, part] of Object.entries(value)) {
      yield key;
      yield* leavesOf(part);
    }
  }
}

it('shows and tells nobody but his friend', async () => {
  const enter = async (name: string, at: { x: number; z: number }) => {
    const character = harness.characters.add({ name, zoneId: TRACE_ZONE_ID, ...at });
    const row = {
      questId: TEST_COMPANION_QUEST_ID,
      ...{ period: '', xp: 0, sp: 0, xpApplied: true },
    };
    if (name === 'Alfa') store.done.set(character.id, new Map([[memoryQuestKey(row), row]]));
    const player = await joinAs(harness, character);
    const { entityId } = await player.log.next<SelfMessage>('self');
    return { character, player, entity: entityId };
  };
  const alfa = await enter('Alfa', { x: AT_BRUTE.x, z: AT_BRUTE.z + 6 });
  const beta = await enter('Beta', { x: AT_BRUTE.x + 6, z: AT_BRUTE.z });
  const sim = simOf(harness, alfa.player);
  const { world } = sim;
  for (let i = 0; i < ID_GAP; i++) world.destroyEntity(world.createEntity());
  const secret = new Set<EntityId>();
  const watch = setInterval(() => {
    for (const { entity } of companionsOut(world)) if (entity !== null) secret.add(entity);
  }, 20);
  const own = () =>
    alfa.player.log.all<{ own: { mood: string } | null }>('companion_state').at(-1)?.own;
  await eventually(() => expect(own()?.mood).toBe('home'), 3000);
  alfa.player.room.send('companion', { do: 'whistle' });
  await eventually(() => expect(own()?.mood).toBe('with'), 4000);
  beta.player.room.send('companion', { do: 'whistle' });
  const refused = await beta.player.log.next<{ reason: string }>('companion_rejected');
  expect(refused.reason).toBe('unknown');
  beta.player.log.messages.length = 0;

  // Both look at the brute that he throws at.
  const brute = world.query(Mob).find((mob) => world.require(mob, Mob).templateId === BRUTE.id)!;
  for (const { player } of [alfa, beta]) player.room.send('target', { entityId: brute });
  const cyril = await enter('Cyril', { x: AT_BRUTE.x - 6, z: AT_BRUTE.z });
  cyril.player.room.send('target', { entityId: brute });
  let stopped = false;
  sim.bus.on('companions.pebble', ({ target }) => (stopped = isStopped(world, target)));
  world.add(alfa.entity, Health, { ...world.require(alfa.entity, Health), hp: 30 });
  alfa.player.room.send('move_to', { x: AT_BRUTE.x, z: AT_BRUTE.z + 1, seq: 1 });
  const { target } = await alfa.player.log.next<{ target: number }>('companion_pebble', 1);
  expect(target).toBe(brute);
  expect(stopped).toBe(true);
  // His friend strikes back and gets a loaf: the others see health go up, and nobody is named for it.
  alfa.player.room.send('attack', { entityId: brute, seq: 2 });
  world.add(alfa.entity, Health, { ...world.require(alfa.entity, Health), hp: 30 });
  const food = await alfa.player.log.next<{ kind: string; amount: number }>('companion_food');
  expect(food.kind).toBe('loaf');
  // Beside creatures of an event he only watches, and that is his friend's to know as well.
  world.add(brute, EventMob, {} as never);
  await eventually(() => expect(own()).toMatchObject({ watches: true }), 4000);
  world.remove(brute, EventMob);
  const second = await joinAs(harness, beta.character);
  await second.log.next<SelfMessage>('self');
  second.room.send('target', { entityId: brute });
  cyril.player.room.reconnection.enabled = true;
  cyril.player.room.reconnection.minUptime = 0;
  const back = new Promise<void>((resolve) => cyril.player.room.onReconnect(() => resolve()));
  void cyril.player.room.leave(false);
  await back;
  // Another page of his friend finds him where he is.
  const other = await joinAs(harness, alfa.character);
  await other.log.next('companion_state');
  const { body } = await other.log.next<{ body: object | null }>('companion_body');
  expect(body).not.toBeNull();
  // He goes when his friend does.
  void other.room.leave(true);
  await eventually(() => expect(companionsOut(world)).toEqual([]), 5000);
  clearInterval(watch);

  const tells = ({ log, room }: Player): string[] => {
    const found = new Set<string>();
    const look = (where: string, value: unknown) => {
      for (const leaf of leavesOf(value)) {
        const isSecret =
          typeof leaf === 'number'
            ? secret.has(leaf)
            : secret.has(Number(leaf)) ||
              [TEST_COMPANION_ID, PEBBLE_SKILL_ID].some((word) => leaf.includes(word));
        if (isSecret) found.add(where);
      }
    };
    for (const { type, payload } of log.messages) look(String(type), payload);
    look('state', (room.state as { toJSON(): unknown }).toJSON());
    return [...found];
  };
  expect(secret.size).toBeGreaterThan(0);
  expect(tells(alfa.player)).toContain('companion_state');
  for (const player of [beta.player, second, cyril.player]) {
    expect(tells(player)).toEqual([]);
    for (const type of [
      'companion_body',
      'companion_pebble',
      'companion_food',
      'companion_brought',
    ]) {
      expect(player.log.all(type)).toEqual([]);
    }
    const heals = player.log
      .all<{ events: { heal?: boolean }[] }>('combat_events')
      .flatMap(({ events }) => events.filter(({ heal }) => heal));
    expect(heals).toEqual([]);
    for (const { own: his } of player.log.all<{ own: unknown }>('companion_state')) {
      expect(his).toBeNull();
    }
  }
  // Nor does the friend himself see him in the state or among the effects of the brute.
  expect(tells(alfa.player).filter((where) => !where.startsWith('companion_'))).toEqual([]);
  expect(world.has(brute, Position)).toBe(true);
}, 40_000);
