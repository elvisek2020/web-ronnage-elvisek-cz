/**
 * R3 (docs/milestones/R3.md §7.1): the question at the old lamp. "Given the invented fire as the lamp, whose quest asks for an answer after the
 * fight, when somebody of level 2 answers, answers otherwise and learns, then the order of the refusals, the candle and the points are right."
 */
import { describe, expect, it } from 'vitest';
import type { CommandResult, EntityId } from '../../core';
import {
  contextOf,
  TEST_BRANCH_LEVEL,
  TEST_BRANCH_PRICES,
  TEST_DEEPER_LEVELS,
  TEST_DEEPER_PRICES,
  TEST_ENCOUNTER_ID,
  TEST_ENCOUNTER_QUEST_ID,
  TEST_TEACHER_ID,
  testFormOf,
  withTestBranches,
  withTestDeeper,
  withTestEncounter,
  withTestQuestion,
  withTestTeacher,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { eventsOf, testInventory } from '../../testing/inventory-fixture';
import { questWorld, TEST_KEEPER_ID } from '../../testing/quest-world';
import { BRANCHES_COMMANDS, branchStateOf, skillFormOf } from '../branches';
import { ENCOUNTERS_COMMANDS, encounterStateOf } from '../encounters';
import { HazardShelter } from '../hazards';
import { INVENTORY_COMMANDS, inventoryOf } from '../inventory';
import { NPC_COMMANDS } from '../npc';
import { Player, PRESENCE_COMMANDS } from '../presence';
import { grantXp, progressOf } from '../progression';
import { questLogOf } from '../quests';
import { cooldownsOf } from '../skills';
import { applyDamage, isInCombat, markInCombat } from '../vitals';
import { ANSWERS_COMMANDS, ANSWERS_ERRORS } from './index';

const LAMP = { x: 100, z: 60 };
/** Too far from the lamp to talk across. */
const TEACHER = { x: 100, z: 72 };
const CANDLE = 'item.test_fur';
const [SECOND, THIRD] = TEST_BRANCH_PRICES;
const OK: CommandResult = { ok: true };
const reasonOf = (result: CommandResult) => (result.ok ? 'ok' : result.reason);

/** `open` = the ranks IV to VI are in the content and open so far (P6). */
function lampWorld({ hasQuestion = true, delayTicks = 0, open = 0 } = {}) {
  const world = questWorld({
    delayTicks,
    change: (content) => {
      const world = withTestTeacher(content, WORLD_TEST_ZONE_ID, TEACHER);
      const three = withTestBranches(withTestEncounter(world, WORLD_TEST_ZONE_ID, LAMP));
      const full = open > 0 ? withTestDeeper(three, open) : three;
      return hasQuestion ? withTestQuestion(full, CANDLE) : full;
    },
  });
  const { sim } = world;
  const ctx = contextOf(sim);
  /** Somebody at the lamp with `candles` and `sp`; `done` = the quest is finished. */
  const enter = (
    name: string,
    { done = true, candles = 0, sp = 0, level = TEST_BRANCH_LEVEL, at = LAMP } = {},
  ): EntityId => {
    const entity = world.join(name, {
      ...{ at, level, rows: done ? { done: [TEST_ENCOUNTER_QUEST_ID] } : {} },
      inventory: testInventory(candles > 0 ? [['bag:3', CANDLE, candles]] : []),
    });
    sim.world.remove(entity, HazardShelter);
    grantXp(ctx, entity, 0, sp, null);
    return entity;
  };
  const say = (type: string) => (entity: EntityId | null, payload: unknown) =>
    reasonOf(world.run(type, entity, payload));
  const choose = say(ANSWERS_COMMANDS.choose);
  const learn = say(ANSWERS_COMMANDS.learn);
  return {
    ...world,
    ctx,
    enter,
    ecs: sim.world,
    choose: (entity: EntityId | null, answer: unknown) => choose(entity, { answer }),
    learn: (entity: EntityId | null, rank: unknown) => learn(entity, { rank }),
    /** Stands before the teacher and talks to her. */
    visit(entity: EntityId) {
      world.place(entity, { x: TEACHER.x, z: TEACHER.z + 2 });
      expect(world.talk(entity, TEST_TEACHER_ID)).toEqual(OK);
    },
    stateOf: (entity: EntityId) => branchStateOf(sim.world, entity),
    spOf: (entity: EntityId) => progressOf(sim.world, sim.content, entity)?.sp,
    candlesOf: (entity: EntityId) =>
      Object.values(inventoryOf(sim.world, entity)?.items ?? {})
        .filter(({ itemId }) => itemId === CANDLE)
        .reduce((sum, { qty }) => sum + qty, 0),
  };
}

describe('an answer at the lamp', () => {
  it('is asked for after the fight, given for nothing, and ends the quest', () => {
    const w = lampWorld();
    const row = { questId: TEST_ENCOUNTER_QUEST_ID, period: '', stage: 0, counts: {}, points: {} };
    const hero = w.enter('hero', { done: false });
    expect(w.choose(hero, 'go')).toBe('not_tried');
    w.restore(hero, { active: [row] });
    expect(w.choose(hero, 'go')).toBe('not_tried');
    expect(w.run(ENCOUNTERS_COMMANDS.start, hero, { id: TEST_ENCOUNTER_ID })).toEqual(OK);
    expect(w.choose(hero, 'go')).toBe('busy');
    applyDamage(w.ctx, encounterStateOf(w.sim, hero)!.mob, 100_000, hero);
    expect(questLogOf(w.ecs, hero)!.active.get(TEST_ENCOUNTER_QUEST_ID)?.stage).toBe(1);
    // The blow still counts as a fight.
    expect(w.choose(hero, 'go')).toBe('in_combat');
    while (isInCombat(w.sim, hero)) w.sim.step();
    expect(w.choose(hero, 'go')).toBe('ok');
    expect(w.stateOf(hero)).toEqual({ answer: 'go', rank: 1 });
    expect(questLogOf(w.ecs, hero)!.active.get(TEST_ENCOUNTER_QUEST_ID)?.counts).toMatchObject({
      b: 1,
    });
    // The new button rests in full, so nobody answers in the middle of anything to have it ready.
    const [place] = w.sim.content.classes[w.ecs.require(hero, Player).classId]!.skills;
    expect(skillFormOf(w.ctx, hero, place!)).toBe(testFormOf(place!, 'go'));
    const cooldownMs = w.sim.content.skills[place!]!.cooldown_s * 1000;
    expect(cooldownsOf(w.ecs, hero, w.sim.clock.nowMs).entries).toEqual(
      cooldownMs > 0 ? [{ skillId: place, remainingMs: cooldownMs, totalMs: cooldownMs }] : [],
    );
  });

  it('refuses in the order of the list', () => {
    expect(Object.keys(ANSWERS_ERRORS).slice(0, 6)).toEqual([
      'invalid',
      'unavailable',
      'level',
      'dead',
      'in_combat',
      'busy',
    ]);
    const w = lampWorld();
    const low = w.enter('low', { level: 1, at: { x: 10, z: 10 }, done: false });
    expect(w.choose(null, 'go')).toBe('invalid');
    expect(w.choose(low, 'both')).toBe('invalid');
    expect(w.choose(low, 'go')).toBe('level');
    const far = w.enter('far', { at: { x: LAMP.x + 20, z: LAMP.z }, done: false });
    expect(w.choose(far, 'go')).toBe('too_far');
    markInCombat(w.ctx, far);
    expect(w.choose(far, 'go')).toBe('in_combat');
    applyDamage(w.ctx, far, 100_000, null);
    expect(w.choose(far, 'go')).toBe('dead');
    const asleep = lampWorld({ hasQuestion: false });
    expect(asleep.choose(asleep.enter('hero'), 'go')).toBe('unavailable');
    expect(asleep.learn(asleep.enter('other'), 2)).toBe('unavailable');
  });

  it('another one costs one candle, the same one nothing, and what was learned stays', () => {
    const w = lampWorld();
    const hero = w.enter('hero', { candles: 2, sp: SECOND });
    expect(w.choose(hero, 'stay')).toBe('ok');
    expect(w.candlesOf(hero)).toBe(2);
    w.visit(hero);
    expect(w.learn(hero, 2)).toBe('ok');
    w.place(hero, LAMP);
    expect(w.choose(hero, 'stay')).toBe('same_answer');
    expect(w.choose(hero, 'go')).toBe('ok');
    w.sim.step();
    expect(w.stateOf(hero)).toEqual({ answer: 'go', rank: 2 });
    expect(w.candlesOf(hero)).toBe(1);
    expect(eventsOf(w.log, 'inventory.committed').at(-1)?.mutation).toMatchObject({
      reason: 'use',
      sourceRef: 'answer:go',
    });
    expect(w.choose(hero, 'stay')).toBe('ok');
    w.sim.step();
    expect([w.stateOf(hero)?.answer, w.candlesOf(hero)]).toEqual(['stay', 0]);
    expect(w.choose(hero, 'go')).toBe('no_candle');
    expect(w.stateOf(hero)?.answer).toBe('stay');
  });

  it('counts only when the database has taken the candle; refused, everything is as before', () => {
    const w = lampWorld({ delayTicks: 3 });
    const hero = w.enter('hero', { candles: 1 });
    w.choose(hero, 'stay');
    expect(w.choose(hero, 'go')).toBe('ok');
    expect(w.stateOf(hero)?.answer).toBe('stay');
    // In between nothing else goes through the bag, neither another answer nor a button.
    expect(w.choose(hero, 'go')).toBe('busy');
    expect(w.learn(hero, 2)).toBe('busy');
    for (let i = 0; i < 4; i++) w.sim.step();
    expect(w.stateOf(hero)?.answer).toBe('go');

    const other = w.enter('other', { candles: 1 });
    w.choose(other, 'stay');
    w.db.failNext('db_error');
    expect(w.choose(other, 'go')).toBe('ok');
    for (let i = 0; i < 4; i++) w.sim.step();
    expect(w.stateOf(other)?.answer).toBe('stay');
    expect(eventsOf(w.log, 'answers.failed')).toEqual([{ entity: other }]);
    expect(w.candlesOf(other)).toBe(1);

    // Whoever leaves in between has it in the database (the room's part), here nobody gets the answer.
    const gone = w.enter('gone', { candles: 1 });
    w.choose(gone, 'stay');
    w.choose(gone, 'go');
    w.run(PRESENCE_COMMANDS.despawn, null, { characterId: 'gone', reason: 'leave' });
    for (let i = 0; i < 4; i++) w.sim.step();
    expect(
      eventsOf(w.log, 'branches.changed').filter(({ entity }) => entity === gone),
    ).toHaveLength(1);

    // Back before the database has spoken: the new body gets it.
    const quick = w.enter('quick', { candles: 1 });
    w.choose(quick, 'stay');
    w.choose(quick, 'go');
    w.run(PRESENCE_COMMANDS.despawn, null, { characterId: 'quick', reason: 'leave' });
    const back = w.enter('quick', { candles: 0 });
    for (let i = 0; i < 4; i++) w.sim.step();
    expect(w.stateOf(back)?.answer).toBe('go');
  });
});

describe('a candle whose answer was lost', () => {
  /** What the room does after `db_error`: it reads the bag again. */
  const readAgain = (w: ReturnType<typeof lampWorld>, entity: EntityId, name: string) => {
    const snapshot = w.db.snapshotOf(name)!;
    w.run(INVENTORY_COMMANDS.reload, null, { entity, snapshot });
  };

  it('counts as soon as the bag is read again without it', () => {
    const w = lampWorld();
    const hero = w.enter('hero', { candles: 1 });
    w.choose(hero, 'stay');
    w.db.loseNextAnswer();
    w.choose(hero, 'go');
    w.sim.step();
    expect(eventsOf(w.log, 'answers.failed')).toEqual([{ entity: hero }]);
    expect(w.stateOf(hero)?.answer).toBe('stay');
    readAgain(w, hero, 'hero');
    expect([w.stateOf(hero)?.answer, w.candlesOf(hero)]).toEqual(['go', 0]);
    readAgain(w, hero, 'hero');
    expect(w.stateOf(hero)?.answer).toBe('go');
  });

  it('changes nothing when it is still there', () => {
    const w = lampWorld();
    const hero = w.enter('hero', { candles: 2 });
    w.choose(hero, 'stay');
    w.db.failNext('db_error');
    w.choose(hero, 'go');
    w.sim.step();
    readAgain(w, hero, 'hero');
    expect([w.stateOf(hero)?.answer, w.candlesOf(hero)]).toEqual(['stay', 2]);

    // Something else went through the bag first: its revision says nothing of the candle.
    w.db.failNext('db_error');
    w.choose(hero, 'go');
    w.sim.step();
    w.run(INVENTORY_COMMANDS.grant, null, { entity: hero, itemId: CANDLE, qty: 1 });
    w.sim.step();
    readAgain(w, hero, 'hero');
    expect([w.stateOf(hero)?.answer, w.candlesOf(hero)]).toEqual(['stay', 3]);
  });
});

describe('a button for skill points', () => {
  it('only the next one, for its price, in one step with the points', () => {
    const w = lampWorld();
    const hero = w.enter('hero', { sp: SECOND + THIRD - 1 });
    expect(w.learn(hero, 2)).toBe('no_answer');
    w.choose(hero, 'go');
    w.visit(hero);
    expect(w.learn(hero, 1)).toBe('not_next');
    expect(w.learn(hero, 3)).toBe('not_next');
    const seen: (number | undefined)[] = [];
    w.sim.bus.on('branches.changed', ({ entity }) => seen.push(w.spOf(entity)));
    expect(w.learn(hero, 2)).toBe('ok');
    // Whoever saves on this event has the points gone.
    expect(seen).toEqual([THIRD - 1]);
    expect(w.stateOf(hero)).toEqual({ answer: 'go', rank: 2 });
    expect(w.learn(hero, 2)).toBe('not_next');
    expect(w.learn(hero, 3)).toBe('no_sp');
    expect(w.spOf(hero)).toBe(THIRD - 1);
    grantXp(w.ctx, hero, 0, 1, null);
    expect(w.learn(hero, 3)).toBe('ok');
    expect([w.stateOf(hero)?.rank, w.spOf(hero)]).toEqual([3, 0]);
    // There is no fourth.
    grantXp(w.ctx, hero, 0, 1000, null);
    expect(w.learn(hero, 3)).toBe('not_next');
  });

  it('P6: a rule asks for its level, too; behind what is open there is nothing', () => {
    const [fourth, fifth] = TEST_DEEPER_PRICES;
    const all = SECOND + THIRD + fourth + fifth;
    const learned = (open: number, level: number) => {
      const w = lampWorld({ open });
      const hero = w.enter('hero', { sp: all, level });
      w.choose(hero, 'go');
      w.visit(hero);
      expect([w.learn(hero, 2), w.learn(hero, 3)]).toEqual(['ok', 'ok']);
      return { w, hero };
    };
    // Asleep, as it is shipped: points and level are there, rank 4 is not.
    const asleep = learned(3, 9);
    expect(asleep.w.learn(asleep.hero, 4)).toBe('not_next');
    expect(asleep.w.spOf(asleep.hero)).toBe(fourth + fifth);

    const { w, hero } = learned(5, TEST_DEEPER_LEVELS[0]);
    expect(w.learn(hero, 5)).toBe('not_next');
    expect(w.learn(hero, 4)).toBe('ok');
    expect(w.stateOf(hero)).toEqual({ answer: 'go', rank: 4 });
    expect(w.learn(hero, 5)).toBe('level');
    expect(w.spOf(hero)).toBe(fifth);

    const higher = learned(5, 9);
    expect(higher.w.learn(higher.hero, 4)).toBe('ok');
    expect(higher.w.learn(higher.hero, 5)).toBe('ok');
    expect(higher.w.spOf(higher.hero)).toBe(0);
    // Open are five.
    grantXp(higher.w.ctx, higher.hero, 0, 1000, null);
    expect(higher.w.learn(higher.hero, 6)).toBe('not_next');
  });

  it('only while talking to whoever teaches it, near enough', () => {
    const w = lampWorld();
    const hero = w.enter('hero', { sp: SECOND + THIRD });
    w.choose(hero, 'go');
    // At the lamp, where the answer itself was said.
    expect(w.learn(hero, 2)).toBe('no_teacher');
    // Beside her, but nobody has said a word; somebody else, who teaches nothing; the talk is over.
    w.place(hero, { x: TEACHER.x, z: TEACHER.z + 2 });
    expect(w.learn(hero, 2)).toBe('no_teacher');
    w.place(hero, { x: 52, z: 51 });
    expect(w.talk(hero, TEST_KEEPER_ID)).toEqual(OK);
    expect(w.learn(hero, 2)).toBe('no_teacher');
    w.visit(hero);
    w.run(NPC_COMMANDS.close, hero, {});
    expect(w.learn(hero, 2)).toBe('no_teacher');
    // Pushed away in the very step in which the message comes: the leash of `npc` has not run yet.
    w.visit(hero);
    w.place(hero, { x: TEACHER.x, z: TEACHER.z + 30 });
    expect(w.learn(hero, 2)).toBe('no_teacher');
    expect([w.stateOf(hero)?.rank, w.spOf(hero)]).toEqual([1, SECOND + THIRD]);
    w.visit(hero);
    expect(w.learn(hero, 2)).toBe('ok');
  });

  it('a lent answer is nobody’s own: it neither can be learned further nor changes what is asked', () => {
    const w = lampWorld();
    const hero = w.enter('hero', { sp: 1000 });
    w.run(BRANCHES_COMMANDS.lend, null, { entity: hero, answer: 'stay', rank: 2 });
    expect(w.learn(hero, 3)).toBe('no_answer');
    expect(w.choose(hero, 'stay')).toBe('ok');
    w.visit(hero);
    expect(w.learn(hero, 2)).toBe('ok');
    expect(w.stateOf(hero)).toMatchObject({ answer: 'stay', rank: 2, lent: { rank: 2 } });
    expect(w.spOf(hero)).toBe(1000 - SECOND);
  });
});
