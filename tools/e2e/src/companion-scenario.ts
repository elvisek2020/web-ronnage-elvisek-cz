/**
 * D2 scenario `companion` (docs/milestones/D2.md, ADR 0100): Toník, who goes with whoever is alone, through the public entrypoint. A plays alone, as a guest when the
 * server takes one (a guest may have him like everybody); B stands beside it and must hear nothing.
 *
 * 1. Before his quest nobody comes to a whistle (`unknown`). The quest: Toník, Hedvika, „Medová louka“, Toník; from its end on he sits at home as A's companion.
 * 2. The first whistle beside his bench: he gets up at once, stands beside A, follows onto the meadow, waits, comes, goes home.
 * 3. Whistled for from afar he takes `late_s`. The wolves beyond the ford beat A, who strikes back once: something to eat; then A only stands there: one pebble, nothing
 *    more to eat. After the revival he comes on foot.
 * 4. A leaves by the stone to Kotvín: he comes on foot.
 * 5. „Družina“: the yes of B sends him home and nobody can whistle; while B is out of the game A can, when B is back he goes again, and after the bond he can be called.
 * 6. The camp of the Popeláři: he stays out of it without a place, and is there once A comes out.
 *
 * Needs the mail sink, the test database (`RONNAGE_E2E_DATABASE_URL`: levels and places) and a server with `balance.companions.enabled`; without it the scenario says so
 * and ends. Never logs credentials.
 */
import {
  API_ROUTES,
  type CompanionOrder,
  type CompanionStateMessage,
  GuestResponseSchema,
  MetaResponseSchema,
  PROTOCOL_VERSION,
} from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { COMPANION_CONTENT, COMPANION_LIMITS, freshCompanionPlayers, hasHeard } from './companion';
import { e2ePassword, TIMEOUTS } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, requestMove, type Joined } from './m2';
import { describeOwn, M3_CONTENT, nearestAlive, ownDead, respawnInTown, walkRoute } from './m3';
import { distance, type Point } from './movement';
import { bondOf } from './party';
import { accept, calmDown, entryOf, handIn, talk } from './quest-scenario';
import { setCharacterPlace, teachWaystone } from './test-db';
import { joinOptions, joinZone, type ZoneClient } from './zone';

type Own = NonNullable<CompanionStateMessage['own']>;
const { camp, farM, hedvika, lateS, meadow, stone, tonik, wolves } = COMPANION_CONTENT;
const { pace } = COMPANION_LIMITS;

const describe =
  ({ companion }: ZoneClient) =>
  () =>
    `state ${JSON.stringify(companion.states.at(-1))}, body ${JSON.stringify(companion.bodies.at(-1))}, refusals ${JSON.stringify(companion.refusals)}`;
const bodyOf = ({ companion }: ZoneClient): Point | null => companion.bodies.at(-1)?.body ?? null;

const untilState = (zone: ZoneClient, what: string, fits: (own: Own) => boolean, ms?: number) =>
  waitFor(
    `${zone.label}: ${what}`,
    ms ?? TIMEOUTS.message,
    () => {
      const own = zone.companion.states.at(-1)?.own;
      return own && fits(own) ? own : undefined;
    },
    describe(zone),
  );
/** One order, paced. */
async function order(zone: ZoneClient, what: CompanionOrder): Promise<void> {
  await sleep(pace);
  zone.companionOrder(what);
}
async function refused(zone: ZoneClient, what: CompanionOrder, reason: string): Promise<void> {
  const before = zone.companion.refusals.length;
  await order(zone, what);
  const answer = await waitFor(
    `${zone.label}: companion_rejected`,
    TIMEOUTS.message,
    () => zone.companion.refusals[before],
    describe(zone),
  );
  check(answer.do === what && answer.reason === reason, `${zone.label}: ${JSON.stringify(answer)}`);
}
const besideA = (a: Joined, what: string, ms: number = COMPANION_LIMITS.comes) =>
  waitFor(
    `A: he ${what}`,
    ms,
    () => {
      const [own, his] = [ownPosition(a), bodyOf(a.zone)];
      return own && his && distance(own, his) <= farM + 0.5 ? his : undefined;
    },
    () => `${describeOwn(a)}, ${describe(a.zone)()}`,
  );
/** A wolf notices somebody five metres away: whoever only stands on the meadow may wait for a stroll of one for long. */
async function meetWolf(a: Joined): Promise<void> {
  const until = Date.now() + COMPANION_LIMITS.beaten;
  while (Date.now() < until && !a.zone.mobs().some(({ targetId }) => targetId === a.self)) {
    const wolf = nearestAlive(a, M3_CONTENT.wolf);
    if (wolf) await requestMove(a, { x: wolf.x, z: wolf.z });
    await sleep(1_000);
  }
}
/** K1: he gives something to eat only to whoever does something himself: A strikes one wolf after the other. */
async function strikeUntilFed(a: Joined): Promise<void> {
  const until = Date.now() + COMPANION_LIMITS.beaten;
  let struck = 0;
  while (Date.now() < until && a.zone.companion.foods.length === 0 && !ownDead(a)) {
    const wolf = a.zone.mobs().find(({ dead, targetId }) => !dead && targetId === a.self);
    if (!wolf) await meetWolf(a);
    else if (wolf.id !== struck) a.zone.attack((struck = wolf.id));
    await sleep(500);
  }
  const [food] = a.zone.companion.foods;
  check(food && food.amount > 0, `A got nothing to eat: ${describeOwn(a)}, ${describe(a.zone)()}`);
}
/** Whistles and waits until he goes along and stands there. */
async function whistleFromAfar(a: Joined): Promise<void> {
  await order(a.zone, 'whistle');
  const { leftMs } = await untilState(a.zone, 'he comes', ({ mood }) => mood === 'comes');
  check(leftMs && leftMs <= lateS * 1000 && leftMs > 0, `A: ${describe(a.zone)()}`);
  await untilState(a.zone, 'goes along', ({ mood }) => mood === 'with', COMPANION_LIMITS.comes);
  await besideA(a, 'is there');
}
const noBody = (zone: ZoneClient) =>
  waitFor(
    `${zone.label}: he is not to be seen`,
    TIMEOUTS.message,
    () => bodyOf(zone) === null,
    describe(zone),
  );

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runCompanion(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const open: ZoneClient[] = [];
  const started = Date.now();

  log(`companion: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    const players = freshCompanionPlayers();
    const isGuest = meta.guests?.open === true;
    /** What it takes to join as A. */
    const alone = await (async () => {
      if (!isGuest) {
        const { character, session } = await prepareActor(http, players.alone, e2ePassword(), log);
        return { token: session.accessToken, id: character.id, name: character.name };
      }
      const wanted = { json: { classId: players.alone.classId }, csrf: true };
      const guest = expectOk(await http.post(API_ROUTES.guest, wanted), 201, GuestResponseSchema);
      return { token: guest.accessToken, id: guest.character.id, name: guest.character.name };
    })();
    const enterA = async (place: Point & { level: number }): Promise<Joined> => {
      await setCharacterPlace(alone.id, place);
      const zone = await joinZone(baseUrl, 'A', joinOptions(alone.token, alone.id));
      open.push(zone);
      const { self } = await zone.ready();
      await waitFor('A: companion_state', TIMEOUTS.message, () => zone.companion.states[0]);
      await waitFor('A sees itself', TIMEOUTS.visibility, () => zone.player(self));
      return { zone, self };
    };
    // He has been to Kotvín before.
    await teachWaystone(alone.id, stone.id);
    const friend = await prepareActor(http, players.friend, e2ePassword(), log);
    await setCharacterPlace(friend.character.id, { level: 5, x: tonik.x + 3, z: tonik.z + 5 });
    const enterB = async (): Promise<Joined> => {
      const joined = await join(baseUrl, 'B', friend);
      open.push(joined.zone);
      return joined;
    };
    const { level } = COMPANION_CONTENT;
    let a = await enterA({ level, x: tonik.x + 1, z: tonik.z + 5 });
    let b = await enterB();

    // 1. ---------------------------------------------------------------------------------------------------
    log(`1. ${isGuest ? 'a guest' : 'a player'} has nobody yet: the quest`);
    check(a.zone.companion.states[0]?.own === null, `A: ${describe(a.zone)()}`);
    a.zone.companionOrder('whistle');
    const { reason } = await waitFor(
      'A: companion_rejected',
      TIMEOUTS.message,
      () => a.zone.companion.refusals[0],
    );
    if (reason === 'unavailable') {
      log('  skipped: companions sleep on this server (balance.companions.enabled)');
      return;
    }
    check(reason === 'unknown', `A: refused ${reason}, expected unknown`);
    const { quest } = COMPANION_CONTENT;
    await waitFor('A: open quest_log', TIMEOUTS.message * 2, () => a.zone.quest.view?.available);
    await talk(a, tonik);
    await accept(a.zone, tonik, quest);
    await talk(a, hedvika);
    check((await walkRoute(a, [meadow])) === 'arrived', 'A did not arrive on the meadow');
    await waitFor(
      'A: both things are done',
      TIMEOUTS.message,
      () => Object.keys(entryOf(a.zone, quest)?.counts ?? {}).length === 2,
      () => JSON.stringify(entryOf(a.zone, quest)),
    );
    await talk(a, tonik);
    await handIn(a.zone, tonik, quest);
    await untilState(a.zone, 'he sits at home', ({ mood }) => mood === 'home');

    // 2. ---------------------------------------------------------------------------------------------------
    log('2. the first whistle: he gets up, follows, waits, comes, goes home');
    await order(a.zone, 'whistle');
    await untilState(a.zone, 'gets up', (own) => own.mood === 'with' && own.reason === 'order');
    await besideA(a, 'comes from his bench', 6_000);
    check((await walkRoute(a, [meadow])) === 'arrived', 'A did not arrive on the meadow');
    await besideA(a, 'follows', 6_000);
    await order(a.zone, 'wait');
    await untilState(a.zone, 'waits', ({ mood }) => mood === 'waits');
    const waitsAt = bodyOf(a.zone)!;
    check(
      (await walkRoute(a, [{ x: meadow.x - 14, z: meadow.z }])) === 'arrived',
      'A did not walk on',
    );
    check(distance(bodyOf(a.zone)!, waitsAt) < 0.1, `he does not wait: ${describe(a.zone)()}`);
    await order(a.zone, 'come');
    await besideA(a, 'comes', 8_000);
    await order(a.zone, 'home');
    await untilState(a.zone, 'goes home', ({ mood }) => mood === 'home');
    await noBody(a.zone);

    // 3. ---------------------------------------------------------------------------------------------------
    log('3. whistled for from afar; the wolves: a bun, a pebble, a revival');
    await calmDown(a);
    await whistleFromAfar(a);
    check(!hasHeard(b.zone.companion), `B, who stood there, heard of him: ${describe(b.zone)()}`);
    await walkRoute(a, wolves);
    await meetWolf(a);
    await strikeUntilFed(a);
    a.zone.stop();
    const { target } = await waitFor(
      'A: a pebble',
      COMPANION_LIMITS.beaten,
      () => a.zone.companion.pebbles[0],
      () => `${describeOwn(a)}, ${describe(a.zone)()}`,
    );
    check(a.zone.mob(target), `A: the pebble flies at #${target}, which nobody sees`);
    await untilState(a.zone, 'looks for another', ({ pebbleMs }) => (pebbleMs ?? 0) > 50_000);
    await waitFor(
      'A falls',
      COMPANION_LIMITS.beaten,
      () => ownDead(a),
      () => describeOwn(a),
    );
    await respawnInTown(a, 'A');
    await untilState(a.zone, 'on foot', (own) => own.mood === 'comes' && own.reason === 'on_foot');
    await besideA(a, 'has come after the revival');
    const eaten = a.zone.companion.foods.length;
    check(eaten <= 2, `A did nothing and got ${eaten} times something to eat`);
    check(a.zone.companion.pebbles.length === 1, 'more than one pebble in a minute');

    // 4. ---------------------------------------------------------------------------------------------------
    log('4. left behind by a stone');
    check((await walkRoute(a, [{ x: 70, z: 131 }])) === 'arrived', 'A did not arrive at the stone');
    await calmDown(a);
    a.zone.waystoneTravel(stone.id);
    await waitFor(
      'A lands in Kotvín',
      15_000,
      () => {
        const own = ownPosition(a);
        return own && distance(own, stone) < 8;
      },
      () => `${describeOwn(a)}, ${JSON.stringify(a.zone.travelStates.at(-1))}`,
    );
    await untilState(a.zone, 'on foot', (own) => own.mood === 'comes' && own.reason === 'on_foot');
    await noBody(a.zone);
    await besideA(a, 'has come after A');

    // 5. ---------------------------------------------------------------------------------------------------
    log('5. „Družina“: two get along without him');
    a.zone.partyInvite(friend.character.name);
    const card = await waitFor(
      'B: a card',
      TIMEOUTS.message,
      () => b.zone.party.cards.at(-1)?.invite ?? undefined,
      () => JSON.stringify([a.zone.party.refusals, a.zone.systemMessages.at(-1)]),
    );
    b.zone.partyAnswer(card.id, true);
    const isAway = ({ mood, reason: why }: Own) => mood === 'home' && why === 'company';
    await untilState(a.zone, 'he goes home, there is company', isAway);
    await noBody(a.zone);
    await refused(a.zone, 'whistle', 'company');
    await b.zone.leave();
    await waitFor(
      'A: B is away',
      10_000,
      () => bondOf(a.zone.party)?.members[0]?.sign === 'away',
      () => JSON.stringify(a.zone.party.states.at(-1)),
    );
    await whistleFromAfar(a);
    b = await enterB();
    await untilState(a.zone, 'he goes home, B is back', isAway);
    await sleep(pace);
    a.zone.partyLeave();
    await waitFor('A: alone', TIMEOUTS.message, () => a.zone.party.states.at(-1)?.own === null);
    await whistleFromAfar(a);
    check(!hasHeard(b.zone.companion), `B, in the bond, heard of him: ${describe(b.zone)()}`);
    await a.zone.leave();

    // 6. ---------------------------------------------------------------------------------------------------
    log('6. a camp he does not enter');
    await sleep(COMPANION_LIMITS.forgotten);
    a = await enterA(camp);
    // Nothing of a walk is kept over a leave; the log of the quests is read a step after `self`.
    await untilState(a.zone, 'he sits at home', ({ mood }) => mood === 'home');
    await order(a.zone, 'whistle');
    await untilState(
      a.zone,
      'he stays out',
      ({ mood, refusal }) => mood === 'stays_out' && refusal === camp.refusal,
      COMPANION_LIMITS.comes,
    );
    check(bodyOf(a.zone) === null, `he stands somewhere: ${describe(a.zone)()}`);
    check((await walkRoute(a, [camp.outside])) === 'arrived', 'A did not come out of the camp');
    await untilState(a.zone, 'is back', (own) => own.mood === 'with' && own.reason === 'back');
    await besideA(a, 'is beside A again');

    log(`companion: ${((Date.now() - started) / 1000).toFixed(0)} s`);
    check(Date.now() - started < COMPANION_LIMITS.budget, 'the scenario took too long');
  } finally {
    await Promise.all(open.map((zone) => zone.leaveQuietly()));
  }
}
