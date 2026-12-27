/**
 * R3 (docs/milestones/R3.md §7.1): any order of answering, learning, changing, leaving, a second window, a lost connection and a database that says no.
 * "Skill points spent = the price of the buttons, and one candle for every change": in the room after every step and in the database at the end.
 */
import { branchStateOf, createRng, findPlayerEntity, progressOf } from '@ronnage/sim';
import { TEST_BRANCH_PRICES, TEST_ENCOUNTER_QUEST_ID } from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import { type Link, Trace } from './support-trace';
import { CANDLE, FIRE, TEACHER, TRACE_CONTENT, withLampQuestion } from './support-trace-world';

const POINTS = 350;
const CANDLES = 4;
const OPERATIONS = 40;
const AT_LAMP = { x: FIRE.x + 1, z: FIRE.z };
/** What so many buttons cost. */
const spentFor = (rank: number): number =>
  TEST_BRANCH_PRICES.slice(0, Math.max(0, rank - 1)).reduce((sum, sp) => sum + sp, 0);

async function storm(seed: number): Promise<{ changes: number; learned: number; left: number }> {
  const t = new Trace({ deps: { content: withLampQuestion(TRACE_CONTENT) } });
  const rng = createRng(seed);
  try {
    await t.open();
    const alfa = t.character('Alfa', { ...AT_LAMP, level: 5, sp: POINTS });
    t.did(alfa, TEST_ENCOUNTER_QUEST_ID);
    await t.owns(alfa, [{ op: 'create', itemId: CANDLE, qty: CANDLES, slot: 'bag:5' }]);
    let link: Link = await t.join(alfa);
    await t.step(3);
    /** What must be so, whatever the database did. */
    const model = { answer: null as 'stay' | 'go' | null, rank: 0, candles: CANDLES };
    let changes = 0;
    let left = 0;
    const candlesOf = () =>
      t.inventory
        .snapshotOf(alfa.id)!
        .items.filter(({ itemId }) => itemId === CANDLE)
        .reduce((sum, { qty }) => sum + qty, 0);
    const expectSame = (after: string) => {
      const { world, content } = t.sim;
      const entity = findPlayerEntity(world, alfa.id)!;
      const own = branchStateOf(world, entity) ?? { answer: null, rank: 0 };
      const where = `seed ${seed} after ${after}`;
      expect({ answer: own.answer, rank: own.rank }, where).toEqual({
        answer: model.answer,
        rank: model.rank,
      });
      expect(progressOf(world, content, entity)?.sp, where).toBe(POINTS - spentFor(model.rank));
      expect(candlesOf(), where).toBe(model.candles);
      // A crash at this moment: whatever the row has, its points and its buttons belong together.
      const row = t.characters.records.get(alfa.id)!;
      expect(row.sp, `the row, ${where}`).toBe(POINTS - spentFor(row.answerRank));
    };
    for (let i = 0; i < OPERATIONS; i++) {
      const [what, fails] = [rng.int(0, 8), rng.next() < 0.3];
      if (what <= 2) {
        const answer = rng.next() < 0.5 ? 'stay' : 'go';
        const costs = model.answer !== null && model.answer !== answer;
        const isTaken = !costs || model.candles > 0;
        if (costs && isTaken && fails) t.spoil('inventory.apply', { error: 'down' });
        t.say(link, 'branch_choose', { answer });
        await t.step(4);
        if (isTaken && !(costs && fails) && model.answer !== answer) {
          if (costs) [model.candles, changes] = [model.candles - 1, changes + 1];
          [model.answer, model.rank] = [answer, Math.max(1, model.rank)];
        }
        expectSame(`${i}: choose ${answer}${costs && fails ? ', refused' : ''}`);
      } else if (what <= 4) {
        const rank = rng.int(2, 3);
        const isNext = model.answer !== null && model.rank + 1 === rank;
        // The points and the button are gone from the room all the same, and wait for the next save.
        const hears = rng.next() < 0.8;
        t.say(link, hears ? 'npc_interact' : 'npc_close', hears ? { npcId: TEACHER } : {});
        await t.step(2);
        if (isNext && hears && fails) t.spoil('characters.saveState', { error: 'down' });
        t.say(link, 'branch_learn', { rank });
        await t.step(4);
        if (isNext && hears) model.rank = rank;
        expectSame(`${i}: learn ${rank}${hears ? '' : ' from nobody'}`);
      } else if (what === 5) {
        // Gone in the middle of a save, and back before or after it is through.
        const slow = fails ? t.hold('characters.saveState', 'call', 1) : null;
        await t.leave(link);
        await t.step(2);
        await slow?.release();
        link = await t.join(alfa);
        await t.step(3);
        expectSame(`${i}: leave`);
      } else if (what === 6) {
        // A second window, whose row was read before whatever the room saves meanwhile.
        const held = t.hold('characters.findOwned', 'answer', 1);
        const joining = t.joining(alfa);
        await t.step(1);
        await t.autosave();
        await held.release();
        link = (await joining)!;
        await t.step(3);
        expectSame(`${i}: second window`);
      } else if (what === 7) {
        // Paid and gone in the same moment; back after the candle was taken, but with a row that was read before.
        const answer = model.answer === 'stay' ? 'go' : 'stay';
        const isPaid = model.answer !== null && model.candles > 0;
        // The save on the way out may fail, or the one before it did: the row must not get the old answer back.
        if (rng.next() < 0.4) t.spoil('characters.saveState', { error: 'down' });
        const taken = t.hold('inventory.apply', fails ? 'answer' : 'call', 1);
        const read = t.hold('characters.findOwned', 'answer', 1);
        t.say(link, 'branch_choose', { answer });
        await t.step(1);
        t.leaveNow(link);
        await t.step(1);
        const joining = t.joining(alfa);
        await t.step(1);
        await taken.release();
        await t.step(2);
        await read.release();
        link = (await joining)!;
        await t.step(3);
        if (isPaid) {
          [model.answer, model.candles, changes] = [answer, model.candles - 1, changes + 1];
          left++;
          expect(t.characters.records.get(alfa.id)!.answer, `seed ${seed}, ${i}: the row`).toBe(
            answer,
          );
        } else if (model.answer === null) [model.answer, model.rank] = [answer, 1];
        expectSame(`${i}: paid for ${answer} and gone`);
      } else {
        await t.drop(link);
        await t.step(2);
        link = await t.back(link);
        await t.step(3);
        expectSame(`${i}: back`);
      }
      // Both limits of these messages count in seconds.
      await t.step(8);
    }
    await t.leave(link);
    await t.step(3);
    const { sp, answer, answerRank } = t.characters.records.get(alfa.id)!;
    expect({ sp, answer, answerRank }, `seed ${seed} at the end`).toEqual({
      sp: POINTS - spentFor(model.rank),
      answer: model.answer,
      answerRank: model.rank,
    });
    return { changes, learned: model.rank, left };
  } finally {
    await t.close();
  }
}

describe('answers in a storm', () => {
  it('no point, no button and no candle is ever lost or found', async () => {
    const all = [];
    for (let seed = 1; seed <= 12; seed++) all.push(await storm(seed));
    // The storm did something: every price was paid somewhere, and somebody changed more than once.
    expect(Math.max(...all.map(({ learned }) => learned))).toBe(3);
    expect(Math.max(...all.map(({ changes }) => changes))).toBeGreaterThan(1);
    expect(Math.max(...all.map(({ left }) => left))).toBeGreaterThan(1);
  });

  it.each(['call', 'answer'] as const)(
    'a save that failed before the candle was paid does not bring the old answer back after it (%s)',
    async (when) => {
      const t = new Trace({ deps: { content: withLampQuestion(TRACE_CONTENT) } });
      try {
        await t.open();
        const alfa = t.character('Alfa', { ...AT_LAMP, level: 5, sp: POINTS });
        t.did(alfa, TEST_ENCOUNTER_QUEST_ID);
        await t.owns(alfa, [{ op: 'create', itemId: CANDLE, qty: CANDLES, slot: 'bag:5' }]);
        const link = await t.join(alfa);
        await t.step(3);
        t.say(link, 'branch_choose', { answer: 'stay' });
        await t.step(11);
        t.say(link, 'npc_interact', { npcId: TEACHER });
        await t.step(3);
        t.spoil('characters.saveState', { error: 'down' });
        t.say(link, 'branch_learn', { rank: 2 });
        await t.step(11);
        // Gone before the room hears that the candle was taken: the save on the way out knows only the answer from before.
        const taken = t.hold('inventory.apply', when, 1);
        t.say(link, 'branch_choose', { answer: 'go' });
        await t.step(1);
        t.leaveNow(link);
        await t.step(2);
        await taken.release();
        await t.step(20);
        expect(t.characters.records.get(alfa.id)).toMatchObject({
          ...{ sp: POINTS - spentFor(2), answer: 'go', answerRank: 2 },
        });
      } finally {
        await t.close();
      }
    },
  );

  it('a row read before the points were spent cannot give them back, not even when nobody is there yet (`newerRecord`)', async () => {
    const t = new Trace({ deps: { content: withLampQuestion(TRACE_CONTENT) } });
    try {
      await t.open();
      const alfa = t.character('Alfa', { ...AT_LAMP, level: 5, sp: POINTS });
      t.did(alfa, TEST_ENCOUNTER_QUEST_ID);
      const first = await t.join(alfa);
      await t.step(3);
      t.say(first, 'branch_choose', { answer: 'go' });
      await t.step(11);
      t.say(first, 'npc_interact', { npcId: TEACHER });
      await t.step(3);
      // A window that has read its row, and waits.
      const held = t.hold('characters.findOwned', 'answer', 1);
      const joining = t.joining(alfa);
      await t.step(1);
      t.say(first, 'branch_learn', { rank: 2 });
      await t.step(3);
      t.leaveNow(first);
      // It comes in while the old character is still on its way out, and a third one takes its place at once.
      await held.release();
      await joining;
      const last = await t.join(alfa);
      await t.step(4);
      const entity = findPlayerEntity(t.sim.world, alfa.id)!;
      expect(progressOf(t.sim.world, t.sim.content, entity)?.sp).toBe(POINTS - spentFor(2));
      expect(branchStateOf(t.sim.world, entity)).toEqual({ answer: 'go', rank: 2 });
      await t.leave(last);
      await t.step(3);
      expect(t.characters.records.get(alfa.id)).toMatchObject({
        ...{ sp: POINTS - spentFor(2), answer: 'go', answerRank: 2 },
      });
    } finally {
      await t.close();
    }
  });
});
