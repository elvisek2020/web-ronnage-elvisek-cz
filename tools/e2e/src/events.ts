/**
 * M5.1 helpers of the E2E scenario `events` (docs/milestones/M5.1.md §11): the content it relies
 * on, env settings of the operator CLIs, fresh identities and checks of received event messages
 * and CLI output. Pure (no I/O), so `events.test.ts` covers them.
 */
import { randomBytes, randomInt } from 'node:crypto';
import type { EventRewardMessage, EventStateMessage } from '@ronnage/protocol';
import { parseCliJson, splitCommandLine } from './chat';
import type { E2ePlayer } from './config';

/** Env: the operator CLI `events` (arguments are appended). */
export const E2E_EVENTS_CMD_ENV = 'RONNAGE_E2E_EVENTS_CMD';
/** Env: the operator CLI `inventory` (read-only ledger check). */
export const E2E_INVENTORY_CMD_ENV = 'RONNAGE_E2E_INVENTORY_CMD';

export const DEFAULT_EVENTS_CMD = 'npx --yes pnpm@12.30.1 --filter @ronnage/server events';
export const DEFAULT_INVENTORY_CMD = 'npx --yes pnpm@12.30.1 --filter @ronnage/server inventory';

/** Content the scenario relies on (content/events.yaml `event.gate_drill`, content/mobs). */
export const EVENTS_CONTENT = {
  drill: 'event.gate_drill',
  drillNameKey: 'event.gate_drill.name',
  /** The drill's single wave: two whelps. */
  drillMobs: 2,
  whelp: 'mob.ashen_whelp',
  /** `xp` of mob.ashen_whelp (level 2): the level factor is 1 for characters of level 1–4. */
  whelpXp: 20,
  /** `reward` of event.gate_drill (no item roll). */
  reward: { xp: 50, sp: 5, currency: 20 },
  /** Inside the east gate (96, 136), where the drill's whelps come through. */
  gateInside: { x: 90, z: 138 },
} as const;

/** M4.16 scenario `raid` (content/events.yaml `event.ashen_raid`, `reward.by_level`). */
export const RAID_CONTENT = {
  id: 'event.ashen_raid',
  waves: 3,
  xpShare: 0.04,
  minXp: 30,
  /** Gold by level, level 1 first. */
  gold: [
    10, 12, 15, 20, 27, 36, 48, 60, 75, 95, 120, 145, 170, 195, 230, 280, 345, 400, 440, 440, 440,
    440, 440,
  ],
} as const;
export const RAID_LIMITS = {
  /** announce_s 60 + a poll of slack. */
  running: 75_000,
  /** Two or three blows of a beginner on a whelp. */
  eligible: 90_000,
  /** The rest of the raid, every mob one blow of the GM. */
  fight: 240_000,
} as const;

/** What the raid pays to a character of `level` that needs `xpToNext` for the next one. Pure. */
export function raidRewardOf(level: number, xpToNext: number): { xp: number; currency: number } {
  return {
    xp:
      xpToNext === 0
        ? 0
        : Math.max(RAID_CONTENT.minXp, Math.round(xpToNext * RAID_CONTENT.xpShare)),
    currency: RAID_CONTENT.gold[level - 1] ?? 0,
  };
}

/** Limits (ms unless noted). */
export const EVENTS_LIMITS = {
  budget: 420_000,
  /** announce_s 5 + one poll of slack. */
  announced: 15_000,
  running: 20_000,
  /** A whelp (60 HP) against a warden and a rune mage of level 1. */
  fight: 60_000,
  /** success → event_reward (inventory transaction + commit). */
  reward: 15_000,
  /** No second reward after a rejoin within this long. */
  noDuplicate: 5_000,
  /** result_s 5 + slack until the run is `ended`. */
  ended: 20_000,
  /** `events start|stop --wait`. */
  cliWaitS: 20,
} as const;

/** RONNAGE_E2E_EVENTS_CMD split into argv (default: the server package script). */
export function eventsCommand(env: NodeJS.ProcessEnv = process.env): string[] {
  return commandFromEnv(env, E2E_EVENTS_CMD_ENV, DEFAULT_EVENTS_CMD);
}

/** RONNAGE_E2E_INVENTORY_CMD split into argv (default: the server package script). */
export function inventoryCommand(env: NodeJS.ProcessEnv = process.env): string[] {
  return commandFromEnv(env, E2E_INVENTORY_CMD_ENV, DEFAULT_INVENTORY_CMD);
}

function commandFromEnv(env: NodeJS.ProcessEnv, name: string, fallback: string): string[] {
  const raw = env[name]?.trim();
  const argv = splitCommandLine(raw !== undefined && raw !== '' ? raw : fallback);
  if (!argv[0]) throw new Error(`${name} is empty`);
  return argv;
}

const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** Two fresh `.test` identities per run (A warden = GM, B rune mage). */
export function freshEventsPlayers(random: (n: number) => number = randomInt): {
  a: E2ePlayer;
  b: E2ePlayer;
} {
  const suffix = (): string => {
    let out = '';
    for (let i = 0; i < 8; i++) out += NAME_LETTERS[random(NAME_LETTERS.length)];
    return out;
  };
  const tag = randomBytes(6).toString('hex');
  return {
    a: {
      label: 'A',
      email: `e2e-events-a-${tag}@ronnage.test`,
      characterName: `Hlidka${suffix()}`,
      classId: 'class.warden',
    },
    b: {
      label: 'B',
      email: `e2e-events-b-${tag}@ronnage.test`,
      characterName: `Obrance${suffix()}`,
      classId: 'class.rune_mage',
    },
  };
}

/** The latest `event_state` of a kind (undefined when none arrived). */
export function latestState(
  states: readonly EventStateMessage[],
  kind: EventStateMessage['kind'],
): EventStateMessage | undefined {
  for (let i = states.length - 1; i >= 0; i--) {
    const state = states[i];
    if (state?.kind === kind) return state;
  }
  return undefined;
}

/** The first invasion state from index `from` with this phase (and event id). */
export function invasionPhase(
  states: readonly EventStateMessage[],
  phase: EventStateMessage['phase'],
  eventId: string,
  from = 0,
): EventStateMessage | undefined {
  return states
    .slice(from)
    .find((state) => state.kind === 'invasion' && state.id === eventId && state.phase === phase);
}

/** True while an invasion is announced, running or showing its result (per the latest state). */
export function invasionActive(states: readonly EventStateMessage[]): boolean {
  const latest = latestState(states, 'invasion');
  return latest !== undefined && latest.phase !== 'ended';
}

/** Problems of an `event_reward` against the drill reward (empty = ok). */
export function rewardProblems(
  reward: EventRewardMessage,
  expected: { id: string; nameKey: string; xp: number; sp: number; currency: number },
): string[] {
  const problems: string[] = [];
  if (reward.id !== expected.id) problems.push(`id ${reward.id}, expected ${expected.id}`);
  if (reward.nameKey !== expected.nameKey) {
    problems.push(`nameKey ${reward.nameKey}, expected ${expected.nameKey}`);
  }
  for (const key of ['xp', 'sp', 'currency'] as const) {
    if (reward[key] !== expected[key])
      problems.push(`${key} ${reward[key]}, expected ${expected[key]}`);
  }
  if (reward.items.length > 0)
    problems.push(`items ${JSON.stringify(reward.items)}, expected none`);
  return problems;
}

/** Rows of `inventory ledger <character> --json` with reason `event_reward` and a currency delta. */
export function eventRewardCurrencyRows(stdout: string): Array<{ currencyDelta: number }> {
  const document = parseCliJson(stdout);
  if (!Array.isArray(document)) throw new Error('inventory ledger --json: expected an array');
  const rows: Array<{ currencyDelta: number }> = [];
  for (const row of document) {
    if (typeof row !== 'object' || row === null) continue;
    const { reason, currencyDelta } = row as Record<string, unknown>;
    if (reason === 'event_reward' && typeof currencyDelta === 'number' && currencyDelta !== 0) {
      rows.push({ currencyDelta });
    }
  }
  return rows;
}

/** `events start|stop|xp` printed `ok: …` (pnpm may print its own header lines first). */
export function cliSaidOk(stdout: string): boolean {
  return stdout.split(/\r?\n/).some((line) => line.trim().startsWith('ok: '));
}

/** Compact description of event states for error messages. */
export function describeStates(states: readonly EventStateMessage[]): string {
  if (states.length === 0) return 'no event_state';
  return states
    .slice(-8)
    .map((s) =>
      s.kind === 'xp_boost'
        ? `xp_boost ${s.phase}${s.xpFactor ? ` x${s.xpFactor}` : ''}`
        : `${s.id} ${s.phase}${s.wave !== undefined ? ` ${s.wave}/${s.waves}` : ''}${
            s.mobsLeft !== undefined ? ` left ${s.mobsLeft}` : ''
          }${s.outcome ? ` (${s.outcome})` : ''}`,
    )
    .join(', ');
}
