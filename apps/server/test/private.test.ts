/**
 * R2.4 (ADR 0090): a private fight stays private. A second client stands beside the fighter, over real sockets, and never decodes the
 * foreign creature, its numbers, its marks, its embers, its effects or its casts: not in the state, not in any message, not after `self`,
 * a takeover, a reconnection, nor when somebody comes into sight in the middle of it. The fighter is the counter-proof: he gets
 * all of it.
 */
import type { GroundMarkMessage, SelfMessage } from '@ronnage/protocol';
import {
  EncounterRun,
  type EntityId,
  Faction,
  GroundMark,
  HazardCrust,
  HazardPatch,
  HazardShelter,
  Health,
  Position,
  Private,
  registerEncounterNeed,
} from '@ronnage/sim';
import {
  TEST_DREAM_ID,
  TEST_DREAMER_ID,
  TEST_ENCOUNTER_ID,
  TEST_ENCOUNTER_SKILLS,
  TEST_GUARDIAN_ID,
  TEST_LISTENER_ID,
  TEST_ROPES,
  TEST_TRIAL_ID,
  TEST_TRIAL_SKILLS,
  withTestDream,
  withTestEncounter,
  withTestTrial,
} from '@ronnage/sim/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryModerationRepository } from '../src/persistence/memory-moderation';
import { testDeps } from './fixtures';
import { simOf } from './support-quests';
import {
  eventually,
  joinAs,
  mobsOf,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';
import { DUEL_SKILLS, TRACE_CONTENT, TRACE_ZONE_ID, withChanter } from './support-trace-world';

const FIRE = { x: 70, z: 40 };
const { spark, cinder, stoke, breath } = TEST_ENCOUNTER_SKILLS;
/** So many entities come and go first: afterwards no id can be mistaken for damage, health or a time in ms. */
const ID_GAP = 100_000;
const RECONNECT_WINDOW_S = 5;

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

describe('a private fight', () => {
  let harness: RoomHarness;
  /** Entities that ever were private in the zone. */
  const secret = new Set<EntityId>();
  const moderation = createMemoryModerationRepository();

  beforeAll(async () => {
    harness = await startRoomServer(({ tokens, characters }) =>
      testDeps({
        tokens,
        characters,
        zoneId: TRACE_ZONE_ID,
        content: withTestTrial(
          withTestDream(
            withTestEncounter(withChanter(TRACE_CONTENT), TRACE_ZONE_ID, FIRE),
            TRACE_ZONE_ID,
            FIRE,
          ),
          TRACE_ZONE_ID,
          FIRE,
        ),
        moderation,
        reconnectWindowS: RECONNECT_WINDOW_S,
      }),
    );
  });
  afterEach(() => harness.colyseus.cleanup());
  afterAll(() => harness.colyseus.shutdown());

  /** What a client was told or shown that belongs to the fight, by where it stood. */
  function secretsOf({ room, log }: Player): Set<string> {
    const found = new Set<string>();
    const words = [
      ...[TEST_GUARDIAN_ID, 'test_flame', TEST_DREAMER_ID, 'test_dream'],
      ...[TEST_LISTENER_ID, 'test_trial', 'test_rope'],
    ];
    const look = (where: string, value: unknown) => {
      for (const leaf of leavesOf(value)) {
        const isSecret =
          typeof leaf === 'number'
            ? secret.has(leaf)
            : secret.has(Number(leaf)) || words.some((word) => leaf.includes(word));
        if (isSecret) found.add(where);
      }
    };
    for (const { type, payload } of log.messages) look(String(type), payload);
    for (const mob of mobsOf(room)) look('state', { id: mob.id, templateId: mob.templateId });
    return found;
  }

  async function enter(name: string, at: { x: number; z: number }) {
    const character = harness.characters.add({ name, zoneId: TRACE_ZONE_ID, ...at });
    const player = await joinAs(harness, character);
    const { entityId } = await player.log.next<SelfMessage>('self');
    return { character, player, entity: entityId };
  }

  it('shows, says and does nothing to whoever stands beside it', async () => {
    const alfa = await enter('Alfa', { x: FIRE.x + 1, z: FIRE.z });
    const beta = await enter('Beta', { x: FIRE.x + 0.5, z: FIRE.z - 1.5 });
    const sim = simOf(harness, alfa.player);
    const { world } = sim;
    for (let i = 0; i < ID_GAP; i++) world.destroyEntity(world.createEntity());
    registerEncounterNeed(world, (_ctx, entity) => entity === alfa.entity);
    const watch = setInterval(() => {
      for (const entity of world.query(Private)) secret.add(entity);
      for (const entity of [alfa.entity, beta.entity]) {
        const health = world.get(entity, Health);
        if (health && health.hp > 0) world.add(entity, Health, { ...health, hp: health.maxHp });
      }
    }, 20);
    const all: Player[] = [alfa.player, beta.player];
    const hurt: EntityId[] = [];
    sim.bus.on('vitals.damaged', ({ entity }) => hurt.push(entity));
    const shown = new Set<number>();
    beta.player.room.onStateChange(() => {
      for (const { id } of mobsOf(beta.player.room)) shown.add(id);
    });

    alfa.player.room.send('encounter_start', { id: TEST_ENCOUNTER_ID });
    const { mob } = await alfa.player.log.next<{ mob: number }>('encounter_state');
    const guardianHp = (hp: number) => {
      world.add(mob, Health, { ...world.require(mob, Health), hp });
    };
    const seenBy = (player: Player, type: string, skillId: string) =>
      player.log.all<{ skillId?: string }>(type).some((message) => message.skillId === skillId);

    // Whoever guesses the id finds nothing there.
    await eventually(() => expect(mobsOf(alfa.player.room).map(({ id }) => id)).toContain(mob));
    beta.player.room.send('attack', { entityId: mob, seq: 1 });
    beta.player.room.send('target', { entityId: mob });
    beta.player.room.send('skill_use', { skillId: DUEL_SKILLS.slam, targetId: mob, seq: 2 });
    const refused = await beta.player.log.next<{ reason: string }>('combat_rejected', 2);
    expect(refused.reason).toBe('not_found');
    expect((await beta.player.log.next<{ reason: string }>('skill_rejected')).reason).toBe(
      'not_found',
    );

    // The first phase: a spark hits him and not his neighbour, who stands in it as well.
    // (Whoever has just come and neither moves nor strikes is sheltered from marks, so he strikes.)
    await eventually(() => expect(world.has(mob, Faction)).toBe(true));
    alfa.player.room.send('attack', { entityId: mob, seq: 1 });
    // Beta has stood there for a while: no shelter of an arrival, every mark under Alfa lies under him, too.
    world.remove(beta.entity, HazardShelter);
    await eventually(() => expect(seenBy(alfa.player, 'ground_mark', spark)).toBe(true), 4000);
    // Somebody comes into sight in the middle of it.
    const cyril = await enter('Cyril', { x: FIRE.x - 2, z: FIRE.z + 3 });
    all.push(cyril.player);
    await cyril.player.log.next('encounter_fighters');

    // The second: embers that burn on, then a cast that he breaks.
    guardianHp(690);
    await eventually(() => expect(seenBy(alfa.player, 'ground_mark', cinder)).toBe(true), 12_000);
    await eventually(
      () =>
        expect(alfa.player.log.all<{ hazard?: string }>('ground_mark').some((m) => m.hazard)).toBe(
          true,
        ),
      8000,
    );
    await eventually(
      () => expect(mobsOf(alfa.player.room).find(({ id }) => id === mob)?.casting).toBe(stoke),
      16_000,
    );
    // The other one is taken over in the middle of it.
    const second = await joinAs(harness, beta.character);
    all.push(second);
    await second.log.next<SelfMessage>('self');
    await second.log.next('encounter_fighters');

    // The third: everything burns but one place, and the third drops and comes back.
    guardianHp(340);
    await eventually(() => expect(seenBy(alfa.player, 'ground_mark', breath)).toBe(true), 12_000);
    cyril.player.room.reconnection.enabled = true;
    cyril.player.room.reconnection.minUptime = 0;
    const back = new Promise<void>((resolve) => cyril.player.room.onReconnect(() => resolve()));
    void cyril.player.room.leave(false);
    await back;
    await cyril.player.log.next('encounter_fighters', 2);
    const { id: mark } = alfa.player.log
      .all<{ id: number; skillId: string }>('ground_mark')
      .findLast(({ skillId }) => skillId === breath)!;
    await eventually(
      () =>
        expect(
          alfa.player.log.all<{ id: number }>('ground_mark_end').map(({ id }) => id),
        ).toContain(mark),
      5000,
    );

    // He falls, and in the same step the creature that struck him leaves the world.
    clearInterval(watch);
    world.add(alfa.entity, Health, { ...world.require(alfa.entity, Health), hp: 1 });
    await eventually(
      () =>
        expect(alfa.player.log.all<{ result?: string }>('encounter_state').at(-1)?.result).toBe(
          'died',
        ),
      12_000,
    );
    await eventually(() => expect(world.query(Private)).toEqual([]));
    for (const player of all.slice(1)) {
      if (player === beta.player) continue;
      await eventually(() =>
        expect(
          player.log.all<{ entities: number[] }>('encounter_fighters').at(-1)?.entities,
        ).toEqual([]),
      );
    }

    // The counter-proof: he was told of everything the others may not know.
    expect(secret.size).toBeGreaterThan(5);
    expect([...secretsOf(alfa.player)]).toEqual(
      expect.arrayContaining([
        'encounter_state',
        'ground_mark',
        'ground_mark_end',
        'combat_events',
      ]),
    );
    const hits = alfa.player.log
      .all<{ events: { skill?: string; hazard?: string }[] }>('combat_events')
      .flatMap(({ events }) => events);
    for (const skill of [spark, cinder, breath]) {
      expect(hits.some((hit) => hit.skill === skill)).toBe(true);
    }
    expect(hits.some((hit) => hit.hazard === 'ember')).toBe(true);
    // Nobody else ever heard or saw a thing of it, and they see him as before.
    for (const player of all.slice(1)) {
      expect([...secretsOf(player)]).toEqual([]);
      const others = player.log
        .all<{ events: { dst: number; hazard?: string }[] }>('combat_events')
        .flatMap(({ events }) => events)
        .filter(({ dst }) => dst === alfa.entity);
      expect(others).toEqual([]);
    }
    for (const entity of secret) expect(shown.has(entity)).toBe(false);
    expect(playerOf(second.room, alfa.entity)?.name).toBe('Alfa');
    // Nothing touched them either.
    expect(hurt).toContain(alfa.entity);
    expect(hurt).not.toContain(beta.entity);
    expect(world.query(GroundMark)).toEqual([]);
    expect(world.query(HazardPatch)).toEqual([]);
    expect(world.query(EncounterRun)).toEqual([]);
    expect(world.has(beta.entity, Position)).toBe(true);
  });

  it('V1: nor its crusts, its clods and the glow, and he may not even wake it', async () => {
    // Another room counts its entities from the beginning.
    secret.clear();
    const alfa = await enter('Dalfa', { x: FIRE.x + 1, z: FIRE.z });
    const beta = await enter('Dbeta', { x: FIRE.x + 0.5, z: FIRE.z - 1.5 });
    moderation.setRole(alfa.character.accountId, 'gm');
    const { world } = simOf(harness, alfa.player);
    for (let i = 0; i < ID_GAP; i++) world.destroyEntity(world.createEntity());
    const lain = { crust: 0, clod: 0, glow: 0 };
    const hurt: EntityId[] = [];
    simOf(harness, alfa.player).bus.on('vitals.damaged', ({ entity }) => hurt.push(entity));
    const watch = setInterval(() => {
      for (const entity of world.query(Private)) {
        secret.add(entity);
        const crust = world.get(entity, HazardCrust);
        if (crust) lain[crust.clod ? 'clod' : 'crust'] = entity;
        if (world.get(entity, HazardPatch)?.glow) lain.glow = entity;
      }
      const health = world.get(alfa.entity, Health);
      if (health && health.hp > 0) world.add(alfa.entity, Health, { ...health, hp: health.maxHp });
    }, 20);

    beta.player.room.send('encounter_start', { id: TEST_DREAM_ID });
    const refused = await beta.player.log.next<{ reason: string }>('encounter_rejected');
    expect(refused.reason).toBe('unknown');
    beta.player.log.messages.length = 0;
    alfa.player.room.send('encounter_start', { id: TEST_DREAM_ID });
    await alfa.player.log.next('encounter_state');
    world.remove(alfa.entity, HazardShelter);
    world.remove(beta.entity, HazardShelter);
    const told = (is: (mark: GroundMarkMessage) => boolean) =>
      alfa.player.log.all<GroundMarkMessage>('ground_mark').some(is);
    await eventually(() => expect(told(({ crust }) => crust !== undefined)).toBe(true), 5000);
    // Far from it, so that a clod falls; the neighbour stays in the middle of everything.
    alfa.player.room.send('move_to', { x: FIRE.x + 11, z: FIRE.z, seq: 1 });
    await eventually(() => expect(told(({ crust }) => crust?.clod === true)).toBe(true), 9000);
    const again = await joinAs(harness, beta.character);
    await again.log.next<SelfMessage>('self');
    await eventually(() => expect(told(({ hazard }) => hazard === 'ember')).toBe(true), 6000);
    await eventually(() => expect(hurt).toContain(alfa.entity), 3000);
    // Nobody but him is on a crust, and a third one comes in the middle of the glow.
    const cyril = await enter('Dcyril', { x: FIRE.x - 2, z: FIRE.z + 3 });
    await cyril.player.log.next('encounter_fighters');
    clearInterval(watch);
    void alfa.player.room.leave(true);
    await eventually(() => expect(world.query(Private)).toEqual([]), 5000);
    expect(Object.values(lain).every((entity) => secret.has(entity))).toBe(true);
    expect(world.query(HazardCrust)).toEqual([]);
    for (const player of [beta.player, again, cyril.player]) {
      expect([...secretsOf(player)]).toEqual([]);
      expect(player.log.all('ground_mark')).toEqual([]);
      expect(player.log.all('ground_mark_end')).toEqual([]);
    }
    expect(new Set(hurt)).toEqual(new Set([alfa.entity]));
  });

  it('HN, PV1: nor its silence, its wave, its ropes, what falls and what comes out of the walls', async () => {
    secret.clear();
    const alfa = await enter('Ealfa', { x: FIRE.x + 1, z: FIRE.z });
    const beta = await enter('Ebeta', { x: FIRE.x + 0.5, z: FIRE.z - 1.5 });
    moderation.setRole(alfa.character.accountId, 'gm');
    const sim = simOf(harness, alfa.player);
    const { world } = sim;
    for (let i = 0; i < ID_GAP; i++) world.destroyEntity(world.createEntity());
    const hurt: EntityId[] = [];
    sim.bus.on('vitals.damaged', ({ entity }) => hurt.push(entity));
    const watch = setInterval(() => {
      for (const entity of world.query(Private)) secret.add(entity);
      const health = world.get(alfa.entity, Health);
      if (health && health.hp > 0) world.add(alfa.entity, Health, { ...health, hp: health.maxHp });
    }, 20);
    type State = { mob: number; news?: string };
    const heard = (news: string) =>
      eventually(
        () =>
          expect(
            alfa.player.log.all<State>('encounter_state').some((one) => one.news === news),
          ).toBe(true),
        9000,
      );

    beta.player.room.send('encounter_start', { id: TEST_TRIAL_ID });
    const refused = await beta.player.log.next<{ reason: string }>('encounter_rejected');
    expect(refused.reason).toBe('unknown');
    // He may not guess a rope either: without a fight there is none.
    beta.player.room.send('quest_use', { objectId: TEST_ROPES.east });
    const noRope = await beta.player.log.next<{ reason: string }>('quest_rejected');
    expect(noRope.reason).toBe('not_needed');
    beta.player.log.messages.length = 0;

    alfa.player.room.send('encounter_start', { id: TEST_TRIAL_ID });
    const { mob } = await alfa.player.log.next<State>('encounter_state');
    world.remove(alfa.entity, HazardShelter);
    world.remove(beta.entity, HazardShelter);
    const { x, z } = { x: FIRE.x + 6, z: FIRE.z + 4 };
    const place = (entity: EntityId, at: { x: number; z: number }) =>
      world.add(entity, Position, { ...world.require(entity, Position), ...at });
    // The neighbour stands with him at the rope, under the lamp and in the silence, and walks about in it.
    await heard('fades');
    await new Promise((resolve) => setTimeout(resolve, 1600));
    for (const { player } of [alfa, beta])
      player.room.send('move_to', { x: FIRE.x + 3, z: FIRE.z, seq: 1 });
    await heard('wave');
    place(alfa.entity, { x, z });
    place(beta.entity, { x, z });
    alfa.player.room.send('quest_use', { objectId: TEST_ROPES.east });
    beta.player.room.send('quest_use', { objectId: TEST_ROPES.east });
    await heard('pulled');
    place(mob, { x, z: FIRE.z });
    await heard('hit');
    world.add(mob, Health, { ...world.require(mob, Health), hp: 100 });
    place(alfa.entity, { x: FIRE.x, z: FIRE.z + 6 });
    place(beta.entity, { x: FIRE.x + 1, z: FIRE.z + 6 });
    const struck = (skill: string) =>
      alfa.player.log
        .all<{ events: { skill?: string }[] }>('combat_events')
        .some(({ events }) => events.some((one) => one.skill === skill));
    const { wave, walls, fall } = TEST_TRIAL_SKILLS;
    await eventually(() => expect(struck(walls)).toBe(true), 15_000);
    expect([struck(wave), struck(fall)]).toEqual([true, true]);
    const cyril = await enter('Ecyril', { x: FIRE.x - 2, z: FIRE.z + 3 });
    await cyril.player.log.next('encounter_fighters');
    clearInterval(watch);
    void alfa.player.room.leave(true);
    await eventually(() => expect(world.query(Private)).toEqual([]), 5000);
    // The counter-proof first.
    expect([...secretsOf(alfa.player)]).toEqual(
      expect.arrayContaining(['encounter_state', 'ground_mark', 'combat_events']),
    );
    expect(alfa.player.log.all('quest_use_state').length).toBeGreaterThan(0);
    for (const player of [beta.player, cyril.player]) {
      expect([...secretsOf(player)]).toEqual([]);
      expect(player.log.all('encounter_state')).toEqual([]);
      expect(player.log.all('ground_mark')).toEqual([]);
      expect(player.log.all('quest_use_state')).toEqual([]);
    }
    expect(new Set(hurt)).toEqual(new Set([alfa.entity, mob]));
  });
});
