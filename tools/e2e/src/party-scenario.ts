/**
 * D1 scenario `party` (docs/milestones/D1.md, ADR 0099): „Družina“ through the public entrypoint. A (level 6) and B (level 2) are friends on the beginner meadow, C stands
 * beside them and must hear nothing of it.
 *
 * 1. A asks who is in the game: names, classes, levels, no place. An invitation, „Teď ne“, a second one, yes; both see each other with their places.
 * 2. Both strike one creature: one kill, experience for both; a thing that falls belongs to one, the other reads who has it.
 * 3. „Srovnat krok“: the body of A has level 2 and less health, then its own strength again.
 * 4. B walks to the square: A sees the place move, B calls „Sem!“, A meets B by the stone without a cooldown of stones.
 * 5. The connection: a second page of B goes on with the bond, B leaves the game and comes back to his place.
 * 6. With RONNAGE_E2E_RESTART_CMD the server starts again: both name each other (`party_again`) and are together without a card. Without it A leaves on purpose, and then only
 *    a card brings them together again.
 * 7. B blocks A: the bond is over at once, and the next invitation of A looks as always while B hears nothing.
 *
 * Needs the mail sink, the test database (`RONNAGE_E2E_DATABASE_URL`: levels and places) and a server with `balance.party.enabled`; without it the scenario says so and
 * ends. Never logs credentials.
 */
import {
  API_ROUTES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type PartyMember,
  type PartyStateMessage,
} from '@ronnage/protocol';
import { check, fail, sleep, waitFor } from './assert';
import { e2ePassword, TIMEOUTS } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, type Actor, type Joined } from './m2';
import { describeOwn, startAttack, walkRoute } from './m3';
import { E2E_RESTART_CMD_ENV, restartCommand } from './maintenance';
import { spawnCommand, waitForHealth } from './maintenance-scenario';
import { distance } from './movement';
import {
  bondOf,
  freshPartyPlayers,
  heardOf,
  memberNamed,
  PARTY_CONTENT,
  PARTY_LIMITS,
} from './party';
import { pickBeginnerMob, PLAY_ROUTES } from './play';
import { setCharacterPlace } from './test-db';
import type { ZoneClient } from './zone';

const { pace, silence } = PARTY_LIMITS;

const describeBond =
  ({ party }: ZoneClient) =>
  () =>
    `state ${JSON.stringify(party.states.at(-1))}, refusals ${JSON.stringify(party.refusals)}`;

/** Waits until the last word about the bond fits. */
const untilBond = (zone: ZoneClient, what: string, fits: (bond: PartyStateMessage) => boolean) =>
  waitFor(
    `${zone.label}: ${what}`,
    TIMEOUTS.message,
    () => {
      const bond = bondOf(zone.party);
      return bond && fits(bond) ? bond : undefined;
    },
    describeBond(zone),
  );
const untilMember = (
  zone: ZoneClient,
  name: string,
  what: string,
  fits: (member: PartyMember) => boolean,
  timeout: number = TIMEOUTS.message,
) =>
  waitFor(
    `${zone.label}: ${name} ${what}`,
    timeout,
    () => {
      const member = memberNamed(zone.party, name);
      return member && fits(member) ? member : undefined;
    },
    describeBond(zone),
  );
const untilOver = (zone: ZoneClient) =>
  waitFor(
    `${zone.label}: the bond is over`,
    TIMEOUTS.message,
    () => zone.party.states.at(-1)?.own === null,
    describeBond(zone),
  );
/** `notice.party.<key>` since `from`, by the name in it. */
const untilNotice = (zone: ZoneClient, from: number, key: string, name: string) =>
  waitFor(
    `${zone.label}: notice.party.${key} of ${name}`,
    TIMEOUTS.message,
    () =>
      zone.systemMessages
        .slice(from)
        .some((line) => line.i18nKey === `notice.party.${key}` && line.params?.name === name),
    () => `${JSON.stringify(zone.systemMessages.slice(from))}, ${describeBond(zone)()}`,
  );

/** A asks, B answers. */
async function ask(a: ZoneClient, b: ZoneClient, names: Names, yes: boolean): Promise<void> {
  const [cards, lines] = [b.party.cards.length, a.systemMessages.length];
  a.partyInvite(names.b);
  const card = await waitFor(
    'B: a card',
    TIMEOUTS.message,
    () => b.party.cards.slice(cards).find(({ invite }) => invite)?.invite ?? undefined,
    () => `refusals of A ${JSON.stringify(a.party.refusals)}`,
  );
  check(card.name === names.a, `B: the card is from ${card.name}`);
  await untilNotice(a, lines, 'invited', names.b);
  b.partyAnswer(card.id, yes);
  await untilNotice(a, lines, yes ? 'joined' : 'declined', names.b);
  await waitFor(
    'B: the card is gone',
    TIMEOUTS.message,
    () => b.party.cards.at(-1)?.invite === null,
  );
}
interface Names {
  readonly a: string;
  readonly b: string;
}

/** Both strike one creature after another until both had a hand in one; what each got for it. */
async function huntTogether(a: Joined, b: Joined): Promise<{ a: number; b: number }> {
  const killed = new Set<number>();
  for (let n = 0; n < PARTY_LIMITS.maxKills; n++) {
    const at = ownPosition(b);
    check(at, 'B does not stand anywhere');
    const mob = await waitFor('B sees a creature', PARTY_LIMITS.fight, () =>
      pickBeginnerMob(b.zone.mobs(), at, killed),
    );
    const { id } = mob;
    const struck = () =>
      b.zone.combatEvents.some((event) => event.src === b.self && event.dst === id && !event.miss);
    const over = () => b.zone.combatEvents.some((event) => event.dst === id && event.killed);
    // The weaker one first: a strong blow might end it at once.
    await startAttack(b, id);
    await waitFor(
      'B strikes it',
      PARTY_LIMITS.fight,
      () => struck() || over(),
      () => describeOwn(b),
    );
    if (!over()) await startAttack(a, id);
    await waitFor('the creature falls', PARTY_LIMITS.fight, over, () => describeOwn(a));
    killed.add(id);
    await sleep(500);
    const gainOf = ({ zone }: Joined) => zone.xpGains.find(({ source }) => source === id)?.xp ?? 0;
    const got = { a: gainOf(a), b: gainOf(b) };
    if (got.a > 0 && got.b > 0) return got;
  }
  return fail(`none of ${PARTY_LIMITS.maxKills} kills paid both`);
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runParty(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const open: ZoneClient[] = [];
  const started = Date.now();
  const enter = async (label: string, who: Actor): Promise<Joined> => {
    const joined = await join(baseUrl, label, who);
    open.push(joined.zone);
    return joined;
  };

  log(`party: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const players = freshPartyPlayers();
    const actors = {
      a: await prepareActor(http, players.strong, e2ePassword(), log),
      b: await prepareActor(http, players.weak, e2ePassword(), log),
      c: await prepareActor(http, players.stranger, e2ePassword(), log),
    };
    const names: Names = { a: actors.a.character.name, b: actors.b.character.name };
    const { levels, places, stone } = PARTY_CONTENT;
    await setCharacterPlace(actors.a.character.id, { level: levels.strong, ...places.strong });
    await setCharacterPlace(actors.b.character.id, { level: levels.weak, ...places.weak });
    await setCharacterPlace(actors.c.character.id, { level: 1, ...places.stranger });
    let a = await enter('A', actors.a);
    let b = await enter('B', actors.b);
    const c = await enter('C', actors.c);

    // 1. ---------------------------------------------------------------------------------------------------
    log('1. the list, „Teď ne“, a second card, yes');
    a.zone.partyPeople();
    const answer = await waitFor(
      'A: party_list or a refusal',
      TIMEOUTS.message,
      () => a.zone.party.lists[0] ?? a.zone.party.refusals[0],
    );
    if ('reason' in answer) {
      check(answer.reason === 'unavailable', `A: ${JSON.stringify(answer)}`);
      log('  skipped: „Družina“ sleeps on this server (balance.party.enabled)');
      return;
    }
    const listed = answer.people.find(({ name }) => name === names.b);
    check(
      listed?.level === levels.weak && !listed.taken && Object.keys(listed).length === 3,
      `A: B stands in the list as ${JSON.stringify(listed)}`,
    );
    check(!answer.people.some(({ name }) => name === names.a), 'A stands in its own list');
    await ask(a.zone, b.zone, names, false);
    await sleep(pace);
    await ask(a.zone, b.zone, names, true);
    for (const [me, other] of [
      [a, b],
      [b, a],
    ] as const) {
      const name = me === a ? names.b : names.a;
      const seen = await untilMember(
        me.zone,
        name,
        'stands somewhere',
        ({ at }) => at !== undefined,
      );
      const at = ownPosition(other);
      check(at && distance(seen.at!, at) < 2, `${me.zone.label}: ${JSON.stringify(seen)}`);
    }

    // 2. ---------------------------------------------------------------------------------------------------
    log('2. one creature, two hands: experience for both');
    const got = await huntTogether(a, b);
    log(`  A ${got.a}, B ${got.b} XP`);
    a.zone.stop();
    b.zone.stop();

    // 3. ---------------------------------------------------------------------------------------------------
    log('3. „Srovnat krok“ and back');
    const friend = memberNamed(a.zone.party, names.b)!.member;
    const fullHp = a.zone.vitals?.maxHp ?? 0;
    // The fight of a moment ago has to be over first.
    let askedAt = 0;
    await waitFor('A: in step', 15_000, () => {
      if (bondOf(a.zone.party)?.own?.step?.member === friend) return true;
      const last = a.zone.party.refusals.at(-1);
      check(!last || last.reason === 'in_combat', `A: ${JSON.stringify(last)}`);
      if (Date.now() - askedAt > pace) {
        askedAt = Date.now();
        a.zone.partyStep(friend);
      }
      return undefined;
    });
    const step = bondOf(a.zone.party)!.own!.step!;
    // B may have risen by the kill.
    check(step.body < levels.strong, `A: the body is ${step.body}`);
    await waitFor('A: less health', TIMEOUTS.message, () => (a.zone.vitals?.maxHp ?? 0) < fullHp);
    await untilMember(b.zone, names.a, 'is in step', ({ body }) => body === step.body);
    await sleep(pace);
    a.zone.partyStep(null);
    await untilBond(a.zone, 'the own strength', ({ own }) => own?.step === undefined);
    await waitFor('A: its health', TIMEOUTS.message, () => a.zone.vitals?.maxHp === fullHp);

    // 4. ---------------------------------------------------------------------------------------------------
    log('4. B walks to the square and calls, A meets B');
    check(
      (await walkRoute(b, [...PLAY_ROUTES.spawnToMeadow].reverse().slice(1))) === 'arrived' &&
        (await walkRoute(b, [{ x: 60, z: 140 }])) === 'arrived',
      'B did not arrive at the square',
    );
    const square = ownPosition(b)!;
    await untilMember(a.zone, names.b, 'stands on the square', ({ at }) => {
      return at !== undefined && distance(at, square) < 2;
    });
    b.zone.partyCall('here');
    const called = await waitFor('A: „Sem!“', TIMEOUTS.message, () => a.zone.party.calls.at(-1));
    check(called.at && distance(called.at, square) < 2, `A: ${JSON.stringify(called)}`);
    a.zone.partyMeet(friend);
    await waitFor(
      'A lands beside the stone',
      PARTY_CONTENT.channelS * 1000 + TIMEOUTS.message,
      () => {
        const at = ownPosition(a);
        return at && distance(at, stone) < 6;
      },
      () => `${describeOwn(a)}, ${describeBond(a.zone)()}`,
    );
    const ended = a.zone.travelStates.at(-1)?.message;
    check(
      ended?.meet === true && ended.reason === 'arrived' && ended.cooldownMs === 0,
      `A: travel_state ${JSON.stringify(ended)}`,
    );
    await untilBond(a.zone, '„Sejít se“ rests', ({ own }) => (own?.meetMs ?? 0) > 60_000);

    // 5. ---------------------------------------------------------------------------------------------------
    log('5. another page of B, B leaves the game and comes back');
    b = await enter('B (second page)', actors.b);
    await untilMember(b.zone, names.a, 'is still there', ({ entity }) => entity === a.self);
    await b.zone.leave();
    await untilMember(a.zone, names.b, 'is away', ({ sign }) => sign === 'away', 10_000);
    b = await enter('B (back)', actors.b);
    await untilMember(b.zone, names.a, 'is there', ({ entity }) => entity === a.self);
    await untilMember(a.zone, names.b, 'is back', ({ entity }) => entity === b.self);

    // 6. ---------------------------------------------------------------------------------------------------
    const restart = restartCommand();
    if (restart) {
      log('6. the server starts again; both name each other');
      const { code } = await spawnCommand(restart, 'restart', E2E_RESTART_CMD_ENV);
      check(code === 0, `the restart ended with ${String(code)}`);
      await waitForHealth(http, 60_000);
      a = await enter('A (after the restart)', actors.a);
      b = await enter('B (after the restart)', actors.b);
      check(!bondOf(a.zone.party), 'A still has a bond after a restart');
      const lines = a.zone.systemMessages.length;
      a.zone.partyAgain([names.b]);
      await sleep(500);
      check(!bondOf(a.zone.party), 'A is together with somebody who has not asked');
      b.zone.partyAgain([names.a]);
      await untilNotice(a.zone, lines, 'again', names.b);
      await untilBond(b.zone, 'together again', ({ members }) => members.length === 1);
    } else {
      log(
        `6. A leaves on purpose: no memory brings them together, a card does (${E2E_RESTART_CMD_ENV} is not set: without a restart)`,
      );
      a.zone.partyLeave();
      await untilOver(a.zone);
      await untilOver(b.zone);
      for (const [zone, name] of [
        [a.zone, names.b],
        [b.zone, names.a],
      ] as const) {
        zone.partyAgain([name]);
        await waitFor(`${zone.label}: refused`, TIMEOUTS.message, () => {
          const last = zone.party.refusals.at(-1);
          return last?.request === 'again' && last.reason === 'expired';
        });
      }
      check(!bondOf(a.zone.party), 'they are together again without a card');
      await sleep(pace);
      await ask(a.zone, b.zone, names, true);
    }

    // 7. ---------------------------------------------------------------------------------------------------
    log('7. B blocks A: over at once, and nobody tells A why');
    b.zone.block(names.a);
    await untilOver(b.zone);
    await untilOver(a.zone);
    await sleep(pace);
    const [heardBefore, from] = [heardOf(b.zone.party), a.zone.systemMessages.length];
    a.zone.partyInvite(names.b);
    await untilNotice(a.zone, from, 'invited', names.b);
    await sleep(silence);
    check(
      heardOf(b.zone.party) === heardBefore,
      'B hears of an invitation from somebody it blocked',
    );

    if (!restart) check(heardOf(c.zone.party) === 0, 'C, who stood beside them, heard of the bond');
    log(`party: ${((Date.now() - started) / 1000).toFixed(0)} s`);
    check(Date.now() - started < PARTY_LIMITS.budget, 'the scenario took too long');
  } finally {
    await Promise.all(open.map((zone) => zone.leaveQuietly()));
  }
}
