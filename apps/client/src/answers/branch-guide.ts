/**
 * R3 (docs/milestones/R3.md, ADR 0093): the branches as the content knows them, baked in as `__BRANCH_GUIDE__`: which old button becomes which skill, and
 * the prices. Tests pass a guide: the Vite define does not exist under Vitest.
 */
import type { BranchGuide, SkillCatalog } from '@ronnage/content-schema';
import { skillOf } from '../skills/catalog';

/** The baked guide; null outside a Vite build and for a content without branches. */
export function bakedBranchGuide(): BranchGuide | null {
  return typeof __BRANCH_GUIDE__ === 'undefined' ? null : __BRANCH_GUIDE__;
}

/** Forms with which another player shields the people around him; nobody has to be of the own class for it. */
export function formsForFriends(guide: BranchGuide | null, catalog: SkillCatalog | null): string[] {
  const forms = Object.values(guide?.classes ?? {}).flatMap(({ stay, go }) =>
    [...stay.ranks, ...go.ranks].map(({ form }) => form),
  );
  return [...new Set(forms)].filter((form) => {
    const entry = skillOf(catalog, form);
    const shields = entry?.effects.some(
      (effect) =>
        effect.kind === 'shield' &&
        (effect.area !== undefined || entry.ally === 'weakest' || entry.ground?.friends === true),
    );
    return shields === true;
  });
}
