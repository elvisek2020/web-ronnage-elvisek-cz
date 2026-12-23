/**
 * Operator CLI for quest logs (M6.1, ADR 0051, docs/milestones/M6.1.md §7.5):
 *
 *   pnpm --filter @ronnage/server quests show <character name|id> [--json]          (dev, tsx)
 *   pnpm --filter @ronnage/server quests abandon <character> <quest.id> [--operator <label>]
 *   docker compose exec server node dist/quests.js show Bořivoj                    (production image)
 *
 * Reads DATABASE_URL (and CONTENT_BUNDLE for quest names, optional) only. Exit codes: 0 ok, 1 error or
 * refused, 2 usage. Logic and formatting live in quests-command.ts.
 */
import { questTextKey } from '@ronnage/content-schema';
import { loadContentBundle } from '../content';
import { createDatabase, createQuestAdminRepository } from '../persistence';
import { createInventoryAdminRepository } from '../persistence/inventory';
import { safeErrorMessage } from './moderation-command';
import {
  EXIT_ERROR,
  EXIT_USAGE,
  parseQuestsArgs,
  type QuestNameOf,
  QUESTS_USAGE,
  runQuestsCommand,
} from './quests-command';

/** Same defaults as `DATABASE_URL` / `CONTENT_BUNDLE` in config.ts. */
const DEFAULT_DATABASE_URL = 'postgres://ronnage:ronnage@localhost:5432/ronnage';
const DEFAULT_CONTENT_BUNDLE = 'content/dist/content.bundle.json';

const out = (text: string) => {
  process.stdout.write(text);
};
const err = (text: string) => {
  process.stderr.write(text);
};

/** Quest names from the content bundle; ids only when it is missing or unreadable. */
async function questNames(): Promise<QuestNameOf> {
  const path = process.env.CONTENT_BUNDLE?.trim() || DEFAULT_CONTENT_BUNDLE;
  try {
    const { cs } = (await loadContentBundle(path)).i18n;
    return (questId) => {
      const key = questTextKey(questId, 'name');
      return cs && Object.hasOwn(cs, key) ? cs[key] : undefined;
    };
  } catch {
    return () => undefined;
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseQuestsArgs(argv);
  if (!parsed.ok) {
    err(`quests: ${parsed.error}\n\n${QUESTS_USAGE}`);
    return EXIT_USAGE;
  }
  if (parsed.command.kind === 'help') {
    out(QUESTS_USAGE);
    return 0;
  }
  const questName = await questNames();
  const database = createDatabase(process.env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL);
  try {
    return await runQuestsCommand(parsed.command, {
      characters: createInventoryAdminRepository(database.db),
      quests: createQuestAdminRepository(database.db),
      questName,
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
    // Only a failing pool shutdown can get here (runQuestsCommand never throws).
    err(`error: ${safeErrorMessage(error)}\n`);
    process.exitCode = EXIT_ERROR;
  },
);
