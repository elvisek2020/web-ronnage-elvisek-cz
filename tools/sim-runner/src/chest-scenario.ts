/**
 * sim-runner scenario `chest` (M6.5, docs/modules/chest.md): the two characters of every account stand beside keepers of the chests
 * (in turn, so every keeper has somebody). Each one opens the chests, by a click on the chest or through the talk, and then puts,
 * takes, splits, joins, sorts and moves money at random, often what its sibling wants in the same moment. Then it leaves: with a
 * word, by walking away, or by a disconnect right behind a move; now and then the answer of the database is lost. Every fourth
 * account is too low for the shared chest. The chests are switched on whatever the content says. Deterministic: every choice comes
 * from the PRNG of the scenario.
 */
import type { ContentBundle, NpcPlacement } from '@ronnage/content-schema';
import { bagSlotKey, chestSlotKey, snapshotTotals, type ChestKind } from '@ronnage/shared';
import type { InventoryItem, InventorySnapshot } from '@ronnage/shared';
import {
  CHEST_COMMANDS,
  chestViewOf,
  createRng,
  dialogueViewOf,
  findPlayerEntity,
  inventorySnapshotOf,
  isInventoryBusy,
  MOVEMENT_COMMANDS,
  NPC_COMMANDS,
  NpcApproach,
  npcSessionOf,
  PRESENCE_COMMANDS,
  type EntityId,
  type Simulation,
  type SpawnPayload,
} from '@ronnage/sim';
import { autoCommitInventory, type AutoCommitInventory } from '@ronnage/sim/testing';
import { createChestInvariants } from './chest-invariants';
import { starterInventory } from './loot-scenario';
import { ScenarioError } from './nav';
import {
  pickScenarioZone,
  populateTracker,
  SCENARIO_SEED_SALT,
  scenarioInvariants,
  type ChestStats,
  type Scenario,
  type WalkersOptions,
} from './scenario';

export const CHEST_DEFAULTS = {
  /** 20 accounts. */
  walkers: 40,
  ticks: 3000,
  /** A character decides every this many ticks. */
  decisionTicks: 8,
  /** Ticks between a request and its commit. */
  commitDelayTicks: 2,
  /** Decisions in one visit. */
  visitSteps: 12,
  /** One of so many moves ends with a lost connection, one of so many loses the answer of the database. */
  dropEvery: 25,
  loseEvery: 40,
  awayTicks: 12,
} as const;

/** Salt of this scenario's own PRNG. */
const CHEST_SEED_SALT = 0x1f83d9ab;

interface Mover {
  readonly index: number;
  readonly characterId: string;
  readonly keeper: NpcPlacement;
  readonly level: number;
  phase: 'come' | 'visit' | 'away';
  nextTick: number;
  until: number;
  steps: number;
  visits: number;
  seq: number;
}

const accountOf = (characterId: string): string => characterId.replace(/-\d+$/, '');
const bump = (record: Record<string, number>, key: string): void => {
  record[key] = (record[key] ?? 0) + 1;
};

export function createChestScenario(options: WalkersOptions): Scenario {
  const { chest: given } = options.content.balance;
  if (!given) throw new ScenarioError('balance.yaml has no part "chest"');
  const content: ContentBundle = {
    ...options.content,
    balance: { ...options.content.balance, chest: { ...given, enabled: true } },
  };
  const count = options.walkers ?? CHEST_DEFAULTS.walkers;
  const zoneId = pickScenarioZone(content);
  const zone = content.zones[zoneId];
  if (!zone) throw new ScenarioError(`unknown zone ${zoneId}`);
  const keepers = zone.npcs.filter((placement) => content.npcs[placement.npc]?.chest === true);
  if (keepers.length === 0) throw new ScenarioError(`zone ${zoneId} has nobody who keeps chests`);
  const classIds = Object.keys(content.classes).sort();
  const { slots: bagSlots } = content.balance.inventory;
  const rng = createRng(options.seed ^ SCENARIO_SEED_SALT ^ CHEST_SEED_SALT);
  const chance = (p: number): boolean => rng.float(0, 1) < p;
  const pick = <T>(list: readonly T[]): T | undefined =>
    list.length === 0 ? undefined : list[rng.int(0, list.length - 1)];

  const movers: Mover[] = Array.from({ length: count }, (_, index) => {
    const account = Math.floor(index / 2);
    return {
      index,
      characterId: `mover-${account}-${index % 2}`,
      // Siblings stand at different keepers: the shared chest is the same everywhere.
      keeper: keepers[index % keepers.length] as NpcPlacement,
      level: account % 4 === 3 ? given.shared_put_min_level - 1 : given.shared_put_min_level + 1,
      phase: 'come',
      nextTick: 2 + (index % CHEST_DEFAULTS.decisionTicks),
      until: 0,
      steps: 0,
      visits: 0,
      seq: 0,
    };
  });

  /** Starter kit, stacks of materials and draughts, some gear and a purse. */
  const firstInventory = (mover: Mover): InventorySnapshot => {
    const kit = starterInventory(
      content,
      classIds[mover.index % classIds.length] as string,
      mover.index,
    );
    const items: InventoryItem[] = (kit?.items ?? []).map((item) => ({ ...item }));
    const used = new Set(items.map(({ slot }) => slot));
    const all = Object.values(content.items).sort((a, b) => (a.id < b.id ? -1 : 1));
    const [stacks, gear] = [
      all.filter((item) => item.stackable),
      all.filter((item) => !item.stackable),
    ];
    for (let n = 0; n < 14; n++) {
      const slot = Array.from({ length: bagSlots }, (_, i) => bagSlotKey(i)).find(
        (key) => !used.has(key),
      );
      // Siblings share kinds of things, so their stacks meet in the shared chest.
      const source = n < 9 ? stacks : gear;
      const item =
        source[(Math.floor(mover.index / 2) + n * 3 + (mover.index % 2)) % source.length];
      if (!slot || !item) break;
      used.add(slot);
      items.push({
        slot,
        itemId: item.id,
        qty: n < 9 ? rng.int(1, 600) : 1,
        instanceId: `00000000-0000-4000-b000-${String(mover.index * 100 + n).padStart(12, '0')}`,
      });
    }
    return { revision: 1, currency: 500, items };
  };
  const first = new Map(movers.map((mover) => [mover.characterId, firstInventory(mover)]));
  const brought = snapshotTotals({
    items: [...first.values()].flatMap(({ items }) => items),
    currency: [...first.values()].reduce((sum, { currency }) => sum + currency, 0),
  });

  const populate = populateTracker(zoneId);
  let service: AutoCommitInventory | undefined;
  const holder = { get: (): AutoCommitInventory | undefined => service };
  const spawnFailures: Record<string, number> = {};
  let spawned = 0;
  const seenKeepers = new Set<string>();
  const stats: ChestStats = {
    accounts: Math.ceil(count / 2),
    opened: 0,
    keepers: 0,
    moves: { put: 0, take: 0, move: 0, sort: 0 },
    shared: { put: 0, take: 0 },
    lines: 0,
    goldIn: 0,
    goldOut: 0,
    seenOfSibling: 0,
    lostAnswers: 0,
    staleBags: 0,
    returns: 0,
    rejected: {},
  };

  const spawn = (sim: Simulation, mover: Mover): void => {
    const payload: SpawnPayload = {
      characterId: mover.characterId,
      name: `Truhlář ${mover.index}`,
      classId: classIds[mover.index % classIds.length] as string,
      zoneId,
      // On the side the keeper looks to, within talking distance.
      position: { ...beside(mover), heading: 0 },
      progress: { level: mover.level, xp: 0, sp: 0 },
      inventory: service?.snapshotOf(mover.characterId) ?? first.get(mover.characterId),
    };
    sim.enqueue({ type: PRESENCE_COMMANDS.spawn, actor: null, payload });
  };
  const beside = ({ keeper: { x, z, face } }: Mover): { x: number; z: number } => {
    const [dx, dz] = [face.x - x, face.z - z];
    const length = Math.hypot(dx, dz) || 1;
    return { x: x + (dx / length) * 1.5, z: z + (dz / length) * 1.5 };
  };

  const come = (sim: Simulation, entity: EntityId, mover: Mover): void => {
    const { world } = sim;
    const npcId = mover.keeper.npc;
    const session = npcSessionOf(world, entity);
    if (session?.chest) {
      if (!chestViewOf(world, entity)) return;
      mover.phase = 'visit';
      mover.steps = 0;
      return;
    }
    if (session) {
      const view = dialogueViewOf({ ...sim, tickMs: sim.tickMs }, entity);
      const option = view?.options.find(({ kind }) => kind === 'chest');
      if (view && option) {
        const payload = { npcId, node: view.node, option: option.id };
        sim.enqueue({ type: NPC_COMMANDS.choose, actor: entity, payload });
      }
      return;
    }
    if (world.has(entity, NpcApproach)) return;
    const straight = mover.visits % 2 === 0;
    sim.enqueue({
      type: NPC_COMMANDS.interact,
      actor: entity,
      payload: { npcId, seq: ++mover.seq, ...(straight && { open: 'chest' }) },
    });
  };

  /** One random wish; false without one. */
  const wish = (sim: Simulation, entity: EntityId, mover: Mover): boolean => {
    const { world } = sim;
    const bag = inventorySnapshotOf(world, entity);
    const view = chestViewOf(world, entity);
    if (!bag || !view) return false;
    const npcId = mover.keeper.npc;
    const kind: ChestKind = chance(0.6) ? 'shared' : 'own';
    const chest = view[kind];
    const send = (type: string, payload: object): true => {
      sim.enqueue({ type, actor: entity, payload: { npcId, chest: kind, ...payload } });
      return true;
    };
    const roll = rng.float(0, 1);
    if (roll < 0.08) return send(CHEST_COMMANDS.sort, {});
    if (roll < 0.25) {
      const item = pick(chest.items);
      if (!item) return false;
      const to = chestSlotKey(rng.int(0, given[kind === 'own' ? 'own_slots' : 'shared_slots'] - 1));
      const qty = chance(0.5) ? { qty: rng.int(1, item.qty) } : {};
      return send(CHEST_COMMANDS.move, { from: item.slot, to, ...qty });
    }
    const put = roll < 0.62;
    // Sometimes also what is worn, which has to be refused.
    const from = put
      ? bag.items.filter(({ slot }) => slot.startsWith('bag:') || chance(0.02))
      : chest.items;
    // The first things of the chest: siblings reach for the same ones.
    const things = chance(0.3) ? from.slice(0, 1) : from.filter(() => chance(0.25)).slice(0, 12);
    const lines = things.map(({ instanceId, qty }) => ({
      instanceId,
      qty: chance(0.6) ? qty : rng.int(1, qty),
    }));
    const [only] = lines;
    if (only && lines.length === 1 && chance(0.5)) {
      const to = put
        ? chestSlotKey(rng.int(0, given.own_slots - 1))
        : bagSlotKey(rng.int(0, bagSlots - 1));
      lines[0] = { ...only, to } as typeof only;
    }
    const money = kind === 'shared' && chance(0.4);
    const purse = put ? bag.currency : chest.currency;
    const gold = money && purse > 0 ? { gold: rng.int(1, purse) } : {};
    if (lines.length === 0 && !('gold' in gold)) return false;
    return send(put ? CHEST_COMMANDS.put : CHEST_COMMANDS.take, { lines, ...gold });
  };

  const visit = (sim: Simulation, entity: EntityId, mover: Mover, tick: number): void => {
    // Pushed away, attacked: come again.
    if (!chestViewOf(sim.world, entity)) {
      mover.phase = 'come';
      return;
    }
    if (mover.steps++ >= CHEST_DEFAULTS.visitSteps) {
      mover.visits++;
      mover.phase = 'come';
      mover.nextTick = tick + 25;
      if (mover.visits % 3 === 0) {
        const { x, z } = beside(mover);
        const away = { x: x + (x - mover.keeper.x) * 6, z: z + (z - mover.keeper.z) * 6 };
        sim.enqueue({
          type: MOVEMENT_COMMANDS.moveTo,
          actor: entity,
          payload: { ...away, seq: ++mover.seq },
        });
      } else sim.enqueue({ type: NPC_COMMANDS.close, actor: entity, payload: {} });
      return;
    }
    if (isInventoryBusy(sim.world, entity) && !chance(0.2)) return;
    if (!wish(sim, entity, mover)) return;
    if (rng.int(1, CHEST_DEFAULTS.dropEvery) > 1) return;
    const payload = { characterId: mover.characterId, reason: 'leave' };
    sim.enqueue({ type: PRESENCE_COMMANDS.despawn, actor: null, payload });
    mover.phase = 'away';
    mover.until = tick + CHEST_DEFAULTS.awayTicks;
  };

  return {
    name: 'chest',
    content,
    invariants: [
      ...scenarioInvariants(content),
      ...createChestInvariants(
        holder,
        movers.map(({ characterId }) => characterId),
        () => brought,
      ),
    ],

    beforeTick(sim, tick) {
      if (tick === 1) {
        service = autoCommitInventory(sim, {
          delayTicks: CHEST_DEFAULTS.commitDelayTicks,
          accountOf,
        });
        populate.enqueue(sim);
        for (const mover of movers) spawn(sim, mover);
        return;
      }
      for (const mover of movers) {
        if (tick < mover.nextTick) continue;
        // A little unrest, so siblings meet in one tick again and again.
        mover.nextTick = tick + CHEST_DEFAULTS.decisionTicks + rng.int(-2, 2);
        const entity = findPlayerEntity(sim.world, mover.characterId);
        if (mover.phase === 'away') {
          if (tick < mover.until || entity !== undefined) continue;
          stats.returns++;
          spawn(sim, mover);
          mover.phase = 'come';
          continue;
        }
        if (entity === undefined) continue;
        if (mover.phase === 'come') come(sim, entity, mover);
        else visit(sim, entity, mover, tick);
      }
      if (rng.int(1, CHEST_DEFAULTS.loseEvery) === 1) service?.loseNextAnswer();
    },

    afterTick(_sim, report) {
      populate.observe(report);
      for (const { command, result } of report.commands) {
        if (command.type !== PRESENCE_COMMANDS.spawn) continue;
        if (result.ok) spawned++;
        else bump(spawnFailures, result.reason);
      }
      for (const event of report.events) {
        switch (event.type) {
          case 'chest.opened':
            stats.opened++;
            seenKeepers.add(event.payload.npcId);
            break;
          case 'chest.rejected':
            bump(stats.rejected, event.payload.reason);
            break;
          case 'chest.changed':
            if (!event.payload.mine) stats.seenOfSibling++;
            break;
          case 'inventory.mutation_failed':
            if (event.payload.reason === 'db_error') stats.lostAnswers++;
            if (event.payload.reason === 'conflict') stats.staleBags++;
            break;
          case 'inventory.committed': {
            const { chest, ops } = event.payload.mutation;
            if (!chest) break;
            stats.moves[chest.action]++;
            const { action, before } = chest;
            if (action !== 'put' && action !== 'take') break;
            if (before.kind === 'shared') stats.shared[action]++;
            const gold = ops.find((op) => op.op === 'currency' && op.purse === 'chest');
            if (gold?.op === 'currency') {
              if (gold.delta > 0) stats.goldIn += gold.delta;
              else stats.goldOut -= gold.delta;
            }
            stats.lines += ops.filter(({ op }) => op !== 'currency' && op !== 'remove').length;
            break;
          }
          default:
            break;
        }
      }
    },

    summary: () => ({
      scenario: 'chest',
      zoneId,
      ...(populate.outcome !== undefined ? { populate: populate.outcome } : {}),
      walkers: count,
      spawned: spawned - stats.returns,
      spawnFailures: { ...spawnFailures },
      chest: {
        ...stats,
        keepers: seenKeepers.size,
        moves: { ...stats.moves },
        shared: { ...stats.shared },
        rejected: { ...stats.rejected },
      },
    }),
  };
}

/** One line of chest statistics for the CLI. */
export function formatChestStats(stats: ChestStats): string {
  const { moves, shared } = stats;
  const refused = Object.entries(stats.rejected)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([reason, n]) => `${reason} ${n}`);
  return (
    `${stats.accounts} accounts, opened ${stats.opened} at ${stats.keepers} keepers, put ${moves.put} ` +
    `(shared ${shared.put}), took ${moves.take} (shared ${shared.take}), moved ${moves.move}, ` +
    `sorted ${moves.sort}, ${stats.lines} things, gold in ${stats.goldIn}, out ${stats.goldOut}, ` +
    `seen of the sibling ${stats.seenOfSibling}, lost answers ${stats.lostAnswers}, ` +
    `stale bags behind them ${stats.staleBags}, returns ${stats.returns}; refused (${refused.join(', ') || 'none'})`
  );
}

/** The run fails when a kind of move never committed, siblings never met, or a move failed without a lost answer. */
export function evaluateChest(stats: ChestStats): string[] {
  const problems: string[] = [];
  const counts = {
    ...stats.moves,
    ...{ 'shared put': stats.shared.put, 'shared take': stats.shared.take },
    ...{ 'gold in': stats.goldIn, 'gold out': stats.goldOut },
    ...{ 'change of the sibling': stats.seenOfSibling, 'lost answer': stats.lostAnswers },
  };
  for (const [what, n] of Object.entries(counts)) {
    if (n === 0) problems.push(`no "${what}" ever happened`);
  }
  for (const reason of ['changed', 'level_too_low'] as const) {
    if (!stats.rejected[reason]) problems.push(`nobody was ever refused with "${reason}"`);
  }
  const failed = stats.rejected['failed'] ?? 0;
  const explained = stats.lostAnswers + stats.staleBags;
  if (failed > explained) problems.push(`${failed - explained} moves failed without a reason`);
  return problems;
}
