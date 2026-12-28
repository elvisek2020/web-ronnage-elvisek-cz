/**
 * P3 and P4 (docs/milestones/T2.md §7.1): the two private fights of chapter 9 stay private like the one on Černá Hláska (private.test.ts). The real creatures,
 * skills and encounters (`pnpm content:build` first) stand in the small world of the traces: a second client beside the fighter never hears or sees a thing
 * of them, the stone that only stands included, and the fighter does. HN, PV1 (ADR 0103): the two trials, too, with their ropes, silences and halberds out of the walls.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type ContentBundle,
  type Encounter,
  encounterSkillsOf,
  parseContentBundle,
} from '@ronnage/content-schema';
import type { SelfMessage } from '@ronnage/protocol';
import {
  type EntityId,
  EncounterRun,
  Faction,
  GroundMark,
  HazardShelter,
  Health,
  Position,
  Private,
  registerEncounterNeed,
} from '@ronnage/sim';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { testDeps } from './fixtures';
import { simOf } from './support-quests';
import {
  eventually,
  joinAs,
  mobsOf,
  type Player,
  type RoomHarness,
  startRoomServer,
} from './support-room';
import { TRACE_CONTENT, TRACE_ZONE_ID, withChanter } from './support-trace-world';

const BUNDLE = fileURLToPath(new URL('../../../content/dist/content.bundle.json', import.meta.url));
/** Two arenas of 17 m side by side; only one fight runs at a time, so another one may have the same ground. */
const PLACES = {
  'encounter.landlord': { x: 26, z: 72 },
  'encounter.one_word': { x: 66, z: 40 },
  'encounter.nobody': { x: 26, z: 72 },
  'encounter.listener': { x: 66, z: 40 },
};
type Id = keyof typeof PLACES;
const IDS = Object.keys(PLACES) as Id[];
/** So many entities come and go first: afterwards no id can be mistaken for damage, health or a time in ms. */
const ID_GAP = 100_000;

/** The encounter moved to its place in the test zone. */
function moved(encounter: Encounter, to: { x: number; z: number }): Encounter {
  const { center } = encounter.arena;
  const at = ({ x, z }: { x: number; z: number }) => ({
    x: x - center.x + to.x,
    z: z - center.z + to.z,
  });
  const { asleep: _asleep, drops, level: _level, levels: _levels, phases, ...rest } = encounter;
  return {
    // Awake and for somebody of level 1, with the numbers of its template.
    ...rest,
    ...(drops && {
      drops: {
        ...drops,
        places: drops.places.map((one) => ({ ...one, at: at(one.at), rope: at(one.rope) })),
      },
    }),
    phases: phases.map(({ special, ...phase }) => ({
      ...phase,
      ...(special && {
        special: {
          ...special,
          ...(special.from && {
            from: special.from.map((one) => ({ at: at(one.at), face: at(one.face) })),
          }),
        },
      }),
    })),
    zone: TRACE_ZONE_ID,
    arena: { ...encounter.arena, center: to },
    spawn: { at: at(encounter.spawn.at), face: at(encounter.spawn.face) },
    object: { ...encounter.object, at: at(encounter.object.at) },
  };
}

function shoalFights(real: ContentBundle): ContentBundle {
  const base = withChanter(TRACE_CONTENT);
  const fights = IDS.map((id) => moved(real.encounters![id]!, PLACES[id]));
  const skills = fights.flatMap(encounterSkillsOf).map((id) => [id, real.skills[id]!] as const);
  return {
    ...base,
    mobs: { ...base.mobs, ...Object.fromEntries(fights.map(({ mob }) => [mob, real.mobs[mob]!])) },
    skills: { ...base.skills, ...Object.fromEntries(skills) },
    encounters: Object.fromEntries(fights.map((fight) => [fight.id, fight])),
  };
}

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

describe.skipIf(!existsSync(BUNDLE))('the private fights of the shoals and both trials', () => {
  let harness: RoomHarness;
  let content: ContentBundle;
  /** Entities that ever were private in the zone. */
  const secret = new Set<EntityId>();

  beforeAll(async () => {
    content = shoalFights(parseContentBundle(JSON.parse(readFileSync(BUNDLE, 'utf8'))));
    harness = await startRoomServer(({ tokens, characters }) =>
      testDeps({ tokens, characters, zoneId: TRACE_ZONE_ID, content }),
    );
  });
  afterEach(() => harness.colyseus.cleanup());
  afterAll(() => harness.colyseus.shutdown());

  /** What a client was told or shown that belongs to the fight, by where it stood. */
  function secretsOf({ room, log }: Player, words: readonly string[]): Set<string> {
    const found = new Set<string>();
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
    return { player, entity: entityId };
  }

  it.each(IDS)(
    '%s says and shows nothing to whoever stands beside it, from the first word to the victory',
    async (id) => {
      secret.clear();
      const encounter = content.encounters![id]!;
      const { at } = encounter.object;
      const alfa = await enter('Alfa', { x: at.x + 2, z: at.z + 1 });
      const beta = await enter('Beta', { x: at.x + 2, z: at.z + 1.5 });
      const sim = simOf(harness, alfa.player);
      const { world } = sim;
      for (let i = 0; i < ID_GAP; i++) world.destroyEntity(world.createEntity());
      registerEncounterNeed(world, (_ctx, entity) => entity === alfa.entity);
      const cast = new Set<string>();
      const watch = setInterval(() => {
        for (const entity of world.query(Private)) secret.add(entity);
        for (const entity of [alfa.entity, beta.entity]) {
          const health = world.get(entity, Health);
          if (health) world.add(entity, Health, { ...health, hp: health.maxHp });
        }
        // Nobody casts what comes out of the walls.
        for (const mark of world.query(GroundMark))
          cast.add(world.require(mark, GroundMark).skillId);
      }, 20);
      const hurt = new Set<EntityId>();
      sim.bus.on('vitals.damaged', ({ entity }) => hurt.add(entity));
      const shown = new Set<number>();
      beta.player.room.onStateChange(() => {
        for (const one of mobsOf(beta.player.room)) shown.add(one.id);
      });

      alfa.player.room.send('encounter_start', { id });
      const { mob } = await alfa.player.log.next<{ mob: number }>('encounter_state');
      await eventually(() => expect(mobsOf(alfa.player.room).map((one) => one.id)).toContain(mob));
      const place = world.require(mob, Position);
      beta.player.room.send('attack', { entityId: mob, seq: 1 });
      expect((await beta.player.log.next<{ reason: string }>('combat_rejected')).reason).toBe(
        'not_found',
      );
      await eventually(() => expect(world.has(mob, Faction)).toBe(true), 8000);
      alfa.player.room.send('attack', { entityId: mob, seq: 1 });
      // Every blow at Alfa lies under Beta, too.
      for (const { entity } of [alfa, beta]) world.remove(entity, HazardShelter);

      /** A rope pulled in every phase, or a silence that is over. */
      const heard = (news: string) =>
        alfa.player.log.all<{ news?: string }>('encounter_state').filter((one) => one.news === news)
          .length;
      const theirRules = async (index: number) => {
        const { drops, phases } = encounter;
        if (phases[index]!.special?.hush)
          await eventually(
            () => expect(heard('quiet') + heard('wave')).toBeGreaterThan(index),
            40_000,
          );
        if (!drops) return;
        const { id: objectId, rope } = drops.places[index % drops.places.length]!;
        for (let tries = 0; heard('pulled') <= index && tries < 15; tries++) {
          for (const { entity, player } of [alfa, beta]) {
            world.add(entity, Position, { ...world.require(entity, Position), ...rope });
            player.room.send('quest_use', { objectId, seq: 100 + index });
          }
          // Every mark strikes them, and it would slip from their hands for ever.
          if (world.has(mob, EncounterRun))
            world.add(mob, EncounterRun, { ...world.require(mob, EncounterRun), slipsUntilMs: 0 });
          await new Promise((done) => setTimeout(done, 1300));
        }
        expect(heard('pulled')).toBeGreaterThan(index);
        // For the neighbour there is no such rope.
        const refused = beta.player.log.all<{ reason: string }>('quest_rejected');
        expect(new Set(refused.map(({ reason }) => reason))).toEqual(new Set(['not_needed']));
      };

      // Every blow of every phase, one phase after another by its health.
      sim.bus.on('skills.cast_started', ({ entity, skillId }) => {
        if (entity === mob) cast.add(skillId);
      });
      for (const [index, phase] of encounter.phases.entries()) {
        const { maxHp } = world.require(mob, Health);
        const from = index === 0 ? 1 : encounter.phases[index - 1]!.until_hp;
        const own = [...phase.moves.flatMap(({ skills }) => skills), phase.special?.skill ?? []];
        const hold = setInterval(() => {
          if (world.exists(mob)) world.add(mob, Health, { maxHp, hp: Math.ceil(maxHp * from) - 1 });
        }, 20);
        await eventually(
          () => expect([...cast]).toEqual(expect.arrayContaining(own.flat())),
          30_000,
        );
        await theirRules(index);
        clearInterval(hold);
      }
      if (encounter.stands) expect(world.require(mob, Position)).toEqual(place);

      // Beaten: his body is a secret as well.
      world.add(mob, Health, { ...world.require(mob, Health), hp: 1 });
      await eventually(
        () =>
          expect(alfa.player.log.all<{ result?: string }>('encounter_state').at(-1)?.result).toBe(
            'won',
          ),
        10_000,
      );
      await eventually(() => expect(world.query(Private)).toEqual([]), 10_000);
      clearInterval(watch);

      const ropes = (encounter.drops?.places ?? []).map((one) => one.id);
      const words = [encounter.mob, id, ...encounterSkillsOf(encounter), ...ropes];
      expect([...secretsOf(alfa.player, words)]).toEqual(
        expect.arrayContaining(['encounter_state', 'ground_mark', 'combat_events']),
      );
      expect([...secretsOf(beta.player, words)]).toEqual([]);
      for (const entity of secret) expect(shown.has(entity)).toBe(false);
      expect(hurt).toContain(alfa.entity);
      expect(hurt).not.toContain(beta.entity);
    },
    120_000,
  );
});
