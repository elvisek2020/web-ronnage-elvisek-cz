/** M4.16 (docs/milestones/M4.16.md §7): `server_perf` for staff, never for a player. */
import { SERVER_PERF_INTERVAL_MS, type ServerPerfMessage } from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProcessMeter } from '../src/bots/process-meter';
import type { AccountRole } from '../src/moderation/types';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { ZonePerf } from '../src/rooms/zone-perf';
import type { SocialMember } from '../src/rooms/zone-social';
import { COMBAT_ZONE, combatContent, testDeps } from './fixtures';
import { eventually, joinAs, type RoomHarness, startRoomServer } from './support-room';

describe('ZonePerf', () => {
  it('sends mean and longest step every two seconds to staff only', () => {
    const sent: Array<[AccountRole, string, unknown]> = [];
    const member = (role: AccountRole) =>
      ({
        social: { role },
        client: { send: (type: string, message: unknown) => sent.push([role, type, message]) },
      }) as unknown as SocialMember;
    const members = [member('player'), member('gm'), member('admin')];
    // M4.19: 0.5 s of CPU in the 2 s window, 256 MB.
    let cpuUs = 0;
    const meter = new ProcessMeter(1000, {
      cpuUsage: () => ({ user: (cpuUs += 250_000), system: cpuUs }),
      memoryUsage: { rss: () => 256 * 1024 * 1024 },
    });
    const host = { members: () => members, players: () => 3, bots: () => 25 };
    const perf = new ZonePerf(100, host, 1000, meter);
    perf.stepped(2, 500, 1100);
    perf.stepped(7.123, 501, 1000 + SERVER_PERF_INTERVAL_MS - 1);
    expect(sent).toEqual([]);
    perf.stepped(3, 502, 1000 + SERVER_PERF_INTERVAL_MS);
    const message = {
      tickMs: 4.04,
      tickMaxMs: 7.12,
      budgetMs: 100,
      players: 3,
      mobs: 502,
      cpuPct: 25,
      rssMb: 256,
      bots: 25,
    };
    expect(sent).toEqual([
      ['gm', 'server_perf', message],
      ['admin', 'server_perf', message],
    ]);
    // The next window starts from zero.
    perf.stepped(1, 502, 1000 + 2 * SERVER_PERF_INTERVAL_MS);
    expect(sent.at(-1)?.[2]).toMatchObject({ tickMs: 1, tickMaxMs: 1 });
  });
});

describe('server_perf through the room', () => {
  let harness: RoomHarness;
  let moderation: MemoryModerationRepository;
  beforeAll(async () => {
    moderation = createMemoryModerationRepository();
    harness = await startRoomServer(({ tokens, characters }) =>
      testDeps({
        tokens,
        characters,
        zoneId: COMBAT_ZONE.id,
        content: combatContent(),
        moderation,
        moderationPollIntervalS: 1,
      }),
    );
  });
  afterAll(async () => {
    await harness.colyseus.shutdown();
  });

  it('reaches a gm, not a player, and stops with the role', async () => {
    const join = (name: string, role: AccountRole) => {
      const character = harness.characters.add({
        name,
        zoneId: COMBAT_ZONE.id,
        x: 150,
        z: 150,
      });
      moderation.setRole(character.accountId, role);
      return joinAs(harness, character).then((player) => ({ ...player, character }));
    };
    const gm = await join('Správcová', 'gm');
    const player = await join('Hráčka', 'player');
    await gm.log.next<ServerPerfMessage>('server_perf', 2, 8000);
    const perf = gm.log.all<ServerPerfMessage>('server_perf').at(-1);
    expect(perf).toMatchObject({ budgetMs: 100, players: 2, bots: 0 });
    expect(perf?.rssMb).toBeGreaterThan(0);
    expect(perf?.cpuPct).toBeGreaterThanOrEqual(0);
    expect(perf?.tickMaxMs).toBeGreaterThanOrEqual(perf?.tickMs ?? Infinity);
    expect(perf?.mobs).toBeGreaterThan(0);
    moderation.setRole(gm.character.accountId, 'player');
    await eventually(() =>
      expect(gm.log.all<{ role: string }>('chat_status').at(-1)?.role).toBe('player'),
    );
    const count = gm.log.all('server_perf').length;
    await new Promise((resolve) => setTimeout(resolve, SERVER_PERF_INTERVAL_MS + 300));
    expect(gm.log.all('server_perf')).toHaveLength(count);
    expect(player.log.all('server_perf')).toEqual([]);
  }, 30_000);
});
