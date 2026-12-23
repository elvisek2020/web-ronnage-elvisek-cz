/**
 * M5.1 (docs/milestones/M5.1.md §5.3, ADR 0033): cross-reference and bound checks of the optional
 * content/events.yaml (`bundle.events`). Schema validation already ran (`EventsContentSchema`);
 * the `name_key` references are checked by the generic i18n reference check (events.yaml is an
 * extra i18n source).
 *
 * Rules (one issue each, with file/path): timezone valid (Intl); unique invasion ids; zone exists;
 * `area` is a `town` area of the zone; `target` inside that area and walkable; spawn centre walkable
 * and outside the area; the target reachable from the spawn centre and at most
 * `balance.movement.max_target_distance_m` from the edge of the spawn circle (else the march
 * `planMove` is refused as `too_far`); wave mobs exist and have NO `drop_table` (no loot from
 * events); `max_alive` ≥ the largest wave; `waves.length` ≤ protocol `EVENT_LIMITS.maxWaves`;
 * reward items exist, non-stackable → qty 1, stackable → qty ≤ `balance.inventory.max_stack`;
 * `items` non-empty when `item_chance` > 0; `xp_boost.max_factor` ≤ `EVENT_LIMITS.maxXpFactor`;
 * window factors ≤ `max_factor`, `from` ≠ `to`, unique window ids; schedule entries reference
 * existing invasions, no duplicate days, a scheduled invasion lasts (announce + duration + result)
 * less than 24 h.
 */
import type { Balance, EventsContent, Item, Mob, Zone, ZoneMap } from '@ronnage/content-schema';
import { EVENT_LIMITS } from '@ronnage/protocol';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';
import { cellIndexAt, decodeNav, floodFill } from './maps/zone-checks';

export interface EventsCheckInput {
  events: Loaded<EventsContent>;
  mobs: ReadonlyMap<string, Loaded<Mob>>;
  items: ReadonlyMap<string, Loaded<Item>>;
  zones: ReadonlyMap<string, Loaded<Zone>>;
  maps: ReadonlyMap<string, ZoneMap>;
  balance: Balance | undefined;
  /** Ids of files that failed to load (references to them are not reported again). */
  invalidIds: ReadonlySet<string>;
}

const DAY_S = 24 * 60 * 60;

/** True when Intl knows the IANA zone. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

interface Point {
  x: number;
  z: number;
}

interface Rect {
  x: number;
  z: number;
  width: number;
  depth: number;
}

function inside(rect: Rect, p: Point): boolean {
  return p.x >= rect.x && p.x <= rect.x + rect.width && p.z >= rect.z && p.z <= rect.z + rect.depth;
}

/** Walkability of a zone: its map's nav grid, else the whole zone rectangle (test zones). */
interface ZoneGround {
  walkable(p: Point): boolean;
  /** Both points on walkable cells of one 4-connected region (true without a map). */
  connected(a: Point, b: Point): boolean;
}

function groundOf(zone: Zone, maps: ReadonlyMap<string, ZoneMap>): ZoneGround | null {
  const inZone = (p: Point) =>
    p.x >= 0 && p.z >= 0 && p.x <= zone.size.width && p.z <= zone.size.depth;
  if (zone.map === undefined) {
    return { walkable: inZone, connected: (a, b) => inZone(a) && inZone(b) };
  }
  const map = maps.get(zone.map);
  // An unknown / broken map is reported by the zone checks already.
  if (!map) return null;
  const nav = decodeNav(map);
  const walkable = (p: Point) => {
    const index = cellIndexAt(nav, p.x, p.z);
    return index >= 0 && nav.blocked[index] === 0;
  };
  return {
    walkable,
    connected(a, b) {
      if (!walkable(a) || !walkable(b)) return false;
      return floodFill(nav, cellIndexAt(nav, a.x, a.z))[cellIndexAt(nav, b.x, b.z)] === 1;
    },
  };
}

/** Issues of content/events.yaml (empty = ok). */
export function checkEvents(input: EventsCheckInput): ContentIssue[] {
  const { events, mobs, items, zones, maps, balance, invalidIds } = input;
  const { value, source } = events;
  const issues: ContentIssue[] = [];
  const at = (path: readonly PropertyKey[], message: string): void => {
    issues.push(issueAt(source, path, message));
  };

  if (!isValidTimeZone(value.timezone)) {
    at(['timezone'], `unknown IANA time zone "${value.timezone}"`);
  }

  const seen = new Set<string>();
  value.invasions.forEach((invasion, i) => {
    const path = (...rest: PropertyKey[]): PropertyKey[] => ['invasions', i, ...rest];
    if (seen.has(invasion.id)) at(path('id'), `duplicate invasion id "${invasion.id}"`);
    seen.add(invasion.id);

    // Zone, defended area, target and spawn circle.
    const zone = zones.get(invasion.zone)?.value;
    if (!zone) {
      if (!invalidIds.has(invasion.zone)) {
        at(path('zone'), `unknown zones reference "${invasion.zone}"`);
      }
    } else {
      const area = zone.areas.find((a) => a.id === invasion.area);
      if (!area) {
        at(path('area'), `zone "${zone.id}" has no area "${invasion.area}"`);
      } else if (area.kind !== 'town') {
        at(path('area'), `area "${area.id}" of "${zone.id}" must be kind town (is ${area.kind})`);
      }
      const ground = groundOf(zone, maps);
      const { target } = invasion;
      const center = invasion.spawn.center;
      if (area && !inside(area.rect, target)) {
        at(path('target'), `target (${target.x}, ${target.z}) is outside area "${area.id}"`);
      }
      const targetOk = ground === null || ground.walkable(target);
      const centerOk = ground === null || ground.walkable(center);
      if (!targetOk) at(path('target'), `target (${target.x}, ${target.z}) is not walkable`);
      if (!centerOk) {
        at(path('spawn', 'center'), `spawn centre (${center.x}, ${center.z}) is not walkable`);
      }
      if (area && inside(area.rect, center)) {
        at(path('spawn', 'center'), `spawn centre must be outside area "${area.id}"`);
      }
      if (ground && targetOk && centerOk && !ground.connected(center, target)) {
        at(path('target'), 'target is not reachable from the spawn centre');
      }
      const maxDistance = balance?.movement.max_target_distance_m;
      const distance = Math.hypot(target.x - center.x, target.z - center.z) + invasion.spawn.radius;
      if (maxDistance !== undefined && distance > maxDistance) {
        at(
          path('target'),
          `target is ${distance.toFixed(1)} m from the edge of the spawn circle, more than ` +
            `balance movement.max_target_distance_m (${maxDistance}): the mobs could not march`,
        );
      }
    }

    // Waves.
    if (invasion.waves.length > EVENT_LIMITS.maxWaves) {
      at(path('waves'), `at most ${EVENT_LIMITS.maxWaves} waves (protocol EVENT_LIMITS.maxWaves)`);
    }
    let largest = 0;
    invasion.waves.forEach((wave, w) => {
      let count = 0;
      wave.mobs.forEach((group, g) => {
        count += group.count;
        const mob = mobs.get(group.mob)?.value;
        if (!mob) {
          if (!invalidIds.has(group.mob)) {
            at(path('waves', w, 'mobs', g, 'mob'), `unknown mobs reference "${group.mob}"`);
          }
        } else if (mob.drop_table !== undefined) {
          at(
            path('waves', w, 'mobs', g, 'mob'),
            `invasion mob must not have a drop_table (no loot from events): "${mob.id}"`,
          );
        }
      });
      largest = Math.max(largest, count);
    });
    if (invasion.max_alive < largest) {
      at(path('max_alive'), `max_alive ${invasion.max_alive} < the largest wave (${largest} mobs)`);
    }

    // Reward.
    const { reward } = invasion;
    if (reward.item_chance > 0 && reward.items.length === 0) {
      at(path('reward', 'items'), 'items must not be empty when item_chance > 0');
    }
    // M4.16: every level has its gold, and with a sure item every level and class has one to draw.
    const maxLevel = balance?.xp_curve.max_level;
    if (reward.by_level && maxLevel !== undefined && reward.by_level.gold.length !== maxLevel) {
      at(
        path('reward', 'by_level', 'gold'),
        `needs ${maxLevel} numbers (one per level), has ${reward.by_level.gold.length}`,
      );
    }
    const draws = reward.item_chance > 0 && reward.items.length > 0;
    for (let level = 1; draws && level <= (maxLevel ?? 0); level++) {
      const free = reward.items.some(
        ({ levels }) => (levels?.min ?? 1) <= level && level <= (levels?.max ?? level),
      );
      if (free) continue;
      at(path('reward', 'items'), `no item for level ${level}`);
      break;
    }
    reward.items.forEach((entry, r) => {
      const { levels } = entry;
      if (levels?.min !== undefined && levels.max !== undefined && levels.min > levels.max) {
        at(path('reward', 'items', r, 'levels'), 'min must not be above max');
      }
      const item = items.get(entry.item)?.value;
      if (!item) {
        if (!invalidIds.has(entry.item)) {
          at(path('reward', 'items', r, 'item'), `unknown items reference "${entry.item}"`);
        }
        return;
      }
      if (!item.stackable && entry.qty !== 1) {
        at(path('reward', 'items', r, 'qty'), `"${item.id}" is not stackable: qty must be 1`);
      }
      const maxStack = balance?.inventory.max_stack;
      if (item.stackable && maxStack !== undefined && entry.qty > maxStack) {
        at(
          path('reward', 'items', r, 'qty'),
          `qty ${entry.qty} exceeds balance inventory.max_stack (${maxStack})`,
        );
      }
    });
  });

  // XP boost.
  const { xp_boost: boost } = value;
  if (boost.max_factor > EVENT_LIMITS.maxXpFactor) {
    at(
      ['xp_boost', 'max_factor'],
      `max_factor ${boost.max_factor} exceeds protocol EVENT_LIMITS.maxXpFactor (${EVENT_LIMITS.maxXpFactor})`,
    );
  }
  const windowIds = new Set<string>();
  boost.windows.forEach((window, w) => {
    const path = (...rest: PropertyKey[]): PropertyKey[] => ['xp_boost', 'windows', w, ...rest];
    if (windowIds.has(window.id)) at(path('id'), `duplicate window id "${window.id}"`);
    windowIds.add(window.id);
    if (window.factor > boost.max_factor) {
      at(
        path('factor'),
        `factor ${window.factor} exceeds xp_boost.max_factor (${boost.max_factor})`,
      );
    }
    if (window.from.day === window.to.day && window.from.time === window.to.time) {
      at(path('to'), 'from and to must differ (an empty or a whole-week window)');
    }
  });

  // Schedule.
  value.schedule.invasions.forEach((entry, s) => {
    const path = (...rest: PropertyKey[]): PropertyKey[] => ['schedule', 'invasions', s, ...rest];
    const invasion = value.invasions.find((i) => i.id === entry.event);
    if (!invasion) {
      at(path('event'), `unknown invasion "${entry.event}"`);
    } else {
      const total = invasion.announce_s + invasion.duration_s + invasion.result_s;
      if (total >= DAY_S) {
        at(
          path('event'),
          `"${invasion.id}" lasts ${total} s (announce + duration + result), at least 24 h`,
        );
      }
    }
    const days = new Set<string>();
    entry.days.forEach((day, d) => {
      if (days.has(day)) at(path('days', d), `duplicate day "${day}"`);
      days.add(day);
    });
  });

  return issues;
}
