/**
 * M6.3 scenario `town` (docs/milestones/M6.3.md §11, ADR 0052) through the public entrypoint: the port town
 * Kotvín and the way through it. Two fresh verified wardens; T gets level 6 in the test database before it
 * joins (the quests of the coast start there) and is GM for `/gm give` and against the mobs on the road.
 *
 * 1. `kotvin` is known from the start; the letter of Matěj; the waystone of Lipovec → 2–4 m from the stone of
 *    Kotvín; the visit counts.
 * 2. One click per leg over the square, the end of the middle pier, the quay, Říční brána, the bridge and
 *    Zářečí to the lighthouse: every `move_to` accepted, no `partial`, arrived exactly.
 * 3. A second client sees T on the square and on the pier within 5 cm (z > 1024).
 * 4. WASD against the northern wall: slides along it, never stands in it.
 * 5. Leaves on the pier, joins again: the same spot within 5 cm.
 * 6. Road bread from Matouš at the common price, a weapon from Kryštof a tenth dearer; `inventory verify`.
 * 7. The letter is paid once (the second hand-in is refused); four lanterns for Judita, one channel interrupted.
 * (8. Slaniska and Vraní útesy come with release R2.)
 *
 * Needs the mail sink, the moderation and the inventory CLI and the test database
 * (`RONNAGE_E2E_DATABASE_URL`), see tools/e2e/README.md. Never logs credentials.
 */
import { API_ROUTES, MetaResponseSchema, PROTOCOL_VERSION } from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { runModerationCli } from './chat-scenario';
import { TIMEOUTS, e2ePassword } from './config';
import { gmOk, inventoryCli } from './events-scenario';
import { E2eHttp, expectOk } from './http';
import { quantityOf } from './inventory';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, requestMove, type Actor, type Joined } from './m2';
import { describeOwn, ownDead } from './m3';
import { distance, formatPoint, walkGoal, walkTimeoutMs, type Point } from './movement';
import { questRewardTransactions } from './quest';
import { accept, entryOf, handIn, refused, talk, useObject } from './quest-scenario';
import { offerPrice, tradeLedger } from './shop';
import { openShop, talk as talkShop, trade } from './shop-scenario';
import { setCharacterLevel } from './test-db';
import {
  freshTownPlayer,
  priceAt,
  TOWN_CONTENT,
  TOWN_LIMITS,
  TOWN_WALK,
  TOWN_WALL,
  townSlideProblem,
} from './town';
import { travel } from './world';
import { WORLD_CONTENT, discoveriesProblem, standPoint } from './world-scenario';
import type { ZoneClient } from './zone';

const { matej, ctirad, judita, matous, krystof, bread, weapon, letter, lanterns } = TOWN_CONTENT;

/**
 * One click: accepted, not partial, and the character stands exactly at its end. A hit by a mob ends a long
 * walk (`route_ended combat`, ADR 0048); the player clicks again, and so does this.
 */
async function walkTo(joined: Joined, target: Point, name: string, tries = 4): Promise<void> {
  const { zone } = joined;
  const endsBefore = zone.routeEnds.length;
  let answer = await requestMove(joined, target, true);
  // `busy` is the fair search budget (ADR 0008), not an answer about the way.
  for (let k = 0; k < 10 && answer.rejected?.reason === 'busy'; k++) {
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

/** Both clients agree where `joined` stands. */
async function sameSpot(watcher: Joined, joined: Joined, where: string): Promise<number> {
  await sleep(500);
  const own = ownPosition(joined);
  const seen = await waitFor(
    `${watcher.zone.label} sees ${joined.zone.label} ${where}`,
    TIMEOUTS.visibility,
    () => watcher.zone.player(joined.self),
    () => describeOwn(watcher),
  );
  check(own, `${joined.zone.label}: own player missing`);
  check(own.z > 1024, `${joined.zone.label} is not on the coast (${formatPoint(own)})`);
  const off = distance(own, seen);
  check(
    off <= TOWN_LIMITS.sameSpotM,
    `${watcher.zone.label} sees ${joined.zone.label} ${off.toFixed(3)} m from its own position ${where}`,
  );
  return off;
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runTown(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const open: ZoneClient[] = [];
  const started = Date.now();
  let actor: Actor | undefined;
  let roleGranted = false;
  const enter = async (label: string, who: Actor, safe: boolean): Promise<Joined> => {
    const joined = await join(baseUrl, label, who);
    open.push(joined.zone);
    joined.zone.setAutoLoot(false);
    await waitFor(`${label}: inventory`, TIMEOUTS.message, () => joined.zone.inventory);
    await waitFor(
      `${label}: quest_log`,
      TIMEOUTS.message * 2,
      () => joined.zone.quest.view?.available,
    );
    // The road to the lighthouse passes boars of level 14: this run checks the way, not the fight.
    if (safe) await gmOk(joined.zone, { cmd: 'super_mode', health: true });
    return joined;
  };

  log(`town: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    actor = await prepareActor(http, freshTownPlayer('T'), e2ePassword(), log);
    const watcher = await prepareActor(http, freshTownPlayer('U'), e2ePassword(), log);
    const { id, name } = actor.character;
    await setCharacterLevel(id, lanterns.level);
    await runModerationCli(['role', name, 'gm', '--operator', 'e2e']);
    roleGranted = true;
    let t = await enter('T', actor, true);
    let { zone } = t;
    const u = await enter('U', watcher, false);
    check(zone.progress?.level === lanterns.level, `T: level ${zone.progress?.level}`);

    // 1. The letter and the waystone ---------------------------------------------------------------------
    log('1. the letter of Matěj; by waystone from Lipovec to Kotvín, known from the start');
    const known = await waitFor('T: discoveries', TIMEOUTS.message, () => zone.discoveries);
    const problem = discoveriesProblem(known, WORLD_CONTENT.knownByDefault);
    check(problem === null, `T: ${problem ?? ''}`);
    await talk(t, matej);
    await accept(zone, matej, letter.id);
    for (const traveller of [t, u]) {
      await walkTo(traveller, standPoint(WORLD_CONTENT.waystones.lipovec), 'the stone of Lipovec');
      await travel(traveller, 'kotvin', log);
    }
    await waitFor(
      'T: the visit of Kotvín counts',
      TIMEOUTS.message,
      () => (entryOf(zone, letter.id)?.counts.a === 1 ? true : undefined),
      () => JSON.stringify(entryOf(zone, letter.id)),
    );

    // 7a. The letter is paid once ---------------------------------------------------------------------------
    log('7a. Ctirad pays the letter; the second hand-in is refused');
    await talk(t, ctirad);
    const before = zone.inventory?.currency ?? 0;
    const paid = await handIn(zone, ctirad, letter.id);
    check(paid.xp === letter.xp && paid.currency === letter.gold, `T: ${JSON.stringify(paid)}`);
    await waitFor('T: the money of the letter', TIMEOUTS.message, () =>
      zone.inventory?.currency === before + letter.gold ? true : undefined,
    );
    await refused(zone, 'not_active', () => zone.questTurnIn(ctirad.id, letter.id));

    // 6. Shops -----------------------------------------------------------------------------------------------
    log('6. bread from Matouš, a weapon from Kryštof a tenth dearer');
    await gmOk(zone, {
      cmd: 'give',
      target: name,
      itemId: TOWN_CONTENT.currency,
      qty: TOWN_LIMITS.gold,
    });
    let gold = before + letter.gold + TOWN_LIMITS.gold;
    await waitFor('T: the gift', TIMEOUTS.message, () =>
      zone.inventory?.currency === gold ? true : undefined,
    );
    for (const [keeper, ware] of [
      [matous, bread],
      [krystof, weapon],
    ] as const) {
      // Farther than `balance.npc.approach_max_m` a click on a person is refused.
      const away = { x: keeper.x + (keeper === krystof ? 3 : -3), z: keeper.z };
      await walkTo(t, away, keeper.id);
      const shop = await openShop(zone, await talkShop(t, keeper.id, 'first'), keeper.shop);
      const price = priceAt(ware);
      check(
        offerPrice(shop, ware.id) === price,
        `T: ${ware.id} costs ${offerPrice(shop, ware.id)} at ${keeper.id}, expected ${price}`,
      );
      await trade(zone, 'shop_buy', () => zone.shopBuy(keeper.id, ware.id, 1, price));
      gold -= price;
      check(
        zone.inventory?.currency === gold,
        `T: ${zone.inventory?.currency} gold after ${ware.id}, expected ${gold}`,
      );
    }
    check(
      quantityOf(zone.inventory!, bread.id) === letter.bread + 1 &&
        quantityOf(zone.inventory!, weapon.id) === 1,
      `T: bag ${JSON.stringify(zone.inventory!.items.map((item) => item.itemId))}`,
    );

    // 2., 3. The walk, seen by a second client ----------------------------------------------------------------
    log('2.–3. on foot over the pier and the bridge to the lighthouse, watched by U');
    await walkTo(u, { x: 520, z: 1316 }, 'the square');
    const offs: string[] = [];
    for (const { name: place, ...point } of TOWN_WALK) {
      if (place === 'Přístavní') await walkTo(u, { x: 520, z: 1396 }, 'the quay');
      await walkTo(t, point, place);
      if (place === 'the square' || place === 'the end of the middle pier') {
        offs.push(`${((await sameSpot(u, t, `at ${place}`)) * 100).toFixed(1)} cm`);
      }
    }
    log(`  ${TOWN_WALK.length} legs, none partial; U sees T within ${offs.join(' and ')}`);

    // 4. Keyboard -----------------------------------------------------------------------------------------------
    log('4. WASD against the northern wall: slides, never stands in it');
    await walkTo(t, TOWN_WALL.start, 'the lane under the wall');
    const acksBefore = zone.steerAcks.length;
    zone.steer(TOWN_WALL.angle, { run: false });
    await sleep(TOWN_LIMITS.slide);
    zone.steer(null);
    await sleep(300);
    const slide = zone.steerAcks.slice(acksBefore);
    const slideProblem = townSlideProblem(slide);
    check(slideProblem === null, `T: ${slideProblem ?? ''}`);
    log(`  slid to ${formatPoint(slide.at(-1)!)} in ${slide.length} acks`);

    // 5. Relog on the pier -----------------------------------------------------------------------------------------
    log('5. leaves at the end of the pier and joins again: the same spot');
    const pier = TOWN_WALK.find(({ name: place }) => place === 'the end of the middle pier')!;
    await walkTo(t, pier, pier.name);
    await sleep(300);
    const left = ownPosition(t);
    check(left, 'T: own player missing');
    await zone.leave();
    await sleep(1_500);
    t = await enter('T2', actor, true);
    ({ zone } = t);
    const back = ownPosition(t);
    check(
      back && distance(left, back) <= TOWN_LIMITS.sameSpotM,
      `T2: at ${back ? formatPoint(back) : '?'} after the relog, left at ${formatPoint(left)}`,
    );

    // 7b. Lanterns -----------------------------------------------------------------------------------------------------
    log('7b. lanterns for the lost: the first channel interrupted by a step, then four lanterns');
    await talk(t, judita);
    await accept(zone, judita, lanterns.id);
    const [first] = lanterns.points;
    await walkTo(t, first, 'the first lantern');
    const why = await useObject(zone, lanterns.object, { x: first.x + 1.5, z: first.z - 1.5 });
    check(why === 'moved', `T2: the step ended the channel with "${why}", expected moved`);
    check(!entryOf(zone, lanterns.id)?.counts.a, 'T2: an interrupted channel counted');
    for (const point of lanterns.points) {
      await sleep(500);
      await walkTo(t, point, 'a lantern');
      const reason = await useObject(zone, lanterns.object);
      check(reason === 'done', `T2: the channel ended with "${reason}"`);
    }
    await waitFor('T2: four lanterns count', TIMEOUTS.message, () =>
      entryOf(zone, lanterns.id)?.counts.a === lanterns.uses ? true : undefined,
    );
    await talk(t, judita);
    await handIn(zone, judita, lanterns.id);

    for (const client of open) {
      check(
        client.errors.length === 0,
        `${client.label}: error messages ${JSON.stringify(client.errors)}`,
      );
      check(
        client.inventoryGaps.length === 0,
        `${client.label}: ${client.inventoryGaps.join('; ')}`,
      );
    }
    await zone.leave();
    await u.zone.leave();
    await sleep(1_500);
    await inventoryCli(['verify', name]);
    const { stdout } = await inventoryCli(['ledger', name, '--limit', '200', '--json']);
    const ledger = tradeLedger(stdout, [matous.id, krystof.id]);
    check(
      ledger.money.shop_buy === -(priceAt(bread) + priceAt(weapon)) && ledger.foreign.length === 0,
      `ledger: ${JSON.stringify(ledger)}`,
    );
    const rewards = questRewardTransactions(stdout);
    for (const quest of [letter.id, lanterns.id]) {
      check(rewards[`quest:${quest}`] === 1, `ledger: ${JSON.stringify(rewards)} for ${quest}`);
    }
    log(`town: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    await Promise.all(open.map((client) => client.leaveQuietly()));
    if (roleGranted && actor) {
      await runModerationCli(['role', actor.character.name, 'player', '--operator', 'e2e']).catch(
        (error: unknown) => log(`  cleanup: ${String(error)}`),
      );
    }
  }
}
