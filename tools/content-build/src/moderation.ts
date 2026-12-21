/**
 * M4.7 cross-checks of content/moderation.yaml (docs/milestones/M4.7.md §5.2): the say radius stays
 * inside the guaranteed AOI coverage, word list entries are unique across `blocked`, `profanity`
 * and `allow`, and an `allow` entry is never itself a list entry.
 */
import type { Balance, Moderation } from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export function checkModeration(
  moderation: Loaded<Moderation>,
  balance: Balance | undefined,
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const { value, source } = moderation;

  if (balance) {
    const coverage = balance.aoi.cell_size_m * balance.aoi.radius_cells;
    if (value.chat.say_radius_m > coverage) {
      issues.push(
        issueAt(
          source,
          ['chat', 'say_radius_m'],
          `must be at most the AOI coverage ${coverage} m (balance.aoi.cell_size_m × radius_cells)`,
        ),
      );
    }
  }

  const seen = new Map<string, string>();
  for (const list of ['blocked', 'profanity'] as const) {
    value.filter[list].forEach((entry, index) => {
      const stem = entry.endsWith('*') ? entry.slice(0, -1) : entry;
      const previous = seen.get(entry);
      if (previous !== undefined) {
        issues.push(issueAt(source, ['filter', list, index], `duplicate of ${previous}`));
      } else {
        seen.set(entry, `filter.${list}`);
      }
      if (value.filter.allow.includes(stem)) {
        issues.push(
          issueAt(source, ['filter', list, index], `"${stem}" is also listed in filter.allow`),
        );
      }
    });
  }
  const allowSeen = new Set<string>();
  value.filter.allow.forEach((entry, index) => {
    if (allowSeen.has(entry)) {
      issues.push(issueAt(source, ['filter', 'allow', index], 'duplicate entry'));
    }
    allowSeen.add(entry);
  });
  return issues;
}
