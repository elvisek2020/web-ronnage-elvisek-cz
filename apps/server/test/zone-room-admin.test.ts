/**
 * M4.10 admin menu commands through the zone room (docs/milestones/M4.10.md §7.4–§7.5, ADR 0037):
 * `who` (staff, audited, `gm_who` right before `gm_result ok {count}`), players refused without an
 * audit row, `maintenance_announce` / `maintenance_cancel` admin only (a gm gets `admin_only`,
 * audited), announce → window in the repository (`gm:<name>`) + `server_notice scheduled` to every
 * client through the real P1.2 monitor, `maintenance_open`, cancel → `cancelled` notice,
 * `no_maintenance`, a race / DB error after the audit writes a second audit row, and an audit
 * failure does nothing. `maintenance_disabled` (no repository) is in zone-room-gm.test.ts.
 */
import {
  type ChatStatusMessage,
  type GmCommandPayload,
  type GmResultMessage,
  type GmWhoMessage,
  SERVER_NOTICE_KEYS,
  type SelfMessage,
  type ServerNoticeMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { createMaintenanceMonitor } from '../src/maintenance';
import type { MaintenanceMonitor, MaintenanceRepository } from '../src/maintenance/types';
import type { AccountRole } from '../src/moderation/types';
import {
  createMemoryMaintenanceRepository,
  type MemoryMaintenanceRepository,
} from '../src/persistence/memory-maintenance';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { combatContent, COMBAT_ZONE, testDeps } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

const ZONE = COMBAT_ZONE.id;
const TOWN = COMBAT_ZONE.spawn_point;
const TOWN_AREA_KEY = 'area.test_arena.town';

let harness: RoomHarness;
let moderation: MemoryModerationRepository;
let maintenanceRepo: MemoryMaintenanceRepository;
let monitor: MaintenanceMonitor;
/** Test switches of the repository wrapper the room writes through. */
const faults = { announceThrows: false, announceRace: false, cancelRace: false };

/** The memory repository with switchable failures right at the write (after the precheck poll). */
function faultyRepository(repo: MemoryMaintenanceRepository): MaintenanceRepository {
  return {
    open: () => repo.open(),
    completeDue: (now) => repo.completeDue(now),
    list: (limit) => repo.list(limit),
    async announce(input, now) {
      if (faults.announceThrows) throw new Error('database unavailable');
      if (faults.announceRace) {
        // The CLI announced in between (after the room's precheck).
        await repo.announce(
          { shutdownAt: new Date(now.getTime() + 900_000), reason: null, announcedBy: 'cli:race' },
          now,
        );
      }
      return repo.announce(input, now);
    },
    async cancel(by, now) {
      if (faults.cancelRace) await repo.cancel('cli:race', now);
      return repo.cancel(by, now);
    },
  };
}

function adminContent() {
  const content = combatContent();
  const zone = content.zones[ZONE]!;
  return {
    ...content,
    zones: {
      ...content.zones,
      [ZONE]: {
        ...zone,
        areas: [
          {
            id: 'town',
            name_key: TOWN_AREA_KEY,
            kind: 'town' as const,
            rect: { x: TOWN.x - 10, z: TOWN.z - 10, width: 20, depth: 20 },
          },
        ],
      },
    },
  };
}

beforeAll(async () => {
  moderation = createMemoryModerationRepository();
  maintenanceRepo = createMemoryMaintenanceRepository();
  harness = await startRoomServer(({ tokens, characters }) => {
    const base = testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: adminContent(),
      moderation,
    });
    monitor = createMaintenanceMonitor({
      repository: maintenanceRepo,
      intervalMs: 0,
      now: Date.now,
      logger: base.logger,
      metrics: base.metrics,
    });
    return {
      ...base,
      maintenance: monitor,
      maintenanceRepository: faultyRepository(maintenanceRepo),
    };
  });
});
beforeEach(() => {
  faults.announceThrows = false;
  faults.announceRace = false;
  faults.cancelRace = false;
  moderation.failMethod('appendAudit', false);
});
afterEach(async () => {
  await maintenanceRepo.cancel('test:cleanup', new Date());
  await monitor.pollNow();
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The transport limit of `gm_command` is 2/s. */
const PACE_MS = 550;

let counter = 0;
function uniqueName(base: string): string {
  counter += 1;
  let n = counter;
  let suffix = '';
  while (n > 0) {
    suffix = String.fromCharCode(97 + ((n - 1) % 26)) + suffix;
    n = Math.floor((n - 1) / 26);
  }
  return `${base}${suffix}`;
}

type Joined = Player & { self: number; character: CharacterRecord };

async function joinAt(
  base: string,
  x: number,
  z: number,
  role?: AccountRole,
  level?: number,
): Promise<Joined> {
  const character = harness.characters.add({
    name: uniqueName(base),
    zoneId: ZONE,
    x,
    z,
    ...(level ? { level } : {}),
  });
  if (role) moderation.setRole(character.accountId, role);
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character };
}

async function gm(player: Joined, payload: GmCommandPayload): Promise<GmResultMessage> {
  const count = player.log.all('gm_result').length + 1;
  player.room.send('gm_command', payload);
  const result = await player.log.next<GmResultMessage>('gm_result', count);
  await sleep(PACE_MS);
  return result;
}

const auditOf = (accountId: string) =>
  moderation.audit().filter((a) => a.actorAccountId === accountId);

const notices = (player: Player) => player.log.all<ServerNoticeMessage>('server_notice');

describe('ZoneRoom admin menu: who (M4.10)', () => {
  it('refuses a player without an audit row and without gm_who', async () => {
    const before = await counterValue(harness.deps.metrics.gmCommands, {
      cmd: 'who',
      result: 'forbidden',
    });
    const player = await joinAt('Slidil', TOWN.x, TOWN.z);
    expect(await gm(player, { cmd: 'who' })).toEqual({
      cmd: 'who',
      ok: false,
      reason: 'forbidden',
      i18nKey: 'ui.gm.result.forbidden',
    });
    expect(player.log.all('gm_who')).toEqual([]);
    expect(auditOf(player.character.accountId)).toEqual([]);
    expect(
      await counterValue(harness.deps.metrics.gmCommands, { cmd: 'who', result: 'forbidden' }),
    ).toBe(before + 1);
  });

  it('lists the online characters sorted by name with level, area, role and mute', async () => {
    const okBefore = await counterValue(harness.deps.metrics.gmCommands, {
      cmd: 'who',
      result: 'ok',
    });
    const staff = await joinAt('Spravce', TOWN.x, TOWN.z, 'gm');
    const out = await joinAt('Ahoj', 60, 200, undefined, 4); // outside every area
    const inTown = await joinAt('Zlatka', TOWN.x + 2, TOWN.z);
    await staff.log.next<ChatStatusMessage>('chat_status');
    // Mute one of them first (the list shows the mute like chat_status).
    expect(
      await gm(staff, { cmd: 'mute', target: inTown.character.name, minutes: 15 }),
    ).toMatchObject({ ok: true });

    const count = staff.log.all('gm_result').length + 1;
    staff.room.send('gm_command', { cmd: 'who' });
    const result = await staff.log.next<GmResultMessage>('gm_result', count);
    expect(result).toEqual({
      cmd: 'who',
      ok: true,
      i18nKey: 'ui.gm.result.who',
      params: { count: 3 },
    });
    // gm_who arrives right before its gm_result.
    const types = staff.log.messages
      .map((m) => String(m.type))
      .filter((t) => t === 'gm_who' || t === 'gm_result');
    expect(types.slice(-2)).toEqual(['gm_who', 'gm_result']);
    const who = staff.log.all<GmWhoMessage>('gm_who').at(-1)!;
    expect(who.zoneId).toBe(ZONE);
    expect(who.total).toBe(3);
    expect(who.truncated).toBe(false);
    expect(who.players.map((p) => p.name)).toEqual([
      out.character.name,
      staff.character.name,
      inTown.character.name,
    ]);
    const byName = new Map(who.players.map((p) => [p.name, p]));
    expect(byName.get(staff.character.name)).toEqual({
      entityId: staff.self,
      name: staff.character.name,
      level: 1,
      classId: staff.character.classId,
      areaKey: TOWN_AREA_KEY,
      role: 'gm',
      mutedUntil: null,
      dead: false,
    });
    expect(byName.get(out.character.name)).toMatchObject({
      entityId: out.self,
      level: 4,
      areaKey: null,
      role: 'player',
      mutedUntil: null,
      dead: false,
    });
    const muted = byName.get(inTown.character.name)!;
    expect(muted.areaKey).toBe(TOWN_AREA_KEY);
    expect(muted.mutedUntil).toBeGreaterThan(Date.now() + 14 * 60_000);

    // Audited like every GM command (result ok, applied), before the answer.
    const rows = auditOf(staff.character.accountId).filter((a) => a.command === 'who');
    expect(rows).toEqual([
      expect.objectContaining({
        source: 'game',
        actorLabel: `gm:${staff.character.name}`,
        actorRole: 'gm',
        result: 'ok',
        applied: true,
        targetLabel: null,
        params: {},
      }),
    ]);
    expect(await counterValue(harness.deps.metrics.gmCommands, { cmd: 'who', result: 'ok' })).toBe(
      okBefore + 1,
    );
    // Nobody else got the list.
    expect(out.log.all('gm_who')).toEqual([]);
  });

  it('answers error and sends nothing when the audit row cannot be written', async () => {
    const staff = await joinAt('Neuspech', TOWN.x, TOWN.z, 'admin');
    moderation.failMethod('appendAudit');
    expect(await gm(staff, { cmd: 'who' })).toMatchObject({ ok: false, reason: 'error' });
    expect(staff.log.all('gm_who')).toEqual([]);
  });
});

describe('ZoneRoom admin menu: maintenance (M4.10)', () => {
  it('refuses a gm with admin_only (audited) and changes nothing', async () => {
    const staff = await joinAt('Pomocnik', TOWN.x, TOWN.z, 'gm');
    expect(await gm(staff, { cmd: 'maintenance_announce', inS: 600 })).toEqual({
      cmd: 'maintenance_announce',
      ok: false,
      reason: 'admin_only',
      i18nKey: 'ui.gm.result.admin_only',
    });
    expect(await gm(staff, { cmd: 'maintenance_cancel' })).toMatchObject({
      ok: false,
      reason: 'admin_only',
    });
    expect(maintenanceRepo.all().filter((w) => w.announcedBy.startsWith('gm:'))).toEqual([]);
    expect(auditOf(staff.character.accountId).map((a) => [a.command, a.result, a.applied])).toEqual(
      [
        ['maintenance_announce', 'admin_only', false],
        ['maintenance_cancel', 'admin_only', false],
      ],
    );
  });

  it('announces and cancels as an admin: window, notices to everyone, audit rows', async () => {
    const admin = await joinAt('Velitel', TOWN.x, TOWN.z, 'admin');
    const player = await joinAt('Obyvatel', TOWN.x + 3, TOWN.z);
    const label = `gm:${admin.character.name}`;

    const announced = await gm(admin, {
      cmd: 'maintenance_announce',
      inS: 570,
      reason: 'update',
    });
    expect(announced).toEqual({
      cmd: 'maintenance_announce',
      ok: true,
      i18nKey: 'ui.gm.result.maintenance_announced',
      params: { minutes: 10 },
    });
    const open = await maintenanceRepo.open();
    expect(open).toMatchObject({ reason: 'update', announcedBy: label });
    expect(open!.shutdownAt.getTime() - open!.announcedAt.getTime()).toBe(570_000);
    expect(monitor.current()?.id).toBe(open!.id);
    for (const p of [admin, player]) {
      await eventually(() =>
        expect(notices(p).at(-1)).toMatchObject({
          kind: 'scheduled',
          i18nKey: SERVER_NOTICE_KEYS.scheduledMinutes,
          params: { minutes: 10 },
          reason: 'update',
          shutdownAt: open!.shutdownAt.getTime(),
        }),
      );
    }

    // A second announce while the window is open.
    expect(await gm(admin, { cmd: 'maintenance_announce', inS: 60 })).toEqual({
      cmd: 'maintenance_announce',
      ok: false,
      reason: 'maintenance_open',
      i18nKey: 'ui.gm.result.maintenance_open',
      params: { at: open!.shutdownAt.getTime() },
    });

    expect(await gm(admin, { cmd: 'maintenance_cancel' })).toEqual({
      cmd: 'maintenance_cancel',
      ok: true,
      i18nKey: 'ui.gm.result.maintenance_cancelled',
    });
    expect(await maintenanceRepo.open()).toBeNull();
    expect(maintenanceRepo.all().find((w) => w.id === open!.id)?.cancelledBy).toBe(label);
    for (const p of [admin, player]) {
      await eventually(() => expect(notices(p).at(-1)).toMatchObject({ kind: 'cancelled' }));
    }
    expect(await gm(admin, { cmd: 'maintenance_cancel' })).toMatchObject({
      ok: false,
      reason: 'no_maintenance',
      i18nKey: 'ui.gm.result.no_maintenance',
    });
    expect(player.room.connection.isOpen).toBe(true);

    expect(
      auditOf(admin.character.accountId).map((a) => [a.command, a.result, a.applied, a.params]),
    ).toEqual([
      ['maintenance_announce', 'ok', true, { inS: 570, reason: 'update' }],
      ['maintenance_announce', 'maintenance_open', false, { inS: 60 }],
      ['maintenance_cancel', 'ok', true, {}],
      ['maintenance_cancel', 'no_maintenance', false, {}],
    ]);
  });

  it('sees a window the CLI opened a moment ago (the precheck polls first)', async () => {
    const admin = await joinAt('Bdely', TOWN.x, TOWN.z, 'admin');
    await maintenanceRepo.announce(
      { shutdownAt: new Date(Date.now() + 1_200_000), reason: 'fix', announcedBy: 'cli' },
      new Date(),
    );
    // The monitor has not polled yet; cancel must still find the window.
    expect(await gm(admin, { cmd: 'maintenance_cancel' })).toMatchObject({ ok: true });
    expect(await maintenanceRepo.open()).toBeNull();
  });

  it('writes a second audit row when the CLI wins a race or the database fails', async () => {
    const admin = await joinAt('Zavodnik', TOWN.x, TOWN.z, 'admin');
    faults.announceRace = true;
    const raced = await gm(admin, { cmd: 'maintenance_announce', inS: 600 });
    expect(raced).toMatchObject({ ok: false, reason: 'maintenance_open' });
    expect(raced.params?.at).toBe((await maintenanceRepo.open())!.shutdownAt.getTime());
    expect((await maintenanceRepo.open())!.announcedBy).toBe('cli:race');
    faults.announceRace = false;

    faults.cancelRace = true;
    expect(await gm(admin, { cmd: 'maintenance_cancel' })).toMatchObject({
      ok: false,
      reason: 'no_maintenance',
    });
    faults.cancelRace = false;

    faults.announceThrows = true;
    expect(await gm(admin, { cmd: 'maintenance_announce', inS: 600 })).toMatchObject({
      ok: false,
      reason: 'error',
      i18nKey: 'error.server_error',
    });
    expect(await maintenanceRepo.open()).toBeNull();

    expect(auditOf(admin.character.accountId).map((a) => [a.command, a.result])).toEqual([
      ['maintenance_announce', 'ok'],
      ['maintenance_announce', 'maintenance_open'],
      ['maintenance_cancel', 'ok'],
      ['maintenance_cancel', 'no_maintenance'],
      ['maintenance_announce', 'ok'],
      ['maintenance_announce', 'error'],
    ]);
  });

  it('does nothing when the audit row cannot be written', async () => {
    const admin = await joinAt('Nezapsany', TOWN.x, TOWN.z, 'admin');
    moderation.failMethod('appendAudit');
    expect(await gm(admin, { cmd: 'maintenance_announce', inS: 600 })).toMatchObject({
      ok: false,
      reason: 'error',
    });
    expect(await maintenanceRepo.open()).toBeNull();
    await sleep(200);
    expect(notices(admin).filter((n) => n.kind === 'scheduled')).toEqual([]);
  });
});
