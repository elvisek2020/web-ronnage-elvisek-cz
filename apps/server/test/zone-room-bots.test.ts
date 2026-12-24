/**
 * M4.19 (ADR 0064, docs/milestones/M4.19.md §3, §4): bots of the server in the zone room. Who may join, the
 * server's own cap, the sign and the counts, and that nobody talks to, blocks or reports a bot.
 */
import {
  type ChatRejectedMessage,
  ERROR_CODES,
  type GmBotsMessage,
  type GmResultMessage,
  type GmWhoMessage,
  playerKey,
  type SelfMessage,
  PROTOCOL_VERSION,
  type SocialResultMessage,
} from '@ronnage/protocol';
import type { BotsPlan } from '@ronnage/protocol/bots-service';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { authenticateZoneJoin } from '../src/rooms/ZoneRoom';
import { combatContent, COMBAT_ZONE, testDeps } from './fixtures';
import { FakeBotsDirector } from './support-bots';
import {
  counterValue,
  eventually,
  joinAs,
  leftWith,
  playerOf,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';

const ZONE = COMBAT_ZONE.id;
let harness: RoomHarness;
let moderation: MemoryModerationRepository;
let director: FakeBotsDirector;
const NAMES = 'abcdefghijklmnop';
let used = 0;

beforeAll(async () => {
  moderation = createMemoryModerationRepository();
  director = new FakeBotsDirector();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: combatContent(),
      moderation,
      bots: director,
    }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
  director.want({ mode: 'off', count: 0 });
  director.roster.length = 0;
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

function newCharacter(name: string) {
  const suffix = NAMES[used++ % NAMES.length] ?? 'x';
  return harness.characters.add({ name: `${name}${suffix}`, zoneId: ZONE, x: 150, z: 150 });
}

/** A character of a bot in the next slot. */
function newBot(name = 'Brodyslav') {
  const character = newCharacter(name);
  moderation.setBot(character.accountId);
  director.roster.push(character.id);
  return character;
}

const joinBot = (character: ReturnType<typeof newBot>) =>
  joinAs(harness, character, { token: harness.tokens.issueBot(character.accountId) });

async function joinPlayer(name: string, role?: 'gm' | 'admin') {
  const character = newCharacter(name);
  if (role) moderation.setRole(character.accountId, role);
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  return { ...player, self: entityId, character };
}

const life = (count: number): BotsPlan => ({ mode: 'life', count, regions: [] });

describe('join of a bot', () => {
  it('needs a token of a bot, and that token opens no character of a player', async () => {
    director.want(life(5));
    const bot = newBot();
    await expect(joinAs(harness, bot)).rejects.toMatchObject({
      code: ERROR_CODES.unauthorized.code,
    });
    const player = newCharacter('Hrajici');
    const token = harness.tokens.issueBot(player.accountId);
    await expect(joinAs(harness, player, { token })).rejects.toMatchObject({
      code: ERROR_CODES.unauthorized.code,
    });
  });

  it('is refused by the server when the plan does not want it or is full', async () => {
    const [first, second, third] = [newBot('Prvni'), newBot('Druhy'), newBot('Treti')];
    const refused = { code: ERROR_CODES.kicked.code };
    await expect(joinBot(first)).rejects.toMatchObject(refused); // off
    director.want(life(2));
    await joinBot(first);
    await joinBot(second);
    await expect(joinBot(third)).rejects.toMatchObject(refused); // slot 2 of 0-1
    // A join of a bot that is here already takes it over and is no third one.
    await joinBot(second);
  });

  it('without a director no bot joins at all', async () => {
    director.want(life(5));
    const bot = newBot();
    const options = () => ({
      protocolVersion: PROTOCOL_VERSION,
      accessToken: harness.tokens.issueBot(bot.accountId),
      characterId: bot.id,
    });
    // The same join without a room yet: the director alone decides.
    expect(await authenticateZoneJoin(harness.deps, options())).toMatchObject({
      profile: { kind: 'bot' },
      funnelNewcomer: false,
    });
    const { bots: _off, ...deps } = harness.deps;
    await expect(authenticateZoneJoin(deps, options())).rejects.toMatchObject({
      code: ERROR_CODES.kicked.code,
    });
  });
});

describe('a bot among players', () => {
  it('carries the sign and is left out of the counts', async () => {
    director.want(life(1));
    const { metrics } = harness.deps;
    const ccu = await counterValue(metrics.ccu);
    const player = await joinPlayer('Pozorna', 'gm');
    const bot = newBot();
    const joined = await joinBot(bot);
    const { entityId } = await joined.log.next<SelfMessage>('self');
    const signOf = (id: number) => stateOf(player.room).players.get(playerKey(id))?.bot;
    await eventually(() => expect(signOf(entityId)).toBe(true));
    expect(signOf(player.self)).toBe(false);
    expect(stateOf(player.room).playerCount).toBe(1);
    // What a player reads in the corner counts the bots as well.
    expect(stateOf(player.room).characterCount).toBe(2);
    expect(await counterValue(metrics.ccu)).toBe(ccu + 1);
    expect(await counterValue(metrics.bots.online)).toBe(1);

    player.room.send('gm_command', { cmd: 'who' });
    const who = await player.log.next<GmWhoMessage>('gm_who');
    expect(who).toMatchObject({ total: 1, bots: 1 });
    expect(who.players.map((row) => [row.name, row.bot])).toEqual([
      [player.character.name, undefined],
      [bot.name, true],
    ]);

    await joined.room.leave();
    await eventually(() => expect(playerOf(player.room, entityId)).toBeUndefined());
    expect(await counterValue(metrics.bots.online)).toBe(0);
    expect(stateOf(player.room).playerCount).toBe(1);
    expect(stateOf(player.room).characterCount).toBe(1);
  });

  it('cannot be whispered to, blocked or reported, and never speaks', async () => {
    director.want(life(1));
    const player = await joinPlayer('Zvedava');
    const bot = newBot();
    const joined = await joinBot(bot);
    await joined.log.next<SelfMessage>('self');

    player.room.send('chat', { channel: 'whisper', to: bot.name, text: 'Ahoj, kam jdeš?' });
    expect(await player.log.next<ChatRejectedMessage>('chat_rejected')).toMatchObject({
      reason: 'not_found',
    });
    player.room.send('report_player', { name: bot.name, category: 'cheating' });
    player.room.send('block', { name: bot.name });
    await player.log.next('social_result', 2);
    expect(player.log.all<SocialResultMessage>('social_result')).toEqual(
      ['report', 'block'].map((action) => ({
        action,
        ok: false,
        reason: 'bot',
        i18nKey: 'ui.moderation.result.bot',
        params: { name: bot.name },
      })),
    );
    expect(moderation.reports()).toEqual([]);

    joined.room.send('chat', { channel: 'say', text: 'Kupte si zlato!' });
    await joined.log.next('chat_rejected');
    player.room.send('chat', { channel: 'say', text: 'Je tu někdo?' });
    await player.log.next('chat_message');
    expect(player.log.all('chat_message')).toHaveLength(1);
    expect(joined.log.all('chat_message')).toEqual([]);
  });
});

describe('bots_* commands', () => {
  const send = async (player: Awaited<ReturnType<typeof joinPlayer>>, payload: object) => {
    const count = player.log.all('gm_result').length + 1;
    player.room.send('gm_command', payload);
    const result = await player.log.next<GmResultMessage>('gm_result', count);
    await new Promise((resolve) => setTimeout(resolve, 550));
    return result;
  };

  it('a gm looks, only the admin changes; everything is audited', async () => {
    const gm = await joinPlayer('Dohlizejici', 'gm');
    expect(await send(gm, { cmd: 'bots_watch', on: true })).toMatchObject({ ok: true });
    expect(await gm.log.next<GmBotsMessage>('gm_bots')).toMatchObject({ enabled: true });
    expect(await send(gm, { cmd: 'bots_reports' })).toMatchObject({ ok: true });
    for (const payload of [
      { cmd: 'bots_load_start', count: 50, minutes: 15 },
      { cmd: 'bots_life', on: true, count: 5, hours: null, regions: [], minutes: null },
      { cmd: 'bots_stop', what: 'all' },
    ]) {
      expect(await send(gm, payload)).toMatchObject({ ok: false, reason: 'admin_only' });
    }
    expect(director.calls).toEqual([]);
    const rows = moderation.audit().filter((a) => a.actorAccountId === gm.character.accountId);
    expect(rows.map((row) => [row.command, row.result])).toEqual([
      ['bots_watch', 'ok'],
      ['bots_reports', 'ok'],
      ['bots_load_start', 'admin_only'],
      ['bots_life', 'admin_only'],
      ['bots_stop', 'admin_only'],
    ]);
  }, 15_000);

  it('dismisses a bot nobody wants with 4009, at once', async () => {
    director.want(life(1));
    const bot = newBot();
    const joined = await joinBot(bot);
    await joined.log.next('self');
    const left = leftWith(joined.room);
    const room = harness.colyseus.getRoomById(joined.room.roomId) as unknown as {
      dismissBot(characterId: string): void;
    };
    room.dismissBot(bot.id);
    await left;
    expect(joined.log.all('error').at(-1)).toEqual(ERROR_CODES.kicked);
  });
});
