/**
 * Operator CLI for events (M5.1, ADR 0033, docs/milestones/M5.1.md §4.3):
 *
 *   pnpm --filter @ronnage/server events status                          (dev, tsx)
 *   docker compose exec server node dist/events.js start event.ashen_raid (production image)
 *
 * Reads DATABASE_URL, EVENTS_SCHEDULE_ENABLED / EVENTS_POLL_INTERVAL_S (whether `status` shows the
 * schedule), WORLD_CLOCK_OFFSET_S (when a chain may start with the tide) and CONTENT_BUNDLE (the schedule, bounds and the next invasion when readable). `start`/`stop`/`xp` insert a row into `event_request`; the running server applies it
 * within EVENTS_POLL_INTERVAL_S and the CLI waits for the result (`--wait`). Writes through
 * `process.stdout.write` / `process.stderr.write`. Exit codes: 0 ok, 1 error/refused/timeout,
 * 2 usage. Logic and formatting live in events-command.ts.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { BooleanFlag } from '../config';
import { loadContentBundle } from '../content';
import { createDatabase, createEventRepository } from '../persistence';
import {
  EVENTS_USAGE,
  EXIT_ERROR,
  EXIT_USAGE,
  parseEventsArgs,
  runEventsCommand,
} from './events-command';
import { safeErrorMessage } from './moderation-command';

/** Same defaults as `DATABASE_URL` / `CONTENT_BUNDLE` in config.ts. */
const DEFAULT_DATABASE_URL = 'postgres://ronnage:ronnage@localhost:5432/ronnage';
/**
 * Without CONTENT_BUNDLE: the image layout (`content/dist/…` next to `dist/`), then the repository
 * layout when run through `pnpm --filter @ronnage/server events` (cwd apps/server).
 */
const DEFAULT_CONTENT_BUNDLES = [
  'content/dist/content.bundle.json',
  '../../content/dist/content.bundle.json',
];

const out = (text: string) => {
  process.stdout.write(text);
};
const err = (text: string) => {
  process.stderr.write(text);
};

async function readContent(): Promise<ContentBundle | null> {
  const configured = process.env.CONTENT_BUNDLE?.trim();
  for (const path of configured ? [configured] : DEFAULT_CONTENT_BUNDLES) {
    try {
      return await loadContentBundle(path);
    } catch {
      // Try the next location; unreadable everywhere = names and schedule omitted.
    }
  }
  return null;
}

/**
 * Whether the server evaluates the schedule: EVENTS_SCHEDULE_ENABLED (same parsing as config.ts,
 * an invalid value counts as the default) and EVENTS_POLL_INTERVAL_S > 0 (0 = no schedule). In
 * production the CLI runs inside the server container, so it sees the server's values.
 */
function scheduleEnabledFromEnv(env: NodeJS.ProcessEnv): boolean {
  const flag = BooleanFlag(true).safeParse(env.EVENTS_SCHEDULE_ENABLED);
  const poll = env.EVENTS_POLL_INTERVAL_S?.trim();
  const pollOff = poll !== undefined && poll !== '' && Number(poll) === 0;
  return (flag.success ? flag.data : true) && !pollOff;
}

/** WORLD_CLOCK_OFFSET_S as the server reads it; anything it would refuse counts as 0. */
function worldClockOffsetMs({ WORLD_CLOCK_OFFSET_S }: NodeJS.ProcessEnv): number {
  const seconds = Number(WORLD_CLOCK_OFFSET_S?.trim() ?? 0);
  return Number.isInteger(seconds) && seconds > 0 && seconds <= 86_400 ? seconds * 1000 : 0;
}

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseEventsArgs(argv);
  if (!parsed.ok) {
    err(`events: ${parsed.error}\n\n${EVENTS_USAGE}`);
    return EXIT_USAGE;
  }
  if (parsed.command.kind === 'help') {
    out(EVENTS_USAGE);
    return 0;
  }
  const content = await readContent();
  const url = process.env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL;
  const database = createDatabase(url);
  try {
    return await runEventsCommand(parsed.command, {
      repository: createEventRepository(database.db),
      content,
      now: Date.now,
      worldClockOffsetMs: worldClockOffsetMs(process.env),
      scheduleEnabled: scheduleEnabledFromEnv(process.env),
      out,
      err,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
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
    // Only a failing pool shutdown can get here (runEventsCommand never throws).
    err(`error: ${safeErrorMessage(error)}\n`);
    process.exitCode = EXIT_ERROR;
  },
);
