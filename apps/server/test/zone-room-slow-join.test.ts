/** A join that hangs in a read of a slow database, while the character's own leave save lands. */
import { findPlayerEntity, grantXp, progressOf } from '@ronnage/sim';
import { afterEach, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { Trace } from './support-trace';
import { BETWEEN } from './support-trace-world';

let trace: Trace | null = null;
afterEach(async () => {
  await trace?.close();
  trace = null;
});

const entityOf = (t: Trace, { id }: CharacterRecord) => findPlayerEntity(t.sim.world, id)!;
const xpInRoom = (t: Trace, character: CharacterRecord) =>
  progressOf(t.sim.world, t.sim.content, entityOf(t, character))?.xp;

async function earn(t: Trace, character: CharacterRecord, xp: number): Promise<void> {
  const { world, bus, content, clock } = t.sim;
  grantXp({ world, bus, content, clock } as never, entityOf(t, character), xp, 0, null);
  await t.step(1);
}

// 25 s and 32 s: `RecentLeave` was forgotten 30 s after the leave save.
it.each([250, 320])('%i steps between the row and the spawn: no XP is lost', async (steps) => {
  const t = (trace = new Trace({}));
  await t.open();
  const alfa = t.character('Alfa', { ...BETWEEN });
  const first = await t.join(alfa);
  await t.step(3);
  await earn(t, alfa, 60);
  // The row of the character is read before the leave save, the next read hangs.
  const bag = t.hold('inventory.load', 'call', 1);
  await t.leave(first);
  const joining = t.joining(alfa);
  await t.step(steps);
  await bag.release();
  const second = (await joining)!;
  await t.step(3);
  expect(xpInRoom(t, alfa)).toBe(60);
  await earn(t, alfa, 30);
  await t.autosave();
  await t.step(3);
  await t.leave(second);
  await t.step(10);
  expect(t.characters.records.get(alfa.id)?.xp).toBe(90);
});

it('a leave during a long outage: who comes back has everything, who does not is stored later', async () => {
  const t = (trace = new Trace({}));
  await t.open();
  const [alfa, beta] = [t.character('Alfa', { ...BETWEEN }), t.character('Beta', { ...BETWEEN })];
  const links = [await t.join(alfa), await t.join(beta)];
  await t.step(3);
  await earn(t, alfa, 60);
  await earn(t, beta, 40);
  t.characters.saveMode = 'throw';
  for (const link of links) await t.leave(link);
  // Far longer than all the tries and than `RecentLeave` counts after a save.
  await t.step(600);
  const back = await t.join(alfa);
  await t.step(3);
  expect(xpInRoom(t, alfa)).toBe(60);
  await earn(t, alfa, 30);
  t.characters.saveMode = 'ok';
  await t.step(5);
  expect(t.characters.records.get(beta.id)?.xp).toBe(40);
  await t.autosave();
  await t.step(3);
  expect(t.characters.records.get(alfa.id)?.xp).toBe(90);
  await t.leave(back);
  await t.step(10);
  expect(t.characters.records.get(alfa.id)?.xp).toBe(90);
});

it('a row changed by somebody else long after the leave wins over the memory of the room', async () => {
  const t = (trace = new Trace({}));
  await t.open();
  const alfa = t.character('Alfa', { ...BETWEEN });
  const first = await t.join(alfa);
  await t.step(3);
  await earn(t, alfa, 60);
  await t.leave(first);
  await t.step(320);
  const row = t.characters.records.get(alfa.id)!;
  t.characters.records.set(alfa.id, { ...row, xp: 10 });
  await t.join(t.characters.records.get(alfa.id)!);
  await t.step(3);
  expect(xpInRoom(t, alfa)).toBe(10);
});
