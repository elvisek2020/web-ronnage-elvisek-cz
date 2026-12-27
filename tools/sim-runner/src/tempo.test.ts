/**
 * M6.2 tempo and duel check (docs/milestones/M6.2.md §8, bible §9.3): the real content
 * (`checkContent` on `content/`), no simulation. 1) Kills per level against normal mobs of about
 * the player's level: ≈ 50 at level 10 and ≈ 90 at level 19 (median XP of the normal templates
 * within ±1 level, `killReward` with the level difference rule). 2) An expected-value duel of a
 * warden of the level of every new normal mob, wearing the gear tier before the mob's region (none
 * below 8, `glade` from 8, `ridge` from 12), against one mob of its level: the warden wins with a
 * margin and the fight is not endless. Expected damage per swing follows `resolveAttack` (miss,
 * crit, the defence curve); skills and potions are left out (they only help the player).
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import type { ContentBundle, Item, Mob as MobTemplate } from '@ronnage/content-schema';
import { derivePlayerStats, gearBonusOf, killReward } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
/** Mobs of M6.2 (levels 5–20); the valley mobs of M3–M5 keep their own balance. */
const MIN_LEVEL = 5;
/** "≈": kills per level may differ from the target by this share. */
const TEMPO_TOLERANCE = 0.2;
/** The warden ends a duel against a mob of its level with at least this share of its HP. */
const MIN_HP_LEFT = 0.3;
/** ... and kills it within this many seconds. */
const MAX_FIGHT_S = 30;

let content: ContentBundle;

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
});

/**
 * The M6.2 normal templates of the duel (bible §9.2; the elite `ash_foreman` has its own duel with
 * skills in foreman.test.ts (M6.1), the valley boss `ancient_stoneshell` predates M6.2).
 */
const DUEL_EXCLUDED = new Set([
  'mob.ash_foreman',
  'mob.ancient_stoneshell',
  // R2.2: an elite too, camps.test.ts has his fight.
  'mob.ash_master',
]);

/** Normal templates of the M6.2 levels. */
function normalMobs(): MobTemplate[] {
  // R2.4, R3: creatures of a private fight have their own tests (guardian.test.ts, second-shadow.test.ts).
  const own = new Set<string>(Object.values(content.encounters ?? {}).map(({ mob }) => mob));
  return Object.values(content.mobs).filter(
    (m) => m.rank === 'normal' && m.level >= MIN_LEVEL && !own.has(m.id),
  );
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** Kills a player of `level` needs for one level against normal mobs within ±1 level. */
function killsPerLevel(level: number): number {
  const rules = content.balance.progression;
  const xps = normalMobs()
    .filter((m) => Math.abs(m.level - level) <= 1)
    .map((m) => killReward({ xp: m.xp, sp: m.sp }, level, m.level, rules.level_diff_xp).xp);
  expect(xps.length).toBeGreaterThan(0);
  const needed = rules.xp_to_next[level - 1] as number;
  return needed / median(xps);
}

/** Gear tier ids of the warden duel by player level. */
function tierOf(level: number): string | null {
  if (level >= 12) return 'ridge';
  if (level >= 8) return 'glade';
  return null;
}

function wardenGear(level: number): Item[] {
  const tier = tierOf(level);
  if (tier === null) return [];
  return Object.values(content.items).filter(
    (item) =>
      item.id.startsWith(`item.${tier}_`) &&
      item.slot !== undefined &&
      (item.classes === undefined || item.classes.includes('class.warden')),
  );
}

/** Expected damage per swing of `patk` against `pdef` (resolveAttack in expectation). */
function expectedHit(patk: number, pdef: number, critChance: number): number {
  const c = content.balance.combat;
  const base = (patk * c.defense_constant) / (c.defense_constant + pdef);
  const crit = 1 + critChance * (c.crit_multiplier - 1);
  return Math.max(c.min_damage, base * crit) * (1 - c.miss_chance);
}

interface Duel {
  mob: string;
  level: number;
  fightS: number;
  hpLeft: number;
}

function duel(mob: MobTemplate): Duel {
  const warden = content.classes['class.warden'];
  if (!warden) throw new Error('no warden');
  const gear = wardenGear(mob.level);
  const bonus = gearBonusOf(
    gear.map((item) => ({ slot: `equip:${item.slot ?? ''}`, itemId: item.id })),
    content.items,
    content.sets,
    undefined,
  );
  const me = derivePlayerStats(warden, mob.level, content.balance, bonus);
  const myDps = expectedHit(me.patk, mob.stats.pdef, me.critChance) * me.atkSpeed;
  const mobDps =
    expectedHit(mob.stats.patk, me.pdef, content.balance.combat.crit_chance) * mob.stats.atk_speed;
  const fightS = mob.stats.hp / myDps;
  const hpLeft = Math.max(0, me.maxHp - mobDps * fightS) / me.maxHp;
  return { mob: mob.id, level: mob.level, fightS, hpLeft };
}

describe('M6.2 tempo (bible §9.3)', () => {
  it('level 10 needs about 50 kills, level 19 about 90', () => {
    const at10 = killsPerLevel(10);
    const at19 = killsPerLevel(19);
    expect(Math.abs(at10 - 50) / 50).toBeLessThanOrEqual(TEMPO_TOLERANCE);
    expect(Math.abs(at19 - 90) / 90).toBeLessThanOrEqual(TEMPO_TOLERANCE);
  });

  it('kills per level grow steadily from level 5 to 19', () => {
    const curve = Array.from({ length: 15 }, (_, i) => killsPerLevel(i + 5));
    for (let i = 1; i < curve.length; i++) {
      expect(curve[i] as number).toBeGreaterThan((curve[i - 1] as number) * 0.85);
    }
  });

  it('a warden with the previous gear tier beats every new normal mob of its level', () => {
    const duels = normalMobs()
      .filter((m) => !DUEL_EXCLUDED.has(m.id))
      .map(duel);
    expect(duels.length).toBeGreaterThanOrEqual(25);
    const weak = duels.filter((d) => d.hpLeft < MIN_HP_LEFT || d.fightS > MAX_FIGHT_S);
    expect(weak).toEqual([]);
    // Fights are no walkover either: on average at least a few seconds.
    const meanS = duels.reduce((sum, d) => sum + d.fightS, 0) / duels.length;
    expect(meanS).toBeGreaterThan(5);
  });
});
