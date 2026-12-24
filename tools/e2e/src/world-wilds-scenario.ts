/**
 * M4.18 scenario `wilds` (docs/milestones/M4.18.md §2, §4, §14) through the public entrypoint: the glowing cracks of the ash
 * waste and a rare hunt. Two fresh verified wardens are put on their places in the test database before they join.
 *
 * 1. L (level 19) joins on a crack: nothing burns while it stands still; one step and it burns 3.5 % of its health at a
 *    time, `hazard_state` says so, and the fight clock stays off (it may sit down beside the crack at once).
 * 2. Keys straight over a crack: exactly one burn. A click beside the end of a crack walks round it: none.
 * 3. It stands in the crack until it dies: `died` names the ground, nobody is the killer; respawn.
 * 4. H (level 8, staff test mode) takes `quest.whitehead_hunt` and kills ordinary creatures on the marked ground: the count
 *    grows with every one, a relog in the middle keeps it, and the stag comes at the latest after `after` kills.
 *    `rare_sighting` announces it with its place, its death ends the sighting and the hunt.
 *
 * Needs the mail sink, the moderation CLI and the test database, see tools/e2e/README.md. Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { API_ROUTES, MetaResponseSchema, PROTOCOL_VERSION } from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { runModerationCli } from './chat-scenario';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { gmOk } from './events-scenario';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, requestMove, type Actor, type Joined } from './m2';
import { describeOwn, ownDead } from './m3';
import { distance, formatPoint, walkGoal, walkTimeoutMs, type Point } from './movement';
import { accept, entryOf, talk } from './quest-scenario';
import { setCharacterPlace } from './test-db';
import type { ZoneClient } from './zone';

/** Content the scenario relies on (world.test.ts compares it with the YAML). */
export const WILDS_CONTENT = {
  level: 19,
  hazard: 'ember',
  /** Share of the maximum health of one burn, and the time between two. */
  burnShare: 0.035,
  intervalMs: 500,
  /** The second report of the owner: the crack beside (881.5, 819) runs north to south. */
  crack: { x: 882.5, z: 819.5 },
  beside: { x: 878.5, z: 819.5 },
  /** The first report: due south of (798.9, 687.5) lies a crack one or two metres wide. */
  north: { x: 798.9, z: 686 },
  south: { x: 798.9, z: 694 },
  /** A crack that ends between these two: a way round is hardly longer. */
  end: [
    { x: 783, z: 681.5 },
    { x: 773, z: 681.5 },
  ],
  hunt: {
    quest: 'quest.whitehead_hunt',
    level: 8,
    giver: { id: 'npc.woodcutter_jarmil', x: 465, z: 123 },
    start: { x: 465.5, z: 126 },
    mob: 'mob.whitehead_stag',
    after: 16,
    /** Mob area `glades_3`. */
    ground: { x: 484, z: 190, width: 62, depth: 66 },
  },
} as const;

const WALK_MS = 40_000;
/** Killing after the walk to the creature: one blow in the test mode. */
const KILL_MS = 60_000;
const HUNT_MS = 420_000;

function freshWildsPlayer(label: string): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += String.fromCharCode(97 + randomInt(26));
  return {
    label,
    email: `e2e-wilds-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Div${suffix}`,
    classId: 'class.warden',
  };
}

const ownBurns = (joined: Joined) =>
  joined.zone.combatEvents.filter((e) => e.dst === joined.self && e.hazard !== undefined);

/** One click, accepted, to its end. */
async function click(joined: Joined, target: Point, run = true): Promise<void> {
  const { path, rejected } = await requestMove(joined, target, run);
  check(path, `${joined.zone.label}: move_to ${formatPoint(target)}: ${rejected?.reason}`);
  const goal = walkGoal(path);
  await waitFor(
    `${joined.zone.label} arrives at ${formatPoint(goal)}`,
    walkTimeoutMs(path, TIMEOUTS.walkSlack),
    () => {
      const own = ownPosition(joined);
      return own && !own.moving && distance(own, goal) <= 0.3 ? true : undefined;
    },
    () => describeOwn(joined),
  );
}

async function groundThatHurts(l: Joined, log: (line: string) => void): Promise<void> {
  const { zone } = l;
  const { crack, beside, north, south, end, hazard, burnShare, intervalMs } = WILDS_CONTENT;
  log('1. joins on a crack: safe until it moves; then 3.5 % of the health at a time');
  await sleep(2_500);
  check(ownBurns(l).length === 0, `L burnt while standing still: ${JSON.stringify(ownBurns(l))}`);
  check(zone.hazardStates.at(-1)?.hazard === null, `L: ${JSON.stringify(zone.hazardStates)}`);
  const maxHp = zone.vitals?.maxHp ?? 0;
  check(maxHp > 0 && zone.vitals?.hp === maxHp, `L: vitals ${JSON.stringify(zone.vitals)}`);
  await click(l, { x: crack.x, z: crack.z + 1.5 }, false);
  const first = await waitFor('L burns', TIMEOUTS.message, () => ownBurns(l)[0]);
  const expected = Math.round(maxHp * burnShare);
  check(
    first.src === 0 && first.dmg === expected && first.hazard === hazard && !first.killed,
    `L: burn ${JSON.stringify(first)}, expected ${expected} of ${maxHp}`,
  );
  await waitFor('L: hazard_state', TIMEOUTS.message, () =>
    zone.hazardStates.at(-1)?.hazard === hazard ? true : undefined,
  );
  await click(l, beside);
  await waitFor('L: the ground lets go', TIMEOUTS.message, () =>
    zone.hazardStates.at(-1)?.hazard === null ? true : undefined,
  );
  // A burn is no fight: sitting is refused in one.
  zone.sit(true);
  await waitFor(
    'L sits beside the crack',
    TIMEOUTS.message,
    () => (zone.sitState?.sitting ? true : undefined),
    () => JSON.stringify(zone.sitRejections),
  );
  zone.sit(false);

  log('2. keys straight over a crack: one burn; a click past its end walks round: none');
  await click(l, north);
  await sleep(1_200);
  let before = ownBurns(l).length;
  zone.steer(0, { run: true });
  await waitFor(
    'L runs south over the crack',
    WALK_MS,
    () => ((ownPosition(l)?.z ?? 0) >= south.z ? true : undefined),
    () => describeOwn(l),
  );
  zone.steer(null);
  await sleep(600);
  check(
    ownBurns(l).length === before + 1,
    `L: ${ownBurns(l).length - before} burns over one crack, expected 1`,
  );
  await click(l, end[0]);
  await sleep(1_200);
  before = ownBurns(l).length;
  await click(l, end[1]);
  check(ownBurns(l).length === before, 'L: the click went through the crack instead of round it');

  log('3. stands in the crack until it dies');
  await click(l, beside);
  await click(l, crack);
  const entered = Date.now();
  const died = await waitFor(
    'L dies of the ground',
    (100 / (100 * burnShare)) * intervalMs + 8_000,
    () => zone.deaths[0],
    () => JSON.stringify(zone.vitals),
  );
  const seconds = (Date.now() - entered) / 1000;
  check(
    died.killerId === null && died.hazard === hazard,
    `L: died ${JSON.stringify(died)}, expected the ground`,
  );
  check(seconds > 9, `L: died after ${seconds.toFixed(1)} s, expected more than 9`);
  zone.respawn();
  await waitFor('L is alive again', TIMEOUTS.message * 2, () => (ownDead(l) ? undefined : true));
  log(`  one burn ${expected} of ${maxHp}, dead after ${seconds.toFixed(1)} s in the crack`);
}

const huntOf = (zone: ZoneClient) => entryOf(zone, WILDS_CONTENT.hunt.quest)?.hunt?.a ?? 0;

/** Kills the nearest ordinary creature of the ground; resolves when it is dead. */
async function killOne(h: Joined): Promise<void> {
  const { ground, mob: rare } = WILDS_CONTENT.hunt;
  const { zone } = h;
  const inside = ({ x, z }: Point) =>
    x >= ground.x - 4 &&
    x <= ground.x + ground.width + 4 &&
    z >= ground.z - 4 &&
    z <= ground.z + ground.depth + 4;
  const middle = { x: ground.x + ground.width / 2, z: ground.z + ground.depth / 2 };
  const target = await waitFor(
    'H sees somebody to hunt',
    KILL_MS,
    () => {
      const own = ownPosition(h);
      if (!own) return undefined;
      return zone
        .mobs()
        .filter((mob) => !mob.dead && mob.templateId !== rare && inside(mob))
        .sort((a, b) => distance(a, own) - distance(b, own))[0];
    },
    () => describeOwn(h),
  );
  let asked = 0;
  await waitFor(
    `H kills ${target.templateId}`,
    KILL_MS,
    () => {
      const seen = zone.mob(target.id);
      if (!seen || seen.dead) return true;
      if (Date.now() - asked > 1_500) {
        asked = Date.now();
        if (distance(ownPosition(h) ?? middle, seen) > 30) zone.moveTo(seen.x, seen.z, true);
        else zone.attack(target.id);
      }
      return undefined;
    },
    () => describeOwn(h),
  );
}

async function enterHunter(baseUrl: string, actor: Actor): Promise<Joined> {
  const h = await join(baseUrl, 'H', actor);
  h.zone.setAutoLoot(false);
  await waitFor('H: quest_log', TIMEOUTS.message * 2, () => h.zone.quest.view?.available);
  await gmOk(h.zone, { cmd: 'super_mode', speed: true, health: true, oneHit: true });
  return h;
}

async function rareHunt(
  baseUrl: string,
  actor: Actor,
  open: ZoneClient[],
  log: (line: string) => void,
): Promise<void> {
  const { hunt } = WILDS_CONTENT;
  log(`4. ${hunt.quest}: at the latest after ${hunt.after} kills on the marked ground`);
  let h = await enterHunter(baseUrl, actor);
  open.push(h.zone);
  await talk(h, hunt.giver);
  await accept(h.zone, hunt.giver, hunt.quest);
  await click(h, { x: hunt.ground.x + 31, z: hunt.ground.z + 33 });

  const deadline = Date.now() + HUNT_MS;
  let kills = 0;
  let relogged = false;
  while (h.zone.rareSightings.length === 0) {
    check(Date.now() < deadline, `H: no stag after ${kills} kills`);
    // The last kill calls it: it comes a few seconds later.
    if (kills >= hunt.after) {
      await waitFor('H: the stag comes', 15_000, () => h.zone.rareSightings[0]);
      // Full until the stag is dead: a restart now would not cost the hunt.
      check(huntOf(h.zone) === hunt.after, `H: count ${huntOf(h.zone)} while the stag is here`);
      break;
    }
    const counted = huntOf(h.zone);
    await killOne(h);
    kills += 1;
    await waitFor(
      `H: kill ${kills} counts`,
      TIMEOUTS.message,
      () =>
        huntOf(h.zone) === counted + 1 ||
        kills === hunt.after ||
        h.zone.rareSightings.length > 0 ||
        undefined,
      () => JSON.stringify(entryOf(h.zone, hunt.quest)),
    );
    if (kills === 5 && !relogged && h.zone.rareSightings.length === 0) {
      relogged = true;
      await h.zone.leave();
      await sleep(1_500);
      h = await enterHunter(baseUrl, actor);
      open.push(h.zone);
      check(huntOf(h.zone) === 5, `H: ${huntOf(h.zone)} kills after the relog, expected 5`);
      log('  left and came back after five kills: the count stayed');
    }
  }
  const sighting = h.zone.rareSightings[0]!;
  check(
    sighting.mobId === hunt.mob && sighting.at !== null,
    `H: rare_sighting ${JSON.stringify(sighting)}`,
  );
  log(`  the stag came after ${kills} kills at ${formatPoint(sighting.at)}`);
  let asked = 0;
  await waitFor(
    'H brings the stag down',
    KILL_MS,
    () => {
      if (h.zone.rareSightings.at(-1)?.at === null) return true;
      const at = h.zone.rareSightings.at(-1)?.at;
      if (at && Date.now() - asked > 1_500) {
        asked = Date.now();
        const stag = h.zone.mob(sighting.entity);
        if (stag && distance(ownPosition(h) ?? at, stag) <= 30) h.zone.attack(stag.id);
        else h.zone.moveTo(at.x, at.z, true);
      }
      return undefined;
    },
    () => describeOwn(h),
  );
  await waitFor('H: the hunt is done', TIMEOUTS.message, () =>
    entryOf(h.zone, hunt.quest)?.counts.a === 1 ? true : undefined,
  );
  await h.zone.leave();
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runWilds(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const open: ZoneClient[] = [];
  const started = Date.now();
  let hunter: Actor | undefined;
  let roleGranted = false;
  log(`wilds: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(meta.protocolVersion === PROTOCOL_VERSION, `server protocol v${meta.protocolVersion}`);
    const lava = await prepareActor(http, freshWildsPlayer('L'), e2ePassword(), log);
    hunter = await prepareActor(http, freshWildsPlayer('H'), e2ePassword(), log);
    const { crack, level, hunt } = WILDS_CONTENT;
    await setCharacterPlace(lava.character.id, { level, ...crack });
    await setCharacterPlace(hunter.character.id, { level: hunt.level, ...hunt.start });
    await runModerationCli(['role', hunter.character.name, 'gm', '--operator', 'e2e']);
    roleGranted = true;

    const l = await join(baseUrl, 'L', lava);
    open.push(l.zone);
    await groundThatHurts(l, log);
    await l.zone.leave();
    await rareHunt(baseUrl, hunter, open, log);
    for (const client of open) {
      check(client.errors.length === 0, `${client.label}: ${JSON.stringify(client.errors)}`);
    }
    log(`wilds: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    await Promise.all(open.map((client) => client.leaveQuietly()));
    if (roleGranted && hunter) {
      await runModerationCli(['role', hunter.character.name, 'player', '--operator', 'e2e']).catch(
        (error: unknown) => log(`  cleanup: ${String(error)}`),
      );
    }
  }
}
