import { activeBuckles, clampLevel, derivePlayerStats, gearBonusOf } from '@ronnage/shared';
import type { EventBus, SimContext } from '../../core';
import { CombatClock, CombatStats, Faction, GearBonus, Health, Mana } from './components';

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/**
 * On `presence.player_entered`: Health/Mana/CombatStats from `derivePlayerStats` (class, saved
 * level clamped to 1..max_level, `balance.stats`; M4.md §5.2), saved HP/MP clamped to the new
 * maxima, Faction `player`, CombatClock at -Infinity (M3.md §5.3). M5 (M5.md §4.2): the gear bonus
 * of the equipped items of `inventory` (`gearBonusOf`) is stored as `GearBonus` and fed into
 * `derivePlayerStats`, so saved HP is clamped to the geared maximum. M7: CombatStats also carries
 * `matk`/`mdef` (skills).
 */
export function subscribeVitals(bus: EventBus, ctx: SimContext): void {
  bus.on('presence.player_entered', ({ entity, classId, vitals, progress, inventory }) => {
    const { world, content } = ctx;
    if (!world.exists(entity) || !Object.hasOwn(content.classes, classId)) return;
    const cls = content.classes[classId];
    if (!cls) return;
    const level = clampLevel(progress?.level ?? 1, content.balance.xp_curve.max_level);
    const gear = gearBonusOf(inventory?.items ?? [], content.items, content.sets, {
      rules: activeBuckles(content.balance),
      classId,
      steps: inventory?.buckles,
    });
    world.add(entity, GearBonus, gear);
    const derived = derivePlayerStats(cls, level, content.balance, gear);
    const maxHp = derived.maxHp;
    const maxMp = derived.maxMp;
    const hp = vitals ? clamp(Math.round(vitals.hp), 1, maxHp) : maxHp;
    const mp = vitals ? clamp(Math.round(vitals.mp), 0, maxMp) : maxMp;
    world.add(entity, Health, { hp, maxHp });
    world.add(entity, Mana, { mp, maxMp });
    world.add(entity, CombatStats, {
      patk: derived.patk,
      pdef: derived.pdef,
      atkSpeed: derived.atkSpeed,
      attackRange: derived.attackRange,
      critChance: derived.critChance,
      // M7 (ADR 0031 §8): magic attack / defence for skills.
      matk: derived.matk,
      mdef: derived.mdef,
    });
    world.add(entity, Faction, { id: 'player' });
    world.add(entity, CombatClock, { lastMs: Number.NEGATIVE_INFINITY });
  });
}
