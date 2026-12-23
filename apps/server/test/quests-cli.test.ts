/**
 * M6.1 (docs/milestones/M6.1.md §7.5): the `quests` operator CLI on fakes – arguments, output, the refusal
 * for a character in the game, exit codes – and the real entry point for usage errors (no database).
 * End to end against PostgreSQL: quest-repository.db.test.ts.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  EXIT_ERROR,
  EXIT_OK,
  EXIT_USAGE,
  isOnline,
  ONLINE_WINDOW_MS,
  parseQuestsArgs,
  runQuestsCommand,
  type QuestsCliDeps,
} from '../src/cli/quests-command';
import type { QuestAdminRepository, QuestLogReport } from '../src/characters/quest-admin';

const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));
const NOW = Date.UTC(2026, 11, 23, 12, 0);
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000);
const CHARACTER = {
  id: '11111111-2222-4333-8444-555555555555',
  name: 'Bořivoj',
  classId: 'class.warden',
  level: 3,
  deletedAt: null,
};
const REPORT: QuestLogReport = {
  savedAt: minutesAgo(30),
  lastSeenAt: minutesAgo(30),
  active: [
    {
      questId: 'quest.smoke_and_thyme',
      period: '',
      stage: 0,
      counts: { a: 2 },
      points: { a: [0, 3] },
      acceptedAt: minutesAgo(60),
    },
    {
      questId: 'contract.wolf_watch',
      period: '2026-12-23',
      stage: 0,
      counts: {},
      points: {},
      acceptedAt: minutesAgo(50),
    },
  ],
  done: [
    {
      questId: 'quest.first_steps',
      period: '',
      xp: 40,
      sp: 3,
      xpApplied: true,
      completedAt: minutesAgo(90),
    },
    {
      questId: 'quest.honey_meadow',
      period: '',
      xp: 80,
      sp: 7,
      xpApplied: false,
      completedAt: minutesAgo(80),
    },
  ],
};

function run(argv: string[], overrides: Partial<QuestAdminRepository> = {}) {
  const abandon = vi.fn<QuestAdminRepository['abandon']>(() => Promise.resolve('ok'));
  let out = '';
  let err = '';
  const deps: QuestsCliDeps = {
    characters: {
      findCharacter: (ref) =>
        Promise.resolve(ref.toLowerCase() === 'bořivoj' || ref === CHARACTER.id ? CHARACTER : null),
    },
    quests: { show: () => Promise.resolve(REPORT), abandon, ...overrides },
    questName: (id) => (id === 'quest.first_steps' ? 'První kroky v Lipovci' : undefined),
    now: () => NOW,
    out: (text) => (out += text),
    err: (text) => (err += text),
  };
  const parsed = parseQuestsArgs(argv);
  if (!parsed.ok) throw new Error(parsed.error);
  return runQuestsCommand(parsed.command, deps).then((code) => ({ code, out, err, abandon }));
}

describe('quests CLI', () => {
  it('parses the two commands and refuses everything else', () => {
    expect(parseQuestsArgs(['show', 'Bořivoj', '--json'])).toEqual({
      ok: true,
      command: { kind: 'show', ref: 'Bořivoj', json: true },
    });
    expect(
      parseQuestsArgs(['abandon', 'Bořivoj', 'quest.honey_meadow', '--operator', 'hotline']),
    ).toEqual({
      ok: true,
      command: {
        kind: 'abandon',
        ref: 'Bořivoj',
        questId: 'quest.honey_meadow',
        actorLabel: 'cli:hotline',
      },
    });
    for (const argv of [
      [],
      ['show'],
      ['abandon', 'Bořivoj'],
      ['abandon', 'quest.honey_meadow'],
      ['abandon', 'Bořivoj', 'honey_meadow'],
      ['abandon', 'Bořivoj', 'quest.honey_meadow', '--json'],
      ['abandon', 'Bořivoj', 'quest.honey_meadow', '--operator', 'a b'],
      ['complete', 'Bořivoj', 'quest.honey_meadow'],
      ['show', 'Bořivoj', '--force'],
    ]) {
      expect(parseQuestsArgs(argv).ok, argv.join(' ')).toBe(false);
    }
  });

  it('show: names, stage, used points, unpaid XP', async () => {
    const { code, out } = await run(['show', 'Bořivoj']);
    expect(code).toBe(EXIT_OK);
    expect(out).toContain('Running (2):');
    expect(out).toContain('quest.smoke_and_thyme  stage 1: a 2 (points 0, 3)');
    expect(out).toContain('contract.wolf_watch [2026-12-23]  stage 1\n');
    expect(out).toContain('První kroky v Lipovci (quest.first_steps)  40 XP, 3 SP\n');
    expect(out).toContain('quest.honey_meadow  80 XP, 7 SP  XP NOT STORED YET');
    expect(out).not.toContain('in the game');
  });

  it('show --json carries every row', async () => {
    const { out } = await run(['show', CHARACTER.id, '--json']);
    expect(JSON.parse(out)).toMatchObject({
      character: { name: 'Bořivoj' },
      online: false,
      active: [{ questId: 'quest.smoke_and_thyme', counts: { a: 2 }, points: { a: [0, 3] } }, {}],
      done: [{ questId: 'quest.first_steps', xpApplied: true }, { xpApplied: false }],
    });
  });

  it('abandon passes the audit entry and explains every refusal', async () => {
    const { code, out, abandon } = await run(['abandon', 'Bořivoj', 'quest.smoke_and_thyme']);
    expect(code).toBe(EXIT_OK);
    expect(out).toContain('can be taken again');
    const [id, questId, options] = abandon.mock.calls[0]!;
    expect([id, questId]).toEqual([CHARACTER.id, 'quest.smoke_and_thyme']);
    expect(options.audit).toMatchObject({
      source: 'cli',
      actorLabel: 'cli',
      command: 'quest_abandon',
      targetLabel: 'Bořivoj',
      params: { questId: 'quest.smoke_and_thyme' },
    });
    expect(options.isOnline({ savedAt: minutesAgo(1), lastSeenAt: minutesAgo(5) })).toBe(true);
    for (const [result, text] of [
      ['online', 'is in the game'],
      ['not_active', 'has no running'],
    ] as const) {
      const refused = await run(['abandon', 'Bořivoj', 'quest.smoke_and_thyme'], {
        abandon: () => Promise.resolve(result),
      });
      expect(refused.code).toBe(EXIT_ERROR);
      expect(refused.err).toContain(text);
    }
    expect((await run(['show', 'Nikdo'])).code).toBe(EXIT_ERROR);
  });

  it('in the game = saved after the last leave, and recently', () => {
    const times = (saved: number, seen: number | null) => ({
      savedAt: minutesAgo(saved),
      lastSeenAt: seen === null ? null : minutesAgo(seen),
    });
    expect(isOnline(times(1, 60), NOW)).toBe(true);
    expect(isOnline(times(1, null), NOW)).toBe(true);
    // The leave save sets both.
    expect(isOnline(times(1, 1), NOW)).toBe(false);
    // A crash: nobody wrote the leave.
    expect(isOnline(times(ONLINE_WINDOW_MS / 60_000, 60), NOW)).toBe(false);
  });

  it('the entry point answers usage errors with 2, without a database', () => {
    const result = spawnSync('npx', ['tsx', 'src/cli/quests.ts', 'finish'], {
      cwd: SERVER_DIR,
      encoding: 'utf8',
    });
    expect(result.status).toBe(EXIT_USAGE);
    expect(result.stderr).toContain('unknown command: finish');
  }, 30_000);
});
