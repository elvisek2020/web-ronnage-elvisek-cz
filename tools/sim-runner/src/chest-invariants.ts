/**
 * M6.5 invariants of the chests (ADR 0083, docs/modules/chest.md), used by the scenario `chest`. They keep state between ticks:
 * one fresh set per run.
 */
import {
  ledgerTotals,
  snapshotTotals,
  totalsEqual,
  type InventoryItem,
  type InventorySnapshot,
} from '@ronnage/shared';
import { ChestView, Inventory, inventorySnapshotOf, type EntityId } from '@ronnage/sim';
import type { AutoCommitInventory } from '@ronnage/sim/testing';
import type { Invariant } from './index';

type Side = InventorySnapshot;
type Service = { get(): AutoCommitInventory | undefined };

/** A bag or an open window may be behind the database this many ticks (a lost answer, then moves on
 * the old picture that keep the bag busy while it is read again). */
export const MAX_BEHIND_TICKS = 60;

const listed = (offenders: readonly string[]): string => offenders.slice(0, 5).join('; ');

/** `chest_ledger_matches`: the rows of each side add up to what it holds; an own chest holds no money. */
function chestLedgerMatches(service: Service, characterIds: readonly string[]): Invariant {
  return {
    id: 'chest_ledger_matches',
    check() {
      const offenders: string[] = [];
      for (const id of characterIds) {
        const bag = service.get()?.snapshotOf(id);
        const rows = service.get()?.ledgerOf(id) ?? [];
        if (bag && !totalsEqual(ledgerTotals(rows), snapshotTotals(bag))) {
          offenders.push(`${id}: ledger != things`);
        }
      }
      for (const { chest, ledger } of service.get()?.chests() ?? []) {
        if (!totalsEqual(ledgerTotals(ledger), snapshotTotals(chest))) {
          offenders.push(`${chest.chestId}: ledger != things`);
        }
        if (chest.currency < 0 || (chest.kind === 'own' && chest.currency !== 0)) {
          offenders.push(`${chest.chestId}: money ${chest.currency}`);
        }
      }
      return offenders.length === 0 ? null : `chests: ${listed(offenders)}`;
    },
  };
}

/**
 * `chest_nothing_made_or_lost`: all bags and chests together hold exactly what the characters brought in, whatever a planner
 * does, and no thing lies in two places. Only for a run in which nothing else gives or takes.
 */
function nothingMadeOrLost(
  service: Service,
  characterIds: readonly string[],
  brought: () => ReturnType<typeof snapshotTotals>,
): Invariant {
  return {
    id: 'chest_nothing_made_or_lost',
    check() {
      const db = service.get();
      if (!db) return null;
      const items: InventoryItem[] = [];
      let currency = 0;
      const bags = characterIds.flatMap((id) => db.snapshotOf(id) ?? []);
      for (const side of [...bags, ...db.chests().map(({ chest }) => chest)]) {
        items.push(...side.items);
        currency += side.currency;
      }
      if (new Set(items.map(({ instanceId }) => instanceId)).size !== items.length) {
        return 'a thing lies in two places';
      }
      const [held, first] = [snapshotTotals({ items, currency }), brought()];
      if (totalsEqual(held, first)) return null;
      const wrong = [...new Set([...held.items.keys(), ...first.items.keys()])].filter(
        (id) => held.items.get(id) !== first.items.get(id),
      );
      return `made or lost: ${listed(wrong)}, money ${held.currency} of ${first.currency}`;
    },
  };
}

/**
 * `chest_view_matches_db`: a bag or an open chest never shows more than the database has, shows exactly that at the same revision,
 * and is behind it only for a moment.
 */
function viewMatchesDb(service: Service): Invariant {
  const behindSince = new Map<string, number>();
  return {
    id: 'chest_view_matches_db',
    check({ world }, { tick }) {
      const db = service.get();
      if (!db) return null;
      const offenders: string[] = [];
      const behind = new Set<string>();
      const compare = (entity: EntityId, name: string, view: Side, stored: Side): void => {
        const text = `${name} r${view.revision}, DB r${stored.revision}`;
        if (view.revision > stored.revision) offenders.push(text);
        else if (view.revision === stored.revision) {
          if (JSON.stringify(view) !== JSON.stringify(stored)) offenders.push(`${text}: differ`);
        } else {
          const key = `${entity} ${name}`;
          behind.add(key);
          const since = behindSince.get(key) ?? tick;
          behindSince.set(key, since);
          if (tick - since > MAX_BEHIND_TICKS) offenders.push(`${text} for ${tick - since} ticks`);
        }
      };
      for (const entity of world.query(Inventory)) {
        const { characterId } = world.require(entity, Inventory);
        const bag = inventorySnapshotOf(world, entity);
        const stored = db.snapshotOf(characterId);
        if (!bag || !stored) continue;
        compare(entity, `${characterId} bag`, bag, stored);
        if (bag.items.some(({ slot }) => slot.startsWith('chest:'))) {
          offenders.push(`${characterId} carries a thing of a chest`);
        }
        const view = world.get(entity, ChestView);
        for (const kind of view ? (['own', 'shared'] as const) : []) {
          compare(entity, `${characterId} ${kind}`, view![kind], db.chestOf(characterId, kind));
        }
      }
      for (const key of behindSince.keys()) if (!behind.has(key)) behindSince.delete(key);
      return offenders.length === 0 ? null : `views: ${listed(offenders)}`;
    },
  };
}

/** Fresh instances; `brought` = what every character had at its first entry, all together. */
export function createChestInvariants(
  service: Service,
  characterIds: readonly string[],
  brought: () => ReturnType<typeof snapshotTotals>,
): Invariant[] {
  return [
    chestLedgerMatches(service, characterIds),
    nothingMadeOrLost(service, characterIds, brought),
    viewMatchesDb(service),
  ];
}
