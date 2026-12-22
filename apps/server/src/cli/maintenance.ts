/**
 * Operator CLI for announced maintenance (P1.2, ADR 0026, docs/milestones/P1.2.md §4.4):
 *
 *   pnpm --filter @ronnage/server maintenance announce --in 10m --reason update   (dev, tsx)
 *   docker compose exec server node dist/maintenance.js status                    (production image)
 *
 * Reads DATABASE_URL only. Writes through `process.stdout.write` / `process.stderr.write` (the
 * server's no-console lint rule). Exit codes: 0 ok, 1 error, 2 usage. Logic and formatting live in
 * maintenance-command.ts.
 */
import { createDatabase, createMaintenanceRepository } from '../persistence';
import {
  EXIT_ERROR,
  EXIT_USAGE,
  MAINTENANCE_USAGE,
  parseMaintenanceArgs,
  runMaintenanceCommand,
} from './maintenance-command';
import { safeErrorMessage } from './moderation-command';

/** Same default as `DATABASE_URL` in config.ts (local development database). */
const DEFAULT_DATABASE_URL = 'postgres://ronnage:ronnage@localhost:5432/ronnage';

const out = (text: string) => {
  process.stdout.write(text);
};
const err = (text: string) => {
  process.stderr.write(text);
};

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseMaintenanceArgs(argv);
  if (!parsed.ok) {
    err(`maintenance: ${parsed.error}\n\n${MAINTENANCE_USAGE}`);
    return EXIT_USAGE;
  }
  if (parsed.command.kind === 'help') {
    out(MAINTENANCE_USAGE);
    return 0;
  }
  const url = process.env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL;
  const database = createDatabase(url);
  try {
    return await runMaintenanceCommand(parsed.command, {
      repository: createMaintenanceRepository(database.db),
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
    // Only a failing pool shutdown can get here (runMaintenanceCommand never throws).
    err(`error: ${safeErrorMessage(error)}\n`);
    process.exitCode = EXIT_ERROR;
  },
);
