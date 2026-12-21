/**
 * Pure helpers of the M4.7 scenario `chat` (docs/milestones/M4.7.md §11.1): the blocked test word
 * from content/moderation.yaml, unique chat texts, the answer to an own `chat`, the operator CLI
 * command line and its `--json` output. No I/O here (unit tests in chat.test.ts); the scenario
 * itself is chat-scenario.ts.
 */
import { randomBytes, randomInt } from 'node:crypto';
import type { ChatMessage, ChatRejectedMessage } from '@ronnage/protocol';
import type { E2ePlayer } from './config';
import type { ChatLogEntry } from './zone';

/** Env: the operator CLI as a command line (arguments are appended). */
export const E2E_MODERATION_CMD_ENV = 'RONNAGE_E2E_MODERATION_CMD';
/** Env: database of the stack under test, passed to the CLI as DATABASE_URL (never printed). */
export const E2E_DATABASE_URL_ENV = 'RONNAGE_E2E_DATABASE_URL';
/** Env: the server's MODERATION_POLL_INTERVAL_S (how long a CLI ban may take to reach the room). */
export const E2E_MODERATION_POLL_ENV = 'RONNAGE_E2E_MODERATION_POLL_S';

/** Dev default: the server package script through pnpm (reads DATABASE_URL, else the root .env). */
export const DEFAULT_MODERATION_CMD = 'npx --yes pnpm@12.30.1 --filter @ronnage/server moderation';
/** Server default of MODERATION_POLL_INTERVAL_S. */
export const DEFAULT_MODERATION_POLL_S = 15;

/** Letters of the random character-name suffix (letters only, as the name rules require). */
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * Two fresh identities on the reserved `.test` domain with letters-only names ("Mluvka" /
 * "Hlasek" + 8 letters = 14 characters, within 3..16). Password: the shared E2E password.
 */
export function freshChatPlayers(random: (n: number) => number = randomInt): {
  a: E2ePlayer;
  b: E2ePlayer;
} {
  const suffix = (): string => {
    let out = '';
    for (let i = 0; i < 8; i++) out += NAME_LETTERS[random(NAME_LETTERS.length)];
    return out;
  };
  const tag = randomBytes(6).toString('hex');
  return {
    a: {
      label: 'A',
      email: `e2e-chat-a-${tag}@ronnage.test`,
      characterName: `Mluvka${suffix()}`,
      classId: 'class.rune_mage',
    },
    b: {
      label: 'B',
      email: `e2e-chat-b-${tag}@ronnage.test`,
      characterName: `Hlasek${suffix()}`,
      classId: 'class.warden',
    },
  };
}

/**
 * Czech digit words. The chat filter drops digits and maps leet digits to letters when it builds
 * the spam key (`chatSpamKey`), so "text 2" and "text 6" would count as the same message; digit
 * words keep every counter value distinct and contain nothing the filter refuses.
 */
const DIGIT_WORDS = ['nula', 'jedna', 'dva', 'tři', 'čtyři', 'pět', 'šest', 'sedm', 'osm', 'devět'];

/** `base` + the counter spelled as Czech digit words, e.g. `("Ahoj", 12)` → "Ahoj (jedna dva)". */
export function uniqueChatText(base: string, counter: number): string {
  const digits = String(Math.max(0, Math.trunc(counter)))
    .split('')
    .map((digit) => DIGIT_WORDS[Number(digit)] ?? 'nula');
  return `${base} (${digits.join(' ')})`;
}

/**
 * First entry of `filter.blocked` in content/moderation.yaml that is a whole word (no `*` prefix
 * marker): the scenario sends it to provoke `blocked_word`. Reads the block list syntax of that
 * file (`filter:` → `blocked:` → `- entry` lines, comments ignored) without a YAML dependency.
 */
export function firstExactBlockedWord(yaml: string): string | undefined {
  let inFilter = false;
  let filterIndent = -1;
  let inBlocked = false;
  let blockedIndent = -1;
  for (const raw of yaml.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '');
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    const indent = line.length - line.trimStart().length;
    const text = line.trim();
    if (!inFilter) {
      if (indent === 0 && text === 'filter:') {
        inFilter = true;
        filterIndent = indent;
      }
      continue;
    }
    if (indent <= filterIndent) return undefined; // left `filter:` without a usable entry
    if (!inBlocked) {
      if (text === 'blocked:') {
        inBlocked = true;
        blockedIndent = indent;
      }
      continue;
    }
    if (text.startsWith('- ')) {
      const entry = text
        .slice(2)
        .trim()
        .replace(/^(['"])(.*)\1$/, '$2');
      if (entry !== '' && !entry.endsWith('*')) return entry;
      continue;
    }
    if (indent <= blockedIndent) return undefined; // next key after `blocked:`
  }
  return undefined;
}

/** What the server answered to one own `chat`. */
export type ChatAnswer =
  { kind: 'delivered'; message: ChatMessage } | { kind: 'rejected'; message: ChatRejectedMessage };

/**
 * The answer to an own `chat` sent when `chatLog` had `fromIndex` entries: the first rejection
 * after it, or the first echo (own entity or own name, same text) after it. The server answers
 * every `chat` of a client in order, so lines of other players in between are skipped.
 */
export function chatAnswer(
  log: readonly ChatLogEntry[],
  fromIndex: number,
  own: { entityId: number | undefined; name: string },
  text: string,
): ChatAnswer | undefined {
  for (let i = fromIndex; i < log.length; i++) {
    const entry = log[i];
    if (!entry) continue;
    if (entry.kind === 'rejected') return { kind: 'rejected', message: entry.message };
    const { message } = entry;
    const mine =
      (own.entityId !== undefined && message.fromEntityId === own.entityId) ||
      message.fromName === own.name;
    if (mine && message.text === text) return { kind: 'delivered', message };
  }
  return undefined;
}

/** Splits a command line on whitespace; single or double quotes group words (no escapes). */
export function splitCommandLine(line: string): string[] {
  const words: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let has = false;
  for (const char of line) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      has = true;
    } else if (/\s/.test(char)) {
      if (has) words.push(current);
      current = '';
      has = false;
    } else {
      current += char;
      has = true;
    }
  }
  if (quote) throw new Error(`unbalanced ${quote} in the command line`);
  if (has) words.push(current);
  return words;
}

/** The operator CLI as argv from RONNAGE_E2E_MODERATION_CMD (default: the pnpm package script). */
export function moderationCommand(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env[E2E_MODERATION_CMD_ENV]?.trim();
  const argv = splitCommandLine(raw !== undefined && raw !== '' ? raw : DEFAULT_MODERATION_CMD);
  if (argv.length === 0) throw new Error(`${E2E_MODERATION_CMD_ENV} is empty`);
  return argv;
}

/** RONNAGE_E2E_MODERATION_POLL_S as a positive number of seconds (default 15). */
export function moderationPollS(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[E2E_MODERATION_POLL_ENV]?.trim();
  if (raw === undefined || raw === '') return DEFAULT_MODERATION_POLL_S;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || value > 3600) {
    throw new Error(`${E2E_MODERATION_POLL_ENV} must be a number of seconds in (0, 3600]`);
  }
  return value;
}

/**
 * Removes credentials from CLI output before it goes into an error message: the password of
 * `scheme://user:password@host` URLs and `password=` / `PASSWORD:` style assignments.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@/]+@/gi, '$1:***@')
    .replace(/(password\s*[=:]\s*)\S+/gi, '$1***');
}

/**
 * The JSON document in the CLI's stdout. `pnpm --filter … moderation` prints its own header
 * lines (`> @ronnage/server moderation …`) before the script output, so the document starts at
 * the first line beginning with `{` or `[` and ends at the last line ending with `}` or `]`.
 */
export function parseCliJson(stdout: string): unknown {
  const lines = stdout.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*[[{]/.test(line));
  let end = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/[\]}]\s*$/.test(lines[i] ?? '')) {
      end = i;
      break;
    }
  }
  if (start < 0 || end < start) throw new Error('the CLI printed no JSON document');
  return JSON.parse(lines.slice(start, end + 1).join('\n')) as unknown;
}

type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Rows of a `--json` listing: the document itself when it is an array, else the first array
 * property among `keys` (P1 `reports list --json` prints `{reports: […]}`), else the only array
 * property of the object.
 */
export function jsonRows(document: unknown, keys: readonly string[]): Row[] {
  let list: unknown;
  if (Array.isArray(document)) list = document;
  else if (isRow(document)) {
    list = keys.map((key) => document[key]).find(Array.isArray);
    if (list === undefined) {
      const arrays = Object.values(document).filter(Array.isArray);
      if (arrays.length === 1) list = arrays[0];
    }
  }
  if (!Array.isArray(list)) throw new Error(`the JSON has no list (looked for ${keys.join(', ')})`);
  return list.filter(isRow);
}

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/**
 * A `reports list --json` row about `targetName` whose context holds one of `texts` written by
 * `targetName` (check 5); undefined when there is none.
 */
export function findReportWithContext(
  rows: readonly Row[],
  targetName: string,
  texts: readonly string[],
): Row | undefined {
  return rows.find((row) => {
    if (str(row.targetName) !== targetName) return false;
    const context = Array.isArray(row.context) ? row.context.filter(isRow) : [];
    return context.some(
      (line) => str(line.from) === targetName && texts.includes(str(line.text) ?? ''),
    );
  });
}

/** Expectations of the `audit --json` check (8). */
export interface AuditExpectation {
  /** `gm:<name>` label of the in-game commands. */
  gmLabel: string;
  /** In-game commands that must be listed with `source: game`. */
  gameCommands: readonly string[];
  /** Character name the CLI role change targeted (`source: cli`). */
  roleTarget: string;
}

/** Missing audit entries (empty = everything is listed). */
export function missingAuditEntries(rows: readonly Row[], expected: AuditExpectation): string[] {
  const missing: string[] = [];
  for (const command of expected.gameCommands) {
    const found = rows.some(
      (row) =>
        str(row.source) === 'game' &&
        str(row.command) === command &&
        str(row.actorLabel) === expected.gmLabel,
    );
    if (!found) missing.push(`game ${command} by ${expected.gmLabel}`);
  }
  const role = rows.some(
    (row) =>
      str(row.source) === 'cli' &&
      (str(row.command) ?? '').includes('role') &&
      str(row.targetLabel) === expected.roleTarget,
  );
  if (!role) missing.push(`cli role change of ${expected.roleTarget}`);
  return missing;
}
