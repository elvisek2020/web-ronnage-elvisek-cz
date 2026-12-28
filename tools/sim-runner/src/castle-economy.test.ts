/**
 * H1 (docs/milestones/H1.md §10, gate 7): what the quests of the castle Strážov add to the old land. `quest-economy.test.ts` keeps the band of the inland pack
 * and of the coast; a new file is in none of them, so the castle has its own: it fills the two emptiest levels, never replaces the hunting and gives no gear.
 */
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Quest } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { goldPerLevel } from './economy';
import { paceOf } from './quest-economy';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const CLASSES = ['class.warden', 'class.rune_mage'] as const;
const OLD_LAND = /^(chapter_[1-8]|side_\d+|contracts|coast(_west|_east)?)\.yaml$/;
const CASTLE = /^castle\.yaml$/;
/** The levels the old land carries (`OLD_CAP` of quest-economy.test.ts). */
const LEVELS = 19;
/** All eight quests of the design together stay under this (docs/milestones/H1.md); H1 has four of them. */
const MOST_OF_ALL = 0.54;
const MOST_OF_A_LEVEL = 0.8;
const MOST_GOLD = 0.045;

let content: ContentBundle;
let land: Quest[];
let castle: Quest[];
beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  const packOf = async (files: RegExp): Promise<Quest[]> => {
    const ids = new Set<string>();
    for (const file of await readdir(resolve(CONTENT_DIR, 'quests'))) {
      if (!files.test(file)) continue;
      const yaml = await readFile(resolve(CONTENT_DIR, 'quests', file), 'utf8');
      for (const match of yaml.matchAll(/\bid: (quest\.[a-z0-9_]+)/g)) ids.add(match[1]!);
    }
    return content.quests!.quests.filter(({ id }) => ids.has(id));
  };
  land = (await packOf(OLD_LAND)).filter((quest) => !quest.rare_hunt && !quest.group);
  castle = await packOf(CASTLE);
});

const percent = (value: number) => `${(100 * value).toFixed(1)} %`;

describe('the quests of the castle', () => {
  it.each(CLASSES)('%s: they carry the empty levels and never replace the hunting', (classId) => {
    const sharesOf = (played: readonly Quest[]) => {
      const pace = paceOf(content, played, classId).slice(0, LEVELS);
      const quest = pace.reduce((sum, level) => sum + level.questXp, 0);
      const all = pace.reduce((sum, level) => sum + level.questXp + level.killXp, 0);
      return {
        total: quest / all,
        levels: pace.map(({ killXp, questXp }) => questXp / (questXp + killXp)),
      };
    };
    const [before, now] = [sharesOf(land), sharesOf([...land, ...castle])];
    const summary = `${percent(before.total)} → ${percent(now.total)}, per level ${now.levels.map(percent).join(' ')}`;
    expect(now.total, summary).toBeGreaterThan(before.total);
    expect(now.total, summary).toBeLessThanOrEqual(MOST_OF_ALL);
    expect(Math.max(...now.levels), summary).toBeLessThanOrEqual(MOST_OF_A_LEVEL);
    // Level 17 had two quests, the fewest of all.
    expect(now.levels[16]! - before.levels[16]!, summary).toBeGreaterThan(0.1);
  });

  it('bring little gold, no gear and nothing to drink', () => {
    expect(castle).toHaveLength(4);
    for (const { id, min_level, rewards } of castle) {
      expect([rewards.items, rewards.choice], id).toEqual([undefined, undefined]);
      const share = rewards.currency / goldPerLevel(content, min_level);
      expect(share, `${id}: ${percent(share)}`).toBeLessThanOrEqual(MOST_GOLD);
    }
  });
});
