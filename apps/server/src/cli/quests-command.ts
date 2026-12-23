/**
 * The operator CLI for quest logs without I/O wiring (M6.1, ADR 0051, docs/milestones/M6.1.md §7.5):
 * argument parsing, `show` and `abandon`, and the output format. `quests.ts` binds it to PostgreSQL and
 * the process streams; tests bind it to fakes. There is on purpose no command that opens a finished
 * quest again: its reward was paid.
 *
 * Character names come from players: everything printed passes `terminalSafe`.
 */
import { parseArgs } from 'node:util';
import type {
  CharacterSaveTimes,
  QuestAdminRepository,
  QuestLogReport,
} from '../characters/quest-admin';
import type { InventoryAdminRepository, InventoryCharacterRef } from '../inventory/types';
import { characterLine } from './inventory-command';
import { safeErrorMessage } from './moderation-command';
import { isoMinute, terminalSafe, terminalSafeJson } from './reports-command';

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;

/**
 * A playing character is saved every AUTOSAVE_INTERVAL_S (60 s), its leave also sets `last_seen_at`. So
 * a save after the last leave means "in the game", but only for this long: after a crash nobody
 * writes the leave.
 */
export const ONLINE_WINDOW_MS = 5 * 60_000;

const QUEST_ID = /^(?:quest|contract)\.[a-z0-9]+(?:_[a-z0-9]+)*$/;
const OPERATOR_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;

export const QUESTS_USAGE = `Usage: quests <command> [options]

Commands:
  show    <character name|id> [--json]        running and finished quests and daily contracts
  abandon <character> <quest.id|contract.id>  removes a running quest of a character that is not in
                                              the game (progress is lost, the quest can be taken again)

Global option: --operator <label>  recorded in the audit as cli:<label> (default: cli)

A finished quest cannot be opened again. "In the game" = saved after its last leave and within
the last 5 minutes; in the first minute after a join the CLI cannot see it: then the character
keeps the quest until it leaves.
Environment: DATABASE_URL (default postgres://ronnage:ronnage@localhost:5432/ronnage),
CONTENT_BUNDLE (optional, quest names; default content/dist/content.bundle.json).
Exit codes: 0 ok, 1 error or refused, 2 usage.
`;

/** Quest id → display name (from the content bundle when readable). */
export type QuestNameOf = (questId: string) => string | undefined;

export interface QuestsCliDeps {
  readonly characters: Pick<InventoryAdminRepository, 'findCharacter'>;
  readonly quests: QuestAdminRepository;
  readonly questName: QuestNameOf;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

export type QuestsCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'show'; readonly ref: string; readonly json: boolean }
  | {
      readonly kind: 'abandon';
      readonly ref: string;
      readonly questId: string;
      /** `cli` or `cli:<operator>`. */
      readonly actorLabel: string;
    };

export type QuestsParseResult =
  | { readonly ok: true; readonly command: QuestsCommand }
  | { readonly ok: false; readonly error: string };

const usageError = (error: string): QuestsParseResult => ({ ok: false, error });

/** `argv` without `node script` → a command, or a usage error message. Never throws. */
export function parseQuestsArgs(argv: readonly string[]): QuestsParseResult {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: 'boolean' },
        operator: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    return usageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  const [name, ...rest] = positionals;
  if (values.help === true || name === 'help') return { ok: true, command: { kind: 'help' } };
  if (name === undefined) return usageError('missing command');
  if (values.operator !== undefined && !OPERATOR_PATTERN.test(values.operator)) {
    return usageError('--operator must be 1-32 characters of A-Z, a-z, 0-9, ".", "_" or "-"');
  }
  switch (name) {
    case 'show': {
      const ref = rest.join(' ').trim();
      if (ref === '') return usageError('show needs a character name or id');
      return { ok: true, command: { kind: 'show', ref, json: values.json === true } };
    }
    case 'abandon': {
      if (values.json === true) return usageError('abandon does not accept --json');
      const questId = rest.at(-1) ?? '';
      const ref = rest.slice(0, -1).join(' ').trim();
      if (ref === '' || !QUEST_ID.test(questId) || questId.length > 64) {
        return usageError('abandon needs a character and a quest id like quest.first_steps');
      }
      const actorLabel = values.operator === undefined ? 'cli' : `cli:${values.operator}`;
      return { ok: true, command: { kind: 'abandon', ref, questId, actorLabel } };
    }
    default:
      return usageError(`unknown command: ${name}`);
  }
}

export function isOnline({ savedAt, lastSeenAt }: CharacterSaveTimes, nowMs: number): boolean {
  const inWorld = lastSeenAt === null || savedAt.getTime() > lastSeenAt.getTime();
  return inWorld && nowMs - savedAt.getTime() < ONLINE_WINDOW_MS;
}

// --- output ----------------------------------------------------------------------------------

export function questsToJson(
  character: InventoryCharacterRef,
  report: QuestLogReport,
  nowMs: number,
): Record<string, unknown> {
  return {
    character,
    online: isOnline(report, nowMs),
    active: report.active.map((row) => ({ ...row, acceptedAt: row.acceptedAt.toISOString() })),
    done: report.done.map((row) => ({ ...row, completedAt: row.completedAt.toISOString() })),
  };
}

export function formatQuests(
  character: InventoryCharacterRef,
  report: QuestLogReport,
  questName: QuestNameOf,
  nowMs: number,
): string {
  const label = (questId: string, period: string) => {
    const name = questName(questId);
    const id = terminalSafe(questId);
    return `${name ? `${terminalSafe(name)} (${id})` : id}${period === '' ? '' : ` [${period}]`}`;
  };
  const lines = [
    `${characterLine(character)}${isOnline(report, nowMs) ? '  in the game' : ''}`,
    '',
    `Running (${report.active.length}):`,
  ];
  if (report.active.length === 0) lines.push('  (none)');
  for (const row of report.active) {
    const counts = Object.entries(row.counts).map(([id, count]) => {
      const used = row.points[id];
      return `${id} ${count}${used ? ` (points ${used.join(', ')})` : ''}`;
    });
    lines.push(
      `  ${isoMinute(row.acceptedAt)}  ${label(row.questId, row.period)}  stage ${row.stage + 1}${
        counts.length > 0 ? `: ${terminalSafe(counts.join(', '))}` : ''
      }`,
    );
  }
  lines.push('', `Finished (${report.done.length}):`);
  if (report.done.length === 0) lines.push('  (none)');
  for (const row of report.done) {
    // Normal for the moment between the hand-in and the next save; else paid at the next join.
    const paid = row.xpApplied ? '' : '  XP NOT STORED YET';
    lines.push(
      `  ${isoMinute(row.completedAt)}  ${label(row.questId, row.period)}  ${row.xp} XP, ${row.sp} SP${paid}`,
    );
  }
  return lines.join('\n') + '\n';
}

// --- commands --------------------------------------------------------------------------------

async function execute(command: QuestsCommand, deps: QuestsCliDeps): Promise<number> {
  if (command.kind === 'help') {
    deps.out(QUESTS_USAGE);
    return EXIT_OK;
  }
  const character = await deps.characters.findCharacter(command.ref);
  if (!character) {
    deps.err(`No character matches "${terminalSafe(command.ref)}".\n`);
    return EXIT_ERROR;
  }
  const nowMs = deps.now();
  if (command.kind === 'show') {
    const report = await deps.quests.show(character.id);
    if (!report) {
      deps.err(`Character ${character.id} disappeared.\n`);
      return EXIT_ERROR;
    }
    deps.out(
      command.json
        ? terminalSafeJson(questsToJson(character, report, nowMs)) + '\n'
        : formatQuests(character, report, deps.questName, nowMs),
    );
    return EXIT_OK;
  }
  const { questId, actorLabel } = command;
  const name = terminalSafe(character.name);
  const result = await deps.quests.abandon(
    character.id,
    questId,
    {
      audit: {
        source: 'cli',
        actorAccountId: null,
        actorLabel,
        actorRole: null,
        command: 'quest_abandon',
        targetLabel: character.name,
        params: { questId, characterId: character.id },
      },
      isOnline: (times) => isOnline(times, nowMs),
    },
    new Date(nowMs),
  );
  switch (result) {
    case 'ok':
      deps.out(`${questId} of ${name} abandoned; it can be taken again.\n`);
      return EXIT_OK;
    case 'online':
      deps.err(
        `${name} is in the game: abandon it there, or try again after the character left.\n`,
      );
      return EXIT_ERROR;
    case 'not_active':
      deps.err(`${name} has no running ${questId}.\n`);
      return EXIT_ERROR;
    case 'not_found':
      deps.err(`Character ${character.id} disappeared.\n`);
      return EXIT_ERROR;
  }
}

/** Runs a parsed command; never throws (errors print a reduced message and return 1). */
export async function runQuestsCommand(
  command: QuestsCommand,
  deps: QuestsCliDeps,
): Promise<number> {
  try {
    return await execute(command, deps);
  } catch (error) {
    deps.err(`error: ${safeErrorMessage(error)}\n`);
    return EXIT_ERROR;
  }
}
