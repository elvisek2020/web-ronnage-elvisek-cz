/**
 * P1 (docs/milestones/T1.md §7.3, docs/modules/discovery.md): what the ebb leaves for a character. One find a day, always the next one it does not
 * have, at one place of the zone a day (the same for everybody, so friends go there together; each has his own thing there). The day comes
 * from whoever asks (`quests` knows it), the channel at it is the ordinary one of a quest object.
 */
import type { EntityId, SimContext } from '../../core';
import { isBot, Player } from '../presence';
import { DiscoveryUnknown } from './components';
import { findsOf } from './api';
import { zoneOfEntity } from './zone';

/** Steps from day to day through the places: far apart, and every one has its turn before the first comes again. */
const STRIDE = 7;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Running number of a date (`YYYY-MM-DD`) of the calendar, without a time zone and without `Date` (the simulation has none). */
function dayNumber(day: string): number {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  // A year that begins in March ends with the leap day.
  const y = month > 2 ? year : year - 1;
  const m = (month + 9) % 12;
  const leaps = Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400);
  return 365 * y + leaps + Math.floor((153 * m + 2) / 5) + date;
}

/** Index of the place of a day (`YYYY-MM-DD`) among `count` places. */
export function findPlaceOfDay(day: string, count: number): number {
  let stride = STRIDE;
  while (gcd(stride, count) !== 1) stride += 1;
  return (dayNumber(day) * stride) % count;
}

/** What lies on the sand for a character today. */
export interface OpenFind {
  readonly id: string;
  /** Index into `zone.tide.finds.places`. */
  readonly place: number;
  readonly x: number;
  readonly z: number;
}

/** False while the stored discoveries could not be read: then nothing is found, or yesterday's find would come again. */
export function areFindsKnown({ world }: Pick<SimContext, 'world'>, entity: EntityId): boolean {
  return world.exists(entity) && !world.has(entity, DiscoveryUnknown);
}

/** The find of `day` for a player character; null = none (today's is found, all are, no such zone, a bot, nobody knows). */
export function openFindOf(
  ctx: Pick<SimContext, 'content' | 'world'>,
  entity: EntityId,
  day: string,
): OpenFind | null {
  const { content, world } = ctx;
  if (day === '' || !areFindsKnown(ctx, entity) || !world.has(entity, Player)) return null;
  const finds = zoneOfEntity(world, content, entity)?.tide?.finds;
  if (!finds || isBot(world, entity)) return null;
  const { ids, lastDay } = findsOf(world, entity);
  const id = finds.ids.find((one) => !ids.includes(one));
  if (id === undefined || lastDay >= day) return null;
  const place = findPlaceOfDay(day, finds.places.length);
  const at = finds.places[place];
  return at ? { id, place, x: at.x, z: at.z } : null;
}
