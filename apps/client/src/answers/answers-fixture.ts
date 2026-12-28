/** R3: a guide with the ids of the game (docs/milestones/R3.md §5), for unit tests and the trace of the client. Prices are not kept in step. */
import type { Branch, BranchGuide, BranchRule } from '@ronnage/content-schema';

type Swap = readonly [place: `skill.${string}`, form: `skill.${string}`];
const PRICES = [undefined, 25_000, 50_000];
const branch = (id: `branch.${string}`, swaps: readonly Swap[]): Branch => ({
  id,
  name_key: `${id}.name`,
  desc_key: `${id}.desc`,
  ranks: swaps.map(([place, form], i) => {
    const sp = PRICES[i];
    return { place, form, ...(sp === undefined ? {} : { sp }) };
  }),
});

/** A guide of one class with buttons of a test. */
export const testBranchGuide = (
  classId: string,
  { stay, go }: { readonly stay: readonly Swap[]; readonly go: readonly Swap[] },
): BranchGuide => ({
  level: 1,
  question: null,
  classes: { [classId]: { stay: branch('branch.stay', stay), go: branch('branch.go', go) } },
});

export const TEST_BRANCH_GUIDE: BranchGuide = {
  level: 20,
  question: null,
  classes: {
    'class.warden': {
      stay: branch('branch.wall', [
        ['skill.iron_skin', 'skill.brace'],
        ['skill.battle_cry', 'skill.come_here'],
        ['skill.sweep', 'skill.give_back'],
      ]),
      go: branch('branch.edge', [
        ['skill.iron_skin', 'skill.open_wound'],
        ['skill.shield_knock', 'skill.thrown_shield'],
        ['skill.hamstring', 'skill.all_in'],
      ]),
    },
    'class.rune_mage': {
      stay: branch('branch.lantern', [
        ['skill.snare_rune', 'skill.light_circle'],
        ['skill.ward_rune', 'skill.ward_all'],
        ['skill.rune_shield', 'skill.lend_light'],
      ]),
      go: branch('branch.lightning', [
        ['skill.rune_burst', 'skill.lightning'],
        ['skill.snare_rune', 'skill.write_again'],
        ['skill.ward_rune', 'skill.all_in'],
      ]),
    },
  },
};

const DEEPER = [
  { level: 21, sp: 30_000 },
  { level: 22, sp: 45_000 },
  { level: 23, sp: 60_000 },
] as const;

/** P6: `guide` with the ranks IV to VI of every branch, open up to `open` (3 = they sleep, as shipped). `rules[0]` = the one of the first button. */
export function withDeeper(
  guide: BranchGuide,
  open: number,
  rules: readonly [BranchRule, BranchRule, BranchRule] = [
    { kind: 'swallows_first' },
    { kind: 'one_rune_is_enough' },
    { kind: 'next_cast_at_once', within_s: 8 },
  ],
): BranchGuide {
  const deeper = (branch: Branch): Branch => ({
    ...branch,
    deeper: branch.ranks.map(({ form }, i) => ({
      ...{ form, ...DEEPER[i]!, rule: rules[i]! },
      name_key: `${branch.id}.rank_${i + 4}.name`,
      desc_key: `${branch.id}.rank_${i + 4}.desc`,
    })),
  });
  const classes: BranchGuide['classes'] = {};
  for (const [id, { stay, go }] of Object.entries(guide.classes))
    classes[id] = { stay: deeper(stay), go: deeper(go) };
  return { ...guide, open_ranks: open, classes };
}
