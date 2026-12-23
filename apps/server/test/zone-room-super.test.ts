/**
 * M4.15 staff test mode through the zone room (docs/milestones/M4.15.md §6.1): role from the DB,
 * audit row before the effect, `super_state` before `gm_result`, every switch, automatic off (leave,
 * kick, demotion by a command and by the poll, takeover), reconnection, and the statistics.
 */
import type {
  CombatEventsMessage,
  GmCommandPayload,
  GmResultMessage,
  PathMessage,
  SelfMessage,
  SteerAckMessage,
  SuperStateMessage,
  VitalsMessage,
} from '@ronnage/protocol';
import { SUPER_STATE_OFF } from '@ronnage/protocol';
import { composeSpeedMps } from '@ronnage/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import type { AccountRole } from '../src/moderation/types';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { COMBAT_ZONE, combatContent, STRONG_MOB_AT, testDeps } from './fixtures';
import {
  counterValue,
  eventually,
  gaugeValue,
  joinAs,
  mobsOf,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

const ZONE = COMBAT_ZONE.id;
/** The transport limit of `gm_command` is 2/s. */
const PACE_MS = 550;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let harness: RoomHarness;
let moderation: MemoryModerationRepository;

beforeAll(async () => {
  moderation = createMemoryModerationRepository();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: combatContent(),
      moderation,
      moderationPollIntervalS: 1,
      reconnectWindowS: 10,
    }),
  );
});
afterEach(async () => {
  moderation.failMethod('appendAudit', false);
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

type Joined = Player & { self: number; character: CharacterRecord };

let counter = 0;
async function staff(
  role: AccountRole = 'gm',
  at: { x: number; z: number } = { x: 150, z: 150 },
): Promise<Joined> {
  counter += 1;
  const character = harness.characters.add({
    name: `Zkoušející${String.fromCharCode(97 + counter)}`,
    zoneId: ZONE,
    x: at.x,
    z: at.z,
  });
  moderation.setRole(character.accountId, role);
  return enter(character);
}

async function enter(character: CharacterRecord): Promise<Joined> {
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character };
}

async function gm(player: Joined, payload: GmCommandPayload): Promise<GmResultMessage> {
  const count = player.log.all('gm_result').length;
  player.room.send('gm_command', payload);
  const result = await player.log.next<GmResultMessage>('gm_result', count + 1);
  await sleep(PACE_MS);
  return result;
}

const lastState = (player: Joined) => player.log.all<SuperStateMessage>('super_state').at(-1);
const rowsOf = (character: CharacterRecord) =>
  moderation
    .audit()
    .filter((row) => row.actorAccountId === character.accountId && row.command === 'super_mode');

describe('super_mode', () => {
  it('sends the state after self to staff only, and refuses players without an audit row', async () => {
    const admin = await staff('admin');
    expect(await admin.log.next('super_state')).toEqual(SUPER_STATE_OFF);
    const player = await staff('player');
    expect(await gm(player, { cmd: 'super_mode', speed: true })).toMatchObject({
      ok: false,
      reason: 'forbidden',
    });
    expect(player.log.all('super_state')).toEqual([]);
    expect(rowsOf(player.character)).toEqual([]);
  });

  it('writes the audit first, then sends super_state and the result with the whole state', async () => {
    const admin = await staff('admin');
    const result = await gm(admin, { cmd: 'super_mode', speed: true });
    expect(result).toEqual({
      cmd: 'super_mode',
      ok: true,
      i18nKey: 'ui.gm.result.super_changed',
      params: { speed: 'on', health: 'off', oneHit: 'off' },
    });
    expect(lastState(admin)).toEqual({ speed: true, health: false, oneHit: false, speedFactor: 3 });
    const types = admin.log.messages.map((m) => m.type);
    expect(types.lastIndexOf('super_state')).toBeLessThan(types.lastIndexOf('gm_result'));
    // An absent switch keeps its value; two quick commands never lose each other's change.
    admin.room.send('gm_command', { cmd: 'super_mode', health: true });
    admin.room.send('gm_command', { cmd: 'super_mode', oneHit: true });
    await eventually(() => expect(lastState(admin)).toMatchObject({ health: true, oneHit: true }));
    expect(lastState(admin)).toMatchObject({ speed: true });
    expect(rowsOf(admin.character).map((row) => [row.params, row.result, row.applied])).toEqual([
      [{ speed: true, health: false, oneHit: false }, 'ok', true],
      [{ speed: true, health: true, oneHit: false }, 'ok', true],
      [{ speed: true, health: true, oneHit: true }, 'ok', true],
    ]);
    const { superActive } = harness.deps.metrics.comfort;
    expect(await gaugeValue(superActive, { switch: 'one_hit' })).toBe(1);
    await sleep(PACE_MS * 2);
    expect(await gm(admin, { cmd: 'super_mode' })).toMatchObject({
      ok: false,
      reason: 'super_nothing',
    });
    expect(rowsOf(admin.character)).toHaveLength(3);
  });

  it('changes nothing when the audit row cannot be written', async () => {
    const admin = await staff('admin');
    moderation.failMethod('appendAudit');
    expect(await gm(admin, { cmd: 'super_mode', speed: true })).toMatchObject({
      ok: false,
      reason: 'error',
    });
    expect(lastState(admin)).toEqual(SUPER_STATE_OFF);
    admin.room.send('move_to', { x: 180, z: 150, seq: 1 });
    expect((await admin.log.next<PathMessage>('path')).speed).toBe(5);
  });

  it('multiplies the speed of paths and steering by the exact shared formula', async () => {
    const admin = await staff('admin');
    await gm(admin, { cmd: 'super_mode', speed: true });
    admin.room.send('move_to', { x: 180, z: 150, seq: 1, run: true });
    const expected = composeSpeedMps(5, { gm: 3, locomotion: 1.4 });
    expect((await admin.log.next<PathMessage>('path')).speed).toBe(expected);
    admin.room.send('steer', { angle: 0, seq: 2, run: true });
    const ack = await admin.log.next<SteerAckMessage>('steer_ack');
    expect(ack.active).toBe(true);
    // 21 m/s in whole steps of 1/1024 m per tick.
    const second = await admin.log.next<SteerAckMessage>('steer_ack', 2);
    const perStep = (second.z - ack.z) / (second.steps - ack.steps);
    expect(perStep).toBeCloseTo(expected / 10, 2);
  });

  it('keeps the health full under a deadly attack and kills that mob with one hit', async () => {
    const admin = await staff('admin', { x: STRONG_MOB_AT.x, z: STRONG_MOB_AT.z - 8 });
    await gm(admin, { cmd: 'super_mode', health: true, oneHit: true });
    const brute = () => mobsOf(admin.room).find((m) => m.templateId === 'mob.test_brute');
    await eventually(() => expect(brute()).toBeDefined());
    admin.room.send('move_to', { x: STRONG_MOB_AT.x, z: STRONG_MOB_AT.z - 3, seq: 1 });
    const taken = () =>
      admin.log
        .all<CombatEventsMessage>('combat_events')
        .flatMap((m) => m.events)
        .filter((e) => e.dst === admin.self && e.dmg > 0);
    await eventually(() => expect(taken().length).toBeGreaterThan(1), 6000);
    expect(taken().every((e) => !e.killed && e.dmg > 100)).toBe(true);
    const vitals = admin.log.all<VitalsMessage>('vitals').at(-1);
    expect(vitals?.hp).toBe(vitals?.maxHp);
    const id = brute()?.id ?? 0;
    admin.room.send('attack', { entityId: id, seq: 2 });
    await eventually(() => {
      const hits = admin.log
        .all<CombatEventsMessage>('combat_events')
        .flatMap((m) => m.events)
        .filter((e) => e.src === admin.self);
      expect(hits).toEqual([expect.objectContaining({ dst: id, killed: true, miss: false })]);
    });
    // XP as for any kill; the metric tells how many there were.
    await admin.log.next('xp_gain');
    expect(await counterValue(harness.deps.metrics.comfort.superKills)).toBe(1);
  });
});

describe('super_mode ends by itself', () => {
  it('when the character leaves; the next entry starts without it', async () => {
    const admin = await staff('admin');
    await gm(admin, { cmd: 'super_mode', speed: true, health: true });
    await admin.room.leave(true);
    await eventually(() => expect(rowsOf(admin.character)).toHaveLength(2));
    expect(rowsOf(admin.character)[1]).toMatchObject({
      source: 'game',
      result: 'ok',
      applied: true,
      params: { speed: false, health: false, oneHit: false, by: 'left' },
    });
    const { superActive } = harness.deps.metrics.comfort;
    expect(await gaugeValue(superActive, { switch: 'speed' })).toBe(0);
    const again = await enter(
      harness.characters.records.get(admin.character.id) ?? admin.character,
    );
    expect(await again.log.next('super_state')).toEqual(SUPER_STATE_OFF);
  });

  it('when a command finds the role gone', async () => {
    const former = await staff('gm');
    await gm(former, { cmd: 'super_mode', oneHit: true });
    moderation.setRole(former.character.accountId, 'player');
    expect(await gm(former, { cmd: 'super_mode', speed: true })).toMatchObject({
      reason: 'forbidden',
    });
    await eventually(() => expect(lastState(former)).toEqual(SUPER_STATE_OFF));
    expect(rowsOf(former.character).at(-1)?.params).toMatchObject({ by: 'role_lost' });
  });

  it('when the moderation poll sees the demotion (CLI)', async () => {
    const former = await staff('admin');
    await gm(former, { cmd: 'super_mode', speed: true });
    moderation.setRole(former.character.accountId, 'player');
    await eventually(() => expect(lastState(former)).toEqual(SUPER_STATE_OFF), 4000);
    former.room.send('move_to', { x: 180, z: 150, seq: 1 });
    expect((await former.log.next<PathMessage>('path')).speed).toBe(5);
    expect(rowsOf(former.character).at(-1)?.params).toMatchObject({ by: 'role_lost' });
  });

  it('when the account is banned (CLI, seen by the poll)', async () => {
    const banned = await staff('gm');
    await gm(banned, { cmd: 'super_mode', health: true });
    moderation.setBannedUntil(banned.character.accountId, new Date(Date.now() + 60_000));
    await eventually(() => expect(rowsOf(banned.character)).toHaveLength(2), 4000);
    expect(rowsOf(banned.character)[1]?.params).toMatchObject({ health: false, by: 'role_lost' });
  });

  it('stays over a takeover of the same staff account and ends for a demoted one', async () => {
    const admin = await staff('admin');
    await gm(admin, { cmd: 'super_mode', health: true });
    const second = await enter(admin.character);
    expect(await second.log.next('super_state')).toMatchObject({ health: true, speed: false });
    moderation.setRole(admin.character.accountId, 'player');
    const third = await enter(admin.character);
    await eventually(() => expect(lastState(third)).toEqual(SUPER_STATE_OFF));
  });

  it('survives a reconnection in time', async () => {
    const admin = await staff('admin');
    await gm(admin, { cmd: 'super_mode', speed: true });
    const { reconnectionToken } = admin.room;
    await admin.room.leave(false);
    await sleep(200);
    const room = await harness.colyseus.sdk.reconnect(reconnectionToken);
    const states: SuperStateMessage[] = [];
    room.onMessage('*', (type: string | number, payload: unknown) => {
      if (type === 'super_state') states.push(payload as SuperStateMessage);
    });
    await eventually(() => expect(states[0]).toMatchObject({ speed: true, speedFactor: 3 }));
    expect(rowsOf(admin.character)).toHaveLength(1);
    await room.leave(true);
  });
});
