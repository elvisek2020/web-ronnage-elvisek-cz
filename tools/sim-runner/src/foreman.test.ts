/**
 * The gate at level 18 (docs/milestones/M6.1.md §12.4, rule 10 of §3): `quest.black_watch` asks for one
 * ash foreman, an elite of level 19 that heals beyond his leash. The main line never needs a second
 * player, so both classes must beat him alone at the level of the quest, in the gear a shop sells there
 * (`highland`), with their own skills and ONE grand healing draught, in at least 80 % of 50 seeds.
 * Real content, real GAME_MODULES, real place; only the other mobs of the place are left out (they are
 * killed or pulled away first). The player presses what a careful person presses. R2.1: the foreman announces a sweep on the
 * ground, and the player leaves four of five; whoever stands still pays for it.
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { duel, HANDS } from './duel';
import { GEAR_TIERS } from './economy';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const FOREMAN = 'mob.ash_foreman';
const GATE = 'quest.black_watch';
const SEEDS = Array.from({ length: 50 }, (_, i) => i + 1);
const MIN_WINS = 0.8;
const DODGE = 0.8;

let content: ContentBundle;
let level: number;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  const gate = content.quests?.quests.find((quest) => quest.id === GATE);
  if (!gate) throw new Error(`no ${GATE}`);
  level = gate.min_level;
}, 900_000);

describe('the ash foreman of quest.black_watch (M6.1.md §12.4)', () => {
  it.each(Object.keys(HANDS))('%s beats him alone in at least four of five fights', (classId) => {
    const mob = content.mobs[FOREMAN]!;
    // One shop set below the best one of the level.
    const gear = GEAR_TIERS.filter((t) => t.crafted && t.level <= level).at(-2)!.name;
    expect(gear).toBe('highland');
    const duels = SEEDS.map((seed) =>
      duel({ content, classId, mob, level, gear, seed, dodge: DODGE }),
    );
    const won = duels.filter((d) => d.won);
    const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
    const summary =
      `${classId} level ${level}: ${won.length}/${duels.length} won, ` +
      `${mean(duels.map((d) => d.seconds)).toFixed(0)} s, ` +
      `${(100 * mean(won.map((d) => d.hpLeft))).toFixed(0)} % HP left, ` +
      `draught in ${duels.filter((d) => d.drank).length}`;
    expect(won.length / duels.length, summary).toBeGreaterThanOrEqual(MIN_WINS);
    expect(mean(duels.map((d) => d.marks)), summary).toBeGreaterThan(2);
  });
});
