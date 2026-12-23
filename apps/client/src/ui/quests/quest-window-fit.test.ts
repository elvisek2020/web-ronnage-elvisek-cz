import { existsSync, readFileSync } from 'node:fs';
import { questTextKey } from '@ronnage/content-schema';
import { rewardChoice } from '@ronnage/shared';
import catalog from 'virtual:ronnage-quests';
import { describe, expect, it } from 'vitest';

/**
 * M6.1: at 1280 × 720 the page of every story quest shows its reward without scrolling (quest-window.css,
 * rooms up to 640 px high). The sizes were measured in a browser over all quests; the test keeps new texts
 * and goals inside them. Needs `pnpm content:build`.
 */
const PAGE = {
  height: 354,
  head: 60,
  gaps: 15,
  heading: 23,
  goal: 23.3,
  bar: 6.3,
  line: 20,
  gap: 7.5,
};
const REWARD = { plain: 65, withChoice: 104 };
/** Characters on a line of the left column (354 px, 15 px type), a little less than measured. */
const LINE_CHARS = 54;
/** With more goals than this the words stand under the map in two or three wide lines. */
const FEW_GOALS = 4;
const WIDE_CHARS = 90;
const WIDE_MAP = 136;

const file = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);
const bundle = existsSync(file)
  ? (JSON.parse(readFileSync(file, 'utf8')) as {
      i18n: { cs: Record<string, string> };
      items: Record<string, never>;
    })
  : null;

describe.skipIf(!catalog || !bundle)('window „Úkoly“ at 1280 × 720 (M6.1)', () => {
  const story = catalog?.quests.filter(({ category }) => category === 'main') ?? [];

  it.each(story.map((quest) => [quest.id, quest] as const))('%s fits', (id, quest) => {
    const chars = bundle?.i18n.cs[questTextKey(id, 'offer')]?.length ?? 0;
    expect(chars).toBeGreaterThan(0);
    const objectives = quest.stages.flatMap((stage) => stage.objectives);
    const rows = objectives.length + ((quest.turn_in ?? quest.giver) === quest.giver ? 0 : 1);
    // Only goals of the current stage count, so the longest stage decides.
    const bars = Math.max(
      ...quest.stages.map(
        (stage) => stage.objectives.filter((goal) => 'count' in goal && goal.count > 1).length,
      ),
    );
    const goals = PAGE.heading + rows * PAGE.goal + bars * PAGE.bar;
    const few = rows <= FEW_GOALS;
    const lines = Math.ceil(chars / (few ? LINE_CHARS : WIDE_CHARS)) * PAGE.line;
    const choice = ['class.warden', 'class.rune_mage'].some(
      (classId) => rewardChoice(quest.rewards, classId, bundle?.items ?? {}).length > 1,
    );
    const used =
      PAGE.head +
      PAGE.gaps +
      (few ? goals : Math.max(goals, WIDE_MAP)) +
      PAGE.gap +
      lines +
      (choice ? REWARD.withChoice : REWARD.plain);
    expect(used).toBeLessThanOrEqual(PAGE.height);
  });
});
