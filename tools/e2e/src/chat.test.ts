import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CharacterNameRefSchema, ChatTextSchema, type ChatMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODERATION_CMD,
  DEFAULT_MODERATION_POLL_S,
  chatAnswer,
  findReportWithContext,
  firstExactBlockedWord,
  freshChatPlayers,
  jsonRows,
  missingAuditEntries,
  moderationCommand,
  moderationPollS,
  parseCliJson,
  redactSecrets,
  splitCommandLine,
  uniqueChatText,
} from './chat';
import type { ChatLogEntry } from './zone';

const line = (overrides: Partial<ChatMessage> = {}): ChatLogEntry => ({
  kind: 'message',
  message: {
    id: 1,
    channel: 'say',
    fromName: 'Mluvka',
    fromEntityId: 7,
    text: 'Ahoj',
    ts: 0,
    ...overrides,
  },
});

describe('chat scenario identities and texts', () => {
  it('creates two distinct .test accounts with valid letters-only names', () => {
    const { a, b } = freshChatPlayers();
    expect(a.email).toMatch(/^e2e-chat-a-[0-9a-f]{12}@ronnage\.test$/);
    expect(b.email).toMatch(/^e2e-chat-b-[0-9a-f]{12}@ronnage\.test$/);
    for (const player of [a, b]) {
      expect(player.characterName).toMatch(/^\p{L}{3,16}$/u);
      expect(CharacterNameRefSchema.safeParse(player.characterName).success).toBe(true);
    }
    expect(a.characterName).not.toBe(b.characterName);
  });

  it('spells counters as Czech digit words (the spam key drops digits)', () => {
    expect(uniqueChatText('Ahoj', 12)).toBe('Ahoj (jedna dva)');
    expect(uniqueChatText('Ahoj', 0)).toBe('Ahoj (nula)');
    expect(uniqueChatText('Ahoj', 2)).not.toBe(uniqueChatText('Ahoj', 6));
    expect(/\d/.test(uniqueChatText('Ahoj', 1234567890))).toBe(false);
    const long = uniqueChatText('Oznámení správce: test oznámení', 999);
    expect(ChatTextSchema.safeParse(long).success).toBe(true);
  });
});

describe('firstExactBlockedWord', () => {
  it('reads the first entry without * from the real content/moderation.yaml', () => {
    const file = fileURLToPath(new URL('../../../content/moderation.yaml', import.meta.url));
    const word = firstExactBlockedWord(readFileSync(file, 'utf8'));
    expect(word).toBeDefined();
    expect(word).not.toContain('*');
    expect(word).toMatch(/^\p{L}+$/u);
  });

  it('skips prefix entries and comments, stops at the next key', () => {
    const yaml = [
      'chat:',
      '  blocked: nope',
      'filter:',
      '  leet:',
      "    '0': o",
      '  blocked:',
      '    # comment',
      '    - stem*',
      "    - 'quoted' # trailing",
      '  profanity:',
      '    - other',
    ].join('\n');
    expect(firstExactBlockedWord(yaml)).toBe('quoted');
    expect(firstExactBlockedWord('filter:\n  blocked:\n    - a*\n  profanity:\n    - b\n')).toBe(
      undefined,
    );
    expect(firstExactBlockedWord('chat:\n  x: 1\n')).toBeUndefined();
  });
});

describe('chatAnswer', () => {
  const own = { entityId: 7, name: 'Mluvka' };

  it('finds the own echo after the index and skips lines of others', () => {
    const log: ChatLogEntry[] = [
      line({ text: 'Ahoj' }),
      line({ fromName: 'Hlasek', fromEntityId: 9, text: 'Ahoj' }),
      line({ id: 3, text: 'Ahoj' }),
    ];
    expect(chatAnswer(log, 1, own, 'Ahoj')).toEqual({
      kind: 'delivered',
      message: log[2]?.message,
    });
    expect(chatAnswer(log, 3, own, 'Ahoj')).toBeUndefined();
    expect(chatAnswer(log, 0, own, 'Jiný')).toBeUndefined();
  });

  it('matches by name when the entity id is unknown, and returns the first rejection', () => {
    const rejected: ChatLogEntry = {
      kind: 'rejected',
      message: { reason: 'rate_limited', i18nKey: 'chat.rejected.rate_limited', retryInS: 2 },
    };
    expect(chatAnswer([rejected, line()], 0, own, 'Ahoj')).toEqual(rejected);
    expect(
      chatAnswer(
        [line({ fromEntityId: undefined })],
        0,
        { entityId: undefined, name: 'Mluvka' },
        'Ahoj',
      )?.kind,
    ).toBe('delivered');
  });
});

describe('operator CLI command line', () => {
  it('splits on whitespace and honours quotes', () => {
    expect(splitCommandLine('  docker compose exec -T server node dist/moderation.js ')).toEqual([
      'docker',
      'compose',
      'exec',
      '-T',
      'server',
      'node',
      'dist/moderation.js',
    ]);
    expect(splitCommandLine(`node "/a b/c.js" '' x`)).toEqual(['node', '/a b/c.js', '', 'x']);
    expect(() => splitCommandLine('node "open')).toThrow(/unbalanced/);
  });

  it('uses the env command or the pnpm default', () => {
    expect(moderationCommand({})).toEqual(splitCommandLine(DEFAULT_MODERATION_CMD));
    expect(moderationCommand({ RONNAGE_E2E_MODERATION_CMD: '  ' })[0]).toBe('npx');
    expect(moderationCommand({ RONNAGE_E2E_MODERATION_CMD: 'node dist/moderation.js' })).toEqual([
      'node',
      'dist/moderation.js',
    ]);
  });

  it('reads the poll interval', () => {
    expect(moderationPollS({})).toBe(DEFAULT_MODERATION_POLL_S);
    expect(moderationPollS({ RONNAGE_E2E_MODERATION_POLL_S: '2' })).toBe(2);
    expect(() => moderationPollS({ RONNAGE_E2E_MODERATION_POLL_S: '0' })).toThrow();
    expect(() => moderationPollS({ RONNAGE_E2E_MODERATION_POLL_S: 'x' })).toThrow();
  });

  it('redacts credentials from CLI output', () => {
    const out = redactSecrets(
      'connect failed postgres://ronnage:s3cret@127.0.0.1:5447/ronnage; SMTP_PASSWORD=abc password: xyz',
    );
    expect(out).not.toMatch(/s3cret|abc|xyz/);
    expect(out).toContain('postgres://ronnage:***@127.0.0.1:5447/ronnage');
  });
});

describe('CLI --json output', () => {
  it('skips the pnpm header lines', () => {
    const stdout = [
      '',
      '> @ronnage/server@0.0.0 moderation /repo/apps/server',
      '> tsx src/cli/moderation.ts reports list --json',
      '',
      '{',
      '  "reports": [{ "id": "abc", "targetName": "Hlasek" }]',
      '}',
      '',
    ].join('\n');
    expect(jsonRows(parseCliJson(stdout), ['reports'])).toEqual([
      { id: 'abc', targetName: 'Hlasek' },
    ]);
    expect(() => parseCliJson('no json here')).toThrow(/no JSON/);
  });

  it('accepts a bare array, a known key or a single array property', () => {
    expect(jsonRows([{ a: 1 }, 2], ['x'])).toEqual([{ a: 1 }]);
    expect(jsonRows({ entries: [{ a: 1 }] }, ['audit', 'entries'])).toEqual([{ a: 1 }]);
    expect(jsonRows({ whatever: [{ a: 2 }], count: 1 }, ['audit'])).toEqual([{ a: 2 }]);
    expect(() => jsonRows({ a: [], b: [] }, ['audit'])).toThrow(/no list/);
  });

  it('finds the report about the target with its own line in the context', () => {
    const rows = [
      { id: '1', targetName: 'Jiny', context: [{ from: 'Jiny', text: 'x' }] },
      { id: '2', targetName: 'Hlasek', context: [{ from: 'Mluvka', to: 'Hlasek', text: 'x' }] },
      { id: '3', targetName: 'Hlasek', context: [{ from: 'Hlasek', text: 'x' }] },
    ];
    expect(findReportWithContext(rows, 'Hlasek', ['x'])?.id).toBe('3');
    expect(findReportWithContext(rows, 'Hlasek', ['y'])).toBeUndefined();
  });

  it('lists missing audit entries', () => {
    const expected = {
      gmLabel: 'gm:Hlasek',
      gameCommands: ['mute', 'unmute', 'announce'],
      roleTarget: 'Hlasek',
    };
    const rows = [
      { source: 'game', command: 'mute', actorLabel: 'gm:Hlasek' },
      { source: 'game', command: 'announce', actorLabel: 'gm:Hlasek' },
      { source: 'game', command: 'unmute', actorLabel: 'gm:Jiny' },
      { source: 'cli', command: 'role', actorLabel: 'cli:e2e', targetLabel: 'Hlasek' },
    ];
    expect(missingAuditEntries(rows, expected)).toEqual(['game unmute by gm:Hlasek']);
    expect(
      missingAuditEntries(
        [...rows, { source: 'game', command: 'unmute', actorLabel: 'gm:Hlasek' }],
        expected,
      ),
    ).toEqual([]);
    expect(missingAuditEntries([], expected)).toHaveLength(4);
  });
});
