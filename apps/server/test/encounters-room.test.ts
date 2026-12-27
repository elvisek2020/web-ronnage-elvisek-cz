/**
 * R2.4 (ADR 0090): private fights in the room, step by step (the harness of the traces, nothing is written down): what a bystander hears
 * when the fight ends in the same step as a blow, and what becomes of it when the connection is lost at a bad moment.
 */
import type { CombatEventsMessage, EncounterStateMessage } from '@ronnage/protocol';
import {
  TEST_DREAM_ID,
  TEST_DREAMER_ID,
  TEST_ENCOUNTER_ID,
  TEST_ENCOUNTER_QUEST_ID,
  TEST_GUARDIAN_ID,
  TEST_PORTAL_DOWN,
} from '@ronnage/sim/testing';
import { EncounterRun, HazardCrust } from '@ronnage/sim';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SKILL } from './support-skills';
import { type Link, Trace } from './support-trace';
import {
  BETWEEN,
  FIRE,
  KEEPER,
  PORTAL_HIGH,
  TRACE_CONTENT,
  withDream,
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

  it('an attack and a skill before he has risen are told to wait, with reasons the protocol already had', async () => {
    const { a } = await fight();
    await t.step(2);
    const mob = t.mob(TEST_GUARDIAN_ID);
    t.say(a, 'attack', { entityId: mob, seq: 1 });
    t.say(a, 'skill_use', { skillId: SKILL.strike, targetId: mob, seq: 2 });
    await t.step(1);
    const i18nKey = 'error.target_not_risen';
    expect(all(a, 'combat_rejected')).toEqual([
      { action: 'attack', reason: 'not_attackable', i18nKey },
    ]);
    expect(all(a, 'skill_rejected')).toEqual([
      { skillId: SKILL.strike, reason: 'invalid_target', i18nKey, seq: 2 },
    ]);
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

describe('V1: a fight that sleeps', () => {
  let t: Trace;
  beforeEach(async () => {
    t = new Trace({ deps: { content: withDream(withQuickEnd(TRACE_CONTENT)) } });
    await t.open();
  });
  afterEach(() => t.close());

  const reasons = (link: Link) =>
    link.got
      .filter(({ type }) => type === 'encounter_rejected')
      .map(({ message }) => (message as { reason: string }).reason);
  const isRunning = (): boolean => t.sim.world.query(EncounterRun).length > 0;
  const ask = async (link: Link, steps = 1) => {
    t.say(link, 'encounter_start', { id: TEST_DREAM_ID });
    await t.step(steps);
  };

  it('is `unknown` for a player, for staff that is banned or no staff any more, and when the database is silent', async () => {
    const alfa = t.character('Alfa', AT_FIRE);
    const a = await t.join(alfa);
    await t.step(12);
    await ask(a);
    // What the client asks for counts nothing: the message has no such field.
    t.say(a, 'encounter_start', { id: TEST_DREAM_ID, staff: true } as never);
    await t.step(12);
    expect(isRunning()).toBe(false);
    t.moderation.setRole(alfa.accountId, 'gm');
    t.spoil('moderation.staffStatusOf', { error: 'connection lost' });
    await ask(a, 12);
    t.moderation.setBannedUntil(alfa.accountId, new Date(Date.now() + 60_000));
    await ask(a, 12);
    t.moderation.setBannedUntil(alfa.accountId, null);
    t.moderation.setRole(alfa.accountId, 'player');
    await ask(a, 12);
    expect(new Set(reasons(a).filter((reason) => reason !== 'invalid'))).toEqual(
      new Set(['unknown']),
    );
    expect(reasons(a).filter((reason) => reason === 'unknown')).toHaveLength(4);
    expect(isRunning()).toBe(false);
    // Exactly what a fight that does not exist says.
    t.say(a, 'encounter_start', { id: 'encounter.nobody' });
    await t.step(1);
    const said = a.got.filter(({ type }) => type === 'encounter_rejected').slice(-2);
    const [asleep, nobody] = said.map(({ message }) => ({ ...(message as object), id: '' }));
    expect(asleep).toEqual(nobody);
  });

  it('staff wakes it without any quest, nothing is written or won, and it ends with maintenance', async () => {
    const alfa = t.character('Alfa', AT_FIRE);
    t.moderation.setRole(alfa.accountId, 'gm');
    const a = await t.join(alfa);
    await t.step(2);
    await ask(a);
    expect(isRunning()).toBe(true);
    expect(() => t.mob(TEST_DREAMER_ID)).not.toThrow();
    t.announce(1000);
    await t.step(80);
    expect(isRunning()).toBe(false);
    expect(t.sim.world.query(HazardCrust)).toEqual([]);
    expect(t.questStore.active.get(alfa.id)?.size ?? 0).toBe(0);
  });

  it('a connection lost while the role is read: nobody begins a fight for somebody who is gone', async () => {
    const alfa = t.character('Alfa', AT_FIRE);
    t.moderation.setRole(alfa.accountId, 'gm');
    const a = await t.join(alfa);
    await t.step(2);
    const held = t.hold('moderation.staffStatusOf', 'answer', 1);
    await ask(a);
    await t.drop(a);
    await held.release();
    await t.step(3);
    expect(isRunning()).toBe(false);
    const back = await t.back(a);
    await t.step(12);
    await ask(back);
    expect(isRunning()).toBe(true);
  });
});

describe('the places of a private fight', () => {
  it('at most two belong to one account, also when all ask in the same step (security review 2026-12-27, GAP-1)', async () => {
    const content = withSummit(TRACE_CONTENT);
    const encounters = Object.fromEntries(
      Object.entries(content.encounters ?? {}).map(([id, one]) => [id, { ...one, max_running: 8 }]),
    );
    const t = new Trace({ deps: { content: { ...content, encounters } } });
    await t.open();
    try {
      const enter = async (name: string, accountId?: string) => {
        const character = t.character(name, { ...AT_FIRE, ...(accountId ? { accountId } : {}) });
        await t.does(character, TEST_ENCOUNTER_QUEST_ID);
        return { character, link: await t.join(character) };
      };
      const first = await enter('Alfa');
      const { accountId } = first.character;
      const own = [first, await enter('Beta', accountId), await enter('Gama', accountId)];
      const other = await enter('Delta');
      await t.step(2);
      for (const { link } of [...own, other]) {
        t.say(link, 'encounter_start', { id: TEST_ENCOUNTER_ID });
      }
      await t.step(1);
      const heard = ({ link }: (typeof own)[number]) =>
        link.got
          .filter(({ type }) => type === 'encounter_state' || type === 'encounter_rejected')
          .map(({ message }) => (message as { reason?: string }).reason ?? 'fights');
      expect([...own, other].map(heard)).toEqual([
        ['fights'],
        ['fights'],
        ['account_busy'],
        ['fights'],
      ]);
      // One that only lost its connection still holds its place, one that gave up does not.
      await t.drop(own[0]!.link);
      await t.step(10);
      t.say(own[2]!.link, 'encounter_start', { id: TEST_ENCOUNTER_ID });
      await t.step(10);
      expect(heard(own[2]!)).toEqual(['account_busy', 'account_busy']);
      t.leaveNow(own[1]!.link);
      await t.step(3);
      t.say(own[2]!.link, 'encounter_start', { id: TEST_ENCOUNTER_ID });
      await t.step(1);
      expect(heard(own[2]!).at(-1)).toBe('fights');
    } finally {
      await t.close();
    }
  });
});
