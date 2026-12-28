/**
 * P6 (docs/milestones/P6.md §3): counts from outside how often each rule of the ranks IV to VI happens in a scripted fight, from the events everybody can
 * hear. A rule nobody ever sees is worth no skill points, so the gate asks (answers-deeper.test.ts).
 */
import type { BranchRuleKind } from '@ronnage/content-schema';
import { insideMark } from '@ronnage/shared';
import {
  type EntityId,
  GroundMark,
  Mob,
  MovePath,
  Position,
  ruleOf,
  ruleOfKind,
  runesOn,
  type Simulation,
  SkillMemory,
  skillPlaceOf,
} from '@ronnage/sim';

export type RuleCounts = Partial<Record<BranchRuleKind, number>>;

/** Counts from now on, for everybody of `people` together. */
export function watchRules(sim: Simulation, people: readonly EntityId[]): RuleCounts {
  const { world, bus, content, clock } = sim;
  const counts: RuleCounts = {};
  const count = (kind: BranchRuleKind): void => {
    counts[kind] = (counts[kind] ?? 0) + 1;
  };
  const isOurs = (entity: EntityId | null): entity is EntityId =>
    entity !== null && people.includes(entity);

  // What one use has done so far: every blow behind the first one came from a rule.
  let use = { by: -1, skillId: '', hits: 0, wounds: 0 };
  bus.on('skills.used', ({ entity, skillId, target }) => {
    if (!isOurs(entity)) return;
    use = { by: entity, skillId, hits: 0, wounds: 0 };
    const [counted] = (content.skills[skillId]?.effects ?? []).flatMap((effect) =>
      effect.kind === 'damage' && effect.per_rune ? [effect.per_rune] : [],
    );
    if (!counted) return;
    const { runes } = world.get(entity, SkillMemory) ?? { runes: null };
    const lying = Object.values(runes?.target === target ? runes.atMs : {}).filter(
      (atMs) => clock.nowMs - atMs <= 1000 * counted.within_s,
    ).length;
    if (lying < counted.max && runesOn(sim, entity, target, counted) === counted.max) {
      count('one_rune_is_enough');
    }
  });
  bus.on('skills.hit', ({ src, skillId }) => {
    if (src !== use.by || skillId !== use.skillId) return;
    use.hits += 1;
    const kind = ruleOf(sim, src, skillId)?.kind;
    if (use.hits === 2 && (kind === 'comes_back' || kind === 'full_jumps')) count(kind);
  });
  bus.on('skills.cast_started', ({ entity, castMs }) => {
    if (isOurs(entity) && castMs === 0) count('next_cast_at_once');
  });

  bus.on('skills.readied', ({ entity, skillIds }) => {
    if (!isOurs(entity)) return;
    // Nothing else gives this button back.
    for (const { form } of Object.values(content.branches?.classes ?? {}).flatMap(
      ({ stay }) => stay.deeper ?? [],
    )) {
      const rule = ruleOfKind(sim, entity, form, 'held_readies');
      if (rule?.skills.some((id) => skillIds.includes(skillPlaceOf(sim, entity, id)))) {
        count('held_readies');
      }
    }
  });
  bus.on('movement.started', ({ entity }) => {
    const path = world.get(entity, MovePath);
    // None of the creatures of these fights runs by itself.
    if (world.has(entity, Mob) && path?.dash && path.by === 'skills') count('turned_pulled');
  });

  bus.on('effects.applied', ({ entity, source, skillId, kind, refreshed }) => {
    if (!isOurs(source)) return;
    const rule = ruleOf(sim, source, skillId)?.kind;
    if (kind === 'debuff' && (rule === 'returned_staggers' || rule === 'broken_staggers')) {
      count(rule);
    }
    if (kind === 'dot' && rule === 'fallen_passes') {
      // The first one after a press is the wound of the button itself.
      const isPressed = source === use.by && skillId === use.skillId && use.wounds === 0;
      if (isPressed) use.wounds += 1;
      else count(rule);
    }
    if (kind === 'buff' && rule === 'fallen_renews' && refreshed && entity === source) count(rule);
  });

  bus.on('vitals.damaged', ({ entity, swallowed }) => {
    if (isOurs(entity) && swallowed) count('swallows_first');
  });
  bus.on('marks.ended', ({ mark, source, skillId, result, hit }) => {
    if (!isOurs(source) || result !== 'over' || !ruleOfKind(sim, source, skillId, 'stays_lit'))
      return;
    // The last strike still reaches somebody who has left the light, maybe its owner.
    const { shape } = world.require(mark, GroundMark);
    const middle = world.require(mark, Position);
    const hasLeft = (entity: EntityId): boolean => {
      const { x, z } = world.require(entity, Position);
      return !insideMark({ shape, heading: 0, x: middle.x, z: middle.z }, x, z, 0);
    };
    if (hit.some(hasLeft)) count('stays_lit');
  });
  return counts;
}
