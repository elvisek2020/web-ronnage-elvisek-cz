import { clampLevel, derivePlayerStats, killReward, xpRequired } from '@ronnage/shared';
import type { EventBus, SimContext } from '../../core';
import { gearBonusOfEntity } from '../vitals';
import { grantXp, xpFactorOf } from './api';
import { Experience, Level, StatSheet } from './components';
import { subscribeFighters } from './fighters';

/**
 * M4.md §5.3: `presence.player_entered` → Level/Experience/StatSheet from `progress` (clamped);
 * `spawn.mob_killed` → `grantXp` to the killer (player with Level) with `killReward` (M5.1: times
 * the XP boost `xpFactorOf`);
 * `vitals.died` of a player → death XP penalty (`death_xp_penalty_pct`, 0 in M4).
 */
export function subscribeProgression(bus: EventBus, ctx: SimContext): void {
  const { world, content } = ctx;
  subscribeFighters(bus, ctx); // P3

  // `vitals` (an earlier module) already derived Health/Mana/CombatStats from the same level.
  bus.on('presence.player_entered', ({ entity, classId, progress }) => {
    if (!world.exists(entity) || !Object.hasOwn(content.classes, classId)) return;
    const cls = content.classes[classId];
    if (!cls) return;
    const { balance } = content;
    const maxLevel = balance.xp_curve.max_level;
    const level = clampLevel(progress?.level ?? 1, maxLevel);
    const needed = xpRequired(level, balance.progression.xp_to_next, maxLevel);
    const xp = Math.min(Math.max(0, Math.floor(progress?.xp ?? 0)), Math.max(0, needed - 1));
    const sp = Math.max(0, Math.floor(progress?.sp ?? 0));
    world.add(entity, Level, { level });
    world.add(entity, Experience, { xp, sp });
    world.add(entity, StatSheet, {
      attributes: { ...cls.attributes },
      // M5: `vitals` stored the gear bonus of the spawn inventory first.
      stats: derivePlayerStats(cls, level, balance, gearBonusOfEntity(world, entity)),
    });
  });

  bus.on('spawn.mob_killed', ({ entity, templateId, killer, xp, sp }) => {
    if (killer === null || !world.exists(killer)) return;
    const level = world.get(killer, Level);
    if (!level) return;
    const mobLevel = Object.hasOwn(content.mobs, templateId)
      ? (content.mobs[templateId]?.level ?? 1)
      : 1;
    const reward = killReward(
      { xp, sp },
      level.level,
      mobLevel,
      content.balance.progression.level_diff_xp,
      // M5.1 (ADR 0033): the XP boost (weekend window or GM), kill XP only.
      xpFactorOf(world),
    );
    grantXp(ctx, killer, reward.xp, reward.sp, entity);
  });

  bus.on('vitals.died', ({ entity }) => {
    if (!world.exists(entity)) return;
    const level = world.get(entity, Level);
    const experience = world.get(entity, Experience);
    if (!level || !experience) return;
    const { balance } = content;
    const needed = xpRequired(
      level.level,
      balance.progression.xp_to_next,
      balance.xp_curve.max_level,
    );
    const loss = Math.floor(balance.progression.death_xp_penalty_pct * needed);
    if (!(loss > 0)) return;
    world.add(entity, Experience, { xp: Math.max(0, experience.xp - loss), sp: experience.sp });
  });
}
