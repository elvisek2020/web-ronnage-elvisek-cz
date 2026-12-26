/**
 * M4.19 (ADR 0064, docs/milestones/M4.19.md §4, §11): the real director in a real room. The service is played
 * by the test: it asks for sessions and joins with them.
 */
import {
  type BotsLoadPlace,
  ERROR_CODES,
  type GmBotsMessage,
  type GmBotsReportsMessage,
  type GmResultMessage,
  playerKey,
  PROTOCOL_VERSION,
  type SelfMessage,
} from '@ronnage/protocol';
import { pino } from 'pino';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createBotsDirector } from '../src/bots';
import type { BotsDirector } from '../src/bots/types';
import { CharacterDeletionGate } from '../src/characters/presence-gate';
import { createMetrics } from '../src/metrics';
import { createMemoryBotRepository } from '../src/persistence';
import { createMemoryModerationRepository } from '../src/persistence/memory-moderation';
import { combatContent, COMBAT_ZONE, testDeps, WEAK_MOB, WEAK_MOB_AT } from './fixtures';
import { TEST_BOTS } from './support-bots';
import {
  eventually,
  joinAs,
  leftWith,
  mobsOf,
  type Player,
  playersOf,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';

const HASH = '0123456789abcdef';
const ADMIN_AT = { x: 150, z: 150 };
let harness: RoomHarness;
let director: BotsDirector;
let admin: Player & { self: number };
/** The clock of the director runs ahead: steps take minutes. */
let aheadMs = 0;
const moderation = createMemoryModerationRepository();
const characterGate = new CharacterDeletionGate();

beforeAll(async () => {
  const base = combatContent();
  const zone = {
    ...COMBAT_ZONE,
    areas: [
      {
        id: 'far_corner',
        name_key: 'area.far_corner',
        kind: 'wild' as const,
        level_range: { min: 1, max: 3 },
        rect: { x: 20, z: 240, width: 20, depth: 20 },
      },
    ],
  } as typeof COMBAT_ZONE;
  const content = { ...base, zones: { [COMBAT_ZONE.id]: zone }, bots: TEST_BOTS };
  harness = await startRoomServer(({ tokens, characters }) => {
    const metrics = createMetrics();
    const accounts: string[] = [];
    director = createBotsDirector({
      repository: createMemoryBotRepository({
        accounts: {
          create: ({ email, passwordHash }) => {
            const id = crypto.randomUUID();
            accounts.push(id);
            return Promise.resolve({
              ok: true,
              account: {
                id,
                email,
                passwordHash,
                bannedUntil: null,
                createdAt: new Date(0),
                emailVerifiedAt: null,
                credentialsEpoch: 0,
                kind: 'player',
              },
            });
          },
          setKind: (id) => moderation.setBot(id),
          setEmailVerifiedAt: () => {},
        },
        characters: {
          create: (input) =>
            Promise.resolve({
              ok: true,
              character: characters.add({ ...input, appearance: {} }),
              firstOfAccount: true,
            }),
          softDelete: (...args) => characters.softDelete(...args),
        },
      }),
      tokens: {
        issueBot: (accountId, ttlS) =>
          Promise.resolve({ token: tokens.issueBot(accountId), expiresInS: ttlS }),
      },
      content,
      rules: TEST_BOTS,
      zoneId: COMBAT_ZONE.id,
      contentHash: HASH,
      serverVersion: 'test',
      budgetMs: 100,
      metrics,
      logger: pino({ level: 'silent' }),
      now: () => Date.now() + aheadMs,
      gate: characterGate,
    });
    return testDeps({
      tokens,
      characters,
      zoneId: COMBAT_ZONE.id,
      content,
      moderation,
      metrics,
      characterGate,
      bots: director,
    });
  });
  await director.start();
  const character = harness.characters.add({
    name: 'Správkyně',
    zoneId: COMBAT_ZONE.id,
    ...ADMIN_AT,
  });
  moderation.setRole(character.accountId, 'admin');
  const joined = await joinAs(harness, character);
  admin = { ...joined, self: (await joined.log.next<SelfMessage>('self')).entityId };
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const call = () =>
  director.sync({
    instance: crypto.randomUUID(),
    version: 'test',
    protocolVersion: PROTOCOL_VERSION,
    contentHash: HASH,
    bots: [],
    errors: [],
  });

/** What the service does for one slot. */
async function joinSlot(slot: number): Promise<Player> {
  const answer = await director.session(slot);
  if (!answer.ok) throw new Error(answer.error);
  const character = harness.characters.records.get(answer.session.characterId)!;
  const bot = await joinAs(harness, character, { token: answer.session.accessToken });
  await bot.log.next('self');
  return bot;
}

async function command(payload: object): Promise<GmResultMessage> {
  const count = admin.log.all('gm_result').length + 1;
  admin.room.send('gm_command', payload);
  const result = await admin.log.next<GmResultMessage>('gm_result', count);
  // `gm_command` allows two per second.
  await new Promise((resolve) => setTimeout(resolve, 550));
  return result;
}

const botsAround = () =>
  playersOf(admin.room).filter(
    (player) => stateOf(admin.room).players.get(playerKey(player.id))?.bot === true,
  );
const placeNow = (): BotsLoadPlace | undefined => {
  const plan = director.plan();
  return plan.mode === 'load' ? plan.place : undefined;
};

it('a load test: gathered in sight of the admin, spread away from him, gone at once, with a report', async () => {
  expect(await command({ cmd: 'bots_load_start', count: 6, minutes: 5 })).toMatchObject({
    ok: false,
    reason: 'bots_service_offline',
  });
  call();
  await command({ cmd: 'bots_watch', on: true });
  expect(await command({ cmd: 'bots_load_start', count: 6, minutes: 5 })).toMatchObject({
    ok: true,
    params: { count: 6, minutes: 5 },
  });
  await expect(joinSlot(0)).rejects.toThrow('not_wanted'); // First the server alone.

  aheadMs += 30_000;
  call();
  expect(placeNow()).toBe('gathered');
  const bots = await Promise.all([0, 1, 2].map(joinSlot));
  await eventually(() => {
    const around = botsAround();
    expect(around).toHaveLength(3);
    for (const { x, z } of around) {
      expect(Math.hypot(x - ADMIN_AT.x, z - ADMIN_AT.z)).toBeLessThanOrEqual(25);
    }
  });
  await expect(joinSlot(3)).rejects.toThrow('not_wanted');
  await eventually(() =>
    expect(admin.log.all<GmBotsMessage>('gm_bots').at(-1)).toMatchObject({
      wanted: 3,
      online: 3,
      load: { anchor: 'Správkyně', step: 1 },
    }),
  );

  for (let step = 0; step < 2; step++) {
    aheadMs += 75_000;
    call();
    await new Promise((resolve) => setTimeout(resolve, 1_100));
  }
  expect(placeNow()).toBe('spread');
  // Out of the admin's area of interest, in the only region.
  await eventually(() => expect(botsAround()).toEqual([]));

  const left = bots.map((bot) => leftWith(bot.room));
  const stoppedAt = performance.now();
  admin.room.send('gm_command', { cmd: 'bots_stop', what: 'load' });
  await Promise.all(left);
  expect(performance.now() - stoppedAt).toBeLessThan(1_000);
  for (const bot of bots) expect(bot.log.all('error').at(-1)).toEqual(ERROR_CODES.kicked);
  const { reports } = await admin.log.next<GmBotsReportsMessage>('gm_bots_reports');
  expect(reports[0]).toMatchObject({ outcome: 'stopped', startedBy: 'gm:Správkyně', count: 6 });
  expect(reports[0]?.steps.map((step) => [step.place, step.joined])).toContainEqual([
    'gathered',
    3,
  ]);
}, 30_000);

it('a bot that lingers after a fight goes at once too, and so does one whose service hangs', async () => {
  call();
  expect(
    await command({
      cmd: 'bots_life',
      on: true,
      count: 3, // Two bots beside the admin.
      hours: null,
      regions: [],
      minutes: null,
    }),
  ).toMatchObject({ ok: true, params: { count: 3 } });
  const [fighter, frozen] = [await joinSlot(0), await joinSlot(1)];
  const { entityId } = fighter.log.all<SelfMessage>('self')[0]!;

  // Next to the weak mob, by hand of the admin's own character.
  const room = harness.colyseus.getRoomById(fighter.room.roomId) as unknown as {
    enqueuePlacement(entity: number, x: number, z: number): void;
    clients: Array<{ leave: unknown }>;
    state: { players: Map<string, unknown> };
  };
  room.enqueuePlacement(entityId, WEAK_MOB_AT.x + 2, WEAK_MOB_AT.z);
  await eventually(() =>
    expect(mobsOf(fighter.room).some((mob) => mob.templateId === WEAK_MOB.id)).toBe(true),
  );
  const mob = mobsOf(fighter.room).find((other) => other.templateId === WEAK_MOB.id)!;
  fighter.room.send('attack', { entityId: mob.id, seq: 1 });
  await fighter.log.next('combat_events', 1, 8_000);
  await fighter.room.leave();
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(room.state.players.has(playerKey(entityId))).toBe(true);

  // The other side never answers the closing handshake.
  for (const client of room.clients) client.leave = () => {};
  const present = () => room.state.players.size;
  expect(present()).toBe(3);
  admin.room.send('gm_command', { cmd: 'bots_stop', what: 'life' });
  await eventually(() => expect(present()).toBe(1), 1_000);
  expect(frozen.log.all('error').at(-1)).toEqual(ERROR_CODES.kicked);
}, 30_000);

it('the bots start again: out of the world, new characters, the character of the admin as it was', async () => {
  const life = { cmd: 'bots_life', on: true, hours: null, regions: [], minutes: null };
  expect(await command({ ...life, count: 3 })).toMatchObject({ ok: true });
  await eventually(() =>
    expect(admin.log.all<GmBotsMessage>('gm_bots').at(-1)).toMatchObject({ people: 1, wanted: 2 }),
  );
  const bots = [await joinSlot(0), await joinSlot(1)];
  const old = [0, 1].map((slot) =>
    [...harness.characters.records.keys()].find((id) => director.slotOf(id) === slot),
  );
  const own = [...harness.characters.records.values()].find(({ name }) => name === 'Správkyně')!;

  const left = bots.map((bot) => leftWith(bot.room));
  const answer = command({ cmd: 'bots_reset' });
  await Promise.all(left);
  expect(call().plan.mode).toBe('off');
  // Everybody who has a slot starts again, also who was not in the game.
  const known = harness.characters.deleted.size;
  expect(await answer).toMatchObject({ ok: true, params: { count: expect.any(Number) as number } });
  const count = (await answer).params?.count as number;
  expect(count).toBeGreaterThanOrEqual(2);
  expect(harness.characters.deleted.size).toBe(known + count);
  for (const id of old) expect(harness.characters.deleted.has(id!)).toBe(true);
  expect(harness.characters.deleted.has(own.id)).toBe(false);
  expect(stateOf(admin.room).players.get(playerKey(admin.self))).toBeDefined();

  const again = await joinSlot(0);
  const [entity] = again.log.all<SelfMessage>('self');
  await eventually(() =>
    expect(stateOf(again.room)?.players?.get(playerKey(entity!.entityId))).toMatchObject({
      bot: true,
      level: 1,
    }),
  );
  await expect(joinSlot(2)).rejects.toThrow('not_wanted');
}, 30_000);
