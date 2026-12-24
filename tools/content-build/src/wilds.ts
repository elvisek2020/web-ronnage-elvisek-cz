/**
 * M4.18 (docs/milestones/M4.18.md §2, §4, §8.3): rules between files for ground that hurts, rare hunts and draughts. Pure.
 */
import {
  rareGroundsOf,
  type Balance,
  type Item,
  type Mob,
  type QuestsContent,
  type Zone,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

/** Longest hunt a player should have to believe in (ordinary kills). */
export const MAX_RARE_AFTER = 20;

export interface WildsCheckInput {
  balance: Loaded<Balance> | undefined;
  mobs: ReadonlyMap<string, Loaded<Mob>>;
  items: ReadonlyMap<string, Loaded<Item>>;
  zones: ReadonlyMap<string, Loaded<Zone>>;
  quests: QuestsContent | undefined;
  catalogs: Iterable<{ catalog: Readonly<Record<string, string>>; file: string }>;
}

/** Every problem (empty = consistent). */
export function checkWilds(input: WildsCheckInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const { balance } = input;
  const grounds = new Set(Object.keys(balance?.value.hazards?.grounds ?? {}));
  if (balance) {
    const catalogs = [...input.catalogs];
    for (const id of grounds) {
      for (const text of ['name', 'death', 'journal']) {
        const key = `hazard.${id}.${text}`;
        for (const { catalog, file } of catalogs) {
          if (Object.hasOwn(catalog, key)) continue;
          issues.push(
            issueAt(
              balance.source,
              ['hazards', 'grounds', id],
              `i18n key "${key}" is missing in ${file}`,
            ),
          );
        }
      }
    }
    // Without the balance file the grounds are unknown (reported elsewhere).
    for (const { value: mob, source } of input.mobs.values()) {
      for (const id of mob.hazard_proof ?? []) {
        if (grounds.has(id)) continue;
        issues.push(issueAt(source, ['hazard_proof'], `"${id}" is no ground of balance.hazards`));
      }
    }
  }
  for (const { value: item, source } of input.items.values()) {
    if (item.draught === undefined) continue;
    const kind = item.draught === 'healing' ? 'restore_hp' : 'restore_mp';
    if (item.use?.kind !== kind) {
      issues.push(issueAt(source, ['draught'], `a ${item.draught} draught needs use.kind ${kind}`));
    }
  }
  const wanted = new Set<string>(
    (input.quests?.quests ?? [])
      .filter((quest) => quest.rare_hunt)
      .flatMap((quest) => quest.stages.flatMap((stage) => stage.objectives))
      .flatMap((objective) => (objective.kind === 'kill' ? objective.mobs : [])),
  );
  for (const { value: zone, source } of input.zones.values()) {
    const sure = rareGroundsOf(zone);
    const always = new Set<string>(zone.spawns.map((spawn) => spawn.mob));
    zone.spawns.forEach(({ rare }, index) => {
      if (!rare) return;
      const path = ['spawns', index, 'rare', 'after'];
      if (wanted.has(rare.mob) && !always.has(rare.mob) && !sure.has(rare.mob)) {
        issues.push(issueAt(source, path, `${rare.mob} is hunted by a quest, so it needs "after"`));
      }
      if ((rare.after ?? 0) > MAX_RARE_AFTER) {
        issues.push(issueAt(source, path, `must be at most ${MAX_RARE_AFTER}`));
      }
    });
  }
  return issues;
}
