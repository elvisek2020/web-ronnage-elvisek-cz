/**
 * M6.5 (ADR 0084): `PlayerState.worn` over a real connection. The very first state a client decodes names the clothes,
 * and a changed or hidden piece reaches everybody in sight.
 */
import {
  decodeWorn,
  ERROR_CODES,
  type InventoryMessage,
  LOOK_CLIENT_MESSAGE_RATE_LIMITS,
  playerKey,
  type SelfMessage,
} from '@ronnage/protocol';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { testContent, testDeps } from './fixtures';
import {
  eventually,
  joinAs,
  type JoinedRoom,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';
import { CAP, withCap } from './support-worn';

let harness: RoomHarness;

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, content: withCap(testContent()) }),
  );
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const wornOf = (room: JoinedRoom, id: number) => stateOf(room).players.get(playerKey(id))?.worn;

it('is there with the first state, for the owner and for others, and follows the body', async () => {
  const a = await joinAs(harness, harness.characters.add({ x: 50, z: 50 }));
  const b = await joinAs(harness, harness.characters.add({ x: 52, z: 50 }));
  const alfa = (await a.log.next<SelfMessage>('self')).entityId;
  /** Every text a client ever saw for Alfa, from the moment it knew Alfa at all. */
  const seen = new Set<string | undefined>();
  b.room.onStateChange(() => {
    if (stateOf(b.room).players.get(playerKey(alfa))) seen.add(wornOf(b.room, alfa));
  });
  await eventually(() => {
    expect(decodeWorn(wornOf(a.room, alfa) ?? '')).toEqual({ head: CAP });
    expect([...seen]).toEqual(['test_cap,,,,']);
  });

  a.room.send('set_look', { hideHead: true });
  await eventually(() => expect(wornOf(b.room, alfa)).toBe(''));
  a.room.send('set_look', { hideHead: false });
  await eventually(() => expect(wornOf(b.room, alfa)).toBe('test_cap,,,,'));

  await a.log.next<InventoryMessage>('inventory');
  a.room.send('item_unequip', { slot: 'head' });
  await eventually(() => expect(wornOf(b.room, alfa)).toBe(''));
  await a.room.leave();
  await b.room.leave();
});

it('garbage and a flood of `set_look` reach nobody: the clothes come from the bag only', async () => {
  const a = await joinAs(harness, harness.characters.add({ x: 60, z: 60 }));
  const b = await joinAs(harness, harness.characters.add({ x: 62, z: 60 }));
  const alfa = (await a.log.next<SelfMessage>('self')).entityId;
  await eventually(() => expect(wornOf(b.room, alfa)).toBe('test_cap,,,,'));
  let changes = 0;
  let last = wornOf(b.room, alfa);
  b.room.onStateChange(() => {
    const now = wornOf(b.room, alfa);
    if (now !== last) changes += 1;
    last = now;
  });

  const garbage = [
    ...[null, {}, { hideHead: 'yes' }, { hideHead: true, worn: 'guild_helm,,,,' }],
    { hideHead: true, entity: alfa },
  ];
  for (const message of garbage) a.room.send('set_look', message);
  await expect(a.log.next('error')).resolves.toEqual(ERROR_CODES.invalid_message);

  for (let i = 0; i < 100; i += 1) a.room.send('set_look', { hideHead: i % 2 === 0 });
  await eventually(() => expect(a.log.all('error')).toContainEqual(ERROR_CODES.rate_limited));
  // A message the room answers after the flood: everything before it is through.
  a.room.send('sit', { sit: true });
  await a.log.next('sit_state', 2);
  expect(changes).toBeLessThanOrEqual(LOOK_CLIENT_MESSAGE_RATE_LIMITS.set_look);
  expect(['', 'test_cap,,,,']).toContain(wornOf(b.room, alfa));
  await a.room.leave();
  await b.room.leave();
});
