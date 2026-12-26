/**
 * R2.4 (ADR 0090): a private fight stays private. A second client stands beside the fighter, over real sockets, and never decodes the
 * foreign creature, its numbers, its marks, its embers, its effects or its casts: not in the state, not in any message, not after `self`,
 * a takeover, a reconnection, nor when somebody comes into sight in the middle of it. The fighter is the counter-proof: he gets
 * all of it.
 */
import type { SelfMessage } from '@ronnage/protocol';
import {
  EncounterRun,
  type EntityId,
  Faction,
  GroundMark,
  HazardPatch,
  HazardShelter,
  Health,
  Position,
  Private,
  registerEncounterNeed,
} from '@ronnage/sim';
import {
  TEST_ENCOUNTER_ID,
  TEST_ENCOUNTER_SKILLS,
  TEST_GUARDIAN_ID,
  withTestEncounter,
} from '@ronnage/sim/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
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

  beforeAll(async () => {
    harness = await startRoomServer(({ tokens, characters }) =>
      testDeps({
        tokens,
        characters,
        zoneId: TRACE_ZONE_ID,
        content: withTestEncounter(withChanter(TRACE_CONTENT), TRACE_ZONE_ID, FIRE),
        reconnectWindowS: RECONNECT_WINDOW_S,
      }),
    );
  });
  afterEach(() => harness.colyseus.cleanup());
  afterAll(() => harness.colyseus.shutdown());

  /** What a client was told or shown that belongs to the fight, by where it stood. */
  function secretsOf({ room, log }: Player): Set<string> {
    const found = new Set<string>();
    const words = [TEST_GUARDIAN_ID, 'skill.test_flame', 'test_flame'];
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
  }, 90_000);
});
