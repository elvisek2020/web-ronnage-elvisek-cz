/**
 * R2.4 (docs/milestones/R2.md, part "R2.4"): `content/encounters/*.yaml`. The schema holds the phases; here: every reference exists, the
 * creature belongs to encounters alone (no place in a zone, no skills of its own, nothing to drop), somebody can get to the
 * arena, and whoever sees a mark can leave it. Only marks of an encounter take a share of the health (`skills.ts` refuses it
 * elsewhere).
 */
import {
  encounterSkillsOf,
  type Balance,
  type Encounter,
  type Mob,
  type Skill,
  type Zone,
  type ZoneMap,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';
import { cellIndexAt, decodeNav, isNear, reachedInZone } from './maps/zone-checks';
import { creatureSkillProblems } from './skills';

export const ENCOUNTERS_DIR = 'encounters';

export interface EncounterCheckInput {
  encounters: ReadonlyMap<string, Loaded<Encounter>>;
  mobs: ReadonlyMap<string, Loaded<Mob>>;
  skills: ReadonlyMap<string, Loaded<Skill>>;
  zones: ReadonlyMap<string, Loaded<Zone>>;
  maps: ReadonlyMap<string, ZoneMap>;
  balance: Balance | undefined;
  /** Ids of files that failed to load (references to them are not reported again). */
  invalidIds: ReadonlySet<string>;
}

interface Point {
  x: number;
  z: number;
}

/** Ground somebody gets to, also through a portal; without a usable map only the bounds count. */
function groundOf(zone: Zone, maps: EncounterCheckInput['maps']): (point: Point) => boolean {
  const map = zone.map === undefined ? undefined : maps.get(zone.map);
  if (!map) {
    const { width, depth } = zone.size;
    return ({ x, z }) => x >= 0 && z >= 0 && x <= width && z <= depth;
  }
  const nav = decodeNav(map);
  const reached = reachedInZone(nav, zone);
  return ({ x, z }) => reached[cellIndexAt(nav, x, z)] === 1;
}

export function checkEncounters(input: EncounterCheckInput): ContentIssue[] {
  const { balance, encounters, invalidIds, maps, mobs, skills, zones } = input;
  const issues: ContentIssue[] = [];
  for (const { value: encounter, source } of encounters.values()) {
    const at = (path: PropertyKey[], message: string) =>
      issues.push(issueAt(source, path, message));
    const { arena, object, phases, spawn } = encounter;

    const zone = zones.get(encounter.zone)?.value;
    if (!zone) {
      if (!invalidIds.has(encounter.zone))
        at(['zone'], `unknown zones reference "${encounter.zone}"`);
    } else {
      const isGround = groundOf(zone, maps);
      const inArena = ({ x, z }: Point) =>
        Math.hypot(x - arena.center.x, z - arena.center.z) <= arena.radius;
      // P4: whoever `stands` may be a thing of the map, closed itself: one has to get within reach of it.
      const { attack_range = 0 } = mobs.get(encounter.mob)?.value.stats ?? {};
      const isThere = encounter.stands
        ? isNear(spawn.at, attack_range, isGround)
        : isGround(spawn.at);
      if (!isThere) at(['spawn', 'at'], 'is not walkable or not reachable');
      if (!inArena(spawn.at)) at(['spawn', 'at'], 'lies outside of the arena');
      // It may stand on closed cells itself, but somebody has to get near.
      if (!isNear(object.at, object.use_radius_m, (point) => isGround(point) && inArena(point)))
        at(['object', 'at'], 'nobody can stand at it inside of the arena');
      if (Object.values(zone.spawns).some(({ mob }) => mob === encounter.mob))
        at(['mob'], `"${encounter.mob}" lives in ${zone.id}, it belongs to the encounter alone`);
    }

    const mob = mobs.get(encounter.mob)?.value;
    if (!mob) {
      if (!invalidIds.has(encounter.mob)) at(['mob'], `unknown mobs reference "${encounter.mob}"`);
    } else {
      if (mob.skills.length > 0) at(['mob'], `skills of "${mob.id}" stand in the encounter`);
      if (mob.drop_table !== undefined) at(['mob'], `"${mob.id}" must not have a drop_table`);
      if (mob.ai.leash_reset !== true) at(['mob'], `"${mob.id}" needs ai.leash_reset: true`);
    }

    const skillAt = (id: string, path: PropertyKey[]): Skill | undefined => {
      const skill = skills.get(id)?.value;
      if (!skill && !invalidIds.has(id)) at(path, `unknown skills reference "${id}"`);
      if (!skill || !mob) return undefined;
      const problems = creatureSkillProblems(skill, mob, balance);
      if (problems.length > 0) at(path, `skill "${id}" ${problems.join(', ')}`);
      return skill;
    };
    phases.forEach(({ moves, special }, p) => {
      moves.forEach((move, m) =>
        move.skills.forEach((id, s) => {
          const path = ['phases', p, 'moves', m, 'skills', s];
          const skill = skillAt(id, path);
          if (skill && !skill.ground) at(path, `"${id}" is no mark on the ground`);
        }),
      );
      if (!special) return;
      const skill = skillAt(special.skill, ['phases', p, 'special', 'skill']);
      if (skill && special.broken && skill.interruptible !== true)
        at(['phases', p, 'special', 'broken'], `"${special.skill}" is not interruptible`);
    });
    const own = encounterSkillsOf(encounter).flatMap((id) => skills.get(id)?.value ?? []);
    const web = own.find(({ effects }) => effects.some((e) => e.kind === 'debuff' && e.root));
    if (web) at(['phases'], `"${web.id}" roots: whoever is held cannot leave a mark`);
  }
  return issues;
}
