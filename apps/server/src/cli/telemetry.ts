/**
 * Operator CLI for the telemetry heat map (P1.2, ADR 0026, docs/milestones/P1.2.md §5.4):
 *
 *   pnpm --filter @ronnage/server telemetry heat --since 7d          (dev, tsx)
 *   docker compose exec server node dist/telemetry.js heat --format csv   (production image)
 *
 * Reads DATABASE_URL (and TELEMETRY_RETENTION_DAYS as the default of `purge`) only. Exit codes: 0
 * ok, 1 error, 2 usage. TELEMETRY_RETENTION_DAYS is validated like reports.ts validates
 * BUG_REPORT_RETENTION_DAYS (an invalid value is a usage error).
 */
import { createDatabase, createTelemetryHeatRepository } from '../persistence';
import {
  EXIT_ERROR,
  EXIT_USAGE,
  parseTelemetryArgs,
  runTelemetryCommand,
  TELEMETRY_USAGE,
  telemetryRetentionDaysFromEnv,
} from './telemetry-command';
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
  const parsed = parseTelemetryArgs(argv, Date.now());
  if (!parsed.ok) {
    err(`telemetry: ${parsed.error}\n\n${TELEMETRY_USAGE}`);
    return EXIT_USAGE;
  }
  if (parsed.command.kind === 'help') {
    out(TELEMETRY_USAGE);
    return 0;
  }
  const retentionDays = telemetryRetentionDaysFromEnv(process.env.TELEMETRY_RETENTION_DAYS);
  if (retentionDays instanceof Error) {
    err(`telemetry: ${retentionDays.message}\n`);
    return EXIT_USAGE;
  }
  const url = process.env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL;
  const database = createDatabase(url);
  try {
    return await runTelemetryCommand(parsed.command, {
      heat: createTelemetryHeatRepository(database.db),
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
    // Only a failing pool shutdown can get here (runTelemetryCommand never throws).
    err(`error: ${safeErrorMessage(error)}\n`);
    process.exitCode = EXIT_ERROR;
  },
);
