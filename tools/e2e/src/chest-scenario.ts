/**
 * M6.5 scenario `chest` (ADR 0083, docs/modules/chest.md) through the public entrypoint: two characters of ONE fresh verified
 * account in the world at once. A stays on level 1 and is GM for `/gm give`, B gets level 5 in the test database before it joins.
 *
 * 1. A clicks the chest (`npc_interact {open: 'chest'}`): walks there, `chest_open` without `npc_dialogue`, both empty.
 * 2. A puts a part of a stack into its own chest: `inventory_delta` before `chest_delta`; splits it there, sorts, sorts again
 *    (nothing to do → `chest_open`), takes a part back.
 * 3. A on level 1: things and money into the shared chest → `level_too_low`, money into the own one → `invalid`.
 * 4. B opens the chests by the row of the talk and puts hides and gold into the shared one; the open window of A sees it.
 * 5. A takes gold out on level 1; B sees it.
 * 6. Both take the same stack at once: it goes to one of them, the other gets a refusal and a fresh `chest_open`.
 * 7. A puts pelts away and leaves in the same moment; after the next join every piece is there exactly once.
 * 8. B has a chest of its own, still empty. `inventory verify` is clean, the ledger has the three reasons with the keeper as the
 *    source, and every transaction adds up to zero.
 *
 * Needs the mail sink, the moderation and the inventory CLI and the test database (`RONNAGE_E2E_DATABASE_URL`), see
 * tools/e2e/README.md. Never logs credentials.
 */
import {
  API_ROUTES,
  CreateCharacterResponseSchema,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type ChestKind,
  type ChestLine,
  type ChestRejectedMessage,
  type ChestSide,
  type InventoryItemView,
} from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { runModerationCli } from './chat-scenario';
import {
  applyChestDelta,
  CHEST_CONTENT,
  CHEST_LIMITS,
  chestLedger,
  freshChestPlayer,
  piecesOf,
} from './chest';
import { TIMEOUTS, e2ePassword } from './config';
import { gmOk, inventoryCli } from './events-scenario';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, prepareActor, type Actor, type Joined } from './m2';
import { describeOwn } from './m3';
import { talk } from './shop-scenario';
import { setCharacterLevel } from './test-db';
import type { ZoneClient } from './zone';

const { keeper, pelt, hide } = CHEST_CONTENT;

/** The bag alone; what is worn stays out of the sums. */
const bagOf = (zone: ZoneClient): InventoryItemView[] => {
  check(zone.inventory, `${zone.label}: no inventory yet`);
  return zone.inventory.items.filter(({ slot }) => slot.startsWith('bag:'));
};

/** One chest as this client knows it: the last `chest_open` and every change since. */
function chestOf(zone: ZoneClient, kind: ChestKind): ChestSide {
  const { opens, deltas } = zone.chest;
  const last = opens.at(-1);
  check(last, `${zone.label}: no chest_open yet`);
  let side = last[kind];
  for (const delta of deltas) {
    if (delta.chest !== kind || delta.revision <= side.revision) continue;
    const next = applyChestDelta(side, delta);
    check(
      typeof next !== 'string',
      `${zone.label} (${kind}): ${typeof next === 'string' ? next : ''}`,
    );
    side = next;
  }
  return side;
}

const stackIn = (
  zone: ZoneClient,
  items: InventoryItemView[],
  itemId: string,
): InventoryItemView => {
  const stack = items.find((item) => item.itemId === itemId);
  check(stack, `${zone.label}: no ${itemId} there`);
  return stack;
};
const line = ({ instanceId }: InventoryItemView, qty: number): ChestLine => ({ instanceId, qty });

/** A click on the chest: walks to the keeper, opens without a word. */
async function openStraight(joined: Joined): Promise<void> {
  const { zone } = joined;
  const [before, talks] = [zone.chest.opens.length, zone.npc.dialogues.length];
  zone.npcInteract(keeper.id, 'chest');
  const open = await waitFor(
    `${zone.label}: chest_open`,
    CHEST_LIMITS.walk,
    () => zone.chest.opens[before],
    () => describeOwn(joined),
  );
  check(open.npcId === keeper.id, `${zone.label}: chest_open of ${open.npcId}`);
  check(
    zone.npc.dialogues.length === talks,
    `${zone.label}: npc_dialogue after a click on a chest`,
  );
}

/** Sends a move (paced); its own `chest_delta` must come right behind the `inventory_delta`. */
async function move(zone: ZoneClient, send: () => void): Promise<void> {
  await sleep(CHEST_LIMITS.pace);
  const { deltas, refusals, log } = zone.chest;
  const [from, refusedFrom, logFrom] = [deltas.length, refusals.length, log.length];
  send();
  await waitFor(`${zone.label}: chest_delta`, CHEST_LIMITS.move, () => {
    const refused = refusals[refusedFrom];
    check(!refused, `${zone.label}: move refused: ${JSON.stringify(refused)}`);
    return deltas.slice(from).find(({ mine }) => mine);
  });
  const order = log.slice(logFrom);
  check(
    order.indexOf('inventory_delta') >= 0 &&
      order.indexOf('inventory_delta') < order.indexOf('chest_delta'),
    `${zone.label}: messages of a move in the order ${order.join(', ')}`,
  );
}

/** Sends a move (paced) that must be refused and change neither side. */
async function refused(
  zone: ZoneClient,
  reason: ChestRejectedMessage['reason'],
  send: () => void,
): Promise<ChestRejectedMessage> {
  await sleep(CHEST_LIMITS.pace);
  const { deltas, refusals } = zone.chest;
  const [from, before, revision] = [deltas.length, refusals.length, zone.inventory?.revision];
  send();
  const answer = await waitFor(
    `${zone.label}: chest_rejected ${reason}`,
    TIMEOUTS.message,
    () => refusals[before],
  );
  check(
    answer.reason === reason && deltas.length === from && zone.inventory?.revision === revision,
    `${zone.label}: ${JSON.stringify(answer)}, expected ${reason} and no change`,
  );
  return answer;
}

/** `other` sees the same content of the shared chest as `zone`. */
async function sameShared(zone: ZoneClient, other: ZoneClient, what: string): Promise<void> {
  const text = (of: ZoneClient): string => {
    const { revision, currency, items } = chestOf(of, 'shared');
    const things = items.map(({ slot, itemId, qty }) => `${slot} ${itemId} ${qty}`).sort();
    return `r${revision} ${currency} ${things.join(', ')}`;
  };
  await waitFor(
    `${other.label} sees ${what}`,
    TIMEOUTS.message,
    () => (text(other) === text(zone) ? true : undefined),
    () => `${text(other)} instead of ${text(zone)}`,
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runChest(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const open: ZoneClient[] = [];
  const started = Date.now();
  let actor: Actor | undefined;
  let roleGranted = false;
  const enter = async (label: string, who: Actor): Promise<Joined> => {
    const joined = await join(baseUrl, label, who);
    open.push(joined.zone);
    await waitFor(`${label}: inventory`, TIMEOUTS.message, () => joined.zone.inventory);
    return joined;
  };

  log(`chest: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const { player, secondName } = freshChestPlayer();
    actor = await prepareActor(http, player, e2ePassword(), log);
    const { character } = expectOk(
      await http.post(API_ROUTES.characters, {
        bearer: actor.session.accessToken,
        json: { name: secondName, classId: player.classId },
      }),
      201,
      CreateCharacterResponseSchema,
    );
    const second: Actor = { ...actor, character };
    await setCharacterLevel(character.id, CHEST_CONTENT.sharedPutLevel);
    await runModerationCli(['role', actor.character.name, 'gm', '--operator', 'e2e']);
    roleGranted = true;
    let a = await enter('A', actor);
    const give = async (zone: ZoneClient, target: string, itemId: string, qty: number) => {
      const before = zone.inventoryDeltas.length;
      await gmOk(zone, { cmd: 'give', target, itemId, qty });
      await waitFor(`${zone.label} has ${qty} ${itemId}`, CHEST_LIMITS.move, () =>
        zone.inventoryDeltas.slice(before).find(({ reason }) => reason === 'gm_grant'),
      );
    };
    await give(a.zone, actor.character.name, pelt, CHEST_LIMITS.pelts);

    // 1. Straight to the chest -----------------------------------------------------------------------------
    log('1. a click on the chest of Hedvika: path, chest_open without a dialogue, both empty');
    await openStraight(a);
    for (const kind of ['own', 'shared'] as const) {
      const { slots, items, currency } = chestOf(a.zone, kind);
      check(
        slots === CHEST_CONTENT.slots && items.length === 0 && currency === 0,
        `A: ${kind} chest ${JSON.stringify({ slots, items, currency })}`,
      );
    }

    // 2. The own chest --------------------------------------------------------------------------------------
    log('2. a part of a stack in, split, sort, sort again, a part back');
    let { zone } = a;
    await move(zone, () =>
      zone.chestTransfer('put', keeper.id, 'own', [line(stackIn(zone, bagOf(zone), pelt), 6)]),
    );
    await move(zone, () => zone.chestMove(keeper.id, 'own', 'chest:0', 'chest:7', 2));
    check(chestOf(zone, 'own').items.length === 2, 'A: the stack was not split');
    await sleep(1_100);
    await move(zone, () => zone.chestSort(keeper.id, 'own'));
    const [joinedStack, ...more] = chestOf(zone, 'own').items;
    check(
      joinedStack?.slot === 'chest:0' && joinedStack.qty === 6 && more.length === 0,
      `A: sorted ${JSON.stringify(chestOf(zone, 'own').items)}`,
    );
    await sleep(1_100);
    const opensBefore = zone.chest.opens.length;
    zone.chestSort(keeper.id, 'own');
    await waitFor(
      'A: chest_open after a sort with nothing to do',
      TIMEOUTS.message,
      () => zone.chest.opens[opensBefore],
    );
    await move(zone, () => zone.chestTransfer('take', keeper.id, 'own', [line(joinedStack, 1)]));
    check(
      piecesOf(bagOf(zone), pelt) === 5 && piecesOf(chestOf(zone, 'own').items, pelt) === 5,
      'A: the pelts are not 5 and 5',
    );

    // 3. Too low a level --------------------------------------------------------------------------------------
    log('3. level 1: nothing goes into the shared chest, no money into the own one');
    const tooLow = await refused(zone, 'level_too_low', () =>
      zone.chestTransfer('put', keeper.id, 'shared', [line(stackIn(zone, bagOf(zone), pelt), 1)]),
    );
    check(
      tooLow.params?.level === CHEST_CONTENT.sharedPutLevel,
      `A: ${JSON.stringify(tooLow)}, expected level ${CHEST_CONTENT.sharedPutLevel}`,
    );
    await refused(zone, 'invalid', () => zone.chestTransfer('put', keeper.id, 'own', [], 1));

    // 4. The second character -----------------------------------------------------------------------------------
    log('4. B of the same account, level 5, by the row of the talk: hides and gold in; A sees it');
    const b = await enter('B', second);
    await give(b.zone, second.character.name, hide, CHEST_LIMITS.hides);
    await give(b.zone, second.character.name, CHEST_CONTENT.currency, CHEST_LIMITS.gold);
    const greeting = await talk(b, keeper.id, 'first');
    const row = greeting.options.find(({ kind }) => kind === 'chest');
    check(row, `B: no row of the chests in ${JSON.stringify(greeting.options)}`);
    b.zone.npcChoose(keeper.id, greeting.node, row.id);
    await waitFor('B: chest_open', TIMEOUTS.message, () => b.zone.chest.opens[0]);
    check(chestOf(b.zone, 'own').items.length === 0, 'B sees the own chest of A');
    await move(b.zone, () =>
      b.zone.chestTransfer(
        'put',
        keeper.id,
        'shared',
        [line(stackIn(b.zone, bagOf(b.zone), hide), CHEST_LIMITS.hides)],
        CHEST_LIMITS.gold,
      ),
    );
    await sameShared(b.zone, zone, 'the hides and the gold of B');
    check(zone.chest.deltas.at(-1)?.mine === false, 'A: the change of B says `mine`');

    // 5. Taking is free -----------------------------------------------------------------------------------------
    log('5. A takes gold out on level 1; B sees it');
    const goldBefore = zone.inventory!.currency;
    await move(zone, () => zone.chestTransfer('take', keeper.id, 'shared', [], 40));
    check(zone.inventory!.currency === goldBefore + 40, `A: ${zone.inventory!.currency} gold`);
    await sameShared(zone, b.zone, 'the gold A took');

    // 6. Both at once ---------------------------------------------------------------------------------------------
    log(
      '6. both take the same stack at once: one has it, the other gets a refusal and the chests again',
    );
    await sleep(CHEST_LIMITS.pace);
    const prize = stackIn(zone, chestOf(zone, 'shared').items, hide);
    const racers = [zone, b.zone] as const;
    const marks = racers.map(({ chest }) => ({
      refusals: chest.refusals.length,
      opens: chest.opens.length,
      deltas: chest.deltas.length,
    }));
    for (const racer of racers) {
      racer.chestTransfer('take', keeper.id, 'shared', [line(prize, prize.qty)]);
    }
    const ends = await Promise.all(
      racers.map((racer, index) =>
        waitFor(`${racer.label}: the end of the race`, CHEST_LIMITS.move, () => {
          const { chest } = racer;
          const mark = marks[index]!;
          if (chest.deltas.slice(mark.deltas).some(({ mine }) => mine)) return 'won' as const;
          const why = chest.refusals[mark.refusals];
          if (!why) return undefined;
          // Somebody who heard of it in time finds nothing there any more; else the picture is read again.
          if (why.reason === 'not_found') return why.reason;
          return chest.opens[mark.opens] && why.reason;
        }),
      ),
    );
    check(
      ends.filter((end) => end === 'won').length === 1 &&
        ends.every((end) => ['won', 'changed', 'not_found'].includes(end)),
      `the race ended ${ends.join(' and ')}`,
    );
    const held = racers.map((racer) => piecesOf(bagOf(racer), hide));
    check(
      held[0]! + held[1]! === CHEST_LIMITS.hides,
      `hides in the bags: ${held.join(' and ')}, expected ${CHEST_LIMITS.hides} together`,
    );
    await sameShared(zone, b.zone, 'the empty shared chest');
    check(chestOf(zone, 'shared').items.length === 0, 'A: something is left in the shared chest');

    // 7. Away in the middle ------------------------------------------------------------------------------------------
    log('7. A puts pelts away and leaves at once; after the next join every piece is there once');
    await sleep(CHEST_LIMITS.pace);
    zone.chestTransfer('put', keeper.id, 'own', [line(stackIn(zone, bagOf(zone), pelt), 3)]);
    await zone.leave();
    a = await enter('A2', actor);
    zone = a.zone;
    await openStraight(a);
    const pelts = [piecesOf(bagOf(zone), pelt), piecesOf(chestOf(zone, 'own').items, pelt)];
    check(
      pelts[0]! + pelts[1]! === CHEST_LIMITS.pelts,
      `A2: ${pelts.join(' + ')} pelts, expected ${CHEST_LIMITS.pelts}`,
    );
    log(`  the move ${pelts[1] === 8 ? 'was still done' : 'was not done any more'}`);
    for (const client of [zone, b.zone]) {
      check(client.errors.length === 0, `${client.label}: errors ${JSON.stringify(client.errors)}`);
      check(
        client.inventoryGaps.length === 0,
        `${client.label}: ${client.inventoryGaps.join('; ')}`,
      );
      await client.leave();
    }

    // 8. The books -----------------------------------------------------------------------------------------------------
    log(
      '8. inventory verify; the ledger: three reasons, the keeper as the source, nothing made or lost',
    );
    for (const { character: who } of [actor, second]) await inventoryCli(['verify', who.name]);
    const ledger = chestLedger(
      (await inventoryCli(['ledger', actor.character.name, '--limit', '200', '--json'])).stdout,
      keeper.id,
    );
    check(
      ledger.reasons.join() === 'chest_move,chest_put,chest_take',
      `ledger: reasons ${ledger.reasons.join(', ')}`,
    );
    check(ledger.foreign === 0, `ledger: ${ledger.foreign} rows without the keeper as the source`);
    check(ledger.unbalanced.length === 0, `ledger: not zero: ${ledger.unbalanced.join('; ')}`);
    log(`chest: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    await Promise.all(open.map((client) => client.leaveQuietly()));
    if (roleGranted && actor) {
      await runModerationCli(['role', actor.character.name, 'player', '--operator', 'e2e']).catch(
        (error: unknown) => log(`  cleanup: ${String(error)}`),
      );
    }
  }
}
