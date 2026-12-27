/**
 * R3 test fixture (docs/modules/branches.md): every class of a test content gets both answers. Its first skills are the places, each form is a copy of
 * the skill it replaces under a name of its own, so a test sees the swap and nothing else. Pure data: imports nothing from `./index`.
 */
import type {
  BranchAnswer,
  ClassBranches,
  ContentBundle,
  Item,
  Skill,
} from '@ronnage/content-schema';
import { TEST_ENCOUNTER_ID, TEST_ENCOUNTER_QUEST_ID } from './encounter-fixture';
import { TEST_KEEPER_ID } from './npc-fixture';

/** Who teaches the buttons in `withTestTeacher`; speaks as the keeper does. */
export const TEST_TEACHER_ID = 'npc.test_teacher';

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

/**
 * The question of `withTestBranches` in a world with `withTestEncounter`: its fire is the lamp and lends „stay“, its quest asks for an answer after the
 * fight, `candle` is what another answer costs.
 */
export function withTestQuestion(content: ContentBundle, candle: string): ContentBundle {
  const { branches, encounters, quests } = content;
  const fight = encounters?.[TEST_ENCOUNTER_ID];
  if (!branches || !fight || !quests) throw new Error('withTestQuestion: no branches or no fight');
  return {
    ...content,
    branches: {
      ...branches,
      question: { quest: TEST_ENCOUNTER_QUEST_ID, candle: candle as Item['id'] },
    },
    encounters: { ...encounters, [TEST_ENCOUNTER_ID]: { ...fight, lends: 'stay' } },
    quests: {
      ...quests,
      quests: quests.quests.map((quest) =>
        quest.id === TEST_ENCOUNTER_QUEST_ID
          ? { ...quest, stages: [...quest.stages, { objectives: [{ id: 'b', kind: 'answer' }] }] }
          : quest,
      ),
    },
  };
}

/** One more person of `withTestPeople`, at `at`: whoever has an answer learns its next button there. */
export function withTestTeacher(
  content: ContentBundle,
  zoneId: string,
  at: { x: number; z: number },
): ContentBundle {
  const keeper = content.npcs[TEST_KEEPER_ID];
  const zone = content.zones[zoneId];
  if (!keeper || !zone) throw new Error('withTestTeacher: no test people or no zone');
  const face = { x: at.x, z: at.z + 1 };
  return {
    ...content,
    npcs: { ...content.npcs, [TEST_TEACHER_ID]: { ...keeper, id: TEST_TEACHER_ID, answers: true } },
    zones: {
      ...content.zones,
      [zone.id]: { ...zone, npcs: [...zone.npcs, { npc: TEST_TEACHER_ID, ...at, face }] },
    },
  };
}
