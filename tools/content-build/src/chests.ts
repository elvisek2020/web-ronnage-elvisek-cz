/**
 * M6.5 (ADR 0083, docs/milestones/M6.5.md §3.2): keepers of the chests. That a keeper never walks is checked with the
 * walkers (walkers.ts).
 */
import {
  CHEST_CONTENT_LIMITS,
  type Balance,
  type Dialogue,
  type Npc,
  type Zone,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

type Collection<T> = ReadonlyMap<string, Loaded<T>>;

export interface ChestsInput {
  npcs: Collection<Npc>;
  dialogues: Collection<Dialogue>;
  zones: Collection<Zone>;
  /** Undefined when the file itself is broken. */
  balance: Loaded<Balance> | undefined;
}

const isChest = ({ kind }: { kind: string }): boolean => kind === 'chest';

/** Flag and option belong together, the option stands in every node at its place, and no settlement is left without a keeper. */
export function checkChests({ npcs, dialogues, zones, balance }: ChestsInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const chest = balance?.value.chest;
  if (chest) {
    // Every line and every stack it fills are two rows, the money two more. A move above the full budget would never pass.
    const places = Math.max(chest.own_slots, chest.shared_slots, balance.value.inventory.slots);
    const needed = 2 * (CHEST_CONTENT_LIMITS.maxLines + places) + 2;
    if (chest.ledger_burst < needed)
      issues.push(
        issueAt(
          balance.source,
          ['chest', 'ledger_burst'],
          `the largest move writes ${needed} ledger rows and would never fit`,
        ),
      );
  }
  const opening = new Set<string>();
  for (const { value, source } of dialogues.values()) {
    if (!Object.values(value.nodes).some(({ options }) => options.some(isChest))) continue;
    opening.add(value.id);
    for (const [node, { options }] of Object.entries(value.nodes)) {
      const chest = options.findIndex(isChest);
      if (chest < 0) {
        // Otherwise the chests would be gone after one answer, or for ever after a quest.
        issues.push(
          issueAt(source, ['nodes', node, 'options'], 'the chest option is missing in this node'),
        );
        continue;
      }
      const place = options.some(({ kind }) => kind === 'shop') ? 1 : 0;
      if (chest !== place)
        issues.push(
          issueAt(
            source,
            ['nodes', node, 'options', chest],
            place === 1
              ? 'the chest option must follow the shop'
              : 'the chest option must be the first one',
          ),
        );
    }
  }
  const keepers = new Set<string>();
  for (const { value: npc, source } of npcs.values()) {
    if (npc.chest) keepers.add(npc.id);
    if (npc.chest === true && !opening.has(npc.dialogue))
      issues.push(issueAt(source, ['chest'], `no option of ${npc.dialogue} opens the chests`));
    if (!npc.chest && opening.has(npc.dialogue))
      issues.push(
        issueAt(
          source,
          ['dialogue'],
          `${npc.dialogue} has a chest option, but the NPC keeps no chests`,
        ),
      );
  }
  // Nobody keeps chests: nothing to find, nothing missing.
  if (keepers.size === 0) return issues;
  for (const { value: zone, source } of zones.values()) {
    zone.areas.forEach(({ id, kind, rect }, i) => {
      if (kind !== 'town') return;
      const inside = zone.npcs.some(
        ({ npc, x, z }) =>
          keepers.has(npc) &&
          x >= rect.x &&
          z >= rect.z &&
          x <= rect.x + rect.width &&
          z <= rect.z + rect.depth,
      );
      if (!inside)
        issues.push(
          issueAt(source, ['areas', i, 'id'], `town "${id}" has nobody who keeps the chests`),
        );
    });
  }
  if (balance && !chest)
    for (const id of keepers) {
      const { source } = npcs.get(id) as Loaded<Npc>;
      issues.push(issueAt(source, ['chest'], 'balance.yaml has no part "chest"'));
    }
  return issues;
}
