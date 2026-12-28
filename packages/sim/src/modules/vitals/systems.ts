import { regenPerTick } from '@ronnage/shared';
import type { SystemDef } from '../../core';
import { regenFactorOf } from './api';
import { CombatClock, Dead, Faction, Health, Mana, RegenCarry, RegenPause } from './components';
import { isInCombat } from './fight';

/**
 * `vitals.regen` (post_update, order -10): alive entities out of combat (`isInCombat`: `balance.regen.out_of_combat_s`,
 * for players sooner once the fight is over) regain `regenPerTick(max, *_pct_per_s, tickMs, factor)` HP (and
 * MP for players), accumulated in RegenCarry and applied in whole points (M3.md §5.3). M4.8: the
 * factor is the entity's `RegenFactor` (1 when absent; `rest` sets `sit_factor` while seated).
 * No events.
 */
export const regenSystem: SystemDef = {
  id: 'vitals.regen',
  phase: 'post_update',
  order: -10,
  run(ctx) {
    const { world, clock, content, tickMs } = ctx;
    const rules = content.balance.regen;
    const now = clock.nowMs;
    for (const entity of world.query(Health, CombatClock)) {
      const health = world.require(entity, Health);
      const mana = world.get(entity, Mana);
      const hpMissing = health.hp < health.maxHp;
      const mpBelow = mana !== undefined && mana.mp < mana.maxMp;
      // Whoever is whole and has nothing left over is done, dead or alive, fighting or not: nearly everybody in every tick.
      if (!hpMissing && !mpBelow) {
        if (!world.has(entity, RegenPause) && !world.has(entity, RegenCarry)) continue;
      }
      const monster = world.get(entity, Faction)?.id === 'monster';
      const mpMissing = !monster && mpBelow;
      if (world.has(entity, Dead)) continue;
      if (isInCombat(ctx, entity)) continue;
      const pause = world.get(entity, RegenPause);
      if (pause && now < pause.untilMs) continue;
      if (pause) world.remove(entity, RegenPause);
      if (!hpMissing && !mpMissing) {
        if (world.has(entity, RegenCarry)) world.remove(entity, RegenCarry);
        continue;
      }
      const carry = world.get(entity, RegenCarry) ?? { hp: 0, mp: 0 };
      const factor = regenFactorOf(world, entity);
      let carryHp = 0;
      let carryMp = 0;
      if (hpMissing) {
        const rate = monster ? rules.mob_hp_pct_per_s : rules.player_hp_pct_per_s;
        carryHp = carry.hp + regenPerTick(health.maxHp, rate, tickMs, factor);
        const points = Math.floor(carryHp);
        if (points > 0) {
          const hp = Math.min(health.maxHp, health.hp + points);
          world.add(entity, Health, { hp, maxHp: health.maxHp });
          carryHp = hp >= health.maxHp ? 0 : carryHp - points;
        }
      }
      if (mpMissing && mana) {
        carryMp = carry.mp + regenPerTick(mana.maxMp, rules.player_mp_pct_per_s, tickMs, factor);
        const points = Math.floor(carryMp);
        if (points > 0) {
          const mp = Math.min(mana.maxMp, mana.mp + points);
          world.add(entity, Mana, { mp, maxMp: mana.maxMp });
          carryMp = mp >= mana.maxMp ? 0 : carryMp - points;
        }
      }
      world.add(entity, RegenCarry, { hp: carryHp, mp: carryMp });
    }
  },
};
