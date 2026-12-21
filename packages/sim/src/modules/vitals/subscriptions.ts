import { clampLevel, derivePlayerStats } from '@ronnage/shared';
import type { EventBus, SimContext } from '../../core';
import { CombatClock, CombatStats, Faction, Health, Mana } from './components';

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/**
 * On `presence.player_entered`: Health/Mana/CombatStats from `derivePlayerStats` (class, saved
 * level clamped to 1..max_level, `balance.stats`; M4.md §5.2), saved HP/MP clamped to the new
 * maxima, Faction `player`, CombatClock at -Infinity (M3.md §5.3).
 */
export function subscribeVitals(bus: EventBus, ctx: SimContext): void {
  bus.on('presence.player_entered', ({ entity, classId, vitals, progress }) => {
    const { world, content } = ctx;
    if (!world.exists(entity) || !Object.hasOwn(content.classes, classId)) return;
    const cls = content.classes[classId];
    if (!cls) return;
    const level = clampLevel(progress?.level ?? 1, content.balance.xp_curve.max_level);
    const derived = derivePlayerStats(cls, level, content.balance);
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
    });
    world.add(entity, Faction, { id: 'player' });
    world.add(entity, CombatClock, { lastMs: Number.NEGATIVE_INFINITY });
  });
}
