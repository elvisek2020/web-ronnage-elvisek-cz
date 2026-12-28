/**
 * R3 scenario `answers` (docs/milestones/R3.md §7.2) through the public entrypoint: „Až se setmí, co uděláš?“ Fresh verified wardens get their
 * level, their past and their skill points written into the test database.
 *
 * Part one, also while the trial sleeps (R3.1): S (staff, level 14, like the warden of the owner) and P (a player who never answers).
 * 1. P may neither answer nor lend itself anything, and hears nothing about answers.
 * 2. S lends itself „Vyjdu do tmy.“ with all buttons: `branch_state` before `gm_result`, P sees the answer; bar and `known` stay the same.
 * 3. The place of Podseknutí is Naplno now: pressed without an enemy it lands on S, its cooldown runs under the id of the place.
 *    Rank 6 can be lent, too (P6), open or not.
 * 4. Given back, the old button has the rest of that cooldown. Lent again and gone: whoever comes back has no answer.
 * Part two, when content/branches.yaml has a `question` (R3.2): V, level 20, everything of chapter 7 behind it.
 * 5. Alžběta asks, Libuše and Ignác tell, up through the arch.
 * 6. The lamp wants nothing from P. V may not answer before both fights; each of them lends its answer, and nobody else is told so.
 * 7. The first answer is free. The same one again, another one without a candle and a button at the lamp are refused; Alžběta teaches the second button for
 *    its points, neither the third nor the fourth rank before it.
 * 8. A candle from Oldřich, another answer: one candle less, the buttons learned stay.
 * 9. All of it is still there after a new join. Alžběta pays gold and a candle, no XP; Hynek has heard of it. P never did.
 *
 * Needs what `summit` needs (mail sink, moderation and events CLIs, test database), see tools/e2e/README.md. Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  API_ROUTES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type Answer,
  type BranchRejectReason,
  type BranchStateMessage,
} from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { restForeignFire } from './chain-scenario';
import { runModerationCli } from './chat-scenario';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { gm, gmOk } from './events-scenario';
import { E2eHttp, expectOk } from './http';
import { quantityOf } from './inventory';
import type { E2eOptions } from './m1';
import { join, prepareActor, type Joined } from './m2';
import { accept, bagOf, calmDown, enter, entryOf, handIn, talk } from './quest-scenario';
import { offerPrice } from './shop';
import { openShop, trade } from './shop-scenario';
import { effectOf, hasCooldown } from './skills';
import {
  beat,
  call,
  FOOT_OF_ARCH,
  go,
  noFight,
  pass,
  SUMMIT_CONTENT,
  type PrivateFight,
} from './summit-scenario';
import { setCharacterPlace, setQuestsDone, setSkillPoints } from './test-db';
import type { ZoneClient } from './zone';

const BRANCHES_FILE = fileURLToPath(new URL('../../../content/branches.yaml', import.meta.url));
/** Whether the content of this tree asks anybody: the server under test is built from the same commit. */
export const isAsked = (): boolean => /^question:/m.test(readFileSync(BRANCHES_FILE, 'utf8'));

/** Beside the old lamp: it is closed itself. */
const LAMP_STAND = { x: 734.75, z: 600.75 };
const { ignac, past, start, quest: lastEmber, up } = SUMMIT_CONTENT;

/** Content the scenario relies on (answers.test.ts compares it with the YAML). */
export const ANSWERS_CONTENT = {
  /** The warden of the owner: too young for the trial, old enough for every button that changes. */
  staffLevel: 14,
  level: 20,
  /** The third button of „Vyjdu do tmy.“: an attack becomes something for oneself. */
  third: { place: 'skill.hamstring', form: 'skill.all_in', rank: 3 },
  /** Prices of the second and the third button. */
  prices: [25_000, 50_000],
  quest: { id: 'quest.two_shadows', gold: 600 },
  candle: { id: 'item.candle_of_second_thoughts', price: 1_500 },
  lamp: { x: 733.5, z: 600.5 },
  fights: {
    stay: { id: 'encounter.shadow_goes', mob: 'mob.shadow_goes', phases: 1, stand: LAMP_STAND },
    go: { id: 'encounter.shadow_stays', mob: 'mob.shadow_stays', phases: 1, stand: LAMP_STAND },
  } satisfies Record<Answer, PrivateFight>,
  zone: 'zone.greenhollow',
  alzbeta: { id: 'npc.keeper_alzbeta', x: 75, z: 125.5, stone: 'lipovec' },
  hynek: { id: 'npc.guard_hynek', x: 86, z: 137 },
  libuse: { id: 'npc.trader_libuse', x: 905, z: 1246, stone: 'utesy' },
  oldrich: {
    id: 'npc.alchemist_oldrich',
    x: 823.8,
    z: 751,
    stone: 'hlaska',
    shop: 'shop.beacon_potions',
  },
} as const;

const { staffLevel, level, third, prices, quest, candle, fights } = ANSWERS_CONTENT;
const { alzbeta, hynek, libuse, oldrich } = ANSWERS_CONTENT;
/** Enough for the second button, not for the third. */
const POINTS = prices[0] + 5_000;
const GIFT = 900;
/** `branch_choose` and `branch_learn` are 1/s each and share the budget of the bag. */
const PACE_MS = 1_100;

function freshAnswerer(label: string): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += String.fromCharCode(97 + randomInt(26));
  return {
    label,
    email: `e2e-answers-${label.toLowerCase()}-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Stin${suffix}`,
    classId: 'class.warden',
  };
}

/** The next `branch_state` after `before` ones; it must say exactly `expected`. */
async function told(
  zone: ZoneClient,
  before: number,
  expected: BranchStateMessage,
): Promise<BranchStateMessage> {
  const state = await waitFor(
    `${zone.label}: branch_state ${JSON.stringify(expected)}`,
    TIMEOUTS.message,
    () => zone.branch.states[before],
    () => JSON.stringify(zone.branch.rejections.at(-1)),
  );
  const facts = ({ answer, rank, lent, again }: BranchStateMessage) =>
    JSON.stringify([answer, rank, lent && [lent.answer, lent.rank, lent.by], again === true]);
  check(facts(state) === facts(expected), `${zone.label}: ${JSON.stringify(state)}`);
  return state;
}

/** Answers or learns and is refused for this reason; nothing changes. */
async function refused(
  zone: ZoneClient,
  reason: BranchRejectReason,
  send: () => void,
): Promise<void> {
  await sleep(PACE_MS);
  const before = zone.branch.rejections.length;
  const statesBefore = zone.branch.states.length;
  send();
  const answer = await waitFor(
    `${zone.label}: branch_rejected ${reason}`,
    TIMEOUTS.message,
    () => zone.branch.rejections[before],
  );
  check(answer.reason === reason, `${zone.label}: ${JSON.stringify(answer)}, expected ${reason}`);
  check(zone.branch.states.length === statesBefore, `${zone.label}: refused, but told a new state`);
}

/** Answers or learns; the state must be `expected`. */
async function accepted(
  zone: ZoneClient,
  expected: BranchStateMessage,
  send: () => void,
): Promise<void> {
  await sleep(PACE_MS);
  const before = zone.branch.states.length;
  send();
  await told(zone, before, expected);
}

/** What P sees of somebody else. */
const seen = (joined: Joined, other: Joined, answer: Answer | '') =>
  waitFor(
    `${joined.zone.label} sees „${answer}“ of ${other.zone.label}`,
    TIMEOUTS.visibility,
    () => ((joined.zone.player(other.self)?.answer ?? '') === answer ? true : undefined),
    () => String(joined.zone.player(other.self)?.answer),
  );

/** Staff lends itself an answer or gives it back: the state comes before the result. */
async function lend(zone: ZoneClient, answer: Answer | null, rank: number): Promise<void> {
  const before = zone.branch.states.length;
  const result = await gmOk(zone, { cmd: 'answer', answer, rank });
  check(
    zone.branch.states.length === before + 1,
    `${zone.label}: no branch_state before the result`,
  );
  check(result.params?.answer === (answer ?? 'none'), `${zone.label}: ${JSON.stringify(result)}`);
  const nobody = { answer: null, rank: 0 };
  await told(zone, before, answer ? { ...nobody, lent: { answer, rank, by: 'staff' } } : nobody);
}

/** Part one: staff plays with a lent answer, a player knows nothing of it. */
async function playLent(log: E2eOptions['log'], s: Joined, p: Joined): Promise<void> {
  const { zone } = s;
  log('1. a player may neither answer nor lend itself anything');
  // While the trial sleeps nobody is asked at all; else the lamp is far away.
  await refused(p.zone, isAsked() ? 'too_far' : 'unavailable', () => p.zone.branchChoose('stay'));
  await refused(p.zone, isAsked() ? 'no_answer' : 'unavailable', () => p.zone.branchLearn(2));
  const denied = await gm(p.zone, { cmd: 'answer', answer: 'go', rank: 3 });
  check(!denied.ok, `P: lent itself an answer: ${JSON.stringify(denied)}`);

  log('2. staff lends itself „Vyjdu do tmy.“, others see it, the bar does not move');
  const [bars, books] = [zone.hotbarLog.length, zone.skillsLog.length];
  check(
    zone.skills?.known.includes(third.place),
    `S: ${third.place} is not known at ${staffLevel}`,
  );
  await lend(zone, 'go', third.rank);
  await seen(p, s, 'go');

  log('3. the third button: the place is pressed, the form lands');
  await calmDown(s);
  zone.skillUse(third.place);
  await waitFor(
    `S: ${third.form} on itself`,
    TIMEOUTS.message,
    () => zone.effectsLog.find((m) => m.entity === s.self && effectOf(m, third.form)),
    () => JSON.stringify(zone.skillRejections.at(-1)),
  );
  await waitFor('S: the cooldown of the place', TIMEOUTS.message, () =>
    hasCooldown(zone.cooldowns, third.place) ? true : undefined,
  );
  check(!hasCooldown(zone.cooldowns, third.form), `S: a cooldown of ${third.form}`);

  // P6: also the ranks nobody can learn yet, and the button stays the one it is.
  await lend(zone, 'go', 6);
  check(!hasCooldown(zone.cooldowns, third.form), `S: rank 6 gave ${third.form} a new cooldown`);

  log('4. given back: the old button, and no second press; gone with the character');
  await lend(zone, null, 1);
  await seen(p, s, '');
  const refusals = zone.skillRejections.length;
  zone.skillUse(third.place);
  const waits = await waitFor('S: the old button waits', TIMEOUTS.message, () =>
    zone.skillRejections.at(refusals),
  );
  check(
    waits.skillId === third.place && waits.reason === 'cooldown',
    `S: ${JSON.stringify(waits)}, expected cooldown of ${third.place}`,
  );
  check(
    zone.hotbarLog.length === bars && zone.skillsLog.length === books,
    'S: an answer sent a new bar or a new book',
  );
  await lend(zone, 'stay', 1);
  await calmDown(s);
  await zone.leaveQuietly();
}

/** Part two: the whole trial of V while P stands beside it. */
async function playTrial(
  log: E2eOptions['log'],
  v: Joined,
  p: Joined,
  names: { v: string; p: string },
): Promise<void> {
  const { zone } = v;
  const toStone = async (waystone: string) => {
    await calmDown(v);
    await gmOk(zone, { cmd: 'travel', zoneId: ANSWERS_CONTENT.zone, waystone });
  };
  const toP = async () => {
    await calmDown(v);
    await gmOk(zone, { cmd: 'teleport_to', target: names.p });
  };
  const stage = (n: number) =>
    waitFor(
      `V: stage ${n}`,
      TIMEOUTS.message * 2,
      () => (entryOf(zone, quest.id)?.stage === n ? true : undefined),
      () => JSON.stringify(entryOf(zone, quest.id)),
    );

  log('5. Alžběta asks, two people tell, up through the arch');
  await refused(zone, 'too_far', () => zone.branchChoose('stay'));
  await toStone(alzbeta.stone);
  await talk(v, alzbeta);
  await accept(zone, alzbeta, quest.id);
  await toStone(libuse.stone);
  await talk(v, libuse);
  await toP();
  await talk(v, ignac);
  await stage(1);
  zone.npcClose();
  await go(v, FOOT_OF_ARCH);
  await pass(v, up);
  await stage(2);
  await go(p, FOOT_OF_ARCH);
  await pass(p, up);

  log('6. both answers are tried, each lent for its fight; P has nothing at the lamp');
  await go(p, { x: LAMP_STAND.x, z: LAMP_STAND.z + 2 });
  await noFight(p, 'not_needed', fights.stay.id);
  await go(v, LAMP_STAND);
  for (const answer of ['stay', 'go'] as const) {
    await refused(zone, 'not_tried', () => zone.branchChoose(answer));
    const before = zone.branch.states.length;
    const fight = await call(v, fights[answer]);
    const nobody = { answer: null, rank: 0 };
    await told(zone, before, { ...nobody, lent: { answer, rank: 1, by: 'trial' } });
    check((p.zone.player(v.self)?.answer ?? '') === '', 'P sees the answer of a trial');
    check(!p.zone.mob(fight.mob), 'P sees the shadow of V');
    const result = await beat(v, fight);
    check(result === 'won', `V: ${fights[answer].id} ended "${result}"`);
    await told(zone, before + 1, nobody);
    await calmDown(v);
    await go(v, LAMP_STAND);
  }
  await stage(3);

  log('7. the first answer is free, Alžběta teaches the second button for its points');
  const { revision } = bagOf(zone);
  await accepted(zone, { answer: 'stay', rank: 1 }, () => zone.branchChoose('stay'));
  await seen(p, v, 'stay');
  check(bagOf(zone).revision === revision, 'V: the first answer touched the bag');
  await refused(zone, 'same_answer', () => zone.branchChoose('stay'));
  await refused(zone, 'no_candle', () => zone.branchChoose('go'));
  await refused(zone, 'no_teacher', () => zone.branchLearn(2));
  await toStone(alzbeta.stone);
  await talk(v, alzbeta);
  for (const rank of [3, 4]) await refused(zone, 'not_next', () => zone.branchLearn(rank));
  await accepted(zone, { answer: 'stay', rank: 2 }, () => zone.branchLearn(2));
  await waitFor('V: the points went', TIMEOUTS.message, () =>
    zone.progress?.sp === POINTS - prices[0] ? true : undefined,
  );
  await refused(zone, 'not_next', () => zone.branchLearn(2));
  await refused(zone, 'no_sp', () => zone.branchLearn(3));
  zone.npcClose();

  log('8. a candle from Oldřich, another answer; what was learned stays');
  // One gift is 999 at most.
  for (const qty of [GIFT, candle.price - GIFT])
    await gmOk(zone, { cmd: 'give', target: names.v, itemId: 'currency.gold', qty });
  await toStone(oldrich.stone);
  await talk(v, oldrich);
  const dialogue = zone.npc.dialogues.at(-1)!;
  const shop = await openShop(zone, dialogue, oldrich.shop);
  check(offerPrice(shop, candle.id) === candle.price, `V: ${JSON.stringify(shop)}`);
  await trade(zone, 'shop_buy', () => zone.shopBuy(oldrich.id, candle.id, 1, candle.price));
  zone.npcClose();
  await toP();
  await go(v, LAMP_STAND);
  await accepted(zone, { answer: 'go', rank: 2 }, () => zone.branchChoose('go'));
  await seen(p, v, 'go');
  check(quantityOf(bagOf(zone), candle.id) === 0, 'V: the candle still lies in the bag');
  check(zone.inventoryDeltas.at(-1)?.reason === 'use', 'V: the candle went for another reason');
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runAnswers(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const started = Date.now();
  const open: Joined[] = [];
  const staff: string[] = [];
  const setRole = (name: string, role: 'gm' | 'player') =>
    runModerationCli(['role', name, role, '--operator', 'e2e']);
  log(`answers: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(meta.protocolVersion === PROTOCOL_VERSION, `server protocol v${meta.protocolVersion}`);
    const actorS = await prepareActor(http, freshAnswerer('S'), password, log);
    const actorP = await prepareActor(http, freshAnswerer('P'), password, log);
    await setCharacterPlace(actorS.character.id, { level: staffLevel, ...start });
    await setCharacterPlace(actorP.character.id, { level, ...start });
    await setQuestsDone(actorP.character.id, [...past, lastEmber.id]);
    await setRole(actorS.character.name, 'gm');
    staff.push(actorS.character.name);
    const p = await join(baseUrl, 'P', actorP);
    open.push(p);
    const s = await join(baseUrl, 'S', actorS);
    open.push(s);
    // Everything after `self` is there with the bag: a stored answer would have been told with it.
    await waitFor('S: inventory', TIMEOUTS.message, () => s.zone.inventory);
    await playLent(log, s, p);
    const back = await join(baseUrl, 'S', actorS);
    open.push(back);
    await waitFor('S: inventory', TIMEOUTS.message, () => back.zone.inventory);
    await seen(p, back, '');
    await sleep(TIMEOUTS.settle);
    check(back.zone.branch.states.length === 0, 'S: an answer that was lent came back');
    await back.zone.leaveQuietly();

    if (!isAsked()) {
      log('content/branches.yaml has no question: the trial sleeps, nothing more to play');
    } else {
      const actorV = await prepareActor(http, freshAnswerer('V'), password, log);
      await setCharacterPlace(actorV.character.id, { level, ...start });
      await setQuestsDone(actorV.character.id, [...past, lastEmber.id]);
      await setSkillPoints(actorV.character.id, POINTS);
      await setRole(actorV.character.name, 'gm');
      staff.push(actorV.character.name);
      const v = await enter(baseUrl, 'V', actorV);
      open.push(v);
      // Ignác would speak of the fire instead.
      await restForeignFire(log);
      await playTrial(log, v, p, { v: actorV.character.name, p: actorP.character.name });

      log('9. all of it is still there after a new join; Alžběta pays, and Hynek has heard of it');
      await calmDown(v);
      await v.zone.leaveQuietly();
      const again = await enter(baseUrl, 'V', actorV);
      open.push(again);
      const { zone } = again;
      await told(zone, 0, { answer: 'go', rank: 2, again: true });
      check(zone.progress?.sp === POINTS - prices[0], `V: ${zone.progress?.sp} SP after the join`);
      await seen(p, again, 'go');
      await gmOk(zone, {
        cmd: 'travel',
        zoneId: ANSWERS_CONTENT.zone,
        waystone: alzbeta.stone,
      });
      await talk(again, alzbeta);
      const goldBefore = bagOf(zone).currency;
      const paid = await handIn(zone, alzbeta, quest.id);
      check(paid.xp === 0 && paid.currency === quest.gold, `V: ${JSON.stringify(paid)}`);
      check(
        bagOf(zone).currency === goldBefore + quest.gold &&
          quantityOf(bagOf(zone), candle.id) === 1,
        `V: ${bagOf(zone).currency} gold, ${quantityOf(bagOf(zone), candle.id)} candles`,
      );
      zone.npcClose();
      await sleep(PACE_MS);
      await talk(again, hynek);
      const greeting = zone.npc.dialogues.at(-1)?.textKey;
      check(greeting === 'npc_text.guard_hynek.goes', `V: Hynek says ${greeting}`);
    }

    check(p.zone.branch.states.length === 0, `P: ${JSON.stringify(p.zone.branch.states)}`);
    for (const { zone: own } of open)
      check(own.errors.length === 0, `${own.label}: ${JSON.stringify(own.errors)}`);
    log(`answers: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    for (const { zone } of open) await zone.leaveQuietly();
    for (const name of staff) {
      await setRole(name, 'player').catch((error: unknown) => log(`  cleanup: ${String(error)}`));
    }
  }
}
