/**
 * M6.1 E2E scenario `quest` (docs/milestones/M6.1.md §15, ADR 0051): the constants and pure helpers of
 * `quest-scenario.ts`. The numbers mirror content/ (quest.test.ts compares them).
 */
import { randomBytes, randomInt } from 'node:crypto';
import type { QuestEntry } from '@ronnage/protocol';
import { parseCliJson, splitCommandLine } from './chat';
import type { E2ePlayer } from './config';
import { inventoryCommand } from './events';

/** Env: the quest CLI (`quests`); default derived from RONNAGE_E2E_INVENTORY_CMD. */
export const E2E_QUESTS_CMD_ENV = 'RONNAGE_E2E_QUESTS_CMD';

/**
 * RONNAGE_E2E_QUESTS_CMD split into argv, else the inventory command (M5.1) with its last word
 * `inventory` → `quests` or `…/inventory.js` → `…/quests.js`, so a compose setting needs no second
 * variable. Pure (reads only `env`).
 */
export function questsCommand(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env[E2E_QUESTS_CMD_ENV]?.trim();
  const argv = raw ? splitCommandLine(raw) : inventoryCommand(env);
  if (raw) return argv;
  const last = argv.at(-1) ?? '';
  const quests = last.replace(/(^|\/)inventory(\.[cm]?[jt]s)?$/, '$1quests$2');
  if (quests === last) {
    throw new Error(`cannot derive the quests CLI from "${last}": set ${E2E_QUESTS_CMD_ENV}`);
  }
  return [...argv.slice(0, -1), quests];
}

/** Content the scenario relies on (checked against the YAML by quest.test.ts). */
export const QUEST_CONTENT = {
  matej: { id: 'npc.reeve_matej', x: 63, z: 132 },
  hynek: { id: 'npc.guard_hynek', x: 86, z: 137 },
  miluna: { id: 'npc.beekeeper_miluna', x: 88, z: 86 },
  vesna: { id: 'npc.herbalist_vesna', x: 54.5, z: 118 },
  /** Matěj → talk to Vesna → Hynek. */
  first: { id: 'quest.first_steps', xp: 40, gold: 5, item: 'item.healing_draught', qty: 2 },
  /** Hynek → 5 longears → Miluna. */
  honey: { id: 'quest.honey_meadow', mob: 'mob.field_longear', kills: 5, xp: 80 },
  /** Miluna → 4 points of `wild_thyme` → Vesna. */
  thyme: {
    id: 'quest.smoke_and_thyme',
    object: 'wild_thyme',
    uses: 4,
    points: [
      { x: 84, z: 74 },
      { x: 72, z: 82 },
      { x: 66, z: 66 },
      { x: 78, z: 60 },
    ],
  },
  /** Hynek → the ford → 6 wolves → Hynek; the class weapon needs one place in the bag. */
  wolves: {
    id: 'quest.wolves_beyond_ford',
    mobs: ['mob.grey_wolf', 'mob.greyfang_elder'],
    kills: 6,
    reward: 'item.iron_studded_club',
    ford: { x: 114, z: 95 },
    meadow: { x: 190, z: 62 },
  },
  /** Board of Matěj: `perDay` of these a day, and how many one may take. */
  board: {
    perDay: 3,
    maxPerDay: 5,
    contracts: [
      { id: 'contract.wolf_watch', level: 2 },
      { id: 'contract.weaver_nests', level: 3 },
      { id: 'contract.boar_fields', level: 3 },
      { id: 'contract.stone_road', level: 4 },
      { id: 'contract.market_furs', level: 2 },
    ],
  },
  /** Not stackable, class of the player: fills the bag. */
  filler: 'item.oak_cudgel',
} as const;

/** Limits (ms unless noted). */
export const QUEST_LIMITS = {
  /** Walk of at most 40 m plus the dialogue. */
  talk: 20_000,
  /** A hand-in: transaction, `quest_completed`. */
  handIn: 6_000,
  /** One kill including the way and a respawn (mobs come back after 10–30 s). */
  kill: 60_000,
  /** Out of combat: `balance.regen.out_of_combat_s` 8 s and a little more. */
  calm: 9_500,
  /** Channel `use_s` 2 s plus the answer. */
  use: 5_000,
  /** `quest_accept` 3/s, `quest_turn_in` and `quest_abandon` 2/s. */
  pace: 600,
  /** Counters are written at most this long after the kill. */
  counters: 5_000,
} as const;

/** A fresh warden on the reserved `.test` domain ("Poutnik" + 7 letters). */
export function freshQuestPlayer(random: (n: number) => number = randomInt): E2ePlayer {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  let suffix = '';
  for (let i = 0; i < 7; i++) suffix += letters[random(letters.length)];
  return {
    label: 'Q',
    email: `e2e-quest-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Poutnik${suffix}`,
    classId: 'class.warden',
  };
}

/** `quests show <character> --json` as a view (quests only in `done`), and the unpaid ones. */
export function questsFromCli(stdout: string): {
  active: QuestEntry[];
  done: string[];
  unpaid: string[];
} {
  const document = parseCliJson(stdout) as {
    active?: QuestEntry[];
    done?: { questId: string; period: string; xpApplied: boolean }[];
  } | null;
  if (!document || !Array.isArray(document.active) || !Array.isArray(document.done)) {
    throw new Error('quests show --json: expected {active, done}');
  }
  return {
    active: document.active,
    done: document.done.filter((row) => row.period === '').map((row) => row.questId),
    unpaid: document.done.filter((row) => !row.xpApplied).map((row) => row.questId),
  };
}

/** Transactions per quest in `inventory ledger <character> --json`: source_ref → distinct tx ids. */
export function questRewardTransactions(stdout: string): Record<string, number> {
  const document = parseCliJson(stdout);
  if (!Array.isArray(document)) throw new Error('inventory ledger --json: expected an array');
  const transactions = new Map<string, Set<string>>();
  for (const row of document as Record<string, unknown>[]) {
    if (row.reason !== 'quest_reward') continue;
    const source = String(row.sourceRef);
    transactions.set(source, (transactions.get(source) ?? new Set()).add(String(row.txId)));
  }
  return Object.fromEntries([...transactions].map(([source, ids]) => [source, ids.size]));
}
