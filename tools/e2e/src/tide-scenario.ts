/**
 * P1 scenario `tide` (docs/milestones/T1.md §7.3, design „E2E“) through the public entrypoint: a fresh warden of level 1 on the western pier of Kotvín.
 *
 * 1. The boat: `portal_use` → Brodec, no fight, no level asked. The stone of Brodec is discovered on the way over the square.
 * 2. Háta speaks and opens her own chest, Čeněk the chests of the town.
 * 3. The find of the day: `finds` says where, too far → `too_far`, dug out → `find_found` and `finds` with no place, a second time `not_needed`.
 *    A new connection hears the same.
 * 4. Only with RONNAGE_E2E_WORLD_CLOCK_CMD: a whole tide. The server starts four times with WORLD_CLOCK_OFFSET_S, each time a few seconds before the
 *    sea changes: the clients get the moved time, the character stands where it stood (nothing closes, nobody is carried on the ridge), at high
 *    water one click still crosses the shoals, whoever stands in the gully is carried home to the village after four seconds, and the find of the day stays found: its day is the real one.
 * 5. Home by boat.
 *
 * Needs the mail sink and the test database, see tools/e2e/README.md.
 * Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { API_ROUTES, MetaResponseSchema, PROTOCOL_VERSION } from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { splitCommandLine } from './chat';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { joinWithRetry, spawnCommand, waitForHealth } from './maintenance-scenario';
import { join, ownPosition, prepareActor, type Joined } from './m2';
import { describeOwn, walkRoute } from './m3';
import { distance, formatPoint, type Point } from './movement';
import { calmDown, talk, useObject } from './quest-scenario';
import { pass } from './summit-scenario';
import { setCharacterPlace } from './test-db';

/** Content the scenario relies on (tide.test.ts compares it with the YAML). */
export const TIDE_CONTENT = {
  /** At the root of the western pier of Kotvín. */
  start: { x: 471, z: 1428 },
  out: { id: 'boat_out', at: { x: 471, z: 1437 }, arrive: { x: 494, z: 1656 }, castMs: 3_000 },
  home: { id: 'boat_home', at: { x: 500, z: 1656 }, arrive: { x: 471, z: 1431 }, castMs: 3_000 },
  hata: { id: 'npc.ferrywoman_hata', x: 478, z: 1660.5, shop: 'shop.ferry_chest' },
  cenek: { id: 'npc.tide_keeper_cenek', x: 441, z: 1673 },
  /** Over the square to the stone. */
  square: { x: 452, z: 1660 },
  stone: 'brodec',
  find: {
    object: 'tide_find',
    first: 'chair_half',
    places: [
      { x: 268, z: 1489.5 },
      { x: 287, z: 1514 },
      { x: 294, z: 1544 },
      { x: 317.5, z: 1564 },
      { x: 330.5, z: 1592.5 },
      { x: 357.5, z: 1608 },
      { x: 373, z: 1635 },
      { x: 400, z: 1651.5 },
      { x: 402, z: 1682 },
      { x: 407, z: 1712.5 },
      { x: 391.5, z: 1739.5 },
      { x: 387.5, z: 1770 },
      { x: 366, z: 1792.5 },
      { x: 357, z: 1822 },
      { x: 334.5, z: 1843.5 },
      { x: 326, z: 1873.5 },
    ],
  },
  /** `zone.tide.phases_s` in their order. */
  phasesS: { ebb: 750, rising: 150, flood: 360, falling: 228 },
  /** A dune across the shoals from the square, for the way at high water. */
  eastBank: { x: 664, z: 1760 },
  /** A point of the gully `brodec`, its end where the flood goes, and how fast it goes there. */
  ride: { from: { x: 488, z: 1776 }, end: { x: 482, z: 1690 }, afterMs: 4_000, speedMps: 12 },
} as const;

export type SeaPhase = keyof typeof TIDE_CONTENT.phasesS;
const PHASES = Object.keys(TIDE_CONTENT.phasesS) as SeaPhase[];
const PERIOD_S = PHASES.reduce((sum, phase) => sum + TIDE_CONTENT.phasesS[phase], 0);

/** This tool speaks only the protocol, so it reckons itself what the sea does at a time of the world. */
export function seaAt(worldMs: number): { phase: SeaPhase; leftS: number } {
  let s = (((worldMs / 1000) % PERIOD_S) + PERIOD_S) % PERIOD_S;
  for (const phase of PHASES) {
    const lasts = TIDE_CONTENT.phasesS[phase];
    if (s < lasts) return { phase, leftS: lasts - s };
    s -= lasts;
  }
  return { phase: 'ebb', leftS: TIDE_CONTENT.phasesS.ebb };
}

/** WORLD_CLOCK_OFFSET_S (0 to one tide) with which `phase` ends `inS` seconds after `nowMs`. */
export function offsetForEndOf(phase: SeaPhase, nowMs: number, inS: number): number {
  const before = PHASES.slice(0, PHASES.indexOf(phase) + 1);
  const endS = before.reduce((sum, one) => sum + TIDE_CONTENT.phasesS[one], 0);
  const thenS = (nowMs / 1000 + inS) % PERIOD_S;
  return Math.round((((endS - thenS) % PERIOD_S) + PERIOD_S) % PERIOD_S);
}

/** Starts the server again with WORLD_CLOCK_OFFSET_S of its environment, e.g. `docker compose up -d server`; unset = step 4 is skipped. */
export const E2E_WORLD_CLOCK_CMD_ENV = 'RONNAGE_E2E_WORLD_CLOCK_CMD';
export function worldClockCommand(env: NodeJS.ProcessEnv = process.env): string[] | null {
  const argv = splitCommandLine(env[E2E_WORLD_CLOCK_CMD_ENV]?.trim() ?? '');
  return argv.length > 0 ? argv : null;
}

/** From the order to start again until the sea changes: the start, the join and a look around fit in. */
const LEAD_S = 45;
const HEALTH_MS = 60_000;
/** The clock of the server against the one the scenario asked for (ms). */
const CLOCK_SLACK_MS = 3_000;
const STANDS_M = 0.5;
/** Longest wait for the end of a ride of about eight seconds. */
const RIDE_MS = 20_000;

function freshPlayer(): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += String.fromCharCode(97 + randomInt(26));
  return {
    label: 'T',
    email: `e2e-tide-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Priliv${suffix}`,
    classId: 'class.warden',
  };
}

const { cenek, eastBank, find, hata, home, out, ride, square, start, stone } = TIDE_CONTENT;

async function go(joined: Joined, at: Point): Promise<void> {
  check(
    (await walkRoute(joined, [at])) === 'arrived',
    `${joined.zone.label} died on the way: ${describeOwn(joined)}`,
  );
}

/** Stands in the running gully until the current takes the character, and rides to its end without one own step. */
async function rideHome(joined: Joined): Promise<number> {
  const { zone } = joined;
  const heard = { carries: zone.tideCarries.length, paths: zone.paths.length };
  await go(joined, ride.from);
  const ring = await waitFor('T: the ring of the four seconds', TIMEOUTS.message, () =>
    zone.tideCarries.slice(heard.carries).find(({ carry }) => carry !== null),
  );
  check(ring.carry!.remainingMs <= ride.afterMs, `T: ${JSON.stringify(ring)}`);
  const path = await waitFor('T: the current', ride.afterMs + TIMEOUTS.message, () =>
    zone.paths.slice(heard.paths).find((one) => one.ride === true),
  );
  const startedAt = Date.now();
  check(path.speed === ride.speedMps, `T rides with ${path.speed} m/s`);
  check(zone.tideCarries.at(-1)?.carry === null, 'T rides, but the ring is still there');
  await waitFor('T: the end of the ride', RIDE_MS, () => {
    const own = ownPosition(joined);
    return own && !own.moving && distance(own, ride.end) < STANDS_M ? true : undefined;
  });
  return (Date.now() - startedAt) / 1000;
}

const lastFinds = ({ zone }: Joined) => zone.finds.at(-1);

/** Refused `quest_use` of the find. */
async function noFind({ zone }: Joined, reason: string): Promise<void> {
  await sleep(700);
  const before = zone.quest.rejections.length;
  zone.questUse(find.object);
  const answer = await waitFor(
    `${zone.label}: the find is refused`,
    TIMEOUTS.message,
    () => zone.quest.rejections[before],
  );
  check(answer.reason === reason, `${zone.label}: ${JSON.stringify(answer)}, expected ${reason}`);
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runTide(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const started = Date.now();
  const clock = worldClockCommand();
  const open: Joined[] = [];
  let moved = false;
  /** The server again, `offsetS` seconds ahead of its time. */
  const startServer = async (offsetS: number) => {
    const argv = clock ?? [];
    const result = await spawnCommand(argv, 'world clock', E2E_WORLD_CLOCK_CMD_ENV, {
      WORLD_CLOCK_OFFSET_S: String(offsetS),
    });
    check(result.code === 0, `${E2E_WORLD_CLOCK_CMD_ENV}: exit ${result.code}`);
    await waitForHealth(http, HEALTH_MS);
  };
  log(`tide: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(meta.protocolVersion === PROTOCOL_VERSION, `server protocol v${meta.protocolVersion}`);
    const actor = await prepareActor(http, freshPlayer(), e2ePassword(), log);
    await setCharacterPlace(actor.character.id, { level: 1, ...start });
    let t = await join(baseUrl, 'T', actor);
    open.push(t);

    log('1. by boat to Brodec, from level 1');
    await go(t, { x: out.at.x, z: out.at.z - 1.5 });
    await pass(t, out);
    await go(t, square);
    await waitFor('T: the stone of Brodec', TIMEOUTS.message, () =>
      t.zone.discoveryFound.some(({ kind, id }) => kind === 'waystone' && id === stone)
        ? true
        : undefined,
    );

    log('2. Háta and her chest, Čeněk and the chests');
    await talk(t, hata);
    const greeting = t.zone.npc.dialogues.at(-1);
    check(greeting?.textKey === 'npc_text.ferrywoman_hata.first', `Háta: ${greeting?.textKey}`);
    t.zone.npcChoose(hata.id, greeting.node, 'shop');
    const shop = await waitFor('T: shop_open', TIMEOUTS.message, () => t.zone.npc.shops.at(-1));
    check(shop.shopId === hata.shop, `Háta sells from ${shop.shopId}`);
    t.zone.npcClose();
    await sleep(500);
    await talk(t, cenek);
    const words = t.zone.npc.dialogues.at(-1);
    check(
      words?.options.some(({ kind }) => kind === 'chest'),
      `Čeněk: ${JSON.stringify(words)}`,
    );
    t.zone.npcClose();

    log('3. the find of the day, once');
    const today = await waitFor('T: finds', TIMEOUTS.message, () => lastFinds(t));
    check(today.found.length === 0 && today.place !== null, `T: ${JSON.stringify(today)}`);
    const place = find.places[today.place]!;
    await noFind(t, 'too_far');
    await go(t, place);
    await calmDown(t);
    const reason = await useObject(t.zone, find.object);
    check(reason === 'done', `T: the find ended with "${reason}"`);
    await waitFor('T: find_found', TIMEOUTS.message, () => t.zone.findFounds[0]);
    check(t.zone.findFounds[0]!.id === find.first, `T: ${JSON.stringify(t.zone.findFounds)}`);
    const isFound = (joined: Joined) =>
      waitFor(`${joined.zone.label}: found, nothing more today`, TIMEOUTS.message, () => {
        const last = lastFinds(joined);
        return last?.place === null && last.found.join() === find.first ? last : undefined;
      });
    await isFound(t);
    await noFind(t, 'not_needed');
    check(t.zone.xpGains.length === 0, `T: a find gave XP ${JSON.stringify(t.zone.xpGains)}`);
    await t.zone.leave();
    t = await join(baseUrl, 'T', actor);
    open.push(t);
    await isFound(t);
    await noFind(t, 'not_needed');

    if (clock) {
      log(`4. a whole tide, ${PHASES.length} starts of the server with a moved clock`);
      for (const [index, phase] of PHASES.entries()) {
        const next = PHASES[(index + 1) % PHASES.length]!;
        const stood = ownPosition(t);
        check(stood, 'T is not in the zone');
        await t.zone.leaveQuietly();
        const offsetS = offsetForEndOf(phase, Date.now(), LEAD_S);
        const endsAt = Date.now() + LEAD_S * 1000;
        moved = true;
        await startServer(offsetS);
        t = await joinWithRetry(baseUrl, 'T', actor, HEALTH_MS);
        open.push(t);
        const ahead = await waitFor('T: walkers', TIMEOUTS.message, () => t.zone.walkers.offsetMs);
        check(
          Math.abs(ahead - offsetS * 1000) < CLOCK_SLACK_MS,
          `the clients hear a clock ${ahead} ms ahead, WORLD_CLOCK_OFFSET_S is ${offsetS}`,
        );
        const sea = () => seaAt(Date.now() + ahead);
        const now = sea();
        check(now.phase === phase, `the sea is at "${now.phase}", expected "${phase}"`);
        await isFound(t);
        await waitFor('the sea changes', Math.max(1, endsAt - Date.now()) + 5_000, () =>
          sea().phase === next ? true : undefined,
        );
        await sleep(3_000);
        const own = ownPosition(t);
        check(
          own && distance(own, stood) < STANDS_M,
          `T stood at ${formatPoint(stood)}, after "${next}" began ${describeOwn(t)}`,
        );
        log(`  ${phase} → ${next} (offset ${offsetS} s), T stands at ${formatPoint(own)}`);
        if (next !== 'flood') continue;
        await go(t, eastBank);
        const seconds = await rideHome(t);
        await go(t, place);
        log(
          `  high water: across the shoals to Východní lavice, home on the current in ${seconds.toFixed(1)} s`,
        );
      }
      await noFind(t, 'not_needed');
    } else {
      log(
        `4. a whole tide: skipped (set ${E2E_WORLD_CLOCK_CMD_ENV}, e.g. "docker compose up -d server")`,
      );
    }

    log('5. home by boat');
    await go(t, { x: home.at.x - 1.5, z: home.at.z });
    await pass(t, home);
    check(t.zone.errors.length === 0, `T: ${JSON.stringify(t.zone.errors)}`);
    log(`tide: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    for (const { zone } of open) await zone.leaveQuietly();
    if (moved)
      await startServer(0).catch((error: unknown) =>
        log(`  cleanup: the clock is still moved: ${String(error)}`),
      );
  }
}
