/**
 * P3 (docs/milestones/T2.md §4.2, `mob.fighters`): the more fight a creature, the less every blow takes from it, by their level. As less damage and not as
 * more health: whoever comes late or falls changes it at once, and shares of loot and contributions stay what everybody really took from it.
 */
import type { Mob as MobTemplate } from '@ronnage/content-schema';
import { fightersFactorOf } from '@ronnage/shared';
import { defineComponent, type EntityId, type EventBus, type SimContext } from '../../core';
import { isBot, Player } from '../presence';
import { InZone, Position } from '../spatial';
import { mobTemplateOf } from '../spawn';
import { isAlive, registerDamageFactor } from '../vitals';
import { Level } from './components';

/** @internal Who has struck a creature with `fighters` lately (blows that hurt it, marks and poison too), oldest first. Goes with the creature. */
export interface Fighters {
  list: readonly { readonly entity: EntityId; readonly atMs: number }[];
}
export const Fighters = defineComponent<Fighters>('progression.fighters');

type Rules = NonNullable<MobTemplate['fighters']>;

const rulesOf = ({ world, content }: SimContext, mob: EntityId): Rules | undefined =>
  mobTemplateOf(world, content, mob)?.fighters;

/** Whoever counts now: alive, near enough, and struck it within `within_s`. No bot. */
export function fightersOf(ctx: SimContext, mob: EntityId): EntityId[] {
  const { world, clock } = ctx;
  const rules = rulesOf(ctx, mob);
  const at = rules && world.get(mob, Position);
  if (!rules || !at) return [];
  const zoneId = world.get(mob, InZone)?.zoneId;
  return (world.get(mob, Fighters)?.list ?? []).flatMap(({ entity, atMs }) => {
    if (clock.nowMs - atMs > rules.within_s * 1000 || !isAlive(world, entity)) return [];
    const own = world.get(entity, Position);
    const isNear = own !== undefined && Math.hypot(own.x - at.x, own.z - at.z) <= rules.within_m;
    return isNear && world.get(entity, InZone)?.zoneId === zoneId ? [entity] : [];
  });
}

/** @internal */
export function subscribeFighters(bus: EventBus, ctx: SimContext): void {
  const { world, clock } = ctx;

  bus.on('vitals.damaged', ({ entity, source }) => {
    if (source === null || !world.exists(source) || !world.exists(entity)) return;
    if (!world.has(source, Player) || isBot(world, source)) return;
    const rules = rulesOf(ctx, entity);
    if (!rules) return;
    const others = (world.get(entity, Fighters)?.list ?? []).filter(
      (one) => one.entity !== source && clock.nowMs - one.atMs <= rules.within_s * 1000,
    );
    world.add(entity, Fighters, { list: [...others, { entity: source, atMs: clock.nowMs }] });
  });

  registerDamageFactor(world, (target) => {
    const rules = rulesOf(ctx, target);
    if (!rules) return 1;
    const levels = fightersOf(ctx, target).map((one) => world.get(one, Level)?.level ?? 1);
    return 1 / fightersFactorOf(rules, levels);
  });
}
