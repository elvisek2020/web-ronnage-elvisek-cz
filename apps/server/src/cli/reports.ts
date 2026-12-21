/**
 * Operator CLI for in-game bug reports (P1, ADR 0019, docs/milestones/P1.md §4.5):
 *
 *   pnpm --filter @ronnage/server reports [list|show|mark|stats|purge] …   (dev, tsx)
 *   docker compose exec server node dist/reports.js list --status new      (production image)
 *
 * Reads DATABASE_URL (and BUG_REPORT_RETENTION_DAYS as the default of `purge`) only, no other
 * server config. Writes through `process.stdout.write` / `process.stderr.write` (the server's
 * no-console lint rule). Exit codes: 0 ok, 1 error, 2 usage. Logic and formatting live in
 * reports-command.ts.
 */
import { max, min } from 'drizzle-orm';
import { createBugReportRepository, createDatabase, schema } from '../persistence';
import {
  EXIT_ERROR,
  EXIT_USAGE,
  parseReportsArgs,
  REPORTS_USAGE,
  retentionDaysFromEnv,
  runReportsCommand,
  terminalSafe,
} from './reports-command';

/** Same default as `DATABASE_URL` in config.ts (local development database). */
const DEFAULT_DATABASE_URL = 'postgres://ronnage:ronnage@localhost:5432/ronnage';

const out = (text: string) => {
  process.stdout.write(text);
};
const err = (text: string) => {
  process.stderr.write(text);
};

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseReportsArgs(argv);
  if (!parsed.ok) {
    err(`reports: ${parsed.error}\n\n${REPORTS_USAGE}`);
    return EXIT_USAGE;
  }
  if (parsed.command.kind === 'help') {
    out(REPORTS_USAGE);
    return 0;
  }
  const retentionDays = retentionDaysFromEnv(process.env.BUG_REPORT_RETENTION_DAYS);
  if (retentionDays instanceof Error) {
    err(`reports: ${retentionDays.message}\n`);
    return EXIT_USAGE;
  }

  const url = process.env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL;
  const database = createDatabase(url);
  try {
    const { db } = database;
    return await runReportsCommand(parsed.command, {
      reports: createBugReportRepository(db),
      async createdAtRange() {
        const [row] = await db
          .select({
            oldest: min(schema.bugReport.createdAt),
            newest: max(schema.bugReport.createdAt),
          })
          .from(schema.bugReport);
        return { oldest: row?.oldest ?? null, newest: row?.newest ?? null };
      },
      now: Date.now,
      ...(retentionDays !== undefined ? { retentionDays } : {}),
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
    // Only a failing pool shutdown can get here (runReportsCommand never throws).
    err(`error: ${terminalSafe(error instanceof Error ? error.message : String(error))}\n`);
    process.exitCode = EXIT_ERROR;
  },
);
