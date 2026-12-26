/**
 * R3 test fixture (docs/modules/branches.md): every class of a test content gets both answers. Its first skills are the places, each form is a copy of
 * the skill it replaces under a name of its own, so a test sees the swap and nothing else. Pure data: imports nothing from `./index`.
 */
import type { BranchAnswer, ClassBranches, ContentBundle, Skill } from '@ronnage/content-schema';

/** Prices of the second and the third button. */
export const TEST_BRANCH_PRICES = [100, 200] as const;
export const TEST_BRANCH_LEVEL = 2;

/** `skill.spark` of the answer `go` → `skill.spark_go`. */
export const testFormOf = (place: string, answer: BranchAnswer): string => `${place}_${answer}`;

/** The content with branches of up to three ranks (fewer for a class with fewer skills, none without any). */
export function withTestBranches(content: ContentBundle): ContentBundle {
  const skills: Record<string, Skill> = { ...content.skills };
  const classes: Record<string, ClassBranches> = {};
  for (const cls of Object.values(content.classes)) {
    const places = cls.skills.slice(0, 1 + TEST_BRANCH_PRICES.length);
    if (places.length === 0) continue;
    const branch = (answer: BranchAnswer): ClassBranches['stay'] => ({
      id: `branch.${cls.id.slice('class.'.length)}_${answer}`,
      name_key: cls.name_key,
      desc_key: cls.name_key,
      ranks: places.map((place, i) => {
        const form = testFormOf(place, answer) as Skill['id'];
        const old = content.skills[place];
        if (old) skills[form] = { ...old, id: form, level_required: TEST_BRANCH_LEVEL };
        const sp = TEST_BRANCH_PRICES[i - 1];
        return { place, form, ...(sp === undefined ? {} : { sp }) };
      }),
    });
    classes[cls.id] = { stay: branch('stay'), go: branch('go') };
  }
  return { ...content, skills, branches: { level: TEST_BRANCH_LEVEL, classes } };
}
