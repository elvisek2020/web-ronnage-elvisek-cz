/**
 * HN, PV1 (ADR 0103): a mage of the same level who stands in the arena and does nothing but heal and shield the one who fights. Three draughts would not count for
 * anybody with such a friend, so nothing of it may reach him (`vitals.mayHelp`). `helped` counts what did.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  castingOf,
  type EntityId,
  findPlayerEntity,
  Health,
  InZone,
  Position,
  PRESENCE_COMMANDS,
  SKILLS_COMMANDS,
} from '@ronnage/sim';
import type { Hand } from './guardian';

const HEAL = 'skill.mending_rune';
const WARD = 'skill.ward_rune';
/** He heals below this share of the health, else he shields. */
const HURT = 0.8;

export interface HealingFriend {
  hand: Hand;
  /** How often he tried, and how often something reached the fighter. */
  readonly tried: number;
  readonly helped: number;
}

export function healingFriend(content: ContentBundle, level: number): HealingFriend {
  const seen = { tried: 0, helped: 0 };
  let isAsked = false;
  let friend: EntityId | null = null;
  return {
    get tried() {
      return seen.tried;
    },
    get helped() {
      return seen.helped;
    },
    hand({ sim, player }) {
      const { world } = sim;
      if (!isAsked) {
        isAsked = true;
        const { x, z } = world.require(player, Position);
        sim.bus.on('skills.used', ({ entity, target }) => {
          if (entity === friend && target === player) seen.helped += 1;
        });
        sim.enqueue({
          type: PRESENCE_COMMANDS.spawn,
          actor: null,
          payload: {
            ...{ characterId: 'friend', name: 'Přítel', classId: 'class.rune_mage' },
            ...{ zoneId: world.require(player, InZone).zoneId, position: { x, z, heading: 0 } },
            progress: { level, xp: 0, sp: 0 },
            inventory: { revision: 1, currency: 0, items: [] },
          },
        });
        return false;
      }
      friend ??= findPlayerEntity(world, 'friend') ?? null;
      if (friend === null || castingOf(world, friend)) return false;
      const { hp, maxHp } = world.require(player, Health);
      seen.tried += 1;
      const skillId = content.skills[hp < HURT * maxHp ? HEAL : WARD]!.id;
      sim.enqueue({
        type: SKILLS_COMMANDS.use,
        actor: friend,
        payload: { skillId, targetId: player },
      });
      return false;
    },
  };
}
