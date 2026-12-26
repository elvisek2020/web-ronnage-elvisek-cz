/**
 * R2.4 (docs/milestones/R2.md, part "R2.4"): `content/sets.yaml`. The pieces exist, are clothes their class can wear, one per slot, and are
 * **earned**: no shop sells one and no creature drops one (decided by the owner).
 */
import {
  WEAR_SLOTS,
  type CharacterClass,
  type DropTable,
  type GearSet,
  type Item,
  type Shop,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export const SETS_FILE = 'sets.yaml';

type Collection<T> = ReadonlyMap<string, Loaded<T>>;

export interface GearSetCheckInput {
  sets: Loaded<GearSet[]>;
  items: Collection<Item>;
  classes: Collection<CharacterClass>;
  shops: Collection<Shop>;
  dropTables: Collection<DropTable>;
  invalidIds: ReadonlySet<string>;
}

export function checkGearSets(input: GearSetCheckInput): ContentIssue[] {
  const { sets, items, classes, shops, dropTables, invalidIds } = input;
  const issues: ContentIssue[] = [];
  const pieces = new Set<string>();
  sets.value.forEach((set, i) => {
    for (const [classId, ids] of Object.entries(set.pieces)) {
      const at = (path: PropertyKey[], message: string) =>
        issues.push(issueAt(sets.source, [i, 'pieces', classId, ...path], message));
      if (!classes.has(classId) && !invalidIds.has(classId))
        at([], `unknown classes reference "${classId}"`);
      const slots = new Set<string>();
      ids.forEach((id, k) => {
        pieces.add(id);
        const item = items.get(id)?.value;
        if (!item) {
          if (!invalidIds.has(id)) at([k], `unknown items reference "${id}"`);
          return;
        }
        const { classes: wearers, slot } = item;
        if (slot === undefined || !(WEAR_SLOTS as readonly string[]).includes(slot)) {
          at([k], `${id} is not worn on ${WEAR_SLOTS.join(', ')}`);
          return;
        }
        if (wearers && !wearers.some((wearer) => wearer === classId))
          at([k], `${classId} cannot wear ${id}`);
        if (slots.has(slot)) at([k], `two pieces for ${slot}`);
        slots.add(slot);
      });
    }
  });
  for (const { value, source } of shops.values()) {
    value.stock.forEach(({ item }, i) => {
      if (pieces.has(item))
        issues.push(issueAt(source, ['stock', i, 'item'], `${item} belongs to a set: never sold`));
    });
  }
  for (const { value, source } of dropTables.values()) {
    value.groups.forEach(({ items: entries }, g) =>
      entries.forEach(({ item }, i) => {
        if (!pieces.has(item)) return;
        const path = ['groups', g, 'items', i, 'item'];
        issues.push(issueAt(source, path, `${item} belongs to a set: never dropped`));
      }),
    );
  }
  return issues;
}
