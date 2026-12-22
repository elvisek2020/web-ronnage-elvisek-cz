/**
 * M5 cross-checks of items, drop tables, rare spawns and the inventory/loot rules
 * (docs/milestones/M5.md §5.5):
 * - equip slots of content and protocol are the same list;
 * - an item `visual` has a gear mount in content/visuals/characters.yaml; `classes` exist;
 * - zone spawn `rare.mob` exists and has `rank: rare`, the base `mob` has `rank: normal`;
 * - drop entries of equipment drop exactly one piece, stackable entries at most `max_stack`;
 * - starter kits fit (equipment slots once, the rest into the bag);
 * - `balance.inventory` fits the protocol (`maxBagSlots`, `maxQty`), the loot rules are coherent
 *   (`despawn_s > protect_s`, `pickup_range_m <= nearest_radius_m <= approach_max_m`; M4.10:
 *   `pickup_range_m <= auto_pickup_radius_m <= nearest_radius_m`, `expiry_warning_s < despawn_s`);
 * - the currency's plural amount key exists (`currencyAmountKey`).
 */
import {
  currencyAmountKey,
  EQUIP_SLOTS as CONTENT_EQUIP_SLOTS,
  type Balance,
  type CharacterClass,
  type CharacterVisuals,
  type DropTable,
  type I18nCatalog,
  type Item,
  type Mob,
  type Zone,
} from '@ronnage/content-schema';
import { EQUIP_SLOTS, GM_GIVE_MAX_QTY, INVENTORY_LIMITS, PROTOCOL_LIMITS } from '@ronnage/protocol';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export interface InventoryCheckInput {
  items: ReadonlyMap<string, Loaded<Item>>;
  mobs: ReadonlyMap<string, Loaded<Mob>>;
  dropTables: ReadonlyMap<string, Loaded<DropTable>>;
  zones: ReadonlyMap<string, Loaded<Zone>>;
  classes: ReadonlyMap<string, Loaded<CharacterClass>>;
  balance: Loaded<Balance> | undefined;
  characterVisuals: Loaded<CharacterVisuals> | undefined;
  catalogs: ReadonlyArray<{ catalog: I18nCatalog; file: string }>;
}

export function checkInventoryContent(input: InventoryCheckInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const balance = input.balance?.value;

  if (
    EQUIP_SLOTS.length !== CONTENT_EQUIP_SLOTS.length ||
    EQUIP_SLOTS.some((slot, i) => CONTENT_EQUIP_SLOTS[i] !== slot)
  ) {
    issues.push({
      file: 'packages/protocol/src/inventory.ts',
      message: `EQUIP_SLOTS differ from @ronnage/content-schema (${CONTENT_EQUIP_SLOTS.join(', ')})`,
    });
  }

  const gear = input.characterVisuals?.value.gear ?? {};
  for (const { value, source } of input.items.values()) {
    if (value.visual !== undefined && !Object.hasOwn(gear, value.visual)) {
      issues.push(
        issueAt(
          source,
          ['visual'],
          `"${value.visual}" has no gear mount in visuals/characters.yaml (gear)`,
        ),
      );
    }
    value.classes?.forEach((id, i) => {
      if (!input.classes.has(id)) {
        issues.push(issueAt(source, ['classes', i], `unknown classes reference "${id}"`));
      }
    });
    if (balance && value.req_level > balance.xp_curve.max_level) {
      issues.push(
        issueAt(
          source,
          ['req_level'],
          `${value.req_level} exceeds balance xp_curve.max_level (${balance.xp_curve.max_level})`,
        ),
      );
    }
  }

  for (const { value, source } of input.zones.values()) {
    value.spawns.forEach((spawn, i) => {
      const base = input.mobs.get(spawn.mob)?.value;
      if (spawn.rare && base && base.rank !== 'normal') {
        issues.push(
          issueAt(source, ['spawns', i, 'mob'], 'a spawn with `rare` needs a normal mob'),
        );
      }
      if (!spawn.rare) return;
      const rare = input.mobs.get(spawn.rare.mob)?.value;
      if (!rare) {
        issues.push(
          issueAt(
            source,
            ['spawns', i, 'rare', 'mob'],
            `unknown mobs reference "${spawn.rare.mob}"`,
          ),
        );
      } else if (rare.rank !== 'rare') {
        issues.push(
          issueAt(source, ['spawns', i, 'rare', 'mob'], `"${rare.id}" must have rank: rare`),
        );
      }
    });
  }

  const maxStack = balance?.inventory.max_stack;
  for (const { value, source } of input.dropTables.values()) {
    value.groups.forEach((group, g) =>
      group.items.forEach((entry, e) => {
        const item = input.items.get(entry.item)?.value;
        if (!item) return;
        const path = ['groups', g, 'items', e, 'max'];
        if (!item.stackable && entry.max !== 1) {
          issues.push(issueAt(source, path, `${item.id} does not stack: min and max must be 1`));
        } else if (maxStack !== undefined && entry.max > maxStack) {
          issues.push(issueAt(source, path, `exceeds balance inventory.max_stack (${maxStack})`));
        }
      }),
    );
  }

  if (balance) {
    for (const { value, source } of input.classes.values()) {
      const bagNeeded = value.starting_items.filter((id) => {
        const item = input.items.get(id)?.value;
        return item !== undefined && item.slot === undefined;
      }).length;
      if (bagNeeded > balance.inventory.slots) {
        issues.push(
          issueAt(
            source,
            ['starting_items'],
            `needs more than ${balance.inventory.slots} bag places`,
          ),
        );
      }
    }
  }

  if (input.balance && balance) {
    const { source } = input.balance;
    const inv = balance.inventory;
    if (inv.slots > INVENTORY_LIMITS.maxBagSlots) {
      issues.push(
        issueAt(
          source,
          ['inventory', 'slots'],
          `exceeds the protocol bag limit (INVENTORY_LIMITS.maxBagSlots = ${INVENTORY_LIMITS.maxBagSlots})`,
        ),
      );
    }
    if (inv.max_stack > PROTOCOL_LIMITS.maxQty) {
      issues.push(
        issueAt(
          source,
          ['inventory', 'max_stack'],
          `exceeds PROTOCOL_LIMITS.maxQty (${PROTOCOL_LIMITS.maxQty})`,
        ),
      );
    }
    if (inv.max_stack < GM_GIVE_MAX_QTY) {
      issues.push(
        issueAt(
          source,
          ['inventory', 'max_stack'],
          `must be >= GM_GIVE_MAX_QTY (${GM_GIVE_MAX_QTY}) so one /gm give fits a stack`,
        ),
      );
    }
    const loot = balance.loot;
    if (loot.despawn_s <= loot.protect_s) {
      issues.push(issueAt(source, ['loot', 'despawn_s'], 'must be greater than loot.protect_s'));
    }
    if (loot.nearest_radius_m < loot.pickup_range_m) {
      issues.push(issueAt(source, ['loot', 'nearest_radius_m'], 'must be >= loot.pickup_range_m'));
    }
    if (loot.approach_max_m < loot.nearest_radius_m) {
      issues.push(issueAt(source, ['loot', 'approach_max_m'], 'must be >= loot.nearest_radius_m'));
    }
    // M4.10 (ADR 0035): the automatic pickup reaches at least as far as a manual one in place and
    // never farther than `G` looks; the expiry warning starts inside the drop's lifetime.
    if (loot.auto_pickup_radius_m < loot.pickup_range_m) {
      issues.push(
        issueAt(source, ['loot', 'auto_pickup_radius_m'], 'must be >= loot.pickup_range_m'),
      );
    }
    if (loot.auto_pickup_radius_m > loot.nearest_radius_m) {
      issues.push(
        issueAt(source, ['loot', 'auto_pickup_radius_m'], 'must be <= loot.nearest_radius_m'),
      );
    }
    if (loot.expiry_warning_s >= loot.despawn_s) {
      issues.push(
        issueAt(source, ['loot', 'expiry_warning_s'], 'must be less than loot.despawn_s'),
      );
    }
    const amountKey = currencyAmountKey(balance.currency.name_key);
    for (const { catalog, file } of input.catalogs) {
      if (!Object.hasOwn(catalog, amountKey)) {
        issues.push(
          issueAt(
            source,
            ['currency', 'name_key'],
            `i18n key "${amountKey}" is missing in ${file}`,
          ),
        );
      }
    }
  }
  return issues;
}
