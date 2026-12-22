/**
 * M4.10 ZoneAdmin unit tests (docs/milestones/M4.10.md §7.4–§7.5, ADR 0037): the pure `gm_who`
 * helpers (sorting, truncation at 200, minutes), the member projection (area, role, mute, dead,
 * level) and the maintenance actions over the in-memory P1.2 repository with a fake monitor.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { ADMIN_LIMITS, type GmWhoEntry } from '@ronnage/protocol';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import type { MaintenanceRepository } from '../src/maintenance/types';
import { createMemoryMaintenanceRepository } from '../src/persistence/memory-maintenance';
import {
  type AdminMember,
  leadMinutesOf,
  whoMessageOf,
  ZoneAdmin,
  type ZoneAdminHost,
} from '../src/rooms/zone-admin';
import type { SocialState } from '../src/rooms/zone-social';
import { FakeMaintenanceMonitor } from './support-room';

const ZONE = 'zone.test_admin';
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

function entry(name: string, entityId: number): GmWhoEntry {
  return {
    entityId,
    name,
    level: 1,
    classId: 'class.test',
    areaKey: null,
    role: 'player',
    mutedUntil: null,
    dead: false,
  };
}

function social(overrides: Partial<SocialState> = {}): SocialState {
  return {
    role: 'player',
    mute: null,
    blocks: new Set(),
    blockList: [],
    createdAtMs: 0,
    ...overrides,
  };
}

const content: Pick<ContentBundle, 'zones'> = {
  zones: {
    [ZONE]: {
      id: ZONE,
      name_key: 'zone.test_admin.name',
      size: { width: 100, depth: 100 },
      spawn_point: { x: 10, z: 10 },
      spawns: [],
      npcs: [],
      areas: [
        {
          id: 'gate',
          name_key: 'area.test_admin.gate',
          kind: 'landmark',
          rect: { x: 0, z: 0, width: 5, depth: 5 },
        },
        {
          id: 'town',
          name_key: 'area.test_admin.town',
          kind: 'town',
          rect: { x: 0, z: 0, width: 20, depth: 20 },
        },
      ],
    } as unknown as ContentBundle['zones'][string],
  },
};

interface TestMember extends AdminMember {
  at: { x: number; z: number } | undefined;
  level: number;
  dead: boolean;
}

function hostOf(members: TestMember[]): ZoneAdminHost {
  const byEntity = (entity: number) => members.find((m) => m.entity === entity);
  return {
    members: () => members,
    levelOf: (entity) => byEntity(entity)?.level ?? 1,
    isDead: (entity) => byEntity(entity)?.dead ?? false,
    positionOf: (entity) => byEntity(entity)?.at,
  };
}

function adminWith(
  options: {
    members?: TestMember[];
    repository?: MaintenanceRepository | null;
    monitor?: FakeMaintenanceMonitor | null;
    zoneId?: string;
  } = {},
) {
  const repository =
    options.repository === undefined ? createMemoryMaintenanceRepository() : options.repository;
  const monitor = options.monitor === undefined ? new FakeMaintenanceMonitor() : options.monitor;
  const admin = new ZoneAdmin(
    {
      zoneId: options.zoneId ?? ZONE,
      content,
      repository,
      monitor,
      log: pino({ level: 'silent' }),
      now: () => NOW,
    },
    hostOf(options.members ?? []),
  );
  return { admin, repository, monitor };
}

describe('whoMessageOf', () => {
  it('sorts by name case-insensitively with Czech collation, then by entity', () => {
    const message = whoMessageOf(ZONE, [
      entry('Čeněk', 3),
      entry('cyril', 2),
      entry('Adam', 5),
      entry('adam', 4),
      entry('Hugo', 1),
      entry('Chrudoš', 6),
    ]);
    // Czech: c < č < h < ch.
    expect(message.players.map((p) => p.name)).toEqual([
      'adam',
      'Adam',
      'cyril',
      'Čeněk',
      'Hugo',
      'Chrudoš',
    ]);
    expect(message.players.slice(0, 2).map((p) => p.entityId)).toEqual([4, 5]);
    expect(message).toMatchObject({ zoneId: ZONE, total: 6, truncated: false });
  });

  it(`keeps at most ${ADMIN_LIMITS.maxWhoEntries} rows and reports the total`, () => {
    const many = Array.from({ length: ADMIN_LIMITS.maxWhoEntries + 5 }, (_, i) =>
      entry(`Hrac${String(i).padStart(3, '0')}`, i + 1),
    );
    const message = whoMessageOf(ZONE, many);
    expect(message.players).toHaveLength(ADMIN_LIMITS.maxWhoEntries);
    expect(message.total).toBe(ADMIN_LIMITS.maxWhoEntries + 5);
    expect(message.truncated).toBe(true);
    expect(message.players[0]!.name).toBe('Hrac000');
    expect(whoMessageOf(ZONE, [])).toEqual({
      zoneId: ZONE,
      total: 0,
      truncated: false,
      players: [],
    });
    expect(whoMessageOf(ZONE, many, 2).players).toHaveLength(2);
  });
});

describe('leadMinutesOf', () => {
  it('rounds the lead time up to whole minutes, at least 1', () => {
    expect(leadMinutesOf(10)).toBe(1);
    expect(leadMinutesOf(60)).toBe(1);
    expect(leadMinutesOf(61)).toBe(2);
    expect(leadMinutesOf(570)).toBe(10);
    expect(leadMinutesOf(86_400)).toBe(1440);
  });
});

describe('ZoneAdmin.who', () => {
  it('projects live members: level, class, area (first match), role, mute, dead', () => {
    const members: TestMember[] = [
      {
        record: { name: 'Brana', classId: 'class.a' },
        entity: 11,
        social: social({ role: 'admin' }),
        at: { x: 2, z: 2 }, // gate (listed before the town around it)
        level: 7,
        dead: false,
      },
      {
        record: { name: 'Mesto', classId: 'class.b' },
        entity: 12,
        social: social({ mute: { until: new Date(NOW + 60_000) } }),
        at: { x: 15, z: 15 },
        level: 2,
        dead: true,
      },
      {
        record: { name: 'Divocina', classId: 'class.b' },
        entity: 13,
        social: social({ role: 'gm', mute: { until: null } }),
        at: { x: 50, z: 50 },
        level: 3,
        dead: false,
      },
      {
        record: { name: 'Vyprsel', classId: 'class.b' },
        entity: 14,
        social: social({ mute: { until: new Date(NOW - 1) } }), // expired = not muted
        at: undefined, // vanished position
        level: 1,
        dead: false,
      },
      {
        record: { name: 'Nespawnuty', classId: 'class.b' },
        entity: null, // not spawned: skipped
        social: social(),
        at: undefined,
        level: 1,
        dead: false,
      },
    ];
    const { admin } = adminWith({ members });
    const message = admin.who();
    expect(message.total).toBe(4);
    expect(message.players).toEqual([
      {
        entityId: 11,
        name: 'Brana',
        level: 7,
        classId: 'class.a',
        areaKey: 'area.test_admin.gate',
        role: 'admin',
        mutedUntil: null,
        dead: false,
      },
      {
        entityId: 13,
        name: 'Divocina',
        level: 3,
        classId: 'class.b',
        areaKey: null,
        role: 'gm',
        mutedUntil: 0,
        dead: false,
      },
      {
        entityId: 12,
        name: 'Mesto',
        level: 2,
        classId: 'class.b',
        areaKey: 'area.test_admin.town',
        role: 'player',
        mutedUntil: NOW + 60_000,
        dead: true,
      },
      {
        entityId: 14,
        name: 'Vyprsel',
        level: 1,
        classId: 'class.b',
        areaKey: null,
        role: 'player',
        mutedUntil: null,
        dead: false,
      },
    ]);
  });

  it('has no areas in a zone the content does not know', () => {
    const { admin } = adminWith({
      zoneId: 'constructor',
      members: [
        {
          record: { name: 'Ztraceny', classId: 'class.a' },
          entity: 1,
          social: social(),
          at: { x: 2, z: 2 },
          level: 1,
          dead: false,
        },
      ],
    });
    expect(admin.who().players[0]!.areaKey).toBeNull();
  });
});

describe('ZoneAdmin maintenance', () => {
  it('answers maintenance_disabled without a repository or a monitor', async () => {
    for (const options of [{ repository: null }, { monitor: null }] as const) {
      const { admin } = adminWith(options);
      expect(await admin.precheck('announce')).toEqual({
        ok: false,
        reason: 'maintenance_disabled',
      });
      expect(await admin.announce(600, null, 'gm:X')).toEqual({
        ok: false,
        reason: 'maintenance_disabled',
      });
      expect(await admin.cancel('gm:X')).toEqual({ ok: false, reason: 'maintenance_disabled' });
    }
  });

  it('prechecks against the monitor (open window → maintenance_open {at}, none → no_maintenance)', async () => {
    const { admin, monitor } = adminWith();
    expect(await admin.precheck('announce')).toEqual({ ok: true });
    expect(await admin.precheck('cancel')).toEqual({ ok: false, reason: 'no_maintenance' });
    monitor!.open(NOW + 300_000, 'fix');
    expect(await admin.precheck('announce')).toEqual({
      ok: false,
      reason: 'maintenance_open',
      params: { at: NOW + 300_000 },
    });
    expect(await admin.precheck('cancel')).toEqual({ ok: true });
  });

  it('announces with the label and lead time, then cancels; races map to the reasons', async () => {
    const repository = createMemoryMaintenanceRepository();
    let polls = 0;
    const monitor = new FakeMaintenanceMonitor();
    monitor.pollNow = () => {
      polls += 1;
      return Promise.resolve();
    };
    const { admin } = adminWith({ repository, monitor });

    expect(await admin.announce(570, 'database', 'gm:Velitel')).toEqual({
      ok: true,
      params: { minutes: 10 },
    });
    expect(polls).toBe(1);
    const open = await repository.open();
    expect(open).toMatchObject({
      reason: 'database',
      announcedBy: 'gm:Velitel',
      shutdownAt: new Date(NOW + 570_000),
      announcedAt: new Date(NOW),
    });
    // Already open (the CLI or another admin won): maintenance_open with that window's time.
    expect(await admin.announce(60, null, 'gm:Druhy')).toEqual({
      ok: false,
      reason: 'maintenance_open',
      params: { at: NOW + 570_000 },
    });
    expect(polls).toBe(1);

    expect(await admin.cancel('gm:Velitel')).toEqual({ ok: true });
    expect(polls).toBe(2);
    expect(repository.all()[0]).toMatchObject({ cancelledBy: 'gm:Velitel' });
    expect(await admin.cancel('gm:Velitel')).toEqual({ ok: false, reason: 'no_maintenance' });

    // Database errors are answered `error`, never thrown.
    repository.failNext(new Error('db down'));
    expect(await admin.announce(600, null, 'gm:Velitel')).toEqual({ ok: false, reason: 'error' });
    repository.failNext(new Error('db down'));
    expect(await admin.cancel('gm:Velitel')).toEqual({ ok: false, reason: 'error' });
    expect(polls).toBe(2);
  });
});

describe('ZoneAdmin maintenance history (M4.12 round 2)', () => {
  it('maps the last windows newest first; disabled without a repository', async () => {
    const repository = createMemoryMaintenanceRepository();
    const { admin } = adminWith({ repository });
    expect(admin.maintenanceHistoryEnabled()).toBe(true);
    expect(await admin.maintenanceHistory(6)).toEqual([]);
    await repository.announce(
      { shutdownAt: new Date(NOW + 600_000), reason: 'fix', announcedBy: 'cli:ops' },
      new Date(NOW),
    );
    await repository.cancel('gm:Velitel', new Date(NOW + 60_000));
    await repository.announce(
      { shutdownAt: new Date(NOW + 900_000), reason: null, announcedBy: 'gm:Velitel' },
      new Date(NOW + 120_000),
    );
    expect(await admin.maintenanceHistory(6)).toEqual([
      {
        announcedAt: NOW + 120_000,
        shutdownAt: NOW + 900_000,
        reason: null,
        announcedBy: 'gm:Velitel',
        cancelledAt: null,
        cancelledBy: null,
        completedAt: null,
      },
      {
        announcedAt: NOW,
        shutdownAt: NOW + 600_000,
        reason: 'fix',
        announcedBy: 'cli:ops',
        cancelledAt: NOW + 60_000,
        cancelledBy: 'gm:Velitel',
        completedAt: null,
      },
    ]);
    expect(await admin.maintenanceHistory(1)).toHaveLength(1);
    expect(adminWith({ repository: null }).admin.maintenanceHistoryEnabled()).toBe(false);
  });
});
