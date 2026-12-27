/**
 * V3: the own steps for the window „Postava“, which `app.ts` builds and no feature reaches (as `answers/branch-name.ts`). One for the page: the feature
 * `buckles` writes them, the window reads them whenever it draws itself. Null = the server says nothing about buckles.
 */
import type { BuckleRules } from '@ronnage/content-schema';
import type { OwnSteps } from './buckle-model';
import { bakedBuckleRules } from './buckle-rules';

let own: OwnSteps | null = null;
export const setOwnBuckles = (steps: OwnSteps | null): void => void (own = steps);

export interface WornBuckles {
  readonly rules: BuckleRules;
  readonly steps: OwnSteps;
}
/** Null = nothing is said about buckles anywhere: they are asleep, or none is tempered yet. */
export function ownBuckles(): WornBuckles | null {
  const rules = bakedBuckleRules();
  return rules && own && Object.keys(own).length > 0 ? { rules, steps: own } : null;
}
