/** Attack on P6: learning twice, a lost line and a second window right after it, and the switch turned back. */
import { branchStateOf, findPlayerEntity, progressOf, ruleOf, skillFormOf } from '@ronnage/sim';
import { TEST_ENCOUNTER_QUEST_ID, withTestDeeper } from '@ronnage/sim/testing';
import { afterEach, expect, it } from 'vitest';
import { type Link, Trace } from './support-trace';
import { CANDLE, FIRE, TEACHER, TRACE_CONTENT, withLampQuestion } from './support-trace-world';

let t: Trace;
afterEach(() => t.close());
const got = <T>(link: Link, type: string): T[] =>
  link.got.filter((one) => one.type === type).map(({ message }) => message as T);

const enter = async (open: number, rank: number, sp = 1000) => {
  t = new Trace({ deps: { content: withTestDeeper(withLampQuestion(TRACE_CONTENT), open) } });
  await t.open();
  const alfa = t.character('Alfa', {
    ...{ x: FIRE.x + 1, z: FIRE.z, level: 9, sp, answer: 'stay' as const, answerRank: rank },
  });
  t.did(alfa, TEST_ENCOUNTER_QUEST_ID);
  await t.owns(alfa, [{ op: 'create', itemId: CANDLE, qty: 2, slot: 'bag:5' }]);
  const link = await t.join(alfa);
  await t.step(3);
  t.say(link, 'npc_interact', { npcId: TEACHER });
  await t.step(3);
  return { alfa, link };
};
const inside = (id: string) => {
  const { sim } = t;
  const entity = findPlayerEntity(sim.world, id)!;
  const { answer, rank } = branchStateOf(sim.world, entity)!;
  return { answer, rank, sp: progressOf(sim.world, sim.content, entity)!.sp };
};
const row = (id: string) => {
  const { answer, answerRank: rank, sp } = t.characters.records.get(id)!;
  return { answer, rank, sp };
};

it('two asks for rank 4 in one step, the line is lost, back, a second window: paid once', async () => {
  const { alfa, link } = await enter(6, 3);
  t.say(link, 'branch_learn', { rank: 4 });
  t.say(link, 'branch_learn', { rank: 4 });
  await t.drop(link);
  await t.step(3);
  const paid = { answer: 'stay', rank: 4, sp: 700 };
  expect(inside(alfa.id)).toEqual(paid);
  const back = await t.back(link);
  await t.step(3);
  expect(got(back, 'branch_state').at(-1)).toMatchObject({ rank: 4, again: true });
  const second = await t.join(alfa);
  await t.step(3);
  expect(got(second, 'branch_state').at(-1)).toMatchObject({ rank: 4, again: true });
  expect(inside(alfa.id)).toEqual(paid);
  await t.leave(second);
  await t.step(3);
  expect(row(alfa.id)).toEqual(paid);
});

it('a candle and a lesson in one step: neither is lost, neither is free', async () => {
  const { alfa, link } = await enter(6, 3);
  t.say(link, 'branch_choose', { answer: 'go' });
  t.say(link, 'branch_learn', { rank: 4 });
  await t.step(12);
  t.say(link, 'branch_learn', { rank: 5 });
  await t.step(3);
  expect(got(link, 'branch_rejected')).toMatchObject([{ reason: 'busy' }, { reason: 'not_next' }]);
  expect(inside(alfa.id)).toEqual({ answer: 'go', rank: 3, sp: 1000 });
  expect(row(alfa.id)).toEqual({ answer: 'go', rank: 3, sp: 1000 });
});

it('open to 4 with a stored 5: the fourth rule counts, the fifth waits and cannot be bought again', async () => {
  const { alfa, link } = await enter(4, 5);
  for (const rank of [5, 6]) {
    t.say(link, 'branch_learn', { rank });
    await t.step(11);
  }
  expect(got(link, 'branch_rejected')).toMatchObject([
    { reason: 'not_next' },
    { reason: 'not_next' },
  ]);
  const { sim } = t;
  const entity = findPlayerEntity(sim.world, alfa.id)!;
  const kinds = sim.content.classes[alfa.classId]!.skills.slice(0, 3).map(
    (place) => ruleOf(sim, entity, skillFormOf(sim, entity, place))?.kind ?? null,
  );
  expect(kinds).toEqual(['swallows_first', null, null]);
  expect(inside(alfa.id)).toEqual({ answer: 'stay', rank: 5, sp: 1000 });
});

it('one point too few', async () => {
  const { alfa, link } = await enter(6, 3, 299);
  t.say(link, 'branch_learn', { rank: 4 });
  await t.step(3);
  expect(got(link, 'branch_rejected')).toMatchObject([{ reason: 'no_sp' }]);
  expect(inside(alfa.id)).toEqual({ answer: 'stay', rank: 3, sp: 299 });
});

/** The candle is taken, but the answer of the database is lost; the next rank is learned before the bag is read again. Then he `does` something. */
async function unheard(does: 'stays' | 'leaves' | 'loses the line', open: number, rank: number) {
  const { alfa, link } = await enter(open, rank);
  t.spoil('inventory.apply', { value: { ok: false, reason: 'db_error' } }, { done: true });
  const reading = t.hold('inventory.load', 'call', 1);
  t.say(link, 'branch_choose', { answer: 'go' });
  await t.step(2);
  t.say(link, 'branch_learn', { rank: rank + 1 });
  await t.step(2);
  expect(inside(alfa.id)).toMatchObject({ answer: 'stay', rank: rank + 1 });
  if (does === 'leaves') t.leaveNow(link);
  if (does === 'loses the line') await t.drop(link);
  await t.step(2);
  await reading.release();
  await t.step(4);
  if (does === 'leaves') await t.join(alfa);
  if (does === 'loses the line') await t.back(link);
  await t.step(12);
  return { inside: inside(alfa.id), row: row(alfa.id) };
}
const PAID = { answer: 'go', rank: 4, sp: 700 };

it.each(['stays', 'loses the line'] as const)(
  'a candle nobody heard of and rank 4 right after it, he %s: both count',
  async (does) => {
    expect(await unheard(does, 6, 3)).toEqual({ inside: PAID, row: PAID });
  },
);

it('the same and he leaves: the row has both', async () => {
  expect((await unheard('leaves', 6, 3)).row).toEqual(PAID);
});

// Older than P6: with the ranks asleep the second button does it as well.
it.each([
  { open: 6, rank: 3 },
  { open: 3, rank: 1 },
])('and he comes back with the answer he paid for (rank $rank of $open)', async (now) => {
  const { inside, row } = await unheard('leaves', now.open, now.rank);
  const paid = { answer: 'go', rank: now.rank + 1 };
  expect([inside, row]).toMatchObject([paid, paid]);
});

/** He has learned rank 4, pays a candle and is gone before the database falls silent; `isTaken` = it was taken after all. */
async function silence(isTaken: boolean, isBack: boolean) {
  const { alfa, link } = await enter(6, 3);
  t.say(link, 'branch_learn', { rank: 4 });
  await t.step(11);
  const silent = { value: { ok: false, reason: 'db_error' } };
  const applying = t.hold('inventory.apply', isTaken ? 'answer' : 'call', 1, silent);
  t.say(link, 'branch_choose', { answer: 'go' });
  await t.step(1);
  t.leaveNow(link);
  await t.step(2);
  const joining = isBack ? t.joining(alfa) : null;
  await t.step(3);
  await applying.release();
  await t.step(12);
  const again = (await joining) ?? (await t.join(alfa));
  await t.step(12);
  const candles = () =>
    t.inventory.snapshotOf(alfa.id)!.items.find(({ itemId }) => itemId === CANDLE)?.qty ?? 0;
  const before = { ...inside(alfa.id), candles: candles() };
  // Whatever he believes: asking for it again never costs a second candle when the first one was taken.
  t.say(again, 'branch_choose', { answer: 'go' });
  await t.step(12);
  return { before, after: { ...inside(alfa.id), candles: candles() }, row: row(alfa.id) };
}
it.each([
  { isTaken: true, isBack: false },
  { isTaken: true, isBack: true },
  { isTaken: false, isBack: false },
  { isTaken: false, isBack: true },
])(
  'gone before the database falls silent: taken $isTaken, at the door already $isBack',
  async (now) => {
    const { before, after, row } = await silence(now.isTaken, now.isBack);
    const paid = { answer: 'go', rank: 4, sp: 700 };
    expect(before).toEqual(
      now.isTaken ? { ...paid, candles: 1 } : { ...paid, answer: 'stay', candles: 2 },
    );
    expect(after).toEqual({ ...paid, candles: 1 });
    expect(row).toEqual(paid);
  },
);
