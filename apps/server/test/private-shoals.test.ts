/**
 * P3 and P4 (docs/milestones/T2.md §7.1): the two private fights of chapter 9 stay private like the one on Černá Hláska (private.test.ts). The real creatures,
 * skills and encounters (`pnpm content:build` first) stand in the small world of the traces: a second client beside the fighter never hears or sees a thing
 * of them, the stone that only stands included, and the fighter does.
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
  Faction,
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
/** Two arenas of 17 m side by side. */
const PLACES = { 'encounter.landlord': { x: 26, z: 72 }, 'encounter.one_word': { x: 66, z: 40 } };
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
  return {
    ...encounter,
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

describe.skipIf(!existsSync(BUNDLE))('the private fights of the shoals', () => {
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
      const watch = setInterval(() => {
        for (const entity of world.query(Private)) secret.add(entity);
        for (const entity of [alfa.entity, beta.entity]) {
          const health = world.get(entity, Health);
          if (health) world.add(entity, Health, { ...health, hp: health.maxHp });
        }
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

      // Every blow of every phase, one phase after another by its health.
      const cast = new Set<string>();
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

      const words = [encounter.mob, id, ...encounterSkillsOf(encounter)];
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
