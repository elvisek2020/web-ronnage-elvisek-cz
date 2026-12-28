/**
 * Scenarios of `quests` (docs/milestones/M6.1.md §3, §6, §15): accepting, progress, stages, contracts, the
 * channel at an object and the restored log. The hand-in has its own file. Given the invented quests of
 * `quest-fixture.ts` and both people in reach. Never the real game content.
 */
import { contractsOfDay } from '@ronnage/shared';
import type { ContentBundle, Quest } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId, SimEvents, SimEventType } from '../../core';
import { contextOf, createTestSimulation, runTicks, TEST_QUEST_AREA } from '../../testing';
import { eventsOf, testInventory } from '../../testing/inventory-fixture';
import {
  QUEST_DAY,
  QUEST_MOBS_AT,
  questWorld,
  TEST_KEEPER_ID,
  TEST_TRADER_ID,
  type QuestWorld,
} from '../../testing/quest-world';
import { TRADE_MOB, TRADE_SKILLS } from '../../testing/trade-fixture';
import { COMBAT_COMMANDS } from '../combat';
import { discoveriesOf } from '../discovery';
import { applyEffect } from '../effects';
import { GM_COMMANDS } from '../gm';
import { isMoving, MOVEMENT_COMMANDS } from '../movement';
import { dialogueViewOf, NPC_COMMANDS } from '../npc';
import { GAME_MODULES } from '../registry';
import { REST_COMMANDS } from '../rest';
import { SKILLS_COMMANDS } from '../skills';
import { TRAVEL_COMMANDS } from '../travel';
import { applyDamage } from '../vitals';
import {
  isUsingQuestObject,
  QuestLog,
  questLogOf,
  QUESTS_COMMANDS,
  questUseStateOf,
  questWhoOf,
} from './index';

const AREA = { x: TEST_QUEST_AREA.x + 5, z: TEST_QUEST_AREA.z + 5 };
const HERB = { x: 44, z: 50 };
const MOB = TRADE_MOB.id;
const reward = { xp: 10, sp: 1, currency: 5 };

const side = (id: string, stages: Quest['stages'], rest: Partial<Quest> = {}): Quest => ({
  id: `quest.${id}`,
  category: 'side',
  min_level: 1,
  giver: TEST_KEEPER_ID,
  stages,
  rewards: reward,
  ...rest,
});
/** The person of the talk goal keeps chests. */
const withChests = (content: ContentBundle): ContentBundle => ({
  ...content,
  balance: {
    ...content.balance,
    chest: {
      ...{ enabled: true, own_slots: 48, shared_slots: 48, shared_put_min_level: 5 },
      ...{ ledger_burst: 240, ledger_per_s: 4 },
    },
  },
  npcs: { ...content.npcs, [TEST_KEEPER_ID]: { ...content.npcs[TEST_KEEPER_ID]!, chest: true } },
});
const logOf = (world: QuestWorld, entity: EntityId) => questLogOf(world.sim.world, entity)!;
const progressOf = (world: QuestWorld, entity: EntityId, questId: string) =>
  logOf(world, entity).active.get(questId);
const events = <K extends SimEventType>(world: QuestWorld, type: K): SimEvents[K][] =>
  eventsOf(world.log, type);
/** Types and the main facts of the quest events, in order. */
const story = (world: QuestWorld) =>
  world.log
    .filter((event) => event.type.startsWith('quests.'))
    .map((event) => event.type.replace('quests.', ''));

describe('quests: the log', () => {
  it('stays closed until the stored one came', () => {
    const world = questWorld();
    const player = world.spawn('char-a', { x: 51, z: 51 });
    expect(logOf(world, player).unknown).toBe(true);
    expect(questWhoOf(world.sim.world, player)).toBeUndefined();
    const unavailable = { ok: false, reason: 'unavailable' };
    expect(world.accept(player, 'quest.test_talk', TEST_TRADER_ID)).toEqual(unavailable);
    expect(world.turnIn(player, 'quest.test_talk', TEST_TRADER_ID)).toEqual(unavailable);
    expect(world.run(QUESTS_COMMANDS.abandon, player, { questId: 'quest.x' })).toEqual(unavailable);
    expect(world.run(QUESTS_COMMANDS.use, player, { objectId: 'test_herb' })).toEqual(unavailable);
    expect(world.restore(player)).toEqual({ ok: true });
    expect(world.accept(player, 'quest.test_talk', TEST_TRADER_ID)).toEqual({ ok: true });
  });

  it('a log that could not be read closes again and nothing counts', () => {
    const world = questWorld();
    const player = world.join('char-a', {
      rows: {
        active: [{ questId: 'quest.test_hunt', period: '', stage: 0, counts: {}, points: {} }],
      },
    });
    world.restore(player, { unknown: true });
    world.kill(player);
    expect(progressOf(world, player, 'quest.test_hunt')?.counts).toEqual({});
    expect(world.accept(player, 'quest.test_herbs')).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('without quest content nothing happens and nothing breaks', () => {
    const world = questWorld({
      day: false,
      change: ({ quests: _quests, ...content }) => content,
    });
    const player = world.spawn('char-a', { x: 51, z: 51 });
    expect(questLogOf(world.sim.world, player)).toBeUndefined();
    expect(world.accept(player, 'quest.test_talk', TEST_TRADER_ID)).toEqual({
      ok: false,
      reason: 'unavailable',
    });
    expect(world.restore(player)).toEqual({ ok: false, reason: 'unavailable' });
    expect(world.run(QUESTS_COMMANDS.dayChanged, null, { day: QUEST_DAY })).toEqual({ ok: true });
    world.kill(player);
    runTicks(world.sim, 10);
    expect(story(world)).toEqual([]);
  });

  it('feeds the dialogue conditions', () => {
    const world = questWorld({
      change: (content) => {
        const dialogue = content.dialogues['dialogue.test_keeper']!;
        dialogue.start = [
          { when: { quest_done: 'quest.test_talk' }, node: 'after' },
          { when: { quest_active: 'quest.test_talk' }, node: 'busy' },
          { node: 'hello' },
        ];
        dialogue.nodes['after'] = { ...dialogue.nodes['hello']!, text_key: 'npc_text.test.after' };
        dialogue.nodes['busy'] = { ...dialogue.nodes['hello']!, text_key: 'npc_text.test.busy' };
        return content;
      },
    });
    const node = (entity: EntityId) => {
      world.talk(entity, TEST_KEEPER_ID);
      return dialogueViewOf(contextOf(world.sim), entity)?.node;
    };
    const closed = world.spawn('char-0', { x: 51, z: 51 });
    expect(node(closed)).toBe('hello');
    expect(node(world.join('char-a'))).toBe('hello');
    const row = { questId: 'quest.test_talk', period: '', stage: 0, counts: {}, points: {} };
    expect(node(world.join('char-b', { rows: { active: [row] } }))).toBe('busy');
    expect(node(world.join('char-c', { rows: { done: ['quest.test_talk'] } }))).toBe('after');
  });
});

describe('quests.accept', () => {
  it('refuses in the order of the contract', () => {
    const picky = side(
      'test_classy',
      [{ objectives: [{ id: 'a', kind: 'talk', npc: TEST_TRADER_ID }] }],
      {
        classes: ['class.test_other'],
      },
    );
    const world = questWorld({ extra: [picky] });
    const player = world.join('char-a');
    const accept = (payload: unknown, actor: EntityId | null = player) => {
      const result = world.run(QUESTS_COMMANDS.accept, actor, payload);
      return result.ok ? 'ok' : result.reason;
    };
    const keeper = (questId: string) => ({ npcId: TEST_KEEPER_ID, questId });
    const talk = { npcId: TEST_TRADER_ID, questId: 'quest.test_talk' };
    expect(accept(talk, null)).toBe('invalid');
    expect(accept({ ...talk, more: 1 })).toBe('invalid');
    expect(accept(keeper('quest.nothing'))).toBe('unknown_quest');
    expect(accept(keeper('constructor'))).toBe('unknown_quest');
    expect(accept(talk)).toBe('no_session');
    world.talk(player, TEST_KEEPER_ID);
    expect(accept(talk)).toBe('no_session');
    expect(accept({ npcId: TEST_KEEPER_ID, questId: 'quest.test_talk' })).toBe('wrong_npc');
    expect(accept(keeper('quest.test_herbs'))).toBe('ok');
    expect(accept(keeper('quest.test_herbs'))).toBe('already_active');
    expect(accept(keeper('quest.test_later'))).toBe('level_too_low');
    expect(accept(keeper('quest.test_classy'))).toBe('wrong_class');
    expect(accept(keeper('quest.test_hunt'))).toBe('requires');
    applyDamage(contextOf(world.sim), player, 100_000, null);
    expect(accept(keeper('quest.test_fetch'))).toBe('dead');

    const done = world.join('char-b', { rows: { done: ['quest.test_herbs'] } });
    expect(world.accept(done, 'quest.test_herbs')).toEqual({ ok: false, reason: 'already_done' });
    // The level opens the door without the quest before it.
    expect(world.accept(world.join('char-c', { level: 5 }), 'quest.test_hunt').ok).toBe(true);
  });

  it('a quest may teach a waystone: known at once, told once, and kept when the quest is given up', () => {
    // The stones of the test zone: `home` everybody knows, `south` nobody has seen.
    const letter = side(
      'test_letter',
      [{ objectives: [{ id: 'a', kind: 'talk', npc: TEST_TRADER_ID }] }],
      { teaches: 'south' },
    );
    const lost = side('test_lost', letter.stages, { teaches: 'nowhere' });
    const world = questWorld({ extra: [letter, lost] });
    const player = world.join('char-a');
    const stones = () => {
      const { content, world: state } = contextOf(world.sim);
      return discoveriesOf(state, content, player).waystones;
    };
    expect(stones()).toEqual(['home']);
    expect(world.accept(player, lost.id).ok).toBe(true);
    expect(stones()).toEqual(['home']);
    for (let round = 0; round < 2; round++) {
      expect(world.accept(player, letter.id).ok).toBe(true);
      expect(stones()).toEqual(['home', 'south']);
      world.run(QUESTS_COMMANDS.abandon, player, { questId: letter.id });
    }
    expect(events(world, 'discovery.found')).toEqual([
      { entity: player, kind: 'waystone', id: 'south', xp: 0 },
    ]);
  });

  it('keeps at most max_active quests; abandoning makes room and forgets the progress', () => {
    const extra = ['one', 'two', 'three', 'four'].map((name) =>
      side(`test_${name}`, [{ objectives: [{ id: 'a', kind: 'kill', mobs: [MOB], count: 3 }] }]),
    );
    const world = questWorld({ extra });
    const player = world.join('char-a');
    for (const quest of extra) expect(world.accept(player, quest.id)).toEqual({ ok: true });
    expect(world.accept(player, 'quest.test_herbs')).toEqual({ ok: false, reason: 'log_full' });
    world.kill(player);
    expect(progressOf(world, player, 'quest.test_two')?.counts).toEqual({ a: 1 });
    expect(world.run(QUESTS_COMMANDS.abandon, player, { questId: 'quest.test_two' }).ok).toBe(true);
    expect(world.run(QUESTS_COMMANDS.abandon, player, { questId: 'quest.test_two' })).toEqual({
      ok: false,
      reason: 'not_active',
    });
    expect(events(world, 'quests.abandoned')).toEqual([
      { entity: player, questId: 'quest.test_two', period: '' },
    ]);
    expect(world.accept(player, 'quest.test_two')).toEqual({ ok: true });
    expect(progressOf(world, player, 'quest.test_two')?.counts).toEqual({});
    // Order of acceptance.
    expect([...logOf(world, player).active.keys()].at(-1)).toBe('quest.test_two');
  });
});

describe('quests: progress', () => {
  it('kills, then the place of the next stage; kills over the count change nothing', () => {
    const world = questWorld();
    const player = world.join('char-a', { rows: { done: ['quest.test_talk'] } });
    world.accept(player, 'quest.test_hunt');
    // The place belongs to the second stage: being there now counts for nothing.
    world.place(player, AREA);
    runTicks(world.sim, 10);
    expect(progressOf(world, player, 'quest.test_hunt')).toMatchObject({ stage: 0, counts: {} });
    world.place(player, QUEST_MOBS_AT);
    world.kill(player);
    world.kill(player);
    world.kill(player);
    expect(progressOf(world, player, 'quest.test_hunt')).toMatchObject({
      stage: 1,
      counts: { a: 2 },
    });
    runTicks(world.sim, 10);
    // The edge belongs to the area on the near side only.
    world.place(player, { x: TEST_QUEST_AREA.x + TEST_QUEST_AREA.width, z: AREA.z });
    runTicks(world.sim, 10);
    expect(events(world, 'quests.ready')).toEqual([]);
    world.place(player, { x: TEST_QUEST_AREA.x, z: TEST_QUEST_AREA.z });
    runTicks(world.sim, 10);
    expect(story(world)).toEqual([
      'accepted',
      'progressed',
      'progressed',
      'stage_changed',
      'progressed',
      'ready',
    ]);
    expect(
      events(world, 'quests.progressed').map(({ objective, have, need }) => [
        objective,
        have,
        need,
      ]),
    ).toEqual([
      ['a', 1, 2],
      ['a', 2, 2],
      ['b', 1, 1],
    ]);
  });

  it('a dead character sees no place', () => {
    const world = questWorld();
    const player = world.join('char-a', { level: 9, at: { x: 51, z: 51 } });
    world.accept(player, 'quest.test_later');
    applyDamage(contextOf(world.sim), player, 100_000, null);
    world.place(player, AREA);
    runTicks(world.sim, 10);
    expect(events(world, 'quests.ready')).toEqual([]);
  });

  it('one kill advances every quest it fits', () => {
    const world = questWorld({
      extra: [
        side('test_more', [{ objectives: [{ id: 'a', kind: 'kill', mobs: [MOB], count: 5 }] }]),
        side('test_other', [
          { objectives: [{ id: 'a', kind: 'kill', mobs: ['mob.test_other'], count: 5 }] },
        ]),
      ],
    });
    const player = world.join('char-a', { rows: { done: ['quest.test_talk'] } });
    for (const id of ['test_hunt', 'test_more', 'test_other']) world.accept(player, `quest.${id}`);
    world.kill(player);
    expect(
      ['test_hunt', 'test_more', 'test_other'].map(
        (id) => progressOf(world, player, `quest.${id}`)?.counts,
      ),
    ).toEqual([{ a: 1 }, { a: 1 }, {}]);
  });

  it('talking counts, also when the wanted conversation is open while the stage opens', () => {
    const world = questWorld({
      extra: [
        side('test_chat', [
          { objectives: [{ id: 'a', kind: 'kill', mobs: [MOB], count: 1 }] },
          { objectives: [{ id: 'b', kind: 'talk', npc: TEST_KEEPER_ID }] },
        ]),
      ],
    });
    const player = world.join('char-a');
    world.accept(player, 'quest.test_talk', TEST_TRADER_ID);
    expect(progressOf(world, player, 'quest.test_talk')?.counts).toEqual({});
    world.talk(player, TEST_KEEPER_ID);
    expect(progressOf(world, player, 'quest.test_talk')?.counts).toEqual({ a: 1 });
    expect(events(world, 'quests.ready')).toEqual([{ entity: player, questId: 'quest.test_talk' }]);

    world.run(QUESTS_COMMANDS.accept, player, {
      npcId: TEST_KEEPER_ID,
      questId: 'quest.test_chat',
    });
    world.kill(player);
    expect(progressOf(world, player, 'quest.test_chat')).toMatchObject({
      stage: 1,
      counts: { a: 1, b: 1 },
    });
  });

  it('a click on the chest of the wanted person is no talk (M6.5): the words are still to come', () => {
    const chat = side('test_chat', [
      { objectives: [{ id: 'a', kind: 'kill', mobs: [MOB], count: 1 }] },
      { objectives: [{ id: 'b', kind: 'talk', npc: TEST_KEEPER_ID }] },
    ]);
    const world = questWorld({ change: withChests, extra: [chat] });
    const chest = (player: EntityId) =>
      world.run(NPC_COMMANDS.interact, player, { npcId: TEST_KEEPER_ID, open: 'chest' });
    const player = world.join('char-a');
    world.accept(player, 'quest.test_talk', TEST_TRADER_ID);
    chest(player);
    expect(events(world, 'npc.chest_opened')).toHaveLength(1);
    expect(progressOf(world, player, 'quest.test_talk')?.counts).toEqual({});
    // Straight from the chest into the talk, without closing it.
    world.talk(player, TEST_KEEPER_ID);
    expect(progressOf(world, player, 'quest.test_talk')?.counts).toEqual({ a: 1 });
    expect(events(world, 'quests.ready')).toHaveLength(1);

    // Nor when the goal opens while the silent chests are there.
    const other = world.join('char-b');
    world.accept(other, 'quest.test_chat');
    world.run(NPC_COMMANDS.close, other, {});
    chest(other);
    world.kill(other);
    expect(progressOf(world, other, 'quest.test_chat')).toMatchObject({
      stage: 1,
      counts: { a: 1 },
    });
    expect(progressOf(world, other, 'quest.test_chat')?.counts).not.toHaveProperty('b');
  });

  it('a stone counts whenever it was found, a place where the character stands now', () => {
    const world = questWorld({
      extra: [
        side('test_stone', [
          { objectives: [{ id: 'a', kind: 'waystone', waystone: 'east' }] },
          { objectives: [{ id: 'b', kind: 'waystone', waystone: 'home' }] },
        ]),
        side('test_here', [{ objectives: [{ id: 'a', kind: 'visit', area: 'wilds' }] }]),
      ],
    });
    const player = world.join('char-a');
    world.accept(player, 'quest.test_here');
    expect(progressOf(world, player, 'quest.test_here')?.counts).toEqual({ a: 1 });
    world.accept(player, 'quest.test_stone');
    expect(progressOf(world, player, 'quest.test_stone')).toMatchObject({ stage: 0, counts: {} });
    world.place(player, { x: 149, z: 21 });
    runTicks(world.sim, 5);
    // `home` is known by default, so both stages close in one go.
    expect(progressOf(world, player, 'quest.test_stone')).toMatchObject({
      stage: 1,
      counts: { a: 1, b: 1 },
    });
  });
});

describe('quests: credit for a kill', () => {
  const hunters = (count: number) => {
    const world = questWorld({
      extra: [
        side('test_cull', [{ objectives: [{ id: 'a', kind: 'kill', mobs: [MOB], count: 9 }] }]),
      ],
    });
    const players = Array.from({ length: count }, (_, i) => {
      const player = world.join(`char-${String.fromCharCode(97 + i)}`);
      world.accept(player, 'quest.test_cull');
      return player;
    });
    const counts = () =>
      players.map((player) => progressOf(world, player, 'quest.test_cull')?.counts['a'] ?? 0);
    return { world, players, counts };
  };

  it('9 % of the damage is too little, 10 % is enough; the mob drops its loot', () => {
    const { world, players, counts } = hunters(2);
    const [a, b] = players as [EntityId, EntityId];
    world.kill(b, [{ entity: a, damage: 90 }]);
    expect(counts()).toEqual([0, 1]);
    world.kill(b, [{ entity: a, damage: 100 }]);
    expect(counts()).toEqual([1, 2]);
    expect(events(world, 'loot.dropped').length).toBeGreaterThan(0);
  });

  it('the last blow counts whatever its share', () => {
    const { world, players, counts } = hunters(2);
    const [a, b] = players as [EntityId, EntityId];
    world.kill(a, [{ entity: b, damage: 999 }]);
    expect(counts()).toEqual([1, 1]);
  });

  it('61 m is too far; a dead character still gets it', () => {
    const { world, players, counts } = hunters(3);
    const [a, b, c] = players as [EntityId, EntityId, EntityId];
    world.place(a, { x: QUEST_MOBS_AT.x + 61, z: QUEST_MOBS_AT.z });
    world.place(b, { x: QUEST_MOBS_AT.x + 60, z: QUEST_MOBS_AT.z });
    applyDamage(contextOf(world.sim), b, 100_000, null);
    world.kill(c, [
      { entity: a, damage: 400 },
      { entity: b, damage: 400 },
    ]);
    expect(counts()).toEqual([0, 1, 1]);
  });

  it('goes to the character, not to the entity it had when it struck', () => {
    const { world, players } = hunters(2);
    const [a, b] = players as [EntityId, EntityId];
    // The mob is wounded by the first entity of A, which then leaves and comes back.
    const { sim } = world;
    const mob = sim.world.query(QuestLog).length && world.mob();
    applyDamage(contextOf(sim), mob, 500, a);
    world.leave('char-a');
    const again = world.join('char-a', {
      rows: {
        active: [
          { questId: 'quest.test_cull', period: '', stage: 0, counts: { a: 4 }, points: {} },
        ],
      },
    });
    applyDamage(contextOf(sim), mob, 100_000, b);
    expect(progressOf(world, again, 'quest.test_cull')?.counts).toEqual({ a: 5 });
  });

  it('the staff test mode counts for quests and contracts', () => {
    const { world, players, counts } = hunters(1);
    const [a] = players as [EntityId];
    const board = world.sim.content.quests!.boards[0]!;
    const contract = contractsOfDay(board, QUEST_DAY).find((c) => c.objective.kind === 'kill')!;
    expect(world.accept(a, contract.id, TEST_TRADER_ID)).toEqual({ ok: true });
    world.run(GM_COMMANDS.super, null, { entity: a, speedFactor: 1, health: true, oneHit: false });
    world.kill(a);
    expect(counts()).toEqual([1]);
    expect(progressOf(world, a, contract.id)?.counts).toEqual({ a: 1 });
  });
});

describe('quests: contracts', () => {
  const offered = (world: QuestWorld, day = QUEST_DAY) =>
    contractsOfDay(world.sim.content.quests!.boards[0]!, day).map((contract) => contract.id);

  it('needs the day, today’s offer, the level and the daily limit', () => {
    const world = questWorld({ day: false });
    const player = world.join('char-a');
    const all = world.sim.content.quests!.boards[0]!.contracts.map((contract) => contract.id);
    expect(world.accept(player, all[0]!, TEST_TRADER_ID)).toEqual({
      ok: false,
      reason: 'unavailable',
    });
    world.run(QUESTS_COMMANDS.dayChanged, null, { day: QUEST_DAY });
    const today = offered(world);
    const other = all.find((id) => !today.includes(id))!;
    expect(today).toHaveLength(2);
    expect(world.accept(player, other, TEST_TRADER_ID)).toEqual({ ok: false, reason: 'not_today' });
    expect(world.accept(world.join('char-b', { level: 7 }), today[0]!, TEST_TRADER_ID)).toEqual({
      ok: false,
      reason: 'level_too_high',
    });
    for (const id of today) expect(world.accept(player, id, TEST_TRADER_ID)).toEqual({ ok: true });
    expect(progressOf(world, player, today[0]!)?.period).toBe(QUEST_DAY);
    expect(logOf(world, player).acceptedToday).toBe(2);
    // An abandoned one does not count.
    world.run(QUESTS_COMMANDS.abandon, player, { questId: today[0]! });
    expect(logOf(world, player).acceptedToday).toBe(1);
    expect(world.accept(player, today[0]!, TEST_TRADER_ID)).toEqual({ ok: true });
  });

  it('finished ones count for the limit, and only for their own day', () => {
    const world = questWorld();
    const today = offered(world);
    const old = '2026-12-22';
    const limited = world.join('char-a', {
      rows: {
        doneToday: [
          { questId: 'contract.test_cull', period: QUEST_DAY },
          { questId: 'contract.test_pelts', period: QUEST_DAY },
          { questId: 'contract.test_patrol', period: old },
        ],
      },
    });
    expect(logOf(world, limited).acceptedToday).toBe(2);
    const free = today.find((id) => !['contract.test_cull', 'contract.test_pelts'].includes(id));
    const reasons = today.map((id) => {
      const result = world.accept(limited, id, TEST_TRADER_ID);
      return result.ok ? 'ok' : result.reason;
    });
    expect(reasons).toEqual(today.map((id) => (id === free ? 'daily_limit' : 'already_done')));
    world.run(QUESTS_COMMANDS.dayChanged, null, { day: '2026-12-24' });
    expect(logOf(world, limited).acceptedToday).toBe(0);
    for (const id of offered(world, '2026-12-24')) {
      expect(world.accept(limited, id, TEST_TRADER_ID)).toEqual({ ok: true });
    }
  });

  it('a contract of yesterday stays, counts and belongs to its day', () => {
    const world = questWorld();
    const player = world.join('char-a');
    const contract = contractsOfDay(world.sim.content.quests!.boards[0]!, QUEST_DAY).find(
      (c) => c.objective.kind === 'kill',
    )!;
    world.accept(player, contract.id, TEST_TRADER_ID);
    world.run(QUESTS_COMMANDS.dayChanged, null, { day: '2026-12-24' });
    expect(logOf(world, player).acceptedToday).toBe(0);
    world.kill(player);
    world.kill(player);
    expect(events(world, 'quests.ready')).toHaveLength(1);
    expect(world.turnIn(player, contract.id, TEST_TRADER_ID)).toEqual({ ok: true });
    runTicks(world.sim, 3);
    expect(events(world, 'quests.completed')).toMatchObject([
      { questId: contract.id, period: QUEST_DAY, next: null },
    ]);
    expect(logOf(world, player).acceptedToday).toBe(0);
    expect(logOf(world, player).doneToday).toEqual(new Map([[contract.id, QUEST_DAY]]));
  });
});

describe('quests.use', () => {
  const picker = (options: Parameters<typeof questWorld>[0] = {}) => {
    const world = questWorld(options);
    const player = world.join('char-a');
    world.accept(player, 'quest.test_herbs');
    world.place(player, { x: 43, z: 51 });
    const use = () => world.run(QUESTS_COMMANDS.use, player, { objectId: 'test_herb' });
    return { world, player, use };
  };
  const ended = (world: QuestWorld) =>
    events(world, 'quests.use_ended').map((event) => event.reason);

  it('channels at the nearest free point and counts every point once', () => {
    const { world, player, use } = picker();
    expect(use()).toEqual({ ok: true });
    expect(events(world, 'quests.use_started')).toMatchObject([
      { entity: player, objectId: 'test_herb', castMs: 2000 },
    ]);
    expect(questUseStateOf(world.sim.world, player, world.sim.clock.nowMs)).toEqual({
      objectId: 'test_herb',
      castMs: 2000,
      remainingMs: 2000,
    });
    expect(use()).toEqual({ ok: false, reason: 'busy' });
    runTicks(world.sim, 18);
    expect(isUsingQuestObject(world.sim.world, player)).toBe(true);
    runTicks(world.sim, 1);
    expect(isUsingQuestObject(world.sim.world, player)).toBe(false);
    expect(progressOf(world, player, 'quest.test_herbs')).toMatchObject({
      counts: { a: 1 },
      points: { a: [0] },
    });
    expect(story(world).slice(-2)).toEqual(['progressed', 'use_ended']);
    // Only the used point is near now.
    world.place(player, { x: 46.5, z: 49 });
    expect(use()).toEqual({ ok: false, reason: 'not_needed' });
    world.place(player, { x: 47.5, z: 50 });
    expect(use()).toEqual({ ok: false, reason: 'too_far' });
    world.place(player, { x: 40, z: 51 });
    expect(use()).toEqual({ ok: true });
    runTicks(world.sim, 20);
    expect(progressOf(world, player, 'quest.test_herbs')?.points).toEqual({ a: [0, 2] });
    expect(events(world, 'quests.ready')).toHaveLength(1);
    world.place(player, { x: 44, z: 54 });
    expect(use()).toEqual({ ok: false, reason: 'not_needed' });
  });

  it('refuses the dead, the seated, the fighting and anybody who does not need it', () => {
    const { world, player, use } = picker();
    expect(world.run(QUESTS_COMMANDS.use, player, { objectId: 'test_bell' })).toEqual({
      ok: false,
      reason: 'not_needed',
    });
    const stranger = world.join('char-b', { at: HERB });
    expect(world.run(QUESTS_COMMANDS.use, stranger, { objectId: 'test_herb' })).toEqual({
      ok: false,
      reason: 'not_needed',
    });
    world.run(REST_COMMANDS.sit, player, { sit: true });
    expect(use()).toEqual({ ok: false, reason: 'sitting' });
    world.run(REST_COMMANDS.sit, player, { sit: false });
    applyDamage(contextOf(world.sim), player, 1, world.mob());
    expect(use()).toEqual({ ok: false, reason: 'in_combat' });
    applyDamage(contextOf(world.sim), player, 100_000, null);
    expect(use()).toEqual({ ok: false, reason: 'dead' });
  });

  it('is busy during a waystone channel or a cast', () => {
    const { world, player, use } = picker();
    world.run(SKILLS_COMMANDS.use, player, { skillId: TRADE_SKILLS.mend.id });
    expect(use()).toEqual({ ok: false, reason: 'busy' });
    runTicks(world.sim, 15);
    world.place(player, { x: 21, z: 20 });
    world.run('discovery.restore', null, { entity: player, waystones: ['east'], landmarks: [] });
    expect(world.run(TRAVEL_COMMANDS.start, player, { to: 'east' })).toEqual({ ok: true });
    expect(use()).toEqual({ ok: false, reason: 'busy' });
  });

  it('stops the walk first and keeps it from failing later', () => {
    const { world, player, use } = picker();
    world.run(NPC_COMMANDS.interact, player, { npcId: TEST_TRADER_ID });
    expect(isMoving(world.sim.world, player)).toBe(true);
    world.place(player, { x: 43, z: 51 });
    expect(use()).toEqual({ ok: true });
    expect(isMoving(world.sim.world, player)).toBe(false);
    runTicks(world.sim, 20);
    expect(ended(world)).toEqual(['done']);
    expect(events(world, 'npc.approach_failed')).toEqual([]);
  });

  type Interrupt = [string, string, (world: QuestWorld, player: EntityId) => void];
  const ctxOf = (world: QuestWorld) => contextOf(world.sim);
  it.each<Interrupt>([
    ['a step', 'moved', (w, p) => w.run(MOVEMENT_COMMANDS.moveTo, p, { x: 45, z: 55 })],
    ['a key', 'moved', (w, p) => w.run(MOVEMENT_COMMANDS.steer, p, { angle: 0, seq: 1 })],
    ['a stop', 'moved', (w, p) => w.run(MOVEMENT_COMMANDS.stop, p, {})],
    ['an attack', 'action', (w, p) => w.run(COMBAT_COMMANDS.attack, p, { entityId: w.mob() })],
    [
      'a cast',
      'action',
      (w, p) => w.run(SKILLS_COMMANDS.use, p, { skillId: TRADE_SKILLS.mend.id }),
    ],
    ['a hit', 'attacked', (w, p) => applyDamage(ctxOf(w), p, 1, w.mob())],
    [
      'a missed swing',
      'attacked',
      (w, p) =>
        w.sim.bus.emit('combat.attack_resolved', {
          src: w.mob(),
          dst: p,
          dmg: 0,
          crit: false,
          miss: true,
          killed: false,
        }),
    ],
    [
      'a hostile effect',
      'attacked',
      (w, p) =>
        applyEffect(ctxOf(w), p, {
          skillId: TRADE_SKILLS.jab.id,
          index: 0,
          kind: 'debuff',
          source: w.mob(),
          durationMs: 1000,
          modifiers: [{ stat: 'patk', factor: 0.9 }],
          root: false,
          perTick: 0,
          ticks: 0,
          intervalMs: 0,
        }),
    ],
    ['death', 'died', (w, p) => applyDamage(ctxOf(w), p, 100_000, null)],
    ['sitting down', 'sat', (w, p) => w.run(REST_COMMANDS.sit, p, { sit: true })],
    [
      'a GM teleport',
      'cancelled',
      (w, p) => w.run(GM_COMMANDS.teleport, null, { entity: p, x: 60, z: 60 }),
    ],
    ['the room', 'cancelled', (w, p) => w.run(QUESTS_COMMANDS.cancelUse, null, { entity: p })],
    [
      'giving the quest up',
      'cancelled',
      (w, p) => w.run(QUESTS_COMMANDS.abandon, p, { questId: 'quest.test_herbs' }),
    ],
    ['closing the log', 'cancelled', (w, p) => w.restore(p, { unknown: true })],
  ])('%s ends it: %s', (_name, reason, interrupt) => {
    const { world, player, use } = picker();
    expect(use()).toEqual({ ok: true });
    interrupt(world, player);
    expect(ended(world)[0]).toBe(reason);
    expect(isUsingQuestObject(world.sim.world, player)).toBe(false);
    runTicks(world.sim, 25);
    expect(progressOf(world, player, 'quest.test_herbs')?.counts ?? {}).toEqual({});
    expect(ended(world)).toHaveLength(1);
  });

  it('a jump that starts ends it', () => {
    const { world, player, use } = picker();
    use();
    world.sim.bus.emit('travel.started', {
      entity: player,
      from: 'home',
      to: 'east',
      castMs: 1,
      endsAtMs: 1,
    });
    expect(ended(world)).toEqual(['action']);
  });
});

describe('quests.restore', () => {
  it('takes the stored log, without anything the content does not know', () => {
    const world = questWorld();
    const row = { period: '', stage: 0, counts: {}, points: {} };
    const player = world.join('char-a', {
      rows: {
        active: [
          { ...row, questId: 'quest.gone', stage: 3 },
          {
            ...row,
            questId: 'quest.test_herbs',
            counts: { a: 1, zz: 4 },
            points: { a: [1, 1, 7] },
          },
          { ...row, questId: 'contract.gone', period: QUEST_DAY },
        ],
        done: ['quest.old', 'quest.test_talk'],
        doneToday: [
          { questId: 'contract.gone', period: QUEST_DAY },
          { questId: 'contract.test_cull', period: QUEST_DAY },
          { questId: 'contract.test_cull', period: '2026-12-22' },
        ],
      },
    });
    const log = logOf(world, player);
    expect(log.active).toEqual(
      new Map([
        ['quest.test_herbs', { stage: 0, counts: { a: 1 }, points: { a: [1] }, period: '' }],
      ]),
    );
    expect([...log.done]).toEqual(['quest.test_talk']);
    expect(log.doneToday).toEqual(new Map([['contract.test_cull', QUEST_DAY]]));
    expect(log.acceptedToday).toBe(1);
  });

  it('clamps a removed stage and a lowered count; a finished stage opens the next one', () => {
    const world = questWorld();
    const row = { questId: 'quest.test_hunt', period: '', points: {} };
    const far = world.join('char-a', {
      rows: { active: [{ ...row, stage: 7, counts: { a: 2 } }] },
    });
    expect(progressOf(world, far, 'quest.test_hunt')).toMatchObject({ stage: 1, counts: { a: 2 } });
    const over = world.join('char-b', {
      rows: { active: [{ ...row, stage: 0, counts: { a: 30 } }] },
    });
    expect(progressOf(world, over, 'quest.test_hunt')).toMatchObject({
      stage: 1,
      counts: { a: 2 },
    });
    expect(events(world, 'quests.stage_changed')).toEqual([
      { entity: over, questId: 'quest.test_hunt', stage: 1 },
    ]);
  });

  it('never runs and finishes a quest at once', () => {
    const world = questWorld();
    const row = { stage: 0, counts: {}, points: {} };
    const player = world.join('char-a', {
      rows: {
        active: [
          { ...row, questId: 'quest.test_talk', period: '' },
          { ...row, questId: 'contract.test_cull', period: QUEST_DAY },
        ],
        done: ['quest.test_talk'],
        doneToday: [{ questId: 'contract.test_cull', period: QUEST_DAY }],
      },
    });
    expect(logOf(world, player).active.size).toBe(0);
  });

  it('is a trusted command', () => {
    const world = questWorld();
    const player = world.join('char-a');
    const forbidden = { ok: false, reason: 'forbidden' };
    const rows = { entity: player, active: [], done: [], doneToday: [], unpaid: [] };
    expect(world.run(QUESTS_COMMANDS.restore, player, rows)).toEqual(forbidden);
    expect(world.run(QUESTS_COMMANDS.dayChanged, player, { day: QUEST_DAY })).toEqual(forbidden);
    expect(world.run(QUESTS_COMMANDS.cancelUse, player, { entity: player })).toEqual(forbidden);
    const invalid = { ok: false, reason: 'invalid' };
    expect(world.run(QUESTS_COMMANDS.restore, null, { ...rows, entity: 99_999 })).toEqual(invalid);
    expect(world.run(QUESTS_COMMANDS.restore, null, { entity: player })).toEqual(invalid);
    expect(world.run(QUESTS_COMMANDS.dayChanged, null, { day: '24.12.' })).toEqual(invalid);
    expect(world.run(QUESTS_COMMANDS.cancelUse, null, { entity: 99_999 })).toEqual({ ok: true });
  });
});

describe('quests: determinism', () => {
  it('draws no random number and repeats itself', () => {
    const play = () => {
      const world = questWorld();
      const player = world.join('char-a', {
        inventory: testInventory([['bag:0', 'item.trade_pelt', 3]]),
      });
      world.accept(player, 'quest.test_talk', TEST_TRADER_ID);
      world.turnIn(player, 'quest.test_talk', TEST_TRADER_ID);
      world.accept(player, 'quest.test_fetch');
      world.turnIn(player, 'quest.test_fetch', TEST_KEEPER_ID, 'item.trade_cap');
      runTicks(world.sim, 5);
      return JSON.stringify(world.log);
    };
    expect(play()).toBe(play());
  });

  it('is part of the game and resolves with every module', () => {
    const world = questWorld();
    const sim = createTestSimulation({
      modules: GAME_MODULES,
      seed: 1,
      content: world.sim.content,
    });
    expect(sim.modules.map((module) => module.id)).toContain('quests');
  });
});
