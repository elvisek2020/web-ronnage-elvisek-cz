/** One click and the walk to its end: shared by ./town-scenario and ./town-coast (M6.4). */
import { check, sleep, waitFor } from './assert';
import { TIMEOUTS } from './config';
import { ownPosition, requestMove, type Joined } from './m2';
import { describeOwn, ownDead } from './m3';
import { distance, formatPoint, walkGoal, walkTimeoutMs, type Point } from './movement';

/**
 * One click: accepted, not partial, and the character stands exactly at its end. A hit by a mob ends a long
 * walk (`route_ended combat`, ADR 0048); the player clicks again, and so does this.
 */
export async function walkTo(
  joined: Joined,
  target: Point,
  name: string,
  tries = 4,
): Promise<void> {
  const { zone } = joined;
  const endsBefore = zone.routeEnds.length;
  let answer = await requestMove(joined, target, true);
  // `busy` is the fair search budget (ADR 0008), `immobile` the web of a spider: no answers about the way.
  for (let k = 0; k < 20; k++) {
    if (answer.rejected?.reason !== 'busy' && answer.rejected?.reason !== 'immobile') break;
    await sleep(400);
    answer = await requestMove(joined, target, true);
  }
  const { path } = answer;
  check(
    path,
    `${zone.label}: move_to ${name} ${formatPoint(target)} refused (${answer.rejected?.reason}) at ${describeOwn(joined)}`,
  );
  check(!path.partial, `${zone.label}: the path to ${name} is partial`);
  const goal = walkGoal(path);
  check(
    distance(goal, target) <= 0.8,
    `${zone.label}: the path to ${name} ends at ${formatPoint(goal)}, expected ${formatPoint(target)}`,
  );
  const end = await waitFor(
    `${zone.label} arrives at ${name}`,
    walkTimeoutMs(path, TIMEOUTS.walkSlack),
    () => {
      check(!ownDead(joined), `${zone.label} died on the way to ${name}`);
      const own = ownPosition(joined);
      if (!own || own.moving) return undefined;
      if (distance(own, goal) <= 0.3) return 'arrived';
      return zone.routeEnds.length > endsBefore ? 'cut off' : undefined;
    },
    () => `${describeOwn(joined)}, route_ended ${JSON.stringify(zone.routeEnds.at(-1))}`,
  );
  if (end === 'arrived') return;
  const reason = zone.routeEnds.at(-1)?.reason;
  check(
    reason === 'combat' && tries > 0,
    `${zone.label}: the walk to ${name} ended (${reason}) at ${describeOwn(joined)}`,
  );
  await walkTo(joined, target, name, tries - 1);
}
