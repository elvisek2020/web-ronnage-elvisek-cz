/**
 * Operator CLI for inventories (M5, ADR 0027, docs/milestones/M5.md §6.7), READ-ONLY:
 *
 *   pnpm --filter @ronnage/server inventory show <character name|id>          (dev, tsx)
 *   pnpm --filter @ronnage/server inventory ledger <character> [--limit N] [--reason R] [--chest own|shared] [--json]
 *   pnpm --filter @ronnage/server inventory verify [<character>]
 *   pnpm --filter @ronnage/server inventory economy [--since 7d] [--json]          (M6)
 *   docker compose exec server node dist/inventory.js show Bořivoj              (production image)
 *
 * Reads DATABASE_URL (and CONTENT_BUNDLE for item names, optional) only. Writes through
 * `process.stdout.write` / `process.stderr.write`. Exit codes: 0 ok, 1 error or `verify` found a
 * mismatch, 2 usage. Logic and formatting live in inventory-command.ts.
 */
import { eq } from 'drizzle-orm';
import { loadContentBundle } from '../content';
import { createDatabase, schema } from '../persistence';
import { createInventoryAdminRepository } from '../persistence/inventory';
import {
  EXIT_ERROR,
  EXIT_USAGE,
  INVENTORY_USAGE,
  itemNamesOf,
  parseInventoryArgs,
  runInventoryCommand,
  type ItemNameOf,
} from './inventory-command';
import { terminalSafe } from './reports-command';

/** Same defaults as `DATABASE_URL` / `CONTENT_BUNDLE` in config.ts. */
const DEFAULT_DATABASE_URL = 'postgres://ronnage:ronnage@localhost:5432/ronnage';
const DEFAULT_CONTENT_BUNDLE = 'content/dist/content.bundle.json';

const out = (text: string) => {
  process.stdout.write(text);
};
const err = (text: string) => {
  process.stderr.write(text);
};

/** Item names from the content bundle; ids only when it is missing or unreadable. */
async function itemNames(): Promise<ItemNameOf> {
  const path = process.env.CONTENT_BUNDLE?.trim() || DEFAULT_CONTENT_BUNDLE;
  try {
    return itemNamesOf(await loadContentBundle(path));
  } catch {
    return () => undefined;
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseInventoryArgs(argv);
  if (!parsed.ok) {
    err(`inventory: ${parsed.error}\n\n${INVENTORY_USAGE}`);
    return EXIT_USAGE;
  }
  if (parsed.command.kind === 'help') {
    out(INVENTORY_USAGE);
    return 0;
  }
  const itemName = await itemNames();
  const url = process.env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL;
  const database = createDatabase(url);
  try {
    const { db } = database;
    return await runInventoryCommand(parsed.command, {
      admin: createInventoryAdminRepository(db),
      async starterKitAt(characterId) {
        const [row] = await db
          .select({ at: schema.character.starterKitAt })
          .from(schema.character)
          .where(eq(schema.character.id, characterId));
        return row?.at ?? null;
      },
      itemName,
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
    // Only a failing pool shutdown can get here (runInventoryCommand never throws).
    err(`error: ${terminalSafe(error instanceof Error ? error.message : String(error))}\n`);
    process.exitCode = EXIT_ERROR;
  },
);
