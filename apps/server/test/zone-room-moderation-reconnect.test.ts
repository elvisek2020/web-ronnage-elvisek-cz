/**
 * M4.7 moderation vs reconnection and vs in-flight polls (docs/milestones/M4.7.md §6.4, ADR 0024
 * §5): a ban (poll) or GM kick that lands while the target's socket dropped ends the pending
 * reconnection (a reconnection skips onAuth and its ban check), and a poll snapshot read before a
 * GM mute/unmute committed never undoes it in memory.
 */
import { type ModerationStatus } from '../src/moderation/types';
import {
  type GmCommandPayload,
  type GmResultMessage,
  type SelfMessage,
  type SystemMessage,
  type ChatStatusMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import type { AccountRole } from '../src/moderation/types';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { OPEN_ZONE, testDeps, zoneContent } from './fixtures';
import {
  eventually,
  joinAs,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';

const ZONE = OPEN_ZONE.id;
const POLL_S = 0.2;
const RECONNECT_WINDOW_S = 10;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let harness: RoomHarness;
let moderation: MemoryModerationRepository;
/** While set, `statuses` reads its snapshot at once but answers only when the gate opens. */
let gate: { opened: Promise<void>; open: () => void; called: boolean } | null = null;

beforeAll(async () => {
  moderation = createMemoryModerationRepository();
  const realStatuses = moderation.statuses.bind(moderation);
  moderation.statuses = async (ids: string[], now: Date): Promise<ModerationStatus[]> => {
    const snapshot = await realStatuses(ids, now);
    const current = gate;
    if (current) {
      current.called = true;
      await current.opened;
    }
    return snapshot;
  };
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: zoneContent(OPEN_ZONE),
      moderation,
      moderationPollIntervalS: POLL_S,
      reconnectWindowS: RECONNECT_WINDOW_S,
    }),
  );
});
afterEach(async () => {
  gate?.open();
  gate = null;
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

type Joined = Player & { self: number; character: CharacterRecord };

async function joinAt(name: string, x: number, z: number, role?: AccountRole): Promise<Joined> {
  const character = harness.characters.add({ name, zoneId: ZONE, x, z });
  if (role) moderation.setRole(character.accountId, role);
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character };
}

async function gm(player: Joined, payload: GmCommandPayload): Promise<GmResultMessage> {
  const count = player.log.all('gm_result').length + 1;
  player.room.send('gm_command', payload);
  return player.log.next<GmResultMessage>('gm_result', count, 3000);
}

/** Drops the connection without consent (network loss): the room waits for a reconnection. */
async function drop(player: Joined): Promise<string> {
  const token = player.room.reconnectionToken;
  player.room.reconnection.enabled = false;
  void player.room.leave(false);
  await sleep(150);
  return token;
}

describe('ZoneRoom moderation of a dropped connection', () => {
  it('a ban picked up while the socket is down ends the reconnection window', async () => {
    const observer = await joinAt('Pozorovatel', 150, 150);
    const target = await joinAt('Vytrhly', 152, 150);
    await eventually(() => expect(stateOf(observer.room).playerCount).toBe(2));
    const token = await drop(target);
    moderation.setBannedUntil(target.character.accountId, new Date(Date.now() + 86_400_000));
    // Despawned at once (reason `kicked`), not after the 10 s reconnection window.
    await eventually(() => expect(stateOf(observer.room).playerCount).toBe(1), 2000);
    await expect(harness.colyseus.sdk.reconnect(token)).rejects.toBeDefined();
    await eventually(() =>
      expect(harness.characters.savesOf(target.character.id).some((s) => s.leftWorld)).toBe(true),
    );
  }, 15_000);

  it('a GM kick of a dropped character ends the reconnection window', async () => {
    const staff = await joinAt('Spravce', 150, 160, 'gm');
    const target = await joinAt('Ztraceny', 152, 160);
    await eventually(() => expect(stateOf(staff.room).playerCount).toBe(2));
    const token = await drop(target);
    expect(await gm(staff, { cmd: 'kick', target: target.character.name })).toMatchObject({
      ok: true,
    });
    await eventually(() => expect(stateOf(staff.room).playerCount).toBe(1), 2000);
    await expect(harness.colyseus.sdk.reconnect(token)).rejects.toBeDefined();
  }, 15_000);
});

describe('ZoneRoom moderation poll vs GM mute', () => {
  it('a poll snapshot read before a GM mute or unmute never undoes it', async () => {
    const staff = await joinAt('Dozorce', 120, 120, 'gm');
    const target = await joinAt('Ukecany', 122, 120);
    await eventually(() => expect(stateOf(staff.room).playerCount).toBe(2));
    await sleep(3 * POLL_S * 1000); // the GM role is settled in memory

    const holdNextPoll = async () => {
      let open = () => {};
      const opened = new Promise<void>((resolve) => (open = resolve));
      const current = { opened, open, called: false };
      gate = current;
      await eventually(() => expect(current.called).toBe(true), 2000);
      return current;
    };
    const keysOf = () => target.log.all<SystemMessage>('system_msg').map((m) => m.i18nKey);

    // Mute while a poll with the old (unmuted) snapshot is in flight.
    let held = await holdNextPoll();
    expect(
      await gm(staff, { cmd: 'mute', target: target.character.name, minutes: 10 }),
    ).toMatchObject({ ok: true });
    await eventually(() => expect(keysOf().at(-1)).toBe('system.muted'));
    gate = null;
    held.open();
    await sleep(4 * POLL_S * 1000);
    expect(keysOf().filter((k) => k === 'system.unmuted')).toEqual([]);
    expect(target.log.all<ChatStatusMessage>('chat_status').at(-1)?.mutedUntil).toBeGreaterThan(0);

    // Unmute while a poll with the old (muted) snapshot is in flight.
    await sleep(600); // gm_command transport limit
    held = await holdNextPoll();
    expect(await gm(staff, { cmd: 'unmute', target: target.character.name })).toMatchObject({
      ok: true,
    });
    await eventually(() => expect(keysOf().at(-1)).toBe('system.unmuted'));
    const mutedCount = keysOf().filter((k) => k === 'system.muted').length;
    gate = null;
    held.open();
    await sleep(4 * POLL_S * 1000);
    expect(keysOf().filter((k) => k === 'system.muted')).toHaveLength(mutedCount);
    expect(target.log.all<ChatStatusMessage>('chat_status').at(-1)?.mutedUntil).toBeNull();
  }, 20_000);
});
