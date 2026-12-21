/**
 * Operator CLI for chat moderation (M4.7, ADR 0024 §7, docs/milestones/M4.7.md §8):
 *
 *   pnpm --filter @ronnage/server moderation <command> …            (dev, tsx)
 *   docker compose exec server node dist/moderation.js <command> …   (production image)
 *
 * Commands (parsing, formatting and execution live in moderation-command.ts):
 *   reports list [--status new|actioned|dismissed|all] [--limit 20] [--json]
 *   reports show <ref> [--json]
 *   reports resolve <ref> <actioned|dismissed> [--note <text>]
 *   mute <target> --minutes <n> [--reason <text>]     | unmute <target>
 *   ban <target> (--days <n> | --permanent) [--reason <text>] | unban <target>
 *   role <target> <player|gm|admin>
 *   sanctions <target> [--json]                       | audit [--limit 50] [--target <target>] [--json]
 * <target> = `Jméno` (character) | `email:<address>` | `account:<uuid>`. Global `--operator <label>`
 * is written to the audit (`cli:<label>`). Reads only DATABASE_URL; exit codes 0 ok, 1 error,
 * 2 usage; output via process.stdout/stderr (no console – lint).
 */
import { createDatabase, createModerationRepository } from '../persistence';
import {
  EXIT_ERROR,
  EXIT_USAGE,
  MODERATION_USAGE,
  parseModerationArgs,
  runModerationCommand,
  safeErrorMessage,
} from './moderation-command';

/** Same default as `DATABASE_URL` in config.ts (local development database). */
const DEFAULT_DATABASE_URL = 'postgres://ronnage:ronnage@localhost:5432/ronnage';

const out = (text: string) => {
  process.stdout.write(text);
};
const err = (text: string) => {
  process.stderr.write(text);
};

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseModerationArgs(argv);
  if (!parsed.ok) {
    err(`moderation: ${parsed.error}\n\n${MODERATION_USAGE}`);
    return EXIT_USAGE;
  }
  if (parsed.command.kind === 'help') {
    out(MODERATION_USAGE);
    return 0;
  }
  const url = process.env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL;
  const database = createDatabase(url);
  try {
    return await runModerationCommand(parsed, {
      repo: createModerationRepository(database.db),
      now: Date.now,
      out,
      err,
    });
  } finally {
    await database.close();
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    // Only a failing pool shutdown can get here (runModerationCommand never throws).
    err(`error: ${safeErrorMessage(error)}\n`);
    process.exitCode = EXIT_ERROR;
  },
);
