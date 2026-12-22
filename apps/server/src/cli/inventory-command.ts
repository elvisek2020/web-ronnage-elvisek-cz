/**
 * The inventory operator CLI without I/O wiring (M5, ADR 0027, docs/milestones/M5.md §6.7):
 * argument parsing, the three READ-ONLY commands and the output format. `inventory.ts` binds it to
 * PostgreSQL and the process streams; tests bind it to fakes.
 *
 * Character names come from players: everything printed passes `terminalSafe`.
 */
import { parseArgs } from 'node:util';
import { EQUIP_SLOTS } from '@ronnage/content-schema';
import { parseSlotKey, type InventorySnapshot } from '@ronnage/shared';
import type {
  InventoryAdminRepository,
  InventoryCharacterRef,
  InventoryVerifyResult,
  LedgerRecord,
} from '../inventory/types';
import { safeErrorMessage } from './moderation-command';
import { isoMinute, parseIntInRange, terminalSafe, terminalSafeJson } from './reports-command';

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;

export const DEFAULT_LEDGER_LIMIT = 50;
export const LEDGER_LIMIT_MAX = 1000;

export const INVENTORY_USAGE = `Usage: inventory <command> [options]   (read-only)

Commands:
  show   <character name|id> [--json]          bag, paper doll and money (no starter kit grant)
  ledger <character> [--limit N] [--json]      newest ledger rows (default ${DEFAULT_LEDGER_LIMIT}, max ${LEDGER_LIMIT_MAX})
  verify [<character>] [--json]                ledger sums == held items and money
                                               (every character with ledger rows when omitted)

Environment: DATABASE_URL (default postgres://ronnage:ronnage@localhost:5432/ronnage),
CONTENT_BUNDLE (optional, item names; default content/dist/content.bundle.json).
Exit codes: 0 ok, 1 error or a verify mismatch, 2 usage.
`;

/** Item id → display name (from the content bundle when readable). */
export type ItemNameOf = (itemId: string) => string | undefined;

export interface InventoryCliDeps {
  readonly admin: InventoryAdminRepository;
  /** `character.starter_kit_at` (not part of the admin repository; the CLI queries it itself). */
  readonly starterKitAt: (characterId: string) => Promise<Date | null>;
  readonly itemName: ItemNameOf;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

export type InventoryCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'show'; readonly ref: string; readonly json: boolean }
  | {
      readonly kind: 'ledger';
      readonly ref: string;
      readonly limit: number;
      readonly json: boolean;
    }
  | { readonly kind: 'verify'; readonly ref: string | null; readonly json: boolean };

export type InventoryParseResult =
  | { readonly ok: true; readonly command: InventoryCommand }
  | { readonly ok: false; readonly error: string };

const usageError = (error: string): InventoryParseResult => ({ ok: false, error });

const ALLOWED_OPTIONS: Record<Exclude<InventoryCommand['kind'], 'help'>, readonly string[]> = {
  show: ['json'],
  ledger: ['limit', 'json'],
  verify: ['json'],
};

/** `argv` without `node script` → a command, or a usage error message. Never throws. */
export function parseInventoryArgs(argv: readonly string[]): InventoryParseResult {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        limit: { type: 'string' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    return usageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  if (values.help === true) return { ok: true, command: { kind: 'help' } };
  const [name, ...rest] = positionals;
  if (name === undefined) return usageError('missing command');
  if (name === 'help') return { ok: true, command: { kind: 'help' } };
  if (!Object.hasOwn(ALLOWED_OPTIONS, name)) return usageError(`unknown command: ${name}`);
  const kind = name as keyof typeof ALLOWED_OPTIONS;
  for (const option of Object.keys(values)) {
    if (!ALLOWED_OPTIONS[kind].includes(option)) {
      return usageError(`${kind} does not accept --${option}`);
    }
  }
  const json = values.json === true;
  const ref = rest.join(' ').trim();
  switch (kind) {
    case 'show':
      if (ref.length === 0) return usageError('show needs a character name or id');
      return { ok: true, command: { kind, ref, json } };
    case 'ledger': {
      if (ref.length === 0) return usageError('ledger needs a character name or id');
      let limit = DEFAULT_LEDGER_LIMIT;
      if (values.limit !== undefined) {
        const parsedLimit = parseIntInRange(values.limit, 1, LEDGER_LIMIT_MAX);
        if (parsedLimit === null) return usageError(`--limit must be 1-${LEDGER_LIMIT_MAX}`);
        limit = parsedLimit;
      }
      return { ok: true, command: { kind, ref, limit, json } };
    }
    case 'verify':
      return { ok: true, command: { kind, ref: ref.length > 0 ? ref : null, json } };
  }
}

// --- formatting -----------------------------------------------------------------------------

const itemLabel = (itemId: string, itemName: ItemNameOf): string => {
  const name = itemName(itemId);
  return name ? `${terminalSafe(name)} (${terminalSafe(itemId)})` : terminalSafe(itemId);
};

export function characterLine(ref: InventoryCharacterRef): string {
  // M4.11 (ADR 0042): a deleted character keeps its items and ledger; mark it.
  const deleted = ref.deletedAt ? ` (deleted ${isoMinute(ref.deletedAt)})` : '';
  return `${terminalSafe(ref.name)}${deleted}  ${ref.id}  ${terminalSafe(ref.classId)}  level ${ref.level}`;
}

/** Human-readable inventory: header, paper doll (every slot), bag places in order, money. */
export function formatShow(
  ref: InventoryCharacterRef,
  snapshot: InventorySnapshot,
  starterKitAt: Date | null,
  itemName: ItemNameOf,
): string {
  const lines = [characterLine(ref)];
  lines.push(`revision ${snapshot.revision}   money ${snapshot.currency}`);
  lines.push(`starter kit ${starterKitAt ? isoMinute(starterKitAt) : 'not granted yet'}`);
  lines.push('', 'Equipment:');
  for (const slot of EQUIP_SLOTS) {
    const item = snapshot.items.find((entry) => entry.slot === `equip:${slot}`);
    lines.push(`  ${slot.padEnd(10)}  ${item ? itemLabel(item.itemId, itemName) : '-'}`);
  }
  const bag = snapshot.items.filter((item) => parseSlotKey(item.slot)?.kind === 'bag');
  lines.push('', `Bag (${bag.length} used):`);
  if (bag.length === 0) lines.push('  (empty)');
  for (const item of bag) {
    const qty = item.qty > 1 ? `${item.qty}× ` : '';
    lines.push(`  ${item.slot.padEnd(7)}  ${qty}${itemLabel(item.itemId, itemName)}`);
  }
  const other = snapshot.items.filter((item) => parseSlotKey(item.slot) === null);
  if (other.length > 0) {
    lines.push('', 'Unknown slots:');
    for (const item of other) {
      lines.push(`  ${terminalSafe(item.slot)}  ${item.qty}× ${terminalSafe(item.itemId)}`);
    }
  }
  return lines.join('\n') + '\n';
}

export function ledgerToJson(record: LedgerRecord): Record<string, unknown> {
  return {
    id: record.id,
    txId: record.txId,
    createdAt: record.createdAt.toISOString(),
    reason: record.reason,
    op: record.op,
    instanceId: record.instanceId,
    itemId: record.itemId,
    qtyDelta: record.qtyDelta,
    currencyDelta: record.currencyDelta,
    fromSlot: record.fromSlot,
    toSlot: record.toSlot,
    sourceRef: record.sourceRef,
  };
}

const signed = (value: number): string => (value > 0 ? `+${value}` : String(value));

export function formatLedger(records: readonly LedgerRecord[], itemName: ItemNameOf): string {
  if (records.length === 0) return 'No ledger rows.\n';
  const lines = records.map((record) => {
    const what =
      record.op === 'currency'
        ? `money ${signed(record.currencyDelta)}`
        : `${record.itemId ? itemLabel(record.itemId, itemName) : '-'}${
            record.qtyDelta !== 0 ? ` ${signed(record.qtyDelta)}` : ''
          }`;
    const slots =
      record.fromSlot || record.toSlot
        ? `  ${record.fromSlot ?? '-'} -> ${record.toSlot ?? '-'}`
        : '';
    const source = record.sourceRef ? `  [${terminalSafe(record.sourceRef)}]` : '';
    return `${isoMinute(record.createdAt)}  tx ${record.txId.slice(0, 8)}  ${record.reason.padEnd(11)}  ${record.op.padEnd(8)}  ${what}${slots}${source}`;
  });
  return lines.join('\n') + '\n';
}

export function formatVerify(results: readonly InventoryVerifyResult[]): string {
  if (results.length === 0) return 'No characters with ledger rows.\n';
  const lines: string[] = [];
  for (const result of results) {
    lines.push(`${result.ok ? 'ok      ' : 'MISMATCH'}  ${characterLine(result.character)}`);
    for (const mismatch of result.mismatches) {
      lines.push(
        `          ${terminalSafe(mismatch.itemId)}: ledger ${mismatch.ledger}, held ${mismatch.held}`,
      );
    }
  }
  const bad = results.filter((result) => !result.ok).length;
  lines.push(`${results.length} checked, ${bad} mismatching`);
  return lines.join('\n') + '\n';
}

// --- commands -------------------------------------------------------------------------------

async function resolve(deps: InventoryCliDeps, ref: string): Promise<InventoryCharacterRef | null> {
  const found = await deps.admin.findCharacter(ref);
  if (!found) deps.err(`No character matches "${terminalSafe(ref)}".\n`);
  return found;
}

async function execute(command: InventoryCommand, deps: InventoryCliDeps): Promise<number> {
  switch (command.kind) {
    case 'help':
      deps.out(INVENTORY_USAGE);
      return EXIT_OK;

    case 'show': {
      const ref = await resolve(deps, command.ref);
      if (!ref) return EXIT_ERROR;
      const snapshot = await deps.admin.snapshot(ref.id);
      if (!snapshot) {
        deps.err(`Character ${ref.id} disappeared.\n`);
        return EXIT_ERROR;
      }
      const starterKitAt = await deps.starterKitAt(ref.id);
      if (command.json) {
        deps.out(
          terminalSafeJson({
            character: ref,
            starterKitAt: starterKitAt?.toISOString() ?? null,
            ...snapshot,
          }) + '\n',
        );
      } else {
        deps.out(formatShow(ref, snapshot, starterKitAt, deps.itemName));
      }
      return EXIT_OK;
    }

    case 'ledger': {
      const ref = await resolve(deps, command.ref);
      if (!ref) return EXIT_ERROR;
      const records = await deps.admin.ledger(ref.id, command.limit);
      deps.out(
        command.json
          ? terminalSafeJson(records.map(ledgerToJson)) + '\n'
          : `${characterLine(ref)}\n${formatLedger(records, deps.itemName)}`,
      );
      return EXIT_OK;
    }

    case 'verify': {
      let results: InventoryVerifyResult[];
      if (command.ref !== null) {
        const ref = await resolve(deps, command.ref);
        if (!ref) return EXIT_ERROR;
        results = await deps.admin.verify(ref.id);
      } else {
        results = await deps.admin.verify();
      }
      deps.out(command.json ? terminalSafeJson(results) + '\n' : formatVerify(results));
      return results.every((result) => result.ok) ? EXIT_OK : EXIT_ERROR;
    }
  }
}

/** Runs a parsed command; never throws (errors print a reduced message and return 1). */
export async function runInventoryCommand(
  command: InventoryCommand,
  deps: InventoryCliDeps,
): Promise<number> {
  try {
    return await execute(command, deps);
  } catch (error) {
    deps.err(`error: ${safeErrorMessage(error)}\n`);
    return EXIT_ERROR;
  }
}

/** Parses and runs `argv` (usage errors print the usage and return 2). */
export async function runInventoryCli(
  argv: readonly string[],
  deps: InventoryCliDeps,
): Promise<number> {
  const parsed = parseInventoryArgs(argv);
  if (!parsed.ok) {
    deps.err(`inventory: ${parsed.error}\n\n${INVENTORY_USAGE}`);
    return EXIT_USAGE;
  }
  return runInventoryCommand(parsed.command, deps);
}

/**
 * Item names from a parsed content bundle (`items[id].name_key` → Czech text; currency too).
 * Unknown ids → undefined (the CLI prints the id).
 */
export function itemNamesOf(bundle: {
  items: Readonly<Record<string, { name_key: string }>>;
  balance: { currency: { id: string; name_key: string } };
  i18n: { cs: Readonly<Record<string, string>> };
}): ItemNameOf {
  return (itemId) => {
    const key =
      itemId === bundle.balance.currency.id
        ? bundle.balance.currency.name_key
        : Object.hasOwn(bundle.items, itemId)
          ? bundle.items[itemId]?.name_key
          : undefined;
    if (key === undefined || !Object.hasOwn(bundle.i18n.cs, key)) return undefined;
    return bundle.i18n.cs[key];
  };
}
