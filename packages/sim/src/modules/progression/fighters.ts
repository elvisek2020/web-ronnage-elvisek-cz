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
import { bodyLevelOf } from './api';

/** `amount` = what it would have been without any other fighter, so blows of different moments compare. */
interface Blow {
  readonly atMs: number;
  readonly amount: number;
}

/** @internal Who has struck a creature with `fighters` lately (blows that hurt it, marks and poison too), oldest first. Goes with the creature. */
export interface Fighters {
  list: readonly { readonly entity: EntityId; readonly blows: readonly Blow[] }[];
}
export const Fighters = defineComponent<Fighters>('progression.fighters');

type Rules = NonNullable<MobTemplate['fighters']>;

const rulesOf = ({ world, content }: SimContext, mob: EntityId): Rules | undefined =>
  mobTemplateOf(world, content, mob)?.fighters;

const lately = (blows: readonly Blow[], { within_s }: Rules, nowMs: number): readonly Blow[] =>
  blows.filter(({ atMs }) => nowMs - atMs <= within_s * 1000);

/**
 * Whoever counts now: alive, near enough, and dealt a fair part (`fair_share`) of what the busiest of them dealt within `within_s`. No bot.
 * So a stranger who only scratches the creature now and then makes it no tougher for the one who fights it.
 */
export function fightersOf(ctx: SimContext, mob: EntityId): EntityId[] {
  const { world, clock } = ctx;
  const rules = rulesOf(ctx, mob);
  const at = rules && world.get(mob, Position);
  if (!rules || !at) return [];
  const zoneId = world.get(mob, InZone)?.zoneId;
  const present = (world.get(mob, Fighters)?.list ?? []).flatMap(({ entity, blows }) => {
    const recent = lately(blows, rules, clock.nowMs);
    if (recent.length === 0 || !isAlive(world, entity)) return [];
    const own = world.get(entity, Position);
    const isNear = own !== undefined && Math.hypot(own.x - at.x, own.z - at.z) <= rules.within_m;
    if (!isNear || world.get(entity, InZone)?.zoneId !== zoneId) return [];
    return { entity, dealt: recent.reduce((sum, { amount }) => sum + amount, 0) };
  });
  const most = Math.max(0, ...present.map(({ dealt }) => dealt));
  return present
    .filter(({ dealt }) => dealt >= (rules.fair_share ?? 0) * most)
    .map(({ entity }) => entity);
}

/** @internal */
export function subscribeFighters(bus: EventBus, ctx: SimContext): void {
  const { world, clock } = ctx;

  /** What every blow is divided by now. */
  const factorOf = (mob: EntityId, rules: Rules): number =>
    fightersFactorOf(
      rules,
      // D1: in step it is as strong as its friend.
      fightersOf(ctx, mob).map((one) => bodyLevelOf(world, one)),
    );

  bus.on('vitals.damaged', ({ entity, source, amount }) => {
    if (source === null || !world.exists(source) || !world.exists(entity)) return;
    if (!world.has(source, Player) || isBot(world, source)) return;
    const rules = rulesOf(ctx, entity);
    if (!rules) return;
    const known = (world.get(entity, Fighters)?.list ?? [])
      .map((one) => ({ ...one, blows: lately(one.blows, rules, clock.nowMs) }))
      .filter(({ blows }) => blows.length > 0);
    // Still the factor this blow was divided by: it does not count itself yet.
    const blow = { atMs: clock.nowMs, amount: amount * factorOf(entity, rules) };
    const own = known.find((one) => one.entity === source)?.blows ?? [];
    world.add(entity, Fighters, {
      list: [
        ...known.filter((one) => one.entity !== source),
        { entity: source, blows: [...own, blow] },
      ],
    });
  });

  registerDamageFactor(world, (target) => {
    const rules = rulesOf(ctx, target);
    return rules ? 1 / factorOf(target, rules) : 1;
  });
}
