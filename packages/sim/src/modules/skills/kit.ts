/** @internal What lies on the buttons of an entity (R3: `branches` may have changed some of them). */
import type { Skill, SkillEffect } from '@ronnage/content-schema';
import type { EntityId, SimContext } from '../../core';
import { skillFormOf, skillPlaceOf } from '../branches';
import { Player } from '../presence';
import { mobTemplateOf } from '../spawn';
import { SkillCooldowns } from './components';

type Asking = Pick<SimContext, 'world' | 'content'>;

/** Skills listed for `entity` regardless of level: class `skills` (the places) / mob template `skills`. */
export function listedSkillsOf({ world, content }: Asking, entity: EntityId): string[] {
  const player = world.get(entity, Player);
  if (player) {
    if (!Object.hasOwn(content.classes, player.classId)) return [];
    return content.classes[player.classId]?.skills ?? [];
  }
  return mobTemplateOf(world, content, entity)?.skills ?? [];
}

/** What the button `place` is now; undefined for a skill the content does not have. */
export function skillAt(ctx: Asking, entity: EntityId, place: string): Skill | undefined {
  const { skills } = ctx.content;
  const form = skillFormOf(ctx, entity, place);
  return Object.hasOwn(skills, form) ? skills[form] : undefined;
}

type DamageEffect = Extract<SkillEffect, { kind: 'damage' }>;

/** The first damage of the skills a character has now that says so; undefined for creatures. Cheap enough for every blow of a player. */
export function damageWith<K extends 'per_absorbed' | 'per_rune'>(
  ctx: Asking,
  entity: EntityId,
  key: K,
): DamageEffect[K] {
  if (!ctx.world.has(entity, Player)) return undefined;
  for (const place of listedSkillsOf(ctx, entity)) {
    for (const effect of skillAt(ctx, entity, place)?.effects ?? []) {
      if (effect.kind === 'damage' && effect[key] !== undefined) return effect[key];
    }
  }
  return undefined;
}

/**
 * The effect `ready` (also `dot.on_end`): the cooldowns of these skills are over at once. The ids are what the player reads on the buttons; one
 * that lies on none of them now, or is ready anyway, is skipped.
 */
export function readySkills(ctx: SimContext, entity: EntityId, skillIds: readonly string[]): void {
  const { world, bus, clock } = ctx;
  const cooldowns = world.exists(entity) ? world.get(entity, SkillCooldowns) : undefined;
  if (!cooldowns) return;
  const listed = listedSkillsOf(ctx, entity);
  const places = skillIds
    .map((id) => ({ id, place: skillPlaceOf(ctx, entity, id) }))
    .filter(
      ({ id, place }) =>
        listed.includes(place) &&
        skillFormOf(ctx, entity, place) === id &&
        (cooldowns.bySkill[place]?.readyAtMs ?? 0) > clock.nowMs,
    )
    .map(({ place }) => place);
  if (places.length === 0) return;
  const bySkill = Object.fromEntries(
    Object.entries(cooldowns.bySkill).filter(([place]) => !places.includes(place)),
  );
  world.add(entity, SkillCooldowns, { ...cooldowns, bySkill });
  bus.emit('skills.readied', { entity, skillIds: places });
}
