/**
 * G1 (ADR 0098, docs/modules/guests.md): guests in the zone room over real connections: who gets in, who is silent, who stands still, what the
 * staff sees and does. The accounts are made by hand, `POST /api/guest` has its own tests.
 */
import {
  type ChatMessage,
  type ChatRejectedMessage,
  ERROR_CODES,
  type GmCommandPayload,
  type GmGuestsMessage,
  type GmResultMessage,
  type GmWhoMessage,
  type SelfMessage,
  type SocialResultMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { createGuestDoor } from '../src/guests/door';
import type { GuestDoor } from '../src/guests/types';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { OPEN_ZONE, testDeps, zoneContent } from './fixtures';
import { TEST_GUESTS } from './support-guests';
import {
  counterValue,
  eventually,
  gaugeValue,
  joinAs,
  leftWith,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';

const ZONE = OPEN_ZONE.id;
const MAX = 2;
const IDLE_MS = 1200;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let harness: RoomHarness;
let moderation: MemoryModerationRepository;
let door: GuestDoor;
/** The next write of the switch fails. */
let storeFails = false;
/** How long one may stand still in the test that runs. */
let idleMs = Infinity;

beforeAll(async () => {
  const real = createGuestDoor({
    content: TEST_GUESTS,
    max: MAX,
    perDay: 200,
    saveOpen: () => (storeFails ? Promise.reject(new Error('no database')) : Promise.resolve()),
    counts: { countToday: () => Promise.resolve(3), countKept: () => Promise.resolve(41) },
  });
  door = Object.create(real, { idleMs: { get: () => idleMs } }) as GuestDoor;
  moderation = createMemoryModerationRepository(door);
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: { ...zoneContent(OPEN_ZONE), guests: TEST_GUESTS },
      moderation,
      moderationPollIntervalS: 0.1,
    }),
  );
});
beforeEach(async () => {
  storeFails = false;
  idleMs = Infinity;
  await door.setOpen(true, 'test', new Date());
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

type Joined = Player & { self: number; character: CharacterRecord };

async function enter(character: CharacterRecord): Promise<Joined> {
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character };
}
const newCharacter = (name: string, x = 150) =>
  harness.characters.add({ name, zoneId: ZONE, x, z: 150 });
function newGuest(name: string, x?: number): CharacterRecord {
  const character = newCharacter(name, x);
  moderation.setGuest(character.accountId);
  moderation.addCharacter(character);
  return character;
}
async function staff(name: string): Promise<Joined> {
  const character = newCharacter(name, 160);
  moderation.setRole(character.accountId, 'gm');
  return enter(character);
}
/** Until the character is out of the world: only then a new join is a new one. */
async function gone(watcher: Player, characters: number): Promise<void> {
  await eventually(() => expect(stateOf(watcher.room).playerCount).toBe(characters));
}

async function gm(player: Player, payload: GmCommandPayload): Promise<GmResultMessage> {
  const count = player.log.all('gm_result').length + 1;
  player.room.send('gm_command', payload);
  const result = await player.log.next<GmResultMessage>('gm_result', count);
  await sleep(550); // transport limit of gm_command
  return result;
}
const refused = (reason: string) => counterValue(harness.deps.metrics.guestRefused, { reason });

describe('guests at the door', () => {
  it('two places: the third waits, a second tab takes over, whoever leaves makes room', async () => {
    const watcher = await enter(newCharacter('Divak'));
    const first = await enter(newGuest('HostTichýRys'));
    const second = await enter(newGuest('HostTichýKos'));
    const third = newGuest('HostTichýDub');
    const before = await refused('full');
    await expect(joinAs(harness, third)).rejects.toMatchObject({ code: 4011 });
    expect(await refused('full')).toBe(before + 1);
    // Players come and go as ever.
    const player = await enter(newCharacter('Pocestny'));
    // He is inside already: the older connection ends, nobody is turned away.
    const again = await enter(first.character);
    expect(await first.log.next('error')).toEqual(ERROR_CODES.kicked_duplicate_login);
    expect(again.self).toBe(first.self);
    await eventually(async () =>
      expect(await gaugeValue(harness.deps.metrics.guests, {})).toBe(MAX),
    );
    await second.room.leave();
    await gone(watcher, 3);
    await enter(third);
    expect(player.log.all('error')).toEqual([]);
  });

  it('any number at the same moment: only as many as there are places, and they stay so many', async () => {
    const watcher = await enter(newCharacter('Hlidka'));
    const crowd = [...'abcdefghijkl'].map((letter) => newGuest(`HostZástup${letter}`));
    const joined = await Promise.allSettled(crowd.map((guest) => joinAs(harness, guest)));
    const inside = joined.filter((join) => join.status === 'fulfilled');
    expect(inside).toHaveLength(MAX);
    for (const join of joined) {
      if (join.status === 'rejected') expect(join.reason).toMatchObject({ code: 4011 });
    }
    await gone(watcher, MAX + 1);
    // Whoever was let in and leaves at once gives his place to the next one.
    await inside[0]?.value.room.leave();
    await gone(watcher, MAX);
    await enter(newGuest('HostOpozdilec'));
  });

  it('closed: nobody new, those inside play on; a guest who registered enters', async () => {
    const boss = await staff('Dozorce');
    const inside = await enter(newGuest('HostRanníRys'));
    expect(await gm(boss, { cmd: 'guests', open: false })).toEqual({
      cmd: 'guests',
      ok: true,
      i18nKey: 'ui.gm.result.guests',
      params: { open: 'no' },
    });
    const other = newGuest('HostRanníKos');
    const before = await refused('closed');
    await expect(joinAs(harness, other)).rejects.toMatchObject({ code: 4012 });
    expect(await refused('closed')).toBe(before + 1);
    moderation.setGuest(other.accountId, 'player');
    await enter(other);
    expect(inside.log.all('error')).toEqual([]);
    expect(playerOf(inside.room, inside.self)).toBeDefined();
  });

  it('whoever stands on one spot too long makes room; a step or a new tab begins anew', async () => {
    const watcher = await enter(newCharacter('Pozorovatel'));
    const still = await enter(newGuest('HostRudýRys', 140));
    const walker = await enter(newGuest('HostRudýKos', 100));
    const before = await refused('idle');
    idleMs = IDLE_MS;
    const started = Date.now();
    let to = 100;
    const walking = setInterval(() => {
      to = to === 100 ? 104 : 100;
      walker.room.send('move_to', { x: to, z: 150 });
    }, 300);
    try {
      const left = leftWith(still.room);
      await sleep(IDLE_MS * 0.7);
      const tab = await enter(still.character);
      await left;
      expect(await tab.log.next('error', 1, 5000)).toEqual(ERROR_CODES.guest_idle);
      expect(Date.now() - started).toBeGreaterThan(IDLE_MS * 1.6);
      await gone(watcher, 2);
      expect(harness.characters.savesOf(still.character.id).some((s) => s.leftWorld)).toBe(true);
      expect(await refused('idle')).toBe(before + 1);
      // There is a place, so he may come back at once.
      await enter(still.character);
      expect(walker.log.all('error')).toEqual([]);
      expect(watcher.log.all('error')).toEqual([]);
    } finally {
      clearInterval(walking);
    }
  });
});

describe('a guest is silent', () => {
  const REFUSAL = { reason: 'guest', i18nKey: 'chat.rejected.guest' };

  it('writes nowhere, hears others, cannot be whispered to, and cannot report', async () => {
    const player = await enter(newCharacter('Mluvka'));
    const guest = await enter(newGuest('HostTichýRys', 152));
    for (const payload of [
      { channel: 'say', text: 'Ahoj' },
      { channel: 'zone', text: 'Ahoj' },
      { channel: 'whisper', to: 'Mluvka', text: 'Ahoj' },
    ]) {
      const count = guest.log.all('chat_rejected').length + 1;
      guest.room.send('chat', payload);
      expect(await guest.log.next<ChatRejectedMessage>('chat_rejected', count)).toEqual(REFUSAL);
    }
    guest.room.send('report_player', { name: 'Mluvka', category: 'spam' });
    expect(await guest.log.next<SocialResultMessage>('social_result')).toEqual({
      action: 'report',
      ok: false,
      reason: 'guest',
      i18nKey: 'ui.moderation.result.guest',
    });
    expect(player.log.all<ChatMessage>('chat_message')).toEqual([]);

    player.room.send('chat', { channel: 'whisper', to: 'HostTichýRys', text: 'Jsi tu?' });
    expect(await player.log.next<ChatRejectedMessage>('chat_rejected')).toEqual({
      reason: 'guest',
      i18nKey: 'ui.guest.whisper',
      params: { name: 'HostTichýRys' },
    });
    player.room.send('chat', { channel: 'say', text: 'Vítej' });
    expect(await guest.log.next<ChatMessage>('chat_message')).toMatchObject({ text: 'Vítej' });
    // A report about him works, and so does his own block.
    player.room.send('report_player', { name: 'HostTichýRys', category: 'other' });
    expect(await player.log.next<SocialResultMessage>('social_result')).toMatchObject({ ok: true });
    guest.room.send('block', { name: 'Mluvka' });
    expect(await guest.log.next<SocialResultMessage>('social_result', 2)).toMatchObject({
      ok: true,
    });
  });

  it('nothing changes when he registers while he plays, and a given name stays silent afterwards', async () => {
    const character = newGuest('HostRanníDub');
    const guest = await enter(character);
    moderation.setGuest(character.accountId, 'player');
    await sleep(250); // two polls
    guest.room.send('chat', { channel: 'zone', text: 'Už smím?' });
    expect(await guest.log.next<ChatRejectedMessage>('chat_rejected')).toEqual(REFUSAL);
    expect(guest.log.all('chat_status')).toHaveLength(1);
    expect([door.isGuest(character.accountId), guest.log.all('error')]).toEqual([true, []]);
    // A client that skips the question about the name.
    const again = await enter(character);
    expect(door.isGuest(character.accountId)).toBe(false);
    again.room.send('chat', { channel: 'say', text: 'A teď?' });
    expect(await again.log.next<ChatRejectedMessage>('chat_rejected')).toEqual(REFUSAL);
  });
});

describe('the staff and guests', () => {
  it('a mute that is lifted opens nothing; a kick and a ban work as for a player', async () => {
    const boss = await staff('Vladce');
    const guest = await enter(newGuest('HostRudýDub'));
    const name = 'HostRudýDub';
    // A ban is final for him, so the staff sees what he is.
    const seen = async (command: GmCommandPayload, type: 'gm_who' | 'gm_player') => {
      expect(await gm(boss, command)).toMatchObject({ ok: true });
      return boss.log.all<unknown>(type);
    };
    const [everybody] = await seen({ cmd: 'who' }, 'gm_who');
    expect(everybody).toMatchObject({ players: [{ name, guest: true }, { name: 'Vladce' }] });
    expect((everybody as GmWhoMessage).players[1]).not.toHaveProperty('guest');
    const [him] = await seen({ cmd: 'player_lookup', target: name }, 'gm_player');
    expect(him).toMatchObject({ name, guest: true });
    expect(await gm(boss, { cmd: 'mute', target: name, minutes: 5 })).toMatchObject({ ok: true });
    expect(await gm(boss, { cmd: 'unmute', target: name })).toMatchObject({ ok: true });
    guest.room.send('chat', { channel: 'say', text: 'Halo?' });
    expect(await guest.log.next('chat_rejected')).toMatchObject({ reason: 'guest' });
    expect(await gm(boss, { cmd: 'kick', target: name })).toMatchObject({ ok: true });
    expect(await guest.log.next('error')).toEqual(ERROR_CODES.kicked);
    await gone(boss, 1);
    const back = await enter(guest.character);
    const ban: GmCommandPayload = { cmd: 'ban', target: name, days: 1, reason: 'test' };
    expect(await gm(boss, ban)).toMatchObject({ ok: true });
    expect(await back.log.next('error')).toEqual(ERROR_CODES.banned);
    expect(moderation.revokedSessions(guest.character.accountId)).toBe(1);
  });

  it('`guests` reads and switches: audited first, the state goes out before the result', async () => {
    const boss = await staff('Klicnik');
    await enter(newGuest('HostTichýKos'));
    await enter(newCharacter('Kolemjdouci'));
    const mine = () =>
      moderation.audit().filter((row) => row.actorAccountId === boss.character.accountId);
    const ok = (open: 'yes' | 'no') => ({
      ...{ cmd: 'guests', ok: true, i18nKey: 'ui.gm.result.guests' },
      params: { open },
    });
    const numbers = { present: 1, max: MAX, today: 3, perDay: 200, kept: 41 };
    expect(await gm(boss, { cmd: 'guests' })).toEqual(ok('yes'));
    expect(await gm(boss, { cmd: 'guests', open: false })).toEqual(ok('no'));
    expect(boss.log.all<GmGuestsMessage>('gm_guests')).toEqual([
      { open: true, ...numbers },
      { open: false, ...numbers },
    ]);
    const types = boss.log.messages.map(({ type }) => type);
    expect(types.indexOf('gm_guests')).toBeLessThan(types.indexOf('gm_result'));
    expect(mine()).toMatchObject([
      { command: 'guests', params: {}, result: 'ok', applied: true },
      { command: 'guests', params: { open: false }, result: 'ok', applied: true },
    ]);

    // The write failed: a second row says so and the door stays as it was.
    storeFails = true;
    expect(await gm(boss, { cmd: 'guests', open: true })).toMatchObject({
      ok: false,
      reason: 'error',
    });
    expect([door.open, mine().at(-1)]).toMatchObject([false, { result: 'error', applied: false }]);
    // Without the audit row nothing happens.
    storeFails = false;
    moderation.failMethod('appendAudit');
    expect(await gm(boss, { cmd: 'guests', open: true })).toMatchObject({ reason: 'error' });
    moderation.failMethod('appendAudit', false);
    expect(door.open).toBe(false);
  });

  it('a player never learns the numbers', async () => {
    const player = await enter(newCharacter('Zvedavec'));
    expect(await gm(player, { cmd: 'guests', open: false })).toMatchObject({ reason: 'forbidden' });
    expect([door.open, player.log.all('gm_guests')]).toEqual([true, []]);
  });
});
