/**
 * M4.17 staff travel through the zone room (docs/milestones/M4.17.md §M24, ADR 0062): role from the DB on
 * every command, audit row before the effect, any stone from anywhere (also out of a fight), a safe
 * landing, never while dead; nobody else moves.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type {
  DiscoveryFoundMessage,
  GmCommandPayload,
  GmResultMessage,
  SelfMessage,
  TravelStateMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import type { AccountRole } from '../src/moderation/types';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { STRONG_MOB, TEST_BALANCE, TEST_CLASS, testContent, testDeps } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

const ZONE_ID = 'zone.test_world';
const EAST = { x: 150, z: 20 };
/** The transport limit of `gm_command` is 2/s. */
const PACE_MS = 550;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function content(): ContentBundle {
  return {
    ...testContent(),
    zones: {
      [ZONE_ID]: {
        id: ZONE_ID,
        name_key: 'zone.test_world.name',
        size: { width: 200, depth: 200 },
        spawn_point: { x: 20, z: 30 },
        spawns: [{ mob: STRONG_MOB.id, count: 1, center: { x: 165, z: 120 }, radius: 0 }],
        npcs: [],
        areas: [],
        waystones: [
          { id: 'home', name_key: 'waystone.home.name', x: 20, z: 20, known_by_default: true },
          { id: 'east', name_key: 'waystone.east.name', ...EAST, known_by_default: false },
        ],
      },
    },
    classes: { [TEST_CLASS.id]: TEST_CLASS },
    mobs: { [STRONG_MOB.id]: STRONG_MOB },
    balance: {
      ...TEST_BALANCE,
      world: {
        waystone_discover_radius_m: 8,
        waystone_use_radius_m: 5,
        waystone_channel_s: 2,
        waystone_cooldown_s: 60,
        waystone_fee_gold: 0,
        waystone_arrival_ring_m: { min: 2, max: 4 },
        discovery_check_interval_ticks: 5,
      },
    },
  };
}

let harness: RoomHarness;
let moderation: MemoryModerationRepository;

beforeAll(async () => {
  moderation = createMemoryModerationRepository();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE_ID,
      content: content(),
      moderation,
      moderationPollIntervalS: 1,
      reconnectWindowS: 0,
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
async function enter(role: AccountRole, at = { x: 60, z: 160 }): Promise<Joined> {
  counter += 1;
  const character = harness.characters.add({
    name: `Poutník${String.fromCharCode(97 + counter)}`,
    zoneId: ZONE_ID,
    ...at,
  });
  moderation.setRole(character.accountId, role);
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character };
}

async function travel(
  player: Joined,
  waystone: string,
  zoneId = ZONE_ID,
): Promise<GmResultMessage> {
  const count = player.log.all('gm_result').length;
  const payload: GmCommandPayload = { cmd: 'travel', zoneId, waystone };
  player.room.send('gm_command', payload);
  const result = await player.log.next<GmResultMessage>('gm_result', count + 1);
  await sleep(PACE_MS);
  return result;
}

const at = (player: Joined) => {
  const state = playerOf(player.room, player.self);
  return { x: state?.x ?? 0, z: state?.z ?? 0 };
};
const metresTo = (player: Joined, stone: { x: number; z: number }) => {
  const { x, z } = at(player);
  return Math.hypot(x - stone.x, z - stone.z);
};
const rowsOf = ({ character }: Joined) =>
  moderation
    .audit()
    .filter((row) => row.actorAccountId === character.accountId && row.command === 'travel')
    .map(({ result, applied, params }) => ({ result, applied, params }));

describe('gm_command travel', () => {
  it.each(['gm', 'admin'] as const)(
    'takes a %s to an undiscovered stone at once, twice in a row',
    async (role) => {
      const staff = await enter(role);
      const before = metresTo(staff, EAST);
      expect(before).toBeGreaterThan(100);
      expect(await travel(staff, 'east')).toEqual({
        cmd: 'travel',
        ok: true,
        i18nKey: 'ui.gm.result.travelled',
        params: { name: 'waystone.east.name' },
      });
      await eventually(() => expect(metresTo(staff, EAST)).toBeLessThan(5));
      expect(metresTo(staff, EAST)).toBeGreaterThan(1);
      // Standing beside it finds the stone like on foot.
      const found = await staff.log.next<DiscoveryFoundMessage>('discovery_found');
      expect(found).toMatchObject({ kind: 'waystone', id: 'east' });
      // No cooldown of its own.
      expect(await travel(staff, 'home')).toMatchObject({ ok: true });
      await eventually(() => expect(metresTo(staff, { x: 20, z: 20 })).toBeLessThan(5));
      const states = staff.log.all<TravelStateMessage>('travel_state');
      expect(states.every((state) => state.cooldownMs === 0 && state.to === null)).toBe(true);
      expect(rowsOf(staff)).toEqual([
        { result: 'ok', applied: true, params: { zoneId: ZONE_ID, waystone: 'east' } },
        { result: 'ok', applied: true, params: { zoneId: ZONE_ID, waystone: 'home' } },
      ]);
    },
  );

  it('refuses a player without an audit row and without a step', async () => {
    const player = await enter('player');
    const before = at(player);
    expect(await travel(player, 'east')).toMatchObject({ ok: false, reason: 'forbidden' });
    expect(at(player)).toEqual(before);
    expect(rowsOf(player)).toEqual([]);
  });

  it('reads the role from the DB: staff that lost it stays where it is', async () => {
    const former = await enter('gm');
    moderation.setRole(former.character.accountId, 'player');
    const before = at(former);
    expect(await travel(former, 'east')).toMatchObject({ ok: false, reason: 'forbidden' });
    expect(at(former)).toEqual(before);
  });

  it('refuses an unknown stone and a zone this room does not run, with a row', async () => {
    const staff = await enter('gm');
    expect(await travel(staff, 'atlantis')).toMatchObject({
      reason: 'travel_unknown',
      i18nKey: 'error.travel_unknown',
    });
    expect(await travel(staff, 'east', 'zone.elsewhere')).toMatchObject({
      reason: 'travel_unknown',
    });
    expect(rowsOf(staff).map(({ result, applied }) => [result, applied])).toEqual([
      ['travel_unknown', false],
      ['travel_unknown', false],
    ]);
    const { gmCommands } = harness.deps.metrics;
    expect(await counterValue(gmCommands, { cmd: 'travel', result: 'travel_unknown' })).toBe(2);
  });

  it('does nothing when the audit row cannot be written', async () => {
    const staff = await enter('gm');
    const before = at(staff);
    moderation.failMethod('appendAudit');
    expect(await travel(staff, 'east')).toMatchObject({ ok: false, reason: 'error' });
    expect(at(staff)).toEqual(before);
  });

  it('ends an ordinary trip, which then never completes', async () => {
    const staff = await enter('gm', { x: 20, z: 22 });
    expect(await travel(staff, 'east')).toMatchObject({ ok: true });
    await eventually(() => expect(metresTo(staff, EAST)).toBeLessThan(5));
    await staff.log.next('discovery_found');
    staff.room.send('waystone_travel', { to: 'home', seq: 1 });
    await eventually(() =>
      expect(staff.log.all<TravelStateMessage>('travel_state').at(-1)?.to).toBe('home'),
    );
    expect(await travel(staff, 'east')).toMatchObject({ ok: true });
    expect(staff.log.all<TravelStateMessage>('travel_state').at(-1)).toMatchObject({
      to: null,
      reason: 'cancelled',
      cooldownMs: 0,
    });
    await sleep(2200);
    expect(metresTo(staff, EAST)).toBeLessThan(5);
  });

  it('refuses the dead', async () => {
    const staff = await enter('admin', { x: 165, z: 112 });
    staff.room.send('move_to', { x: 165, z: 118, seq: 1 });
    await staff.log.next('died');
    expect(await travel(staff, 'east')).toMatchObject({
      reason: 'travel_dead',
      i18nKey: 'error.travel_dead',
    });
    expect(metresTo(staff, EAST)).toBeGreaterThan(80);
    expect(rowsOf(staff)).toEqual([
      {
        result: 'travel_dead',
        applied: false,
        params: { zoneId: ZONE_ID, waystone: 'east' },
      },
    ]);
  });
});
