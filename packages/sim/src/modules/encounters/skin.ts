/** HN, PV1 (ADR 0103): a creature that lets only a part of every blow through until something opens its skin for a while. */
import type { EntityId, SimContext } from '../../core';
import { delaySwing } from '../combat';
import { applyEffect } from '../effects';
import { cancelCast } from '../skills';
import { EncounterRun } from './components';
import { encounterOf, tell, writeRun } from './state';
import type { SimEncounterNews } from './types';

const msOf = (seconds: number): number => Math.round(seconds * 1000);

/** @internal He goes on his knees for a while and does nothing; `skillId` = with what he was brought down. False = he cannot. */
export function kneel(
  ctx: SimContext,
  mob: EntityId,
  source: EntityId,
  skillId: string,
  durationMs: number,
): boolean {
  // R3: `sure`, or a mark somebody held a moment ago (`shield.holds`) would take the kneeling away.
  const isDown = applyEffect(ctx, mob, {
    skillId,
    index: 0,
    kind: 'debuff',
    source,
    durationMs,
    modifiers: [],
    root: false,
    stagger: true,
    sure: true,
    perTick: 0,
    ticks: 0,
    intervalMs: 0,
  });
  if (isDown) delaySwing(ctx, mob, ctx.clock.nowMs + durationMs);
  return isDown;
}

/** @internal By how much a blow at `target` counts now (`registerDamageFactor`), 1 for everybody without a skin. */
export function skinFactor(ctx: SimContext, target: EntityId): number {
  const { world, clock } = ctx;
  const run = world.exists(target) ? world.get(target, EncounterRun) : undefined;
  const skin = run && encounterOf(ctx, run.encounterId)?.skin;
  if (!skin) return 1;
  return clock.nowMs < run.openUntilMs ? skin.opened.takes : skin.takes;
}

/** @internal What he was doing is over, he kneels, and the skin is open; while it is open already its time begins anew. */
export function openSkin(
  ctx: SimContext,
  mob: EntityId,
  skillId: string,
  news: Extract<SimEncounterNews, 'quiet' | 'hit'>,
): void {
  const { world, clock } = ctx;
  const { encounterId, fighter } = world.require(mob, EncounterRun);
  const opened = encounterOf(ctx, encounterId)?.skin?.opened;
  if (!opened) return;
  writeRun(world, mob, { openUntilMs: clock.nowMs + msOf(opened.s) });
  if (opened.kneel_s > 0) {
    cancelCast(ctx, mob, 'interrupted');
    kneel(ctx, mob, fighter, skillId, msOf(opened.kneel_s));
  }
  tell(ctx, mob, news);
}

/** @internal A mark has hit the character: whether that shuts the skin says the content. */
export function shutSkin(ctx: SimContext, mob: EntityId): void {
  const { world, clock } = ctx;
  const { encounterId, openUntilMs } = world.require(mob, EncounterRun);
  const isShut = clock.nowMs >= openUntilMs;
  if (isShut || !encounterOf(ctx, encounterId)?.skin?.opened.shuts_on_mark) return;
  writeRun(world, mob, { openUntilMs: 0 });
  tell(ctx, mob, 'shut');
}
