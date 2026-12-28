/** A discovery whose insert failed once, then the server ends in good order: the place must not be found (and paid) again. */
import { afterEach, expect, it } from 'vitest';
import { Trace } from './support-trace';
import { FAR_STONE, FINDS_AT, TRACE_CONTENT, withSea } from './support-trace-world';

const open: Trace[] = [];
afterEach(async () => {
  for (const trace of open.splice(0)) await trace.close();
});

async function stop(t: Trace): Promise<void> {
  const server = await t.shutdown();
  for (let i = 0; i < 100 && !server.done; i++) await t.step(1);
  expect(server.done).toBe(true);
}

it('after a restart the place is known and paid once', async () => {
  const before = new Trace({});
  open.push(before);
  await before.open();
  const alfa = before.character('Alfa', FAR_STONE);
  before.spoil('discoveries.add', { error: 'down' });
  const link = await before.join(alfa);
  await before.step(12);
  await before.leave(link);
  await before.step(4);
  const { xp } = before.characters.records.get(alfa.id)!;
  expect(xp).toBeGreaterThan(0);
  expect(await before.discoveries.load(alfa.id, alfa.zoneId)).toEqual([]);
  await stop(before);
  expect(await before.discoveries.load(alfa.id, alfa.zoneId)).toHaveLength(2);
  await open.pop()!.close();

  // The next server on the same database.
  const after = new Trace({});
  const { characters, questStore, quests, inventory, discoveries, moderation } = before;
  Object.assign(after, { characters, questStore, quests, inventory, discoveries, moderation });
  open.push(after);
  await after.open();
  const again = await after.join(characters.records.get(alfa.id)!);
  await after.step(12);
  expect(again.got.filter(({ type }) => type === 'discovery_found')).toEqual([]);
  await after.leave(again);
  await after.step(4);
  expect(characters.records.get(alfa.id)?.xp).toBe(xp);
});

it('a find of the ebb is stored as well', async () => {
  const t = new Trace({ deps: { content: withSea(TRACE_CONTENT) } });
  open.push(t);
  await t.open();
  const alfa = t.character('Alfa', FINDS_AT);
  const link = await t.join(alfa);
  await t.step(3);
  t.discoveries.failAdds = true;
  t.say(link, 'quest_use', { objectId: 'tide_find' });
  await t.step(35);
  expect(t.lines.some((line) => line.startsWith('db discoveries.add'))).toBe(true);
  t.discoveries.failAdds = false;
  await stop(t);
  const rows = await t.discoveries.load(alfa.id, alfa.zoneId);
  expect(rows.filter(({ kind }) => kind === 'find')).toHaveLength(1);
});

it('a database that stays away does not hold the end up', async () => {
  const t = new Trace({});
  open.push(t);
  await t.open();
  const alfa = t.character('Alfa', FAR_STONE);
  t.discoveries.failAdds = true;
  await t.join(alfa);
  await t.step(12);
  await stop(t);
  const tries = t.lines.filter((line) => line.startsWith('db discoveries.add ->')).length;
  expect(tries).toBe(2);
});
