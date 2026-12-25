/**
 * M6 scenario `shop` (docs/milestones/M6.md §15, ADR 0049, ADR 0050) through the public entrypoint: one
 * fresh verified warden, made GM through the moderation CLI before it joins (for `/gm give`).
 *
 * 1. `npc_interact` with Vesna from the spawn → `path` with the same seq, then `npc_dialogue` node
 *    `first`; Jarmil in another settlement → `npc_rejected too_far`, the conversation stays.
 * 2. Shop option → `shop_open`; a purchase without money → `not_enough_gold` with the missing sum;
 *    `/gm give` gold and wolf pelts.
 * 3. A wrong `total` → `price_changed` and a new `shop_open`; the right one → delta `shop_buy`.
 * 4. Radim sells a club above the character's level; wearing it → `level_too_low`.
 * 5. Pelts and club sold in one request, exact balance, two buy-back entries; a worn item → `equipped`.
 * 6. The club taken back by a double click: once delivered, once refused.
 * 7. Walking away → `npc_closed left`, then `shop_buy` → `no_session`.
 * 8. The next conversation starts with node `again`; after leaving and joining again the other entry
 *    is still there and works.
 * 8b. M4.18: things of four kinds and parts of stacks sold in one message (14 lines): one delta, the exact sum,
 *    the rest of the stacks stays; the merchant keeps the last ten lines and gives one back.
 * 8c. M6.5: Formanka Květa wherever she is on the road, a second client (./shop-walkers.ts).
 * 9. `inventory verify` is clean, the ledger has the three reasons with the NPC as the source.
 *
 * Needs the mail sink, the moderation CLI (`chat` settings) and the inventory CLI (`events` settings),
 * see tools/e2e/README.md. Never logs credentials.
 */
import {
  API_ROUTES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type InventoryDeltaMessage,
  type NpcDialogueMessage,
  type ShopOpenMessage,
  type ShopRejectedMessage,
} from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { runModerationCli } from './chat-scenario';
import { TIMEOUTS, e2ePassword } from './config';
import { gmOk, inventoryCli } from './events-scenario';
import { E2eHttp, expectOk } from './http';
import { itemAt, quantityOf, type InventoryView } from './inventory';
import type { E2eOptions } from './m1';
import { join, prepareActor, type Actor, type Joined } from './m2';
import { describeOwn, walkRoute } from './m3';
import {
  dialogueProblem,
  freshShopPlayer,
  offerPrice,
  SHOP_CONTENT,
  SHOP_LIMITS,
  tradeLedger,
} from './shop';
import { runShopWalkers } from './shop-walkers';
import { WALKER_CONTENT } from './walkers';
import type { ZoneClient } from './zone';

const { vesna, radim, jarmil, draught, club, pelt } = SHOP_CONTENT;

function bagOf(zone: ZoneClient): InventoryView {
  check(zone.inventory, `${zone.label}: no inventory yet`);
  return zone.inventory;
}

/** Interacts (walking there when needed) and returns the first dialogue. */
export async function talk(
  joined: Joined,
  npcId: string,
  node: string,
): Promise<NpcDialogueMessage> {
  const { zone } = joined;
  const before = zone.npc.dialogues.length;
  const rejectedBefore = zone.npc.rejected.length;
  zone.npcInteract(npcId);
  const dialogue = await waitFor(
    `${zone.label}: npc_dialogue of ${npcId}`,
    SHOP_LIMITS.walk,
    () => {
      const refused = zone.npc.rejected[rejectedBefore];
      check(!refused, `${zone.label}: npc_interact ${npcId} refused: ${refused?.reason}`);
      return zone.npc.dialogues[before];
    },
    () => describeOwn(joined),
  );
  const problem = dialogueProblem(dialogue, npcId, node);
  check(!problem, `${zone.label}: npc_dialogue: ${problem}`);
  return dialogue;
}

/** Chooses the shop row and returns the open shop. */
export async function openShop(
  zone: ZoneClient,
  dialogue: NpcDialogueMessage,
  shopId: string,
): Promise<ShopOpenMessage> {
  const before = zone.npc.shops.length;
  zone.npcChoose(dialogue.npcId, dialogue.node, dialogue.options[0]!.id);
  const shop = await waitFor(
    `${zone.label}: shop_open of ${dialogue.npcId}`,
    TIMEOUTS.message,
    () => zone.npc.shops[before],
  );
  check(
    shop.npcId === dialogue.npcId && shop.shopId === shopId,
    `${zone.label}: shop_open ${shop.npcId} ${shop.shopId}, expected ${dialogue.npcId} ${shopId}`,
  );
  return shop;
}

/** Sends a trade (paced) and returns its delta; fails on a refusal. */
export async function trade(
  zone: ZoneClient,
  reason: InventoryDeltaMessage['reason'],
  send: () => void,
): Promise<InventoryDeltaMessage> {
  await sleep(SHOP_LIMITS.pace);
  const before = zone.inventoryDeltas.length;
  const refusedBefore = zone.npc.refusals.length;
  send();
  return waitFor(`${zone.label}: inventory_delta ${reason}`, SHOP_LIMITS.trade, () => {
    const refused = zone.npc.refusals[refusedBefore];
    check(!refused, `${zone.label}: trade refused: ${JSON.stringify(refused)}`);
    return zone.inventoryDeltas.slice(before).find((delta) => delta.reason === reason);
  });
}

/** Sends a trade (paced) that must be refused with `reason` and change nothing. */
async function refused(
  zone: ZoneClient,
  reason: ShopRejectedMessage['reason'],
  send: () => void,
): Promise<ShopRejectedMessage> {
  await sleep(SHOP_LIMITS.pace);
  const before = zone.npc.refusals.length;
  const { revision } = bagOf(zone);
  send();
  const answer = await waitFor(
    `${zone.label}: shop_rejected ${reason}`,
    TIMEOUTS.message,
    () => zone.npc.refusals[before],
  );
  check(
    answer.reason === reason,
    `${zone.label}: shop_rejected ${JSON.stringify(answer)}, expected ${reason}`,
  );
  check(bagOf(zone).revision === revision, `${zone.label}: a refused trade changed the bag`);
  return answer;
}

function checkMoney(zone: ZoneClient, expected: number, what: string): void {
  const { currency } = bagOf(zone);
  check(
    currency === expected,
    `${zone.label}: ${currency} gold after ${what}, expected ${expected}`,
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runShop(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const open: ZoneClient[] = [];
  const started = Date.now();
  let actor: Actor | undefined;
  let roleGranted = false;

  log(`shop: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    actor = await prepareActor(http, freshShopPlayer(), e2ePassword(), log);
    await runModerationCli(['role', actor.character.name, 'gm', '--operator', 'e2e']);
    roleGranted = true;
    let k = await join(baseUrl, 'K', actor);
    let { zone } = k;
    open.push(zone);
    await waitFor('K receives its inventory', TIMEOUTS.message, () => zone.inventory);
    checkMoney(zone, 0, 'the first join');
    const kitDraughts = quantityOf(bagOf(zone), draught.id);

    // 1. Walk and talk -------------------------------------------------------------------------
    log('1. npc_interact Vesna from the spawn: path, then node first; Jarmil: too_far');
    const pathsBefore = zone.paths.length;
    const greeting = await talk(k, vesna.id, 'first');
    const path = zone.paths[pathsBefore];
    check(path, 'K: no path on the way to Vesna');
    const rejectedBefore = zone.npc.rejected.length;
    const farSeq = zone.npcInteract(jarmil.id);
    const far = await waitFor(
      'K: npc_rejected for Jarmil',
      TIMEOUTS.message,
      () => zone.npc.rejected[rejectedBefore],
    );
    check(
      far.npcId === jarmil.id && far.reason === 'too_far' && far.seq === farSeq,
      `K: npc_rejected ${JSON.stringify(far)}, expected too_far for seq ${farSeq}`,
    );
    check(path.seq === farSeq - 1, `K: path seq ${path.seq}, expected ${farSeq - 1}`);

    // 2. No money, gifts ---------------------------------------------------------------------
    log('2. shop_open, not_enough_gold, /gm give');
    const potions = await openShop(zone, greeting, vesna.shop);
    check(
      offerPrice(potions, draught.id) === draught.price && potions.buyback.length === 0,
      `K: shop_open ${JSON.stringify(potions)}`,
    );
    const poor = await refused(zone, 'not_enough_gold', () =>
      zone.shopBuy(vesna.id, draught.id, 1, draught.price),
    );
    check(poor.params?.missing === draught.price, `K: ${JSON.stringify(poor)}`);
    const target = actor.character.name;
    await gmOk(zone, {
      cmd: 'give',
      target,
      itemId: SHOP_CONTENT.currency,
      qty: SHOP_LIMITS.gold,
    });
    await waitFor('K has the gold', SHOP_LIMITS.trade, () =>
      bagOf(zone).currency === SHOP_LIMITS.gold ? true : undefined,
    );
    await gmOk(zone, { cmd: 'give', target, itemId: pelt.id, qty: SHOP_LIMITS.pelts });
    await waitFor('K has the pelts', SHOP_LIMITS.trade, () =>
      quantityOf(bagOf(zone), pelt.id) === SHOP_LIMITS.pelts ? true : undefined,
    );

    // 3. Price check and purchase -------------------------------------------------------------
    log('3. a wrong total: price_changed and a new shop_open; then two draughts');
    const shopsBefore = zone.npc.shops.length;
    await refused(zone, 'price_changed', () =>
      zone.shopBuy(vesna.id, draught.id, 2, 2 * draught.price - 1),
    );
    await waitFor('K: a fresh shop_open', TIMEOUTS.message, () => zone.npc.shops[shopsBefore]);
    const bought = await trade(zone, 'shop_buy', () =>
      zone.shopBuy(vesna.id, draught.id, 2, 2 * draught.price),
    );
    check(
      JSON.stringify(bought.gained) === JSON.stringify([{ itemId: draught.id, qty: 2 }]),
      `K: gained ${JSON.stringify(bought.gained)}, expected 2 draughts`,
    );
    let gold: number = SHOP_LIMITS.gold - 2 * draught.price;
    checkMoney(zone, gold, 'two draughts');
    check(
      quantityOf(bagOf(zone), draught.id) === kitDraughts + 2,
      `K: ${quantityOf(bagOf(zone), draught.id)} draughts, expected ${kitDraughts + 2}`,
    );

    // 4. Gear for later ------------------------------------------------------------------------
    log('4. Radim: a club above the level is for sale, wearing it is refused');
    await openShop(zone, await talk(k, radim.id, 'first'), radim.shop);
    check(
      zone.npc.closed.some((closed) => closed.npcId === vesna.id),
      `K: the talk with Vesna never closed (${JSON.stringify(zone.npc.closed)})`,
    );
    await trade(zone, 'shop_buy', () => zone.shopBuy(radim.id, club.id, 1, club.price));
    gold -= club.price;
    checkMoney(zone, gold, 'the club');
    const clubItem = bagOf(zone).items.find((item) => item.itemId === club.id);
    const peltItem = bagOf(zone).items.find((item) => item.itemId === pelt.id);
    check(clubItem && peltItem, 'K: the club or the pelts are not in the bag');
    await sleep(SHOP_LIMITS.pace);
    zone.itemEquip(clubItem.instanceId);
    const tooLow = await waitFor(
      'K: inventory_rejected for the club',
      TIMEOUTS.message,
      () => zone.inventoryRejections[0],
    );
    check(tooLow.reason === 'level_too_low', `K: ${JSON.stringify(tooLow)}`);

    // 5. Sale ------------------------------------------------------------------------------------
    log('5. pelts and club in one sale; the worn weapon is refused');
    const sum = SHOP_LIMITS.pelts * pelt.sells + club.sells;
    const listsBefore = zone.npc.buybacks.length;
    await trade(zone, 'shop_sell', () =>
      zone.shopSell(
        radim.id,
        [
          { instanceId: peltItem.instanceId, qty: SHOP_LIMITS.pelts },
          { instanceId: clubItem.instanceId, qty: 1 },
        ],
        sum,
      ),
    );
    gold += sum;
    checkMoney(zone, gold, 'the sale');
    const list = await waitFor(
      'K: shop_buyback_list',
      TIMEOUTS.message,
      () => zone.npc.buybacks[listsBefore],
    );
    const clubEntry = list.entries.find((entry) => entry.itemId === club.id);
    const peltEntry = list.entries.find((entry) => entry.itemId === pelt.id);
    check(
      list.entries.length === 2 &&
        clubEntry?.price === club.sells &&
        peltEntry?.qty === SHOP_LIMITS.pelts &&
        peltEntry.price === SHOP_LIMITS.pelts * pelt.sells,
      `K: shop_buyback_list ${JSON.stringify(list)}`,
    );
    const worn = itemAt(bagOf(zone), SHOP_CONTENT.wornSlot);
    check(worn, `K: nothing in ${SHOP_CONTENT.wornSlot}`);
    await refused(zone, 'equipped', () =>
      zone.shopSell(radim.id, [{ instanceId: worn.instanceId, qty: 1 }], club.sells),
    );

    // 6. Double click ----------------------------------------------------------------------------
    log('6. the club back by a double click: exactly once');
    await sleep(SHOP_LIMITS.pace * 3);
    const deltasBefore = zone.inventoryDeltas.length;
    const refusalsBefore = zone.npc.refusals.length;
    zone.shopBuyback(radim.id, clubEntry.entryId);
    zone.shopBuyback(radim.id, clubEntry.entryId);
    const second = await waitFor(
      'K: the second click is refused',
      SHOP_LIMITS.trade,
      () => zone.npc.refusals[refusalsBefore],
    );
    check(
      second.action === 'buyback' && ['busy', 'buyback_gone'].includes(second.reason),
      `K: ${JSON.stringify(second)}, expected busy or buyback_gone`,
    );
    const back = () =>
      zone.inventoryDeltas.slice(deltasBefore).filter((delta) => delta.reason === 'shop_buyback');
    await waitFor('K: the club is back', SHOP_LIMITS.trade, () => back()[0]);
    await sleep(1_000);
    gold -= club.sells;
    checkMoney(zone, gold, 'taking the club back');
    check(
      back().length === 1 && quantityOf(bagOf(zone), club.id) === 1,
      `K: ${back().length} buy-backs, ${quantityOf(bagOf(zone), club.id)} clubs, expected one`,
    );

    // 7. Walking away ----------------------------------------------------------------------------
    log('7. walking away: npc_closed left, then no_session');
    const closedBefore = zone.npc.closed.length;
    check(
      (await walkRoute(k, [SHOP_CONTENT.spawn])) === 'arrived',
      `K did not reach the spawn (${describeOwn(k)})`,
    );
    const left = await waitFor(
      'K: npc_closed',
      TIMEOUTS.message,
      () => zone.npc.closed[closedBefore],
    );
    check(left.npcId === radim.id && left.reason === 'left', `K: ${JSON.stringify(left)}`);
    await refused(zone, 'no_session', () => zone.shopBuy(radim.id, club.id, 1, club.price));

    // 8. Again, and after a rejoin ----------------------------------------------------------------
    log('8. node again; leave and join: the pelts are still offered back');
    await talk(k, radim.id, 'again');
    check(zone.errors.length === 0, `K: error messages ${JSON.stringify(zone.errors)}`);
    await zone.leave();
    k = await join(baseUrl, 'K2', actor);
    ({ zone } = k);
    open.push(zone);
    await waitFor('K2 receives its inventory', TIMEOUTS.message, () => zone.inventory);
    checkMoney(zone, gold, 'the rejoin');
    const shop = await openShop(zone, await talk(k, radim.id, 'again'), radim.shop);
    check(
      shop.buyback.length === 1 && shop.buyback[0]?.entryId === peltEntry.entryId,
      `K2: buy-back ${JSON.stringify(shop.buyback)}, expected ${JSON.stringify(peltEntry)}`,
    );
    await trade(zone, 'shop_buyback', () => zone.shopBuyback(radim.id, peltEntry.entryId));
    gold -= peltEntry.price;
    checkMoney(zone, gold, 'taking the pelts back');
    check(quantityOf(bagOf(zone), pelt.id) === SHOP_LIMITS.pelts, 'K2: the pelts are not back');

    // 8b. Anything at once ----------------------------------------------------------------------------
    log('8b. things of four kinds in one sale, a part of a stack stays');
    for (const { id, have } of SHOP_CONTENT.bulk) {
      await gmOk(zone, { cmd: 'give', target, itemId: id, qty: have });
      await waitFor(`K2 has ${id}`, SHOP_LIMITS.trade, () =>
        quantityOf(bagOf(zone), id) >= have ? true : undefined,
      );
    }
    const inBag = (id: string) =>
      bagOf(zone).items.filter((item) => item.itemId === id && item.slot.startsWith('bag:'));
    const before = SHOP_CONTENT.bulk.map(({ id }) => quantityOf(bagOf(zone), id));
    const lines = SHOP_CONTENT.bulk.flatMap(({ id, sell, ...rest }) =>
      inBag(id)
        .slice(0, 'single' in rest ? sell : 1)
        .map(({ instanceId }) => ({ instanceId, qty: 'single' in rest ? 1 : sell })),
    );
    const bulk = SHOP_CONTENT.bulk.reduce((total, { sell, sells }) => total + sell * sells, 0);
    const sales = () => zone.inventoryDeltas.filter((delta) => delta.reason === 'shop_sell').length;
    const salesBefore = sales();
    const bulkLists = zone.npc.buybacks.length;
    await trade(zone, 'shop_sell', () => zone.shopSell(radim.id, lines, bulk));
    gold += bulk;
    checkMoney(zone, gold, `${lines.length} lines in one sale`);
    check(sales() === salesBefore + 1, `K2: ${sales() - salesBefore} deltas for one sale`);
    SHOP_CONTENT.bulk.forEach(({ id, sell }, index) => {
      const left = quantityOf(bagOf(zone), id);
      check(left === before[index]! - sell, `K2: ${left} × ${id} left of ${before[index]}`);
    });
    const kept = await waitFor(
      'K2: shop_buyback_list after the big sale',
      TIMEOUTS.message,
      () => zone.npc.buybacks[bulkLists],
    );
    check(
      kept.entries.length === SHOP_CONTENT.buybackSlots,
      `K2: ${kept.entries.length} buy-back entries, expected ${SHOP_CONTENT.buybackSlots}`,
    );
    const again = kept.entries[0]!;
    await trade(zone, 'shop_buyback', () => zone.shopBuyback(radim.id, again.entryId));
    gold -= again.price;
    checkMoney(zone, gold, 'taking one line of it back');

    // 8c. On the road ---------------------------------------------------------------------------------
    log('8c. Květa on the road: a loaf from the bags, a talk stops her, a second client hears it');
    const watcher = await join(
      baseUrl,
      'W',
      await prepareActor(http, { ...freshShopPlayer(), label: 'W' }, e2ePassword(), log),
    );
    open.push(watcher.zone);
    const onTheRoad = await runShopWalkers(k, watcher, log);
    gold -= onTheRoad;
    checkMoney(zone, gold, 'the loaf of Květa');
    check(zone.errors.length === 0, `K2: error messages ${JSON.stringify(zone.errors)}`);
    check(zone.inventoryGaps.length === 0, `K2: ${zone.inventoryGaps.join('; ')}`);
    await zone.leave();

    // 9. Ledger ------------------------------------------------------------------------------------
    log('9. inventory verify, ledger reasons with the NPC as the source');
    await inventoryCli(['verify', actor.character.name]);
    const ledger = tradeLedger(
      (await inventoryCli(['ledger', actor.character.name, '--limit', '100', '--json'])).stdout,
      [vesna.id, radim.id, WALKER_CONTENT.kveta.npcId],
    );
    const expected = {
      shop_buy: -(2 * draught.price + club.price + onTheRoad),
      shop_sell: sum + bulk,
      shop_buyback: -sum - again.price,
    };
    for (const [reason, money] of Object.entries(expected)) {
      check(
        ledger.money[reason] === money,
        `ledger ${reason}: ${ledger.money[reason]} gold, expected ${money}`,
      );
    }
    check(
      ledger.foreign.length === 0,
      `ledger rows without the NPC as the source: ${ledger.foreign.join(', ')}`,
    );
    log(`shop: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    await Promise.all(open.map((client) => client.leaveQuietly()));
    if (roleGranted && actor) {
      await runModerationCli(['role', actor.character.name, 'player', '--operator', 'e2e']).catch(
        (error: unknown) => log(`  cleanup: ${String(error)}`),
      );
    }
  }
}
