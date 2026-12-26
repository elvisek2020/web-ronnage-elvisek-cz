/**
 * R2.4 (ADR 0090): private fights in the room, step by step (the harness of the traces, nothing is written down): what a bystander hears
 * when the fight ends in the same step as a blow, and what becomes of it when the connection is lost at a bad moment.
 */
import type { CombatEventsMessage, EncounterStateMessage } from '@ronnage/protocol';
import {
  TEST_ENCOUNTER_ID,
  TEST_ENCOUNTER_QUEST_ID,
  TEST_GUARDIAN_ID,
  TEST_PORTAL_DOWN,
} from '@ronnage/sim/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SKILL } from './support-skills';
import { type Link, Trace } from './support-trace';
import {
  BETWEEN,
  FIRE,
  KEEPER,
  PORTAL_HIGH,
  TRACE_CONTENT,
  withQuickEnd,
  withSummit,
} from './support-trace-world';

const AT_FIRE = { x: FIRE.x + 1, z: FIRE.z - 1 };
/** The prelude of the test encounter, in steps. */
const PRELUDE = 12;

describe('a private fight in the room', () => {
  let t: Trace;
  beforeEach(async () => {
    t = new Trace({ deps: { content: withSummit(withQuickEnd(TRACE_CONTENT)) } });
    await t.open();
  });
  afterEach(() => t.close());

  const all = <T>(link: Link, type: string): T[] =>
    link.got.filter((entry) => entry.type === type).map(({ message }) => message as T);
  const blowsOn = (link: Link, mob: number) =>
    all<CombatEventsMessage>(link, 'combat_events')
      .flatMap(({ events }) => events)
      .filter(({ src, dst }) => src === mob || dst === mob);
  const lastState = (link: Link) => all<EncounterStateMessage>(link, 'encounter_state').at(-1);

  async function fight() {
    const alfa = t.character('Alfa', AT_FIRE);
    await t.does(alfa, TEST_ENCOUNTER_QUEST_ID);
    const a = await t.join(alfa);
    const b = await t.join(t.character('Beta', { x: FIRE.x + 2, z: FIRE.z + 1 }));
    await t.step(2);
    t.say(a, 'encounter_start', { id: TEST_ENCOUNTER_ID });
    return { alfa, a, b };
  }

  it('a blow in the very step in which he leaves tells nobody about the creature', async () => {
    const { a, b } = await fight();
    await t.step(PRELUDE);
    const mob = t.mob(TEST_GUARDIAN_ID);
    // The guardian comes to him by himself.
    await t.step(10);
    t.say(a, 'skill_use', { skillId: SKILL.strike, targetId: mob, seq: 1 });
    await t.step(1);
    expect(blowsOn(a, mob).length).toBeGreaterThan(0);
    // Out of the cooldown of the strike.
    await t.step(42);
    const before = blowsOn(a, mob).length;
    expect(lastState(a)?.result).toBeUndefined();
    t.say(a, 'skill_use', { skillId: SKILL.strike, targetId: mob, seq: 2 });
    t.leaveNow(a);
    await t.step(3);
    // He left in a fight, so his character is still there and has struck.
    expect(before).toBeGreaterThan(0);
    expect(blowsOn(b, mob)).toEqual([]);
  });

  it('a connection lost right after the start: the creature waits from the first step on', async () => {
    const { a } = await fight();
    await t.drop(a);
    await t.step(PRELUDE + 6);
    const back = await t.back(a);
    await t.step(1);
    // The prelude waited with him.
    expect(lastState(back)).toMatchObject({ phase: 1, preludeMs: expect.any(Number) as number });
    expect(lastState(back)!.preludeMs).toBeGreaterThan(500);
  });

  it('a cast at him ends with the connection, and nothing strikes him until it is back', async () => {
    const { a } = await fight();
    await t.step(PRELUDE);
    const mob = t.mob(TEST_GUARDIAN_ID);
    t.say(a, 'skill_use', { skillId: SKILL.bolt, targetId: mob, seq: 1 });
    await t.step(2);
    await t.drop(a);
    await t.step(15);
    const back = await t.back(a);
    await t.step(3);
    expect([...blowsOn(a, mob), ...blowsOn(back, mob)].filter(({ dst }) => dst === mob)).toEqual(
      [],
    );
    t.say(back, 'attack', { entityId: mob, seq: 1 });
    await t.step(15);
    expect(blowsOn(back, mob).some(({ dst }) => dst === mob)).toBe(true);
  });

  it('the arch is no way out while he fights, and one after it', async () => {
    const { a } = await fight();
    await t.step(PRELUDE);
    t.say(a, 'attack', { entityId: t.mob(TEST_GUARDIAN_ID), seq: 1 });
    await t.step(15);
    t.say(a, 'move_to', { x: PORTAL_HIGH.x + 1, z: PORTAL_HIGH.z - 1, seq: 1 });
    await t.step(18);
    t.say(a, 'portal_use', { portalId: TEST_PORTAL_DOWN, seq: 2 });
    await t.step(1);
    const refused = all<{ reason: string }>(a, 'travel_rejected');
    expect(refused.map(({ reason }) => reason)).toEqual(['in_combat']);
    expect(lastState(a)?.result).toBeUndefined();
  });

  it('the win is written and paid once, though the database fails at both', async () => {
    const { alfa, a } = await fight();
    await t.step(PRELUDE);
    t.say(a, 'attack', { entityId: t.mob(TEST_GUARDIAN_ID), seq: 1 });
    t.spoil('quests.saveActive', { error: 'connection lost' });
    await t.until(a, 'quest_update', 250);
    expect(lastState(a)?.result).toBe('won');
    await t.step(30);
    t.say(a, 'move_to', { ...BETWEEN, seq: 2 });
    await t.step(90);
    t.say(a, 'npc_interact', { npcId: KEEPER, seq: 3 });
    await t.step(2);
    const handIn = { npcId: KEEPER, questId: TEST_ENCOUNTER_QUEST_ID };
    const goldBefore = t.inventory.snapshotOf(alfa.id)!.currency;
    // Paid, but the answer never comes.
    t.spoil('inventory.apply', { value: { ok: false, reason: 'db_error' } }, { done: true });
    t.say(a, 'quest_turn_in', handIn);
    await t.step(5);
    t.say(a, 'quest_turn_in', handIn);
    await t.step(5);
    t.expectNothingLeft();
    expect(t.inventory.snapshotOf(alfa.id)!.currency - goldBefore).toBe(5);
    expect([...t.questStore.done.get(alfa.id)!.values()]).toHaveLength(1);
    // Nothing waits for him any more.
    t.say(a, 'move_to', { ...AT_FIRE, seq: 4 });
    await t.step(90);
    t.say(a, 'encounter_start', { id: TEST_ENCOUNTER_ID });
    await t.step(1);
    expect(all<{ reason: string }>(a, 'encounter_rejected').at(-1)?.reason).toBe('not_needed');
  });

  it('maintenance ends it at once, and the quest stays open', async () => {
    const { alfa, a } = await fight();
    await t.step(PRELUDE);
    t.announce(1000);
    await t.step(80);
    // His client is told that the zone is closed and forgets the fight with the world.
    expect(all(a, 'server_notice').length).toBeGreaterThan(0);
    expect(() => t.mob(TEST_GUARDIAN_ID)).toThrow();
    expect([...t.questStore.active.get(alfa.id)!.keys()]).toEqual([TEST_ENCOUNTER_QUEST_ID]);
  });
});
