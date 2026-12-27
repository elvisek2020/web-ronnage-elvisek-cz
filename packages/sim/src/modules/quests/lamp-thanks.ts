/**
 * P3: thanks for whoever only lights the lamps (`zone.lamps[].thanks`, docs/modules/lamps.md): paid when the creature they quiet is beaten, by the
 * own level, never beside a part in the kill. The creature comes once a tide, so nobody has it twice in one. Not stored.
 */
import { lampThanksFor } from '@ronnage/shared';
import type { EntityId, SimContext, SimEvents } from '../../core';
import { lampsIn } from '../lamps';
import { findPlayerEntity, Player } from '../presence';
import { grantXp, progressOf } from '../progression';
import { InZone, Position } from '../spatial';
import { questsStateOf } from './state';

/** A lamp was lit by `entity`. */
export function rememberHelper(
  ctx: SimContext,
  entity: EntityId,
  zoneId: string,
  lampId: string,
): void {
  const { clock, content, world } = ctx;
  const player = world.get(entity, Player);
  const group = content.zones[zoneId]?.lamps?.find(({ id }) => id === lampId);
  if (!player || !group?.thanks) return;
  const { lampHelpers } = questsStateOf(world);
  const key = `${zoneId}:${lampId}`;
  const own = lampHelpers.get(key) ?? { wholeAtMs: -Infinity, litAtMs: new Map<string, number>() };
  own.litAtMs.set(player.characterId, clock.nowMs);
  const lit = lampsIn(ctx, zoneId).find(({ id }) => id === lampId)?.lit.length;
  if (lit === group.points.length) own.wholeAtMs = clock.nowMs;
  lampHelpers.set(key, own);
}

/** `loot.kill_shares`, after `creditKill`: `credited` are those who have a part in the kill. */
export function thankHelpers(
  ctx: SimContext,
  kill: SimEvents['loot.kill_shares'],
  credited: readonly EntityId[],
): void {
  const { bus, clock, content, world } = ctx;
  const zoneId = world.exists(kill.mob) ? world.get(kill.mob, InZone)?.zoneId : undefined;
  if (zoneId === undefined || !content.quests) return;
  const { credit_radius_m: radiusM } = content.quests.rules;
  for (const { id, quiets, thanks } of content.zones[zoneId]?.lamps ?? []) {
    if (!thanks || quiets.mob !== kill.templateId) continue;
    const { lampHelpers } = questsStateOf(world);
    const helped = lampHelpers.get(`${zoneId}:${id}`);
    lampHelpers.delete(`${zoneId}:${id}`);
    const sinceMs = clock.nowMs - thanks.within_s * 1000;
    if (!helped || helped.wholeAtMs < sinceMs) continue;
    for (const [characterId, litAtMs] of [...helped.litAtMs].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const entity = findPlayerEntity(world, characterId);
      if (litAtMs < sinceMs || entity === undefined || credited.includes(entity)) continue;
      const at = world.get(entity, Position);
      if (!at || world.get(entity, InZone)?.zoneId !== zoneId) continue;
      if (Math.hypot(at.x - kill.x, at.z - kill.z) > radiusM) continue;
      const level = progressOf(world, content, entity)?.level;
      if (level === undefined) continue;
      const { xp, sp } = lampThanksFor(thanks, level, content.balance.progression.xp_to_next);
      grantXp(ctx, entity, xp, sp, null);
      bus.emit('quests.lamps_thanked', { entity, noticeKey: thanks.notice_key, xp, sp });
    }
  }
}
