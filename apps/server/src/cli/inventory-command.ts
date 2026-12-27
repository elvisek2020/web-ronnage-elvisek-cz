/**
 * The inventory operator CLI without I/O wiring (M5, ADR 0027, docs/milestones/M5.md §6.7):
 * argument parsing, the four READ-ONLY commands and the output format. `inventory.ts` binds it to
 * PostgreSQL and the process streams; tests bind it to fakes.
 *
 * Character names come from players: everything printed passes `terminalSafe`.
 */
import { parseArgs } from 'node:util';
import { EQUIP_SLOTS } from '@ronnage/content-schema';
import { parseSlotKey, type ChestKind, type InventorySnapshot } from '@ronnage/shared';
import {
  LEDGER_REASONS,
  type ChestsRecord,
  type ChestVerifyResult,
  type EconomyData,
  type EconomyFlow,
  type EconomyItem,
  type InventoryAdminRepository,
  type InventoryCharacterRef,
  type InventoryVerifyReport,
  type LedgerReason,
  type LedgerRecord,
} from '../inventory/types';
import { safeErrorMessage } from './moderation-command';
import { isoMinute, parseIntInRange, terminalSafe, terminalSafeJson } from './reports-command';
import { parseTimeArg } from './telemetry-command';

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;

export const DEFAULT_LEDGER_LIMIT = 50;
export const LEDGER_LIMIT_MAX = 1000;
/** Default range of `economy` (M6). */
export const DEFAULT_ECONOMY_SINCE = '7d';
/** Rows of the two item lists of `economy`. */
export const ECONOMY_TOP = 10;

export const INVENTORY_USAGE = `Usage: inventory <command> [options]   (read-only)

Commands:
  show   <character name|id> [--json]          bag, paper doll, money and both chests (no starter kit grant)
  ledger <character> [--limit N] [--reason R] [--chest own|shared] [--json]
                                               newest ledger rows (default ${DEFAULT_LEDGER_LIMIT}, max ${LEDGER_LIMIT_MAX}),
                                               --reason = only one of: ${LEDGER_REASONS.slice(0, 7).join(', ')},
                                               ${LEDGER_REASONS.slice(7).join(', ')};
                                               --chest = every row of that chest, also those of the
                                               other characters of the account
  verify [<character>] [--json]                ledger sums == held items and money, of the character
                                               and its chests; chest transactions add up to zero
                                               (all characters, chests and transactions when omitted)
  economy [--since <7d|24h|ISO>] [--json]      money in and out per reason, sink ratio, top ${ECONOMY_TOP} bought
                                               and sold items of all players (default ${DEFAULT_ECONOMY_SINCE});
                                               the money of the server's bots is one extra line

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
  /** Wall clock in epoch ms (`economy --since`); default `Date.now`. */
  readonly now?: () => number;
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
      /** M6: only rows of this ledger reason; null = all. */
      readonly reason: LedgerReason | null;
      /** M6.5: the rows of this chest instead of those the character wrote; null = the latter. */
      readonly chest: ChestKind | null;
      readonly json: boolean;
    }
  | { readonly kind: 'economy'; readonly since: Date; readonly json: boolean }
  | { readonly kind: 'verify'; readonly ref: string | null; readonly json: boolean };

export type InventoryParseResult =
  | { readonly ok: true; readonly command: InventoryCommand }
  | { readonly ok: false; readonly error: string };

const usageError = (error: string): InventoryParseResult => ({ ok: false, error });

const ALLOWED_OPTIONS: Record<Exclude<InventoryCommand['kind'], 'help'>, readonly string[]> = {
  show: ['json'],
  ledger: ['limit', 'reason', 'chest', 'json'],
  verify: ['json'],
  economy: ['since', 'json'],
};

/** `argv` without `node script` → a command, or a usage error message. Never throws. */
export function parseInventoryArgs(
  argv: readonly string[],
  nowMs: number = Date.now(),
): InventoryParseResult {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        limit: { type: 'string' },
        reason: { type: 'string' },
        chest: { type: 'string' },
        since: { type: 'string' },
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
      const reason = LEDGER_REASONS.find((known) => known === values.reason) ?? null;
      if (values.reason !== undefined && reason === null) {
        return usageError(`--reason must be one of ${LEDGER_REASONS.join(', ')}`);
      }
      const chest = values.chest ?? null;
      if (chest !== null && chest !== 'own' && chest !== 'shared') {
        return usageError('--chest must be own or shared');
      }
      return { ok: true, command: { kind, ref, limit, reason, chest, json } };
    }
    case 'verify':
      return { ok: true, command: { kind, ref: ref.length > 0 ? ref : null, json } };
    case 'economy': {
      if (ref.length > 0) return usageError('economy covers all characters and takes no name');
      const since = parseTimeArg(values.since ?? DEFAULT_ECONOMY_SINCE, nowMs);
      if (since === null) {
        return usageError('--since must be like 7d, 24h, 90m or an ISO date/time');
      }
      return { ok: true, command: { kind, since, json } };
    }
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

/** An account in the output: never an e-mail, never the whole id. */
const accountLabel = (accountId: string): string => accountId.slice(0, 8);

function placeLines(
  items: InventorySnapshot['items'],
  itemName: ItemNameOf,
  width: number,
): string[] {
  if (items.length === 0) return ['  (empty)'];
  return items.map((item) => {
    const qty = item.qty > 1 ? `${item.qty}× ` : '';
    return `  ${item.slot.padEnd(width)}  ${qty}${itemLabel(item.itemId, itemName)}`;
  });
}

/** M6.5: both chests, the shared one with its account and money. */
export function formatChests(chests: ChestsRecord, itemName: ItemNameOf): string {
  const lines: string[] = [];
  const titles = {
    own: 'Chest',
    shared: `Shared chest (account ${accountLabel(chests.accountId)})`,
  };
  for (const kind of ['own', 'shared'] as const) {
    const chest = chests[kind];
    if (!chest) {
      lines.push('', `${titles[kind]}: never opened`);
      continue;
    }
    const money = kind === 'shared' ? `   money ${chest.currency}` : '';
    lines.push(
      '',
      `${titles[kind]}, ${chest.items.length} used, revision ${chest.revision}${money}:`,
    );
    lines.push(...placeLines(chest.items, itemName, 8));
  }
  return lines.join('\n') + '\n';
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
    const step = snapshot.buckles?.[slot];
    const buckle = step === undefined ? '' : `  buckle ${step}`; // V3
    lines.push(`  ${slot.padEnd(10)}  ${item ? itemLabel(item.itemId, itemName) : '-'}${buckle}`);
  }
  const bag = snapshot.items.filter((item) => parseSlotKey(item.slot)?.kind === 'bag');
  lines.push('', `Bag (${bag.length} used):`, ...placeLines(bag, itemName, 7));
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
    chest: record.chest,
    characterName: record.characterName,
  };
}

const signed = (value: number): string => (value > 0 ? `+${value}` : String(value));

/** `who` (M6.5): the rows are of one chest, so say which character of the account did it. */
export function formatLedger(
  records: readonly LedgerRecord[],
  itemName: ItemNameOf,
  who = false,
): string {
  if (records.length === 0) return 'No ledger rows.\n';
  // The column is there only where a chest is.
  const chests = records.some((record) => record.chest !== null);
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
    const side = chests ? `${(record.chest ? `chest ${record.chest}` : '').padEnd(12)}  ` : '';
    const name = who ? `  by ${terminalSafe(record.characterName ?? record.characterId)}` : '';
    return `${isoMinute(record.createdAt)}  tx ${record.txId.slice(0, 8)}  ${record.reason.padEnd(12)}  ${record.op.padEnd(8)}  ${side}${what}${slots}${source}${name}`;
  });
  return lines.join('\n') + '\n';
}

const chestLine = (chest: ChestVerifyResult): string => {
  const of =
    chest.kind === 'own'
      ? `chest of ${chest.character ? characterLine(chest.character) : '?'}`
      : `shared chest of account ${accountLabel(chest.accountId ?? '?')}`;
  return `${of}  ${chest.chestId}`;
};

export function formatVerify(report: InventoryVerifyReport): string {
  const { characters, chests, transactions } = report;
  if (characters.length === 0 && chests.length === 0) return 'No characters with ledger rows.\n';
  const lines: string[] = [];
  const add = (result: Pick<ChestVerifyResult, 'ok' | 'mismatches'>, what: string): void => {
    lines.push(`${result.ok ? 'ok      ' : 'MISMATCH'}  ${what}`);
    for (const { itemId, ledger, held } of result.mismatches) {
      lines.push(`          ${terminalSafe(itemId)}: ledger ${ledger}, held ${held}`);
    }
  };
  for (const result of characters) add(result, characterLine(result.character));
  for (const chest of chests) add(chest, chestLine(chest));
  for (const { txId, characterId, sums } of transactions.broken) {
    lines.push(`MISMATCH  chest transaction ${txId} of ${characterId}`);
    for (const { itemId, sum } of sums) {
      lines.push(`          ${terminalSafe(itemId)}: adds up to ${signed(sum)} instead of 0`);
    }
  }
  const bad = (list: ReadonlyArray<{ ok: boolean }>) => list.filter((entry) => !entry.ok).length;
  lines.push(`${characters.length} checked, ${bad(characters)} mismatching`);
  if (chests.length > 0) lines.push(`${chests.length} chests checked, ${bad(chests)} mismatching`);
  if (transactions.checked > 0) {
    lines.push(
      `${transactions.checked} chest transactions checked, ${transactions.broken.length} not adding up to zero`,
    );
  }
  return lines.join('\n') + '\n';
}

/** The report for `--json`: the account shortened like everywhere else. */
export function verifyToJson(report: InventoryVerifyReport): Record<string, unknown> {
  return {
    ...report,
    chests: report.chests.map(({ accountId, ...chest }) => ({
      ...chest,
      account: accountId === null ? null : accountLabel(accountId),
    })),
  };
}

// --- economy (M6, ADR 0050) -------------------------------------------------------------------

export interface EconomyReport {
  readonly since: Date;
  readonly flows: readonly EconomyFlow[];
  readonly in: number;
  readonly out: number;
  /**
   * Money taken out ÷ money brought in, 3 decimals; null without income. A buy-back only undoes a
   * sale, so its money is taken off both sides (selling and taking back in circles is no sink).
   */
  readonly sinkRatio: number | null;
  readonly bought: ReadonlyArray<{ itemId: string; qty: number; transactions: number }>;
  /** `takenBack` = pieces of the item bought back in the same range. */
  readonly sold: ReadonlyArray<{
    itemId: string;
    qty: number;
    transactions: number;
    takenBack: number;
  }>;
  /** M4.19: money of the server's bots, in no other number; null = they moved none. */
  readonly bots: EconomyData['bots'];
}

export function economyReportOf(since: Date, { flows, items, bots }: EconomyData): EconomyReport {
  const sum = (side: 'in' | 'out') => flows.reduce((total, flow) => total + flow[side], 0);
  const moneyIn = sum('in');
  const moneyOut = sum('out');
  const undone = flows.find((flow) => flow.reason === 'shop_buyback')?.out ?? 0;
  const income = moneyIn - undone;
  const top = (reason: EconomyItem['reason']) =>
    items
      .filter((item) => item.reason === reason)
      .sort((a, b) => b.qty - a.qty || (a.itemId < b.itemId ? -1 : 1))
      .slice(0, ECONOMY_TOP);
  const takenBack = new Map(
    items.filter((i) => i.reason === 'shop_buyback').map((i) => [i.itemId, i.qty]),
  );
  return {
    since,
    flows: [...flows].sort((a, b) => b.in + b.out - (a.in + a.out)),
    in: moneyIn,
    out: moneyOut,
    sinkRatio: income > 0 ? Math.round(((moneyOut - undone) / income) * 1000) / 1000 : null,
    bought: top('shop_buy').map(({ itemId, qty, transactions }) => ({ itemId, qty, transactions })),
    sold: top('shop_sell').map(({ itemId, qty, transactions }) => ({
      itemId,
      qty,
      transactions,
      takenBack: takenBack.get(itemId) ?? 0,
    })),
    bots,
  };
}

export function formatEconomy(report: EconomyReport, itemName: ItemNameOf): string {
  const lines = [`Economy since ${isoMinute(report.since)}`];
  // M4.19 (ADR 0064): apart, so that nobody takes it for the money of players.
  const bots = report.bots
    ? `Bots of the server (not counted above): in ${report.bots.in}, out ${report.bots.out}\n`
    : '';
  if (report.flows.length === 0) return `${lines[0]}: no money moved.\n${bots}`;
  const row = (name: string, moneyIn: number, moneyOut: number, transactions = '') =>
    `  ${name.padEnd(13)}${String(moneyIn).padStart(14)}${String(moneyOut).padStart(14)}${transactions.padStart(14)}`.trimEnd();
  lines.push(
    '',
    `  ${'reason'.padEnd(13)}${'in'.padStart(14)}${'out'.padStart(14)}${'transactions'.padStart(14)}`,
  );
  for (const flow of report.flows) {
    lines.push(row(flow.reason, flow.in, flow.out, String(flow.transactions)));
  }
  lines.push(row('total', report.in, report.out));
  lines.push(
    '',
    `Sink ratio ${report.sinkRatio === null ? '-' : report.sinkRatio.toFixed(2)} (money out / in, buy-backs taken off both sides)`,
  );
  const list = (title: string, rows: ReadonlyArray<{ itemId: string; text: string }>) => {
    lines.push('', title);
    if (rows.length === 0) lines.push('  (none)');
    for (const { itemId, text } of rows) lines.push(`  ${text}  ${itemLabel(itemId, itemName)}`);
  };
  const pieces = (qty: number, transactions: number) =>
    `${`${qty}×`.padStart(9)}  in ${String(transactions).padStart(5)} trades`;
  list(
    'Most bought:',
    report.bought.map((i) => ({ itemId: i.itemId, text: pieces(i.qty, i.transactions) })),
  );
  list(
    'Most sold (taken back):',
    report.sold.map((i) => ({
      itemId: i.itemId,
      text: `${pieces(i.qty, i.transactions)}  (${i.takenBack})`,
    })),
  );
  return lines.join('\n') + '\n' + (bots && `\n${bots}`);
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
      const chests = await deps.admin.chestsOf(ref.id);
      if (command.json) {
        deps.out(
          terminalSafeJson({
            character: ref,
            starterKitAt: starterKitAt?.toISOString() ?? null,
            ...snapshot,
            chests: chests && {
              account: accountLabel(chests.accountId),
              own: chests.own,
              shared: chests.shared,
            },
          }) + '\n',
        );
      } else {
        deps.out(
          formatShow(ref, snapshot, starterKitAt, deps.itemName) +
            (chests ? formatChests(chests, deps.itemName) : ''),
        );
      }
      return EXIT_OK;
    }

    case 'ledger': {
      const ref = await resolve(deps, command.ref);
      if (!ref) return EXIT_ERROR;
      const records = await deps.admin.ledger(
        ref.id,
        command.limit,
        command.reason ?? undefined,
        command.chest ?? undefined,
      );
      deps.out(
        command.json
          ? terminalSafeJson(records.map(ledgerToJson)) + '\n'
          : `${characterLine(ref)}\n${formatLedger(records, deps.itemName, command.chest !== null)}`,
      );
      return EXIT_OK;
    }

    case 'verify': {
      let report: InventoryVerifyReport;
      if (command.ref !== null) {
        const ref = await resolve(deps, command.ref);
        if (!ref) return EXIT_ERROR;
        report = await deps.admin.verify(ref.id);
      } else {
        report = await deps.admin.verify();
      }
      deps.out(command.json ? terminalSafeJson(verifyToJson(report)) + '\n' : formatVerify(report));
      return report.ok ? EXIT_OK : EXIT_ERROR;
    }

    case 'economy': {
      const report = economyReportOf(command.since, await deps.admin.economy(command.since));
      deps.out(
        command.json
          ? terminalSafeJson({ ...report, since: report.since.toISOString() }) + '\n'
          : formatEconomy(report, deps.itemName),
      );
      return EXIT_OK;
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
  const parsed = parseInventoryArgs(argv, deps.now?.());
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
