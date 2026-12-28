/**
 * Joined, left and joined again between two steps of the room: the second entity must get what was read for it, not
 * find it taken by the first one. Runs on the trace harness, whose steps the test makes itself.
 */
import { findPlayerEntity } from '@ronnage/sim';
import { TEST_ENCOUNTER_QUEST_ID } from '@ronnage/sim/testing';
import { afterEach, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { Trace } from './support-trace';
import { BETWEEN, FAR_STONE, FIRE, TRACE_CONTENT, withLampQuestion } from './support-trace-world';

let trace: Trace | null = null;
afterEach(async () => {
  await trace?.close();
  trace = null;
});

/** The room with somebody else in it, so that it steps on. */
async function openRoom(options: ConstructorParameters<typeof Trace>[0] = {}): Promise<Trace> {
  trace = new Trace(options);
  await trace.open();
  await trace.join(trace.character('Beta', { x: 80, z: 20 }));
  await trace.step(3);
  return trace;
}

async function twiceInOneStep(t: Trace, character: CharacterRecord) {
  t.leaveNow(await t.join(character));
  const link = await t.join(character);
  await t.step(4);
  expect(findPlayerEntity(t.sim.world, character.id)).toBeDefined();
  return link;
}

it('keeps its discoveries and no place pays its XP again', async () => {
  const t = await openRoom();
  const alfa = t.character('Alfa', { ...FAR_STONE });
  await t.discoveries.add(alfa.id, alfa.zoneId, [
    { kind: 'landmark', refId: 'hollow' },
    { kind: 'waystone', refId: 'far' },
  ]);
  const link = await twiceInOneStep(t, alfa);
  await t.step(12);
  expect(t.last(link, 'discoveries')).toMatchObject({ landmarks: ['hollow'] });
  expect(t.last<{ waystones: string[] }>(link, 'discoveries')?.waystones).toContain('far');
  expect(link.got.filter(({ type }) => type === 'discovery_found')).toEqual([]);
  await t.leave(link);
  await t.step(3);
  expect(t.characters.records.get(alfa.id)?.xp).toBe(0);
});

it('keeps its answer: choosing it again does not store the first rank over the third', async () => {
  const t = await openRoom({ deps: { content: withLampQuestion(TRACE_CONTENT) } });
  const at = { x: FIRE.x + 1, z: FIRE.z };
  const alfa = t.character('Alfa', { ...at, level: 5, sp: 0, answer: 'stay', answerRank: 3 });
  t.did(alfa, TEST_ENCOUNTER_QUEST_ID);
  const link = await twiceInOneStep(t, alfa);
  t.say(link, 'branch_choose', { answer: 'stay' });
  await t.step(4);
  await t.leave(link);
  await t.step(3);
  expect(t.characters.records.get(alfa.id)).toMatchObject({ answer: 'stay', answerRank: 3 });
});

it('keeps its action bar: one change does not store the default one over it', async () => {
  const t = await openRoom();
  const alfa = t.character('Alfa', BETWEEN);
  const first = await t.join(alfa);
  await t.step(3);
  t.say(first, 'hotbar_set', { slot: 0, entry: null });
  await t.step(3);
  await t.leave(first);
  await t.step(5);
  const link = await twiceInOneStep(t, alfa);
  t.say(link, 'hotbar_set', { slot: 4, entry: null });
  await t.step(4);
  const { rows } = await t.hotbars.load(alfa.id);
  expect(rows.filter(({ type }) => type === 'empty').map(({ slot }) => slot)).toEqual(
    expect.arrayContaining([0, 4]),
  );
});
