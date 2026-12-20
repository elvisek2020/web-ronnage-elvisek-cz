export interface ContentIssue {
  /** Path relative to the content dir, e.g. "mobs/forest_wolf.yaml". */
  file: string;
  /** 1-based source line, when known. */
  line?: number;
  /** Location inside the document, e.g. "groups.0.items.1.item". */
  path?: string;
  message: string;
}

/** One issue per line: `mobs/forest_wolf.yaml:7 @ stats.hp: message`. */
export function formatIssues(issues: readonly ContentIssue[]): string {
  return issues
    .map(
      (issue) =>
        `${issue.file}${issue.line ? `:${issue.line}` : ''}${issue.path ? ` @ ${issue.path}` : ''}: ${issue.message}`,
    )
    .join('\n');
}

export const formatPath = (path: readonly PropertyKey[]): string | undefined =>
  path.length > 0 ? path.map(String).join('.') : undefined;
