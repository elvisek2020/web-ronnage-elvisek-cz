import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CharacterNameRefSchema,
  ERROR_CODES,
  SERVER_NOTICE_KEYS,
  type ServerNoticeMessage,
} from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAINTENANCE_CMD,
  DEFAULT_MAINTENANCE_DRAIN_S,
  DEFAULT_MAINTENANCE_POLL_S,
  closeSequenceProblem,
  describeNotices,
  freshMaintenancePlayers,
  isNoOpenWindowError,
  lastSecondReminders,
  maintenanceCommand,
  maintenanceDrainS,
  maintenancePollS,
  parseStatusJson,
  restartCommand,
  scheduledNoticeProblems,
  welcomeBeforeScheduled,
} from './maintenance';
import type { ZoneTimelineEntry } from './zone';

const scheduled = (remainingMs: number, extra: Partial<ServerNoticeMessage> = {}) =>
  ({
    kind: 'scheduled',
    i18nKey:
      remainingMs >= 60_000
        ? SERVER_NOTICE_KEYS.scheduledMinutes
        : SERVER_NOTICE_KEYS.scheduledSeconds,
    params:
      remainingMs >= 60_000
        ? { minutes: Math.ceil(remainingMs / 60_000) }
        : { seconds: Math.max(1, Math.ceil(remainingMs / 1000)) },
    shutdownAt: 1_000_000,
    remainingMs,
    reason: 'update',
    ...extra,
  }) satisfies ServerNoticeMessage;

describe('maintenance CLI settings', () => {
  it('splits the command and appends nothing by itself; defaults to the server script', () => {
    expect(maintenanceCommand({})).toEqual(DEFAULT_MAINTENANCE_CMD.split(' '));
    expect(
      maintenanceCommand({
        RONNAGE_E2E_MAINTENANCE_CMD: "docker compose exec -T server node 'dist/maintenance.js'",
      }),
    ).toEqual(['docker', 'compose', 'exec', '-T', 'server', 'node', 'dist/maintenance.js']);
    expect(() => maintenanceCommand({ RONNAGE_E2E_MAINTENANCE_CMD: "''" })).toThrow(/empty/);
  });

  it('reads the restart command only when set', () => {
    expect(restartCommand({})).toBeNull();
    expect(restartCommand({ RONNAGE_E2E_RESTART_CMD: '  ' })).toBeNull();
    expect(restartCommand({ RONNAGE_E2E_RESTART_CMD: 'docker compose restart server' })).toEqual([
      'docker',
      'compose',
      'restart',
      'server',
    ]);
  });

  it('validates the poll and drain seconds', () => {
    expect(maintenancePollS({})).toBe(DEFAULT_MAINTENANCE_POLL_S);
    expect(maintenancePollS({ RONNAGE_E2E_MAINTENANCE_POLL_S: '2' })).toBe(2);
    expect(() => maintenancePollS({ RONNAGE_E2E_MAINTENANCE_POLL_S: '0' })).toThrow();
    expect(() => maintenancePollS({ RONNAGE_E2E_MAINTENANCE_POLL_S: 'fast' })).toThrow();
    expect(maintenanceDrainS({})).toBe(DEFAULT_MAINTENANCE_DRAIN_S);
    expect(() => maintenanceDrainS({ RONNAGE_E2E_MAINTENANCE_DRAIN_S: '26' })).toThrow();
  });

  it('documents every env variable in tools/e2e/.env.example', () => {
    const example = readFileSync(
      fileURLToPath(new URL('../.env.example', import.meta.url)),
      'utf8',
    );
    for (const name of [
      'RONNAGE_E2E_MAINTENANCE_CMD',
      'RONNAGE_E2E_MAINTENANCE_POLL_S',
      'RONNAGE_E2E_MAINTENANCE_DRAIN_S',
      'RONNAGE_E2E_RESTART_CMD',
    ]) {
      expect(example).toContain(name);
    }
  });
});

describe('parseStatusJson', () => {
  it('reads null (no window) also after pnpm header lines', () => {
    expect(parseStatusJson('null\n')).toBeNull();
    expect(parseStatusJson('\n> @ronnage/server maintenance status --json\n\nnull\n')).toBeNull();
  });

  it('reads the open window with ISO or epoch times and a known reason', () => {
    const iso = JSON.stringify({
      id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      shutdownAt: '2026-12-21T22:30:00.000Z',
      reason: 'update',
      announcedAt: '2026-12-21T22:20:00.000Z',
      announcedBy: 'cli:e2e',
      status: 'scheduled',
    });
    expect(parseStatusJson(`> pnpm header\n${iso}\n`)).toEqual({
      id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      shutdownAt: Date.parse('2026-12-21T22:30:00.000Z'),
      reason: 'update',
    });
    expect(
      parseStatusJson(JSON.stringify({ id: 'x', shutdownAt: 5, reason: 'whim' }, null, 2)),
    ).toEqual({ id: 'x', shutdownAt: 5, reason: null });
  });

  it('throws on garbage', () => {
    expect(() => parseStatusJson('error: database down')).toThrow();
    expect(() => parseStatusJson('{"id": 1}')).toThrow(/missing/);
    expect(() => parseStatusJson('[1]')).toThrow();
  });

  it('recognises the "nothing to cancel" error', () => {
    expect(isNoOpenWindowError('error: no open maintenance window\n')).toBe(true);
    expect(isNoOpenWindowError('error: connect ECONNREFUSED')).toBe(false);
  });
});

describe('fresh identities', () => {
  it('creates two distinct .test accounts with valid letters-only names', () => {
    const { a, b } = freshMaintenancePlayers();
    expect(a.email).toMatch(/^e2e-maint-a-[0-9a-f]{12}@ronnage\.test$/);
    expect(b.email).toMatch(/^e2e-maint-b-[0-9a-f]{12}@ronnage\.test$/);
    for (const player of [a, b]) {
      expect(CharacterNameRefSchema.safeParse(player.characterName).success).toBe(true);
    }
    expect(a.characterName).not.toBe(b.characterName);
  });
});

describe('notice expectations', () => {
  it('accepts consistent scheduled notices', () => {
    expect(
      scheduledNoticeProblems(scheduled(88_000), { reason: 'update', maxRemainingMs: 90_000 }),
    ).toEqual([]);
    expect(
      scheduledNoticeProblems(scheduled(60_000), { reason: 'update', maxRemainingMs: 90_000 }),
    ).toEqual([]);
    expect(
      scheduledNoticeProblems(scheduled(18_500), { reason: 'update', maxRemainingMs: 20_000 }),
    ).toEqual([]);
    expect(
      scheduledNoticeProblems(scheduled(1), { reason: 'update', maxRemainingMs: 20_000 }),
    ).toEqual([]);
  });

  it('reports wrong keys, params, reasons, bounds and kinds', () => {
    const exp = { reason: 'fix' as const, maxRemainingMs: 20_000 };
    expect(scheduledNoticeProblems(scheduled(18_000), exp)).toEqual([
      'reason update, expected fix',
    ]);
    expect(
      scheduledNoticeProblems(
        scheduled(59_000, { i18nKey: SERVER_NOTICE_KEYS.scheduledMinutes, reason: 'fix' }),
        { reason: 'fix', maxRemainingMs: 60_000 },
      ),
    ).toEqual([
      `i18nKey ${SERVER_NOTICE_KEYS.scheduledMinutes}, expected ${SERVER_NOTICE_KEYS.scheduledSeconds}`,
    ]);
    expect(
      scheduledNoticeProblems(scheduled(30_000, { params: { seconds: 29 }, reason: 'fix' }), exp),
    ).toEqual(['remainingMs 30000 > 20000', 'params.seconds 29, expected 30']);
    expect(
      scheduledNoticeProblems({ kind: 'cancelled', i18nKey: SERVER_NOTICE_KEYS.cancelled }, exp),
    ).toEqual(['kind cancelled, expected scheduled']);
    const { remainingMs: _r, ...bare } = scheduled(5_000);
    expect(scheduledNoticeProblems(bare, exp)).toEqual(['no remainingMs']);
  });

  it('counts the per-second reminders of the last 10 s', () => {
    const notices = [
      scheduled(20_000),
      scheduled(10_000),
      ...[9, 8, 7, 6, 5, 4, 3, 2, 1].map((s) => scheduled(s * 1000)),
      { kind: 'closing', i18nKey: SERVER_NOTICE_KEYS.closing } as ServerNoticeMessage,
    ];
    expect(lastSecondReminders(notices)).toBe(10);
    expect(describeNotices(notices)).toContain('closing');
    expect(describeNotices([])).toBe('no notices');
  });

  it('checks the close sequence closing → error 4010 → leave', () => {
    const closing = {
      type: 'notice',
      at: 1,
      notice: { kind: 'closing', i18nKey: SERVER_NOTICE_KEYS.closing },
    } as const;
    const error = { type: 'error', at: 2, error: ERROR_CODES.maintenance } as const;
    const leave = { type: 'leave', at: 3, code: 4000 } as const;
    const ok: ZoneTimelineEntry[] = [{ type: 'welcome', at: 0 }, closing, error, leave];
    expect(closeSequenceProblem(ok)).toBeNull();
    expect(closeSequenceProblem([error, closing, leave])).toMatch(/order/);
    expect(closeSequenceProblem([closing, leave])).toMatch(/no error 4010/);
    expect(closeSequenceProblem([error, leave])).toBe('no closing notice');
    expect(closeSequenceProblem([closing, error])).toMatch(/did not close/);
    // Only the part from `from` counts.
    expect(closeSequenceProblem(ok, 3)).toBe('no closing notice');
    // SIGTERM path: `restarting` instead of `closing`.
    const restarting = {
      type: 'notice',
      at: 1,
      notice: { kind: 'restarting', i18nKey: SERVER_NOTICE_KEYS.restarting },
    } as const;
    expect(closeSequenceProblem([restarting, error, leave], 0, 'restarting')).toBeNull();
    expect(closeSequenceProblem(ok, 0, 'restarting')).toBe('no restarting notice');
  });

  it('checks that a join during the countdown gets welcome first', () => {
    const notice = { type: 'notice', at: 2, notice: scheduled(5_000) } as const;
    expect(welcomeBeforeScheduled([{ type: 'welcome', at: 1 }, notice])).toBe(true);
    expect(welcomeBeforeScheduled([notice, { type: 'welcome', at: 3 }])).toBe(false);
    expect(welcomeBeforeScheduled([{ type: 'welcome', at: 1 }])).toBe(false);
  });
});
