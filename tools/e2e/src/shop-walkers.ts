/**
 * M6.5 part of the scenario `shop` (docs/milestones/M6.5.md §10 of the design, §3.12): Formanka Květa sells wherever she is, and who
 * is talked to on the road stands for everybody.
 *
 * a. Both clients hear the same `walkers` after `self`.
 * b. K goes to Květa wherever she is by the clock (staff travel to the nearer stone, then on foot): node `first`, a loaf from
 *    Fíka's bags.
 * c. Somebody on the road (Květa, or the patrol while she rests longer than a minute): the talk stops the walker, W far away
 *    hears `heldAtMs`; after `npc_close` it goes on, late by the time of the talk; a second talk there begins with `road`.
 *
 * Never waits for an hour of the game: at worst for the patrol to leave its stop (138 s).
 */
import type { NpcDialogueMessage, WalkerStateMessage } from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { TIMEOUTS } from './config';
import { gmOk } from './events-scenario';
import { ownPosition, requestMove, type Joined } from './m2';
import { describeOwn } from './m3';
import { distance, formatPoint } from './movement';
import { dialogueProblem, offerPrice, SHOP_LIMITS } from './shop';
import { WALKER_CONTENT, walkerPlace, type WalkerPlace, type WalkerPlan } from './walkers';
import type { ZoneClient } from './zone';

const { kveta, slavek, bread } = WALKER_CONTENT;
const ZONE_ID = 'zone.greenhollow';
/** `balance.npc.approach_max_m` is 40; the reckoned place is a few metres off. */
const CLICK_M = 28;
/** A talk on the road is held this long. */
const HOLD_MS = 3_000;
/** On the road for at least this long still, so that a talk begins and ends there. */
const ROAD_LEFT_S = 45;

function placeNow(zone: ZoneClient, walker: WalkerPlan): WalkerPlace {
  const { offsetMs, list } = zone.walkers;
  const entry = list.get(walker.npcId);
  check(offsetMs !== undefined && entry, `${zone.label}: no walkers yet`);
  return walkerPlace(walker, Date.now() + offsetMs, entry);
}

/** Walks to the walker and talks; the first dialogue of it. */
async function meet(joined: Joined, walker: WalkerPlan): Promise<NpcDialogueMessage> {
  const { zone } = joined;
  for (let tries = 0; tries < 12; tries++) {
    const at = placeNow(zone, walker);
    const own = ownPosition(joined);
    check(own, `${zone.label}: own player missing`);
    if (distance(own, at) > CLICK_M) {
      const { rejected } = await requestMove(joined, at, true);
      // A tree or a post stands there: a moment later the place is another one.
      if (rejected) await sleep(1_000);
      else await nearer(joined, walker);
      continue;
    }
    const dialogues = zone.npc.dialogues.length;
    const refusals = zone.npc.rejected.length;
    zone.npcInteract(walker.npcId);
    const answer = await waitFor(
      `${zone.label}: npc_dialogue of ${walker.npcId}`,
      SHOP_LIMITS.walk,
      () => zone.npc.dialogues[dialogues] ?? zone.npc.rejected[refusals],
      () => `${describeOwn(joined)}, reckoned ${JSON.stringify(placeNow(zone, walker))}`,
    );
    if ('node' in answer) return answer;
    check(
      answer.reason === 'too_far',
      `${zone.label}: npc_interact ${walker.npcId} refused: ${answer.reason}`,
    );
    await sleep(500);
  }
  throw new Error(
    `${zone.label} never reached ${walker.npcId}: ${describeOwn(joined)}, reckoned ${formatPoint(placeNow(zone, walker))}`,
  );
}

/** Until the walker is near or the character stands. */
async function nearer(joined: Joined, walker: WalkerPlan): Promise<void> {
  await sleep(400);
  await waitFor(
    `${joined.zone.label} comes near ${walker.npcId}`,
    90_000,
    () => {
      const own = ownPosition(joined);
      if (!own) return undefined;
      return !own.moving || distance(own, placeNow(joined.zone, walker)) < CLICK_M - 4
        ? true
        : undefined;
    },
    () => describeOwn(joined),
  );
}

async function close(zone: ZoneClient): Promise<void> {
  const before = zone.npc.closed.length;
  zone.npcClose();
  await waitFor(`${zone.label}: npc_closed`, TIMEOUTS.message, () => zone.npc.closed[before]);
}

const jump = (zone: ZoneClient, waystone: string) =>
  gmOk(zone, { cmd: 'travel', zoneId: ZONE_ID, waystone });

/** Runs a–c; returns the gold spent. `watcher` may stand anywhere in the zone. */
export async function runShopWalkers(
  k: Joined,
  watcher: Joined,
  log: (line: string) => void,
): Promise<number> {
  const { zone } = k;
  for (const { zone: each } of [k, watcher]) {
    await waitFor(`${each.label}: walkers`, TIMEOUTS.message, () => each.walkers.offsetMs);
    for (const { npcId } of [kveta, slavek])
      check(each.walkers.list.has(npcId), `${each.label}: walkers without ${npcId}`);
  }
  // Wolves look down on the road of the patrol.
  await gmOk(zone, { cmd: 'super_mode', health: true });

  // b. Trade ---------------------------------------------------------------------------------------
  const where = placeNow(zone, kveta);
  log(`  Květa is ${where.stop ? `at "${where.stop}"` : 'on the road'} at ${formatPoint(where)}`);
  await jump(zone, where.near.waystone);
  const greeting = await meet(k, kveta);
  const problem = dialogueProblem(greeting, kveta.npcId, 'first');
  check(!problem, `${zone.label}: npc_dialogue: ${problem}`);
  const shops = zone.npc.shops.length;
  zone.npcChoose(greeting.npcId, greeting.node, greeting.options[0]!.id);
  const shop = await waitFor(
    `${zone.label}: shop_open of Květa`,
    TIMEOUTS.message,
    () => zone.npc.shops[shops],
  );
  check(
    shop.shopId === WALKER_CONTENT.shop && offerPrice(shop, bread.id) === bread.price,
    `${zone.label}: shop_open ${JSON.stringify(shop)}`,
  );
  await sleep(SHOP_LIMITS.pace);
  const deltas = zone.inventoryDeltas.length;
  zone.shopBuy(kveta.npcId, bread.id, 1, bread.price);
  await waitFor(`${zone.label}: a loaf from the bags`, SHOP_LIMITS.trade, () =>
    zone.inventoryDeltas.slice(deltas).find((delta) => delta.reason === 'shop_buy'),
  );
  await close(zone);

  // c. On the road ---------------------------------------------------------------------------------
  const own = placeNow(zone, kveta);
  const byKveta = own.stop === null ? own.leftS > ROAD_LEFT_S : own.leftS < 60;
  const walker: WalkerPlan = byKveta ? kveta : slavek;
  if (!byKveta) await jump(zone, placeNow(zone, slavek).near.waystone);
  await waitFor(
    `${zone.label}: ${walker.npcId} is on the road`,
    200_000,
    () => {
      const at = placeNow(zone, walker);
      return at.stop === null && at.leftS > ROAD_LEFT_S ? true : undefined;
    },
    () => JSON.stringify(placeNow(zone, walker)),
  );
  log(`  ${walker.npcId} on the road: held while K talks, W hears it`);
  const heard = (from: number, held: boolean): WalkerStateMessage | undefined =>
    watcher.zone.walkers.states
      .slice(from)
      .find(({ npcId, heldAtMs }) => npcId === walker.npcId && (heldAtMs !== null) === held);
  const before = watcher.zone.walkers.states.length;
  await meet(k, walker);
  const held = await waitFor(`${watcher.zone.label}: walker_state, held`, TIMEOUTS.message, () =>
    heard(before, true),
  );
  await sleep(HOLD_MS);
  check(
    placeNow(zone, walker).x === placeNow(watcher.zone, walker).x,
    'the two clients reckon two places of somebody who stands',
  );
  const released = watcher.zone.walkers.states.length;
  await close(zone);
  const goes = await waitFor(
    `${watcher.zone.label}: walker_state, on its way`,
    TIMEOUTS.message,
    () => heard(released, false),
  );
  const late = goes.delayMs - held.delayMs;
  check(
    late >= HOLD_MS - 200 && late < 30_000,
    `${walker.npcId} is ${late} ms later after a talk of ${HOLD_MS} ms`,
  );
  const again = await meet(k, walker);
  check(again.node === 'road', `${zone.label}: node ${again.node} on the road, expected road`);
  await close(zone);
  await gmOk(zone, { cmd: 'super_mode', health: false });
  return bread.price;
}
