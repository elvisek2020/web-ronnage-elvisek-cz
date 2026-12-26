/**
 * R2.3 (docs/modules/events.md, "Řetěz", "Kontroly obsahu"): cross-reference and bound checks of `events.chains`. The schema already
 * holds the graph of the steps (every one reached, no circle, known aftermaths).
 *
 * Rules: ids unique among all events; the zone, the area of `presence` and every reference exist; creatures have no
 * `drop_table` (a chain is no farm); every fire, spawn and target is walkable ground that can be reached on foot, a
 * march is not longer than one path; a group fits `max_alive`; whoever puts out one fire has his part (`object_points` ≥
 * `threshold_cap`, which every step needs); objects have ids of their own; an aftermath is over before the pause and never
 * brings more creatures than a step may; a chain with something to use needs the quest rules (the channel is theirs).
 */
import {
  CHAIN_LIMITS,
  type ChainStep,
  type EventChain,
  type InvasionWaveMob,
  type Zone,
} from '@ronnage/content-schema';
import { checkReward, type EventsCheckInput } from './event-reward';
import { cellIndexAt, decodeNav, floodFill } from './maps/zone-checks';

type Report = (path: readonly PropertyKey[], message: string) => void;
interface Point {
  x: number;
  z: number;
}

/** Whether a character can walk to a point from where the zone lets it in; without a usable map only the bounds count. */
function groundOf(zone: Zone, maps: EventsCheckInput['maps']): (point: Point) => boolean {
  const map = zone.map === undefined ? undefined : maps.get(zone.map);
  if (!map) {
    const { width, depth } = zone.size;
    return ({ x, z }) => x >= 0 && z >= 0 && x <= width && z <= depth;
  }
  const nav = decodeNav(map);
  const reached = floodFill(nav, cellIndexAt(nav, zone.spawn_point.x, zone.spawn_point.z));
  return ({ x, z }) => {
    const index = cellIndexAt(nav, x, z);
    return index >= 0 && reached[index] === 1;
  };
}

const sum = (mobs: readonly InvasionWaveMob[]): number =>
  mobs.reduce((total, { count }) => total + count, 0);

/** Groups of creatures that come at once, with the path below the step. */
function groupsOf(step: ChainStep): { path: PropertyKey[]; mobs: InvasionWaveMob[]; at: number }[] {
  switch (step.kind) {
    case 'douse':
      return [
        { path: ['guards', 'mobs'], mobs: step.guards.mobs, at: step.object.points.length },
        ...(step.relief ? [{ path: ['relief', 'mobs'], mobs: step.relief.mobs, at: 1 }] : []),
      ];
    case 'hunt':
      return [{ path: ['companions'], mobs: step.companions, at: 1 }];
    case 'defend':
      return step.waves.map(({ mobs }, i) => ({ path: ['waves', i, 'mobs'], mobs, at: 1 }));
  }
}

export function checkChains(input: EventsCheckInput, report: Report): void {
  const { invasions, chains = [] } = input.events.value;
  const objects = new Set<string>((input.quests?.objects ?? []).map(({ id }) => id));
  chains.forEach((chain, c) => {
    const at: Report = (path, message) => report(['chains', c, ...path], message);
    const isTaken =
      invasions.some(({ id }) => id === chain.id) ||
      chains.findIndex(({ id }) => id === chain.id) !== c;
    if (isTaken) at(['id'], `duplicate event id "${chain.id}"`);
    checkChain(chain, input, objects, at);
  });
}

function checkChain(
  chain: EventChain,
  input: EventsCheckInput,
  objects: Set<string>,
  at: Report,
): void {
  const { mobs, zones, balance, invalidIds } = input;
  const cap = balance?.xp_curve.max_level;
  if (cap !== undefined && chain.min_level > cap) {
    at(['min_level'], `${chain.min_level} is above the level cap ${cap}`);
  }
  if (chain.contract_pause_s > chain.pause_s) {
    at(['contract_pause_s'], `must not be longer than pause_s (${chain.pause_s})`);
  }
  const zone = zones.get(chain.zone)?.value;
  if (!zone && !invalidIds.has(chain.zone)) {
    at(['zone'], `unknown zones reference "${chain.zone}"`);
  }
  const { presence } = chain;
  if (zone && presence && !zone.areas.some(({ id }) => id === presence.area)) {
    at(['presence', 'area'], `zone "${zone.id}" has no area "${presence.area}"`);
  }
  const isGround = zone ? groundOf(zone, input.maps) : () => true;
  const checkPoint = (point: Point, path: PropertyKey[]): void => {
    if (!isGround(point)) at(path, `(${point.x}, ${point.z}) is not walkable or not reachable`);
  };
  const checkMob = (id: string, path: PropertyKey[]): void => {
    const mob = mobs.get(id)?.value;
    if (!mob) {
      if (!invalidIds.has(id)) at(path, `unknown mobs reference "${id}"`);
    } else if (mob.drop_table !== undefined) {
      at(path, `a mob of a chain must not have a drop_table (no loot from events): "${id}"`);
    }
  };

  for (const [id, step] of Object.entries(chain.steps)) {
    const own = (...rest: PropertyKey[]): PropertyKey[] => ['steps', id, ...rest];
    for (const { path, mobs: group, at: places } of groupsOf(step)) {
      group.forEach(({ mob }, i) => checkMob(mob, own(...path, i, 'mob')));
      const size = sum(group) * places + (step.kind === 'hunt' ? 1 : 0);
      if (size > chain.max_alive) {
        at(own(...path), `${size} at once, more than max_alive (${chain.max_alive})`);
      }
    }
    if (step.kind === 'douse') {
      const { object, relief } = step;
      if (!input.quests) at(own('object'), 'needs content/quests (the channel is theirs)');
      if (objects.has(object.id)) at(own('object', 'id'), `duplicate object id "${object.id}"`);
      objects.add(object.id);
      object.points.forEach((point, i) => checkPoint(point, own('object', 'points', i)));
      if (relief && relief.after >= object.points.length) {
        at(
          own('relief', 'after'),
          `must be below the ${object.points.length} points, else nobody comes`,
        );
      }
    } else {
      checkPoint(step.spawn.center, own('spawn', 'center'));
    }
    if (step.kind === 'hunt') checkMob(step.target, own('target'));
    if (step.kind === 'defend') {
      const { spawn, target, breach } = step;
      checkPoint(target, own('target'));
      const max = balance?.movement.max_target_distance_m;
      const metres =
        Math.hypot(target.x - spawn.center.x, target.z - spawn.center.z) + spawn.radius;
      if (max !== undefined && metres > max) {
        at(
          own('target'),
          `${metres.toFixed(1)} m from the edge of the spawn circle, more than balance movement.max_target_distance_m (${max})`,
        );
      }
      if (breach.mobs > Math.max(...step.waves.map((wave) => sum(wave.mobs)))) {
        at(own('breach', 'mobs'), 'more than any wave: alone nobody could lose the step');
      }
    }
    const { reward } = step;
    checkReward(reward, (...rest) => own('reward', ...rest), input, at);
    if (reward.threshold_cap === undefined) {
      at(own('reward', 'threshold_cap'), 'is required for a step of a chain');
    } else if (chain.contribution.object_points < reward.threshold_cap) {
      at(
        ['contribution', 'object_points'],
        `must be at least reward.threshold_cap of "${id}" (${reward.threshold_cap})`,
      );
    }
  }

  for (const [id, aftermath] of Object.entries(chain.aftermaths)) {
    const own = (...rest: PropertyKey[]): PropertyKey[] => ['aftermaths', id, ...rest];
    if (aftermath.duration_s > chain.pause_s) {
      at(own('duration_s'), `lasts longer than pause_s (${chain.pause_s})`);
    }
    const { respawn, patrols = [] } = aftermath;
    if (
      respawn &&
      ![...mobs.values()].some(({ value }) => value.ai.pack_call?.band === respawn.band)
    ) {
      at(own('respawn', 'band'), `no creature belongs to the band "${respawn.band}"`);
    }
    patrols.forEach((patrol, i) => {
      patrol.mobs.forEach(({ mob }, m) => checkMob(mob, own('patrols', i, 'mobs', m, 'mob')));
      checkPoint(patrol.spawn.center, own('patrols', i, 'spawn', 'center'));
    });
    const all = patrols.reduce((total, patrol) => total + sum(patrol.mobs), 0);
    if (all > CHAIN_LIMITS.maxAlive) {
      at(
        own('patrols'),
        `${all} creatures, at most ${CHAIN_LIMITS.maxAlive} beside the zone's own`,
      );
    }
  }
}
