/**
 * M6.4 E2E, step 8 of the scenario `town` (docs/milestones/M6.4.md §13): Slaniska and Vraní útesy. A fresh warden R, level 19 by
 * the test database, GM in the test mode (speed, health, one hit): the ways, the people and the accounts are checked, not
 * the fights.
 *
 * a. By waystone to Kotvín; `anchor_moved`, `what_bludice_took` and up to two of the three kill contracts (what is offered today).
 * b. On foot to Solničky: its stone is discovered without XP, the quest counts it; fish from Blažena 15 % dearer; salt for
 *    Ambrož, who greets differently afterwards.
 * c. Three marks between the salt pans, the wreck (XP once), its log; leaves there and joins again: the same spot, everything
 *    still known, no XP twice.
 * d. By waystone back to Kotvín: both quests paid.
 * e. On foot to Podmajáčí and Vraní kruh (XP once), Bouřný tur, the reward chosen at Zora.
 * f. The contracts: creatures found where the board sends one, paid at Vavřinec. Ledger and `inventory verify`.
 */
import { check, sleep, waitFor } from './assert';
import { runModerationCli } from './chat-scenario';
import { e2ePassword, TIMEOUTS } from './config';
import { gmOk, inventoryCli } from './events-scenario';
import { E2eHttp } from './http';
import { quantityOf } from './inventory';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, requestMove, type Actor, type Joined } from './m2';
import { nearestAlive } from './m3';
import { distance, formatPoint, walkTimeoutMs, type Point } from './movement';
import { QUEST_LIMITS, questRewardTransactions } from './quest';
import { accept, entryOf, handIn, hunt, talk, useObject } from './quest-scenario';
import { offerPrice, tradeLedger } from './shop';
import { openShop, talk as talkShop, trade } from './shop-scenario';
import { setCharacterLevel } from './test-db';
import { freshTownPlayer, priceAt, TOWN_CONTENT, TOWN_LIMITS } from './town';
import {
  COAST_CONTENT,
  TO_PODMAJACI,
  TO_SOLNICKY,
  TO_THE_RING,
  TO_THE_WRECK,
} from './town-coast-content';
import { walkTo } from './town-walk';
import { travel } from './world';
import { standPoint, WORLD_CONTENT } from './world-scenario';
import type { ZoneClient } from './zone';

const { ctirad, vavrinec, blazena, ambroz, zora, fish, anchor, bludice, salt, storm } =
  COAST_CONTENT;

const waystoneReady = (zone: ZoneClient): number => {
  const last = zone.travelStates.at(-1);
  return last ? last.atMs + last.message.cooldownMs : 0;
};

type Contract = (typeof COAST_CONTENT.contracts)[number];
const inTheWest = ({ places }: Contract): boolean => places[0].x < 512;

/** The discovery of a stone or a hidden place, with exactly this XP. */
async function found(zone: ZoneClient, from: number, id: string, xp: number): Promise<void> {
  const message = await waitFor(
    `${zone.label}: discovery_found ${id}`,
    TIMEOUTS.message,
    () => zone.discoveryFound.slice(from).find((entry) => entry.id === id),
    () => JSON.stringify(zone.discoveryFound.slice(from)),
  );
  check(message.xp === xp, `${zone.label}: ${id} gave ${message.xp} XP, expected ${xp}`);
}

async function counts(
  zone: ZoneClient,
  questId: string,
  objective: string,
  n: number,
): Promise<void> {
  await waitFor(
    `${zone.label}: ${questId}.${objective} = ${n}`,
    TIMEOUTS.message,
    () => (entryOf(zone, questId)?.counts[objective] === n ? true : undefined),
    () => JSON.stringify(entryOf(zone, questId)),
  );
}

export async function runCoastRegions({ baseUrl: url, log }: E2eOptions): Promise<void> {
  const baseUrl = url.replace(/\/+$/, '');
  const http = new E2eHttp(baseUrl);
  const open: ZoneClient[] = [];
  let actor: Actor | undefined;
  let roleGranted = false;
  const enter = async (label: string, who: Actor): Promise<Joined> => {
    const joined = await join(baseUrl, label, who);
    open.push(joined.zone);
    joined.zone.setAutoLoot(false);
    await waitFor(`${label}: inventory`, TIMEOUTS.message, () => joined.zone.inventory);
    await waitFor(
      `${label}: quest_log`,
      TIMEOUTS.message * 2,
      () => joined.zone.quest.view?.available,
    );
    await gmOk(joined.zone, { cmd: 'super_mode', speed: true, health: true, oneHit: true });
    return joined;
  };

  try {
    actor = await prepareActor(http, freshTownPlayer('R'), e2ePassword(), log);
    const { id, name } = actor.character;
    await setCharacterLevel(id, COAST_CONTENT.level);
    await runModerationCli(['role', name, 'gm', '--operator', 'e2e']);
    roleGranted = true;
    let r = await enter('R', actor);
    let { zone } = r;
    const follow = async (legs: readonly (Point & { name: string })[]): Promise<void> => {
      for (const { name: place, ...point } of legs) await walkTo(r, point, place);
    };
    /** Walks to the stone one stands at and travels when it is ready again. */
    const travelHome = async (stone: keyof typeof WORLD_CONTENT.waystones): Promise<void> => {
      await walkTo(r, standPoint(WORLD_CONTENT.waystones[stone]), `the stone ${stone}`);
      await sleep(Math.max(0, waystoneReady(zone) - Date.now()) + 300);
      await travel(r, 'kotvin', log);
    };

    log(
      '8a. R: the letter of Matěj, by waystone to Kotvín; two quests and the contracts of the day',
    );
    await talk(r, TOWN_CONTENT.matej);
    await accept(zone, TOWN_CONTENT.matej, TOWN_CONTENT.letter.id);
    await walkTo(r, standPoint(WORLD_CONTENT.waystones.lipovec), 'the stone of Lipovec');
    await travel(r, 'kotvin', log);
    await talk(r, ctirad);
    await accept(zone, ctirad, anchor.id);
    await walkTo(r, { x: vavrinec.x, z: vavrinec.z + 3 }, vavrinec.id);
    await talk(r, vavrinec);
    await accept(zone, vavrinec, bludice.id);
    const contracts: Contract[] = [];
    for (const contract of COAST_CONTENT.contracts) {
      // One hunt in the west is enough, each takes a minute or two.
      if (inTheWest(contract) && contracts.some(inTheWest)) continue;
      await sleep(QUEST_LIMITS.pace);
      const before = zone.quest.rejections.length;
      zone.questAccept(vavrinec.id, contract.id);
      const answer = await waitFor(
        `R: an answer for ${contract.id}`,
        TIMEOUTS.message,
        () => zone.quest.rejections[before] ?? entryOf(zone, contract.id),
      );
      if (!('reason' in answer)) contracts.push(contract);
      else check(answer.reason === 'not_today', `R: ${contract.id}: ${JSON.stringify(answer)}`);
    }
    log(
      `  taken: ${contracts.map((c) => c.id).join(', ') || 'none of the three is offered today'}`,
    );

    log('8b. on foot to Solničky: the stone, the fish of Blažena, salt for Ambrož');
    let seen = zone.discoveryFound.length;
    await walkTo(r, { x: 520, z: 1335 }, 'the square');
    await follow(TO_SOLNICKY);
    await found(zone, seen, 'solnicky', 0);
    await waitFor(
      'R: the stone opens the second stage',
      TIMEOUTS.message,
      () => (entryOf(zone, anchor.id)?.stage === 1 ? true : undefined),
      () => JSON.stringify(entryOf(zone, anchor.id)),
    );
    const give = async (itemId: string, qty: number): Promise<void> => {
      await gmOk(zone, { cmd: 'give', target: name, itemId, qty });
      await waitFor(`R: ${qty}x ${itemId}`, TIMEOUTS.message, () =>
        itemId === TOWN_CONTENT.currency || quantityOf(zone.inventory!, itemId) >= qty
          ? true
          : undefined,
      );
    };
    const purse = zone.inventory!.currency + COAST_CONTENT.gold;
    await give(TOWN_CONTENT.currency, COAST_CONTENT.gold);
    await waitFor('R: the gift', TIMEOUTS.message, () =>
      zone.inventory?.currency === purse ? true : undefined,
    );
    const shop = await openShop(zone, await talkShop(r, blazena.id, 'first'), blazena.shop);
    const price = priceAt(fish);
    check(offerPrice(shop, fish.id) === price, `R: fish for ${offerPrice(shop, fish.id)}`);
    await trade(zone, 'shop_buy', () => zone.shopBuy(blazena.id, fish.id, 1, price));
    check(zone.inventory?.currency === purse - price, `R: ${zone.inventory?.currency} gold`);
    await talk(r, ambroz);
    await accept(zone, ambroz, salt.id);
    await give(salt.item, salt.count);
    await handIn(zone, ambroz, salt.id);
    check(quantityOf(zone.inventory, salt.item) === 0, 'R: the salt is still in the bag');
    await sleep(500);
    await talk(r, ambroz);
    const greeting = zone.npc.dialogues.at(-1)?.node;
    check(greeting === 'after', `R: Ambrož answers with the node ${greeting}`);

    log('8c. the marks between the salt pans, the wreck and its log; relog there');
    for (const point of anchor.points) {
      await walkTo(r, point, 'a mark in the salt');
      const reason = await useObject(zone, anchor.object);
      check(reason === 'done', `R: the channel ended with "${reason}"`);
    }
    await counts(zone, anchor.id, 'b', anchor.uses);
    seen = zone.discoveryFound.length;
    await walkTo(r, { x: 173.5, z: 1268 }, 'the south end of Solničky');
    await follow(TO_THE_WRECK);
    await found(zone, seen, COAST_CONTENT.wreck.id, COAST_CONTENT.wreck.xp);
    await walkTo(r, bludice.at, 'the log');
    const read = await useObject(zone, bludice.object);
    check(read === 'done', `R: the log: "${read}"`);
    await counts(zone, bludice.id, 'b', 1);
    await sleep(300);
    const left = ownPosition(r);
    check(left, 'R: own player missing');
    await zone.leave();
    await sleep(1_500);
    r = await enter('R2', actor);
    ({ zone } = r);
    const back = ownPosition(r);
    check(
      back && distance(left, back) <= TOWN_LIMITS.sameSpotM,
      `R2: at ${back ? formatPoint(back) : '?'} after the relog, left at ${formatPoint(left)}`,
    );
    const known = await waitFor('R2: discoveries', TIMEOUTS.message, () => zone.discoveries);
    check(
      known.waystones.includes('solnicky') && known.landmarks.includes(COAST_CONTENT.wreck.id),
      `R2: ${JSON.stringify(known)}`,
    );
    await sleep(1_000);
    check(zone.discoveryFound.length === 0, `R2: ${JSON.stringify(zone.discoveryFound)}`);

    log('8d. back by waystone, both quests paid');
    await travelHome('solnicky');
    await talk(r, ctirad);
    await handIn(zone, ctirad, anchor.id);
    await walkTo(r, { x: vavrinec.x, z: vavrinec.z + 3 }, vavrinec.id);
    await talk(r, vavrinec);
    await handIn(zone, vavrinec, bludice.id);

    /** One click towards the creatures. A web or a hit may stop it half way: the hunt goes on from there. */
    const headFor = async (place: Point): Promise<void> => {
      const { path } = await requestMove(r, place, true);
      await sleep(400);
      if (!path) return;
      await waitFor(
        `${zone.label} stands still on the way to ${formatPoint(place)}`,
        walkTimeoutMs(path, TIMEOUTS.walkSlack),
        () => (ownPosition(r)?.moving === false ? true : undefined),
      );
    };
    /** Walks from place to place of the creatures until the quest has counted enough of them. */
    const kill = async (
      { mob, places }: { mob: string; places: readonly Point[] },
      questId: string,
      n: number,
    ): Promise<void> => {
      const done = () => entryOf(zone, questId)?.counts.a === n;
      // A web holds the character, so the spider beside it comes first.
      const webbed = () => {
        const spider = nearestAlive(r, COAST_CONTENT.weaver);
        const own = ownPosition(r);
        return spider !== undefined && own !== undefined && distance(own, spider) < 4;
      };
      const startedAt = Date.now();
      for (let k = 0; !done(); k++) {
        check(
          Date.now() - startedAt < COAST_CONTENT.huntMs,
          `R2: ${questId}: ${JSON.stringify(entryOf(zone, questId))}`,
        );
        if (webbed()) await hunt(r, [COAST_CONTENT.weaver], () => !webbed());
        const place = places[k % places.length]!;
        const own = ownPosition(r);
        // Bouřný tur may be down since the last run: whoever stands at his place waits there.
        if (own && distance(own, place) < 1) await sleep(1_000);
        else await headFor(place);
        let seenAt = Date.now();
        await hunt(r, [mob], () => {
          if (nearestAlive(r, mob)) seenAt = Date.now();
          return done() || webbed() || Date.now() - seenAt > 2_000;
        });
      }
    };

    log('8e. over the bridge to Podmajáčí, Vraní kruh and Bouřný tur');
    seen = zone.discoveryFound.length;
    await follow(TO_PODMAJACI);
    await found(zone, seen, 'podmajaci', 0);
    await talk(r, zora);
    await accept(zone, zora, storm.id);
    await follow(TO_THE_RING);
    await found(zone, seen, COAST_CONTENT.ravenStones.id, COAST_CONTENT.ravenStones.xp);
    await kill(storm, storm.id, 1);
    for (const contract of contracts.filter((entry) => !inTheWest(entry)))
      await kill(contract, contract.id, contract.count);
    await walkTo(r, { x: 784, z: 1360 }, 'Podmajáčí');
    await talk(r, zora);
    await sleep(QUEST_LIMITS.pace);
    zone.questTurnIn(zora.id, storm.id, storm.choice);
    await waitFor(
      `R2: ${storm.id} paid`,
      QUEST_LIMITS.handIn,
      () => zone.quest.completions.find(({ questId }) => questId === storm.id),
      () => JSON.stringify(zone.quest.rejections.at(-1)),
    );
    check(quantityOf(zone.inventory!, storm.choice) === 1, `R2: no ${storm.choice}`);

    log(`8f. ${contracts.length} contracts paid at Vavřinec`);
    for (const contract of contracts.filter(inTheWest))
      await kill(contract, contract.id, contract.count);
    if (contracts.length > 0) {
      await walkTo(r, { x: vavrinec.x, z: vavrinec.z + 3 }, vavrinec.id);
      await talk(r, vavrinec);
      for (const contract of contracts) await handIn(zone, vavrinec, contract.id);
    }
    for (const client of open) {
      check(client.errors.length === 0, `${client.label}: ${JSON.stringify(client.errors)}`);
      check(
        client.inventoryGaps.length === 0,
        `${client.label}: ${client.inventoryGaps.join('; ')}`,
      );
    }
    await zone.leave();
    await sleep(1_500);
    await inventoryCli(['verify', name]);
    const { stdout } = await inventoryCli(['ledger', name, '--limit', '200', '--json']);
    const ledger = tradeLedger(stdout, [blazena.id]);
    check(ledger.money.shop_buy === -price, `ledger: ${JSON.stringify(ledger)}`);
    const rewards = questRewardTransactions(stdout);
    for (const quest of [anchor, bludice, salt, storm]) {
      check(rewards[`quest:${quest.id}`] === 1, `ledger: ${JSON.stringify(rewards)}`);
    }
  } finally {
    await Promise.all(open.map((client) => client.leaveQuietly()));
    if (roleGranted && actor) {
      await runModerationCli(['role', actor.character.name, 'player', '--operator', 'e2e']).catch(
        (error: unknown) => log(`  cleanup: ${String(error)}`),
      );
    }
  }
}
