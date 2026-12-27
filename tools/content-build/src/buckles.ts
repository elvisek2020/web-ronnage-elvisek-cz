/**
 * V3 (ADR 0097): `balance.buckles` and who tempers them. Whoever switches it on needs a smith and something that gives the grains; asleep
 * only the numbers and names are looked at.
 */
import type {
  Balance,
  CharacterClass,
  DropTable,
  Item,
  Npc,
  QuestsContent,
  Shop,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

type Collection<T> = ReadonlyMap<string, Loaded<T>>;

export interface BucklesInput {
  /** Undefined when the file itself is broken. */
  balance: Loaded<Balance> | undefined;
  items: Collection<Item>;
  classes: Collection<CharacterClass>;
  npcs: Collection<Npc>;
  dropTables: Collection<DropTable>;
  shops: Collection<Shop>;
  quests: QuestsContent | undefined;
  invalidIds: ReadonlySet<string>;
}

export function checkBuckles(input: BucklesInput): ContentIssue[] {
  const { balance, items, classes, npcs, dropTables, shops, quests, invalidIds } = input;
  if (!balance) return [];
  const issues: ContentIssue[] = [];
  const rules = balance.value.buckles;
  const smiths = [...npcs.values()].filter(({ value }) => value.buckles);
  if (!rules) {
    for (const { source } of smiths)
      issues.push(issueAt(source, ['buckles'], 'balance.yaml has no part "buckles"'));
    return issues;
  }
  const at = (path: PropertyKey[], message: string) =>
    issues.push(issueAt(balance.source, ['buckles', ...path], message));

  const { grain, bonus, enabled } = rules;
  const item = items.get(grain)?.value;
  if (!item && !invalidIds.has(grain)) at(['grain'], `unknown items reference "${grain}"`);
  if (item && !item.stackable) at(['grain'], `${grain} does not stack`);
  for (const classId of Object.keys(bonus))
    if (!classes.has(classId) && !invalidIds.has(classId))
      at(['bonus', classId], `unknown classes reference "${classId}"`);
  for (const classId of classes.keys())
    if (!Object.hasOwn(bonus, classId)) at(['bonus'], `${classId} has no buckles`);

  if (!enabled) return issues;
  if (smiths.length === 0) at(['enabled'], 'nobody tempers buckles (`buckles: true` of an NPC)');
  const given =
    [...dropTables.values()].some(({ value }) =>
      value.groups.some((group) => group.items.some((entry) => entry.item === grain)),
    ) ||
    [...shops.values()].some(({ value }) => value.stock.some((entry) => entry.item === grain)) ||
    [...(quests?.quests ?? []), ...(quests?.boards ?? []).flatMap((board) => board.contracts)].some(
      ({ rewards }) => (rewards.items ?? []).some((reward) => reward.item === grain),
    );
  if (!given) at(['enabled'], `no quest, drop or shop gives ${grain}`);
  return issues;
}
