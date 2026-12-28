/**
 * R3: the branches for the client build, baked in as `__BRANCH_GUIDE__` (apps/client/vite.config.ts). What a form does stands in the skill
 * catalog like every other skill. Pure, type-only imports, no I/O (vite.config.ts imports it by path like guide.ts).
 */
import type { BranchesContent, ClassBranches } from './branches';

export interface BranchGuide {
  level: number;
  /** Null = the trial is not in the game. */
  question: { quest: string; candle: string } | null;
  /** P6: as in the content, absent = the buttons only. */
  open_ranks?: number;
  /** By class id, as the content has them: `formOf` of @ronnage/shared takes this and the bundle part alike. */
  classes: Record<string, ClassBranches>;
}

/** Null for a content without branches. */
export function branchGuideOf(branches: BranchesContent | undefined): BranchGuide | null {
  if (!branches) return null;
  const { level, question, open_ranks, classes } = branches;
  return {
    ...{ level, question: question ?? null, classes },
    ...(open_ranks === undefined ? {} : { open_ranks }),
  };
}
