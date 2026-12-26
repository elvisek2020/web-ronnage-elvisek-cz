/**
 * M6.1 scenario `quest` (docs/milestones/M6.1.md §15, ADR 0051) through the public entrypoint: one fresh
 * verified warden plays the first four quests of the story. It is made GM through the moderation CLI
 * before it joins: the staff test mode (walks fast, kills with one hit; kills count for quests) keeps
 * the run short, and `/gm give` fills the bag.
 *
 * 1. `quest_log` after `self`: open, empty, with a day.
 * 2. `quest_accept` without a conversation → `no_session`; at Matěj → `accepted`; again →
 *    `already_active`.
 * 3. Vesna → progress; hand-in at Matěj → `wrong_npc`, at Hynek → `quest_completed`, XP, gold, bag.
 * 4. Two `quest_turn_in` in one go after 5 longears: one completion, one refusal.
 * 5. Four objects, the first channel interrupted by a step.
 * 6. Leaves in the middle of the wolves and joins at once, then again after 3 s: same stage and
 *    counts, done list, level and XP.
 * 7. A full bag → `bag_full` with `slots`; one item destroyed → completes, the class weapon is there.
 * 8. Contracts of Lipovec: exactly the offered ones are accepted, one is abandoned and taken again, one
 *    above the level → `level_too_low`, the others → `not_today`.
 * 9. `quests show` equals the client's log, nothing unpaid; `inventory verify` is clean and the ledger
 *    has one `quest_reward` transaction per quest.
 *
 * Needs the mail sink, the moderation CLI (`chat` settings) and the inventory CLI (`events` settings),
 * see tools/e2e/README.md. Never logs credentials.
 */
import {
  API_ROUTES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type QuestCompletedMessage,
  type QuestRejectedMessage,
  type QuestRejectReason,
  type QuestUpdateMessage,
} from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { runModerationCli } from './chat-scenario';
import { TIMEOUTS, e2ePassword } from './config';
import { cli, gmOk, inventoryCli } from './events-scenario';
import { E2eHttp, expectOk } from './http';
import { quantityOf, type InventoryView } from './inventory';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, type Actor, type Joined } from './m2';
import { describeMobs, describeOwn, nearestAlive, walkRoute } from './m3';
import { distance, type Point } from './movement';
import {
  E2E_QUESTS_CMD_ENV,
  freshQuestPlayer,
  QUEST_CONTENT,
  QUEST_LIMITS,
  questRewardTransactions,
  questsCommand,
  questsFromCli,
} from './quest';
import { questFingerprint, type QuestView } from './quest-view';
import type { ZoneClient } from './zone';

const { matej, hynek, miluna, vesna, first, honey, thyme, wolves, board, filler } = QUEST_CONTENT;
export type Person = { readonly id: string } & Point;

export function bagOf(zone: ZoneClient): InventoryView {
  check(zone.inventory, `${zone.label}: no inventory yet`);
  return zone.inventory;
}

function questsOf(zone: ZoneClient): QuestView {
  check(zone.quest.view, `${zone.label}: no quest_log yet`);
  return zone.quest.view;
}
export const entryOf = (zone: ZoneClient, questId: string) =>
  questsOf(zone).active.find((entry) => entry.questId === questId);

/** Joins, waits for the open log and switches the staff test mode on (it never survives a leave). */
export async function enter(baseUrl: string, label: string, actor: Actor): Promise<Joined> {
  const joined = await join(baseUrl, label, actor);
  const { zone } = joined;
  // The bag must hold only what the scenario puts there.
  zone.setAutoLoot(false);
  await waitFor(`${label}: inventory`, TIMEOUTS.message, () => zone.inventory);
  await waitFor(`${label}: open quest_log`, TIMEOUTS.message * 2, () => zone.quest.view?.available);
  await gmOk(zone, { cmd: 'super_mode', speed: true, health: true, oneHit: true });
  return joined;
}

/** Walks near a person when it is far, waits for the end of a fight, then talks to it. */
export async function talk(joined: Joined, person: Person): Promise<void> {
  const { zone } = joined;
  const own = ownPosition(joined);
  if (own && distance(own, person) > 30) {
    check((await walkRoute(joined, [person])) === 'arrived', `${zone.label} died on the way`);
  }
  await calmDown(joined);
  const before = zone.npc.dialogues.length;
  const refusedBefore = zone.npc.rejected.length;
  zone.npcInteract(person.id);
  const dialogue = await waitFor(
    `${zone.label}: npc_dialogue of ${person.id}`,
    QUEST_LIMITS.talk,
    () => {
      const refused = zone.npc.rejected[refusedBefore];
      check(!refused, `${zone.label}: npc_interact ${person.id} refused: ${refused?.reason}`);
      return zone.npc.dialogues[before];
    },
    () => describeOwn(joined),
  );
  check(dialogue.npcId === person.id, `${zone.label}: dialogue of ${dialogue.npcId}`);
}

/** Sends a quest message (paced) that must change the log. */
async function change(
  zone: ZoneClient,
  kind: QuestUpdateMessage['change'],
  questId: string,
  send: () => void,
): Promise<QuestUpdateMessage> {
  await sleep(QUEST_LIMITS.pace);
  const before = zone.quest.updates.length;
  const refusedBefore = zone.quest.rejections.length;
  send();
  return waitFor(`${zone.label}: quest_update ${kind} ${questId}`, TIMEOUTS.message, () => {
    const refused = zone.quest.rejections[refusedBefore];
    check(!refused, `${zone.label}: ${questId} refused: ${JSON.stringify(refused)}`);
    return zone.quest.updates
      .slice(before)
      .find((update) => update.questId === questId && update.change === kind);
  });
}
export const accept = (zone: ZoneClient, person: Person, questId: string) =>
  change(zone, 'accepted', questId, () => zone.questAccept(person.id, questId));

/** Sends a quest message (paced) that must be refused with `reason`. */
export async function refused(
  zone: ZoneClient,
  reason: QuestRejectReason,
  send: () => void,
): Promise<QuestRejectedMessage> {
  await sleep(QUEST_LIMITS.pace);
  const before = zone.quest.rejections.length;
  send();
  const answer = await waitFor(
    `${zone.label}: quest_rejected ${reason}`,
    QUEST_LIMITS.handIn,
    () => zone.quest.rejections[before],
  );
  check(answer.reason === reason, `${zone.label}: ${JSON.stringify(answer)}, expected ${reason}`);
  return answer;
}

export async function handIn(
  zone: ZoneClient,
  person: Person,
  questId: string,
): Promise<QuestCompletedMessage> {
  await sleep(QUEST_LIMITS.pace);
  const before = zone.quest.completions.length;
  const refusedBefore = zone.quest.rejections.length;
  zone.questTurnIn(person.id, questId);
  const done = await waitFor(
    `${zone.label}: quest_completed ${questId}`,
    QUEST_LIMITS.handIn,
    () => {
      const problem = zone.quest.rejections[refusedBefore];
      check(!problem, `${zone.label}: ${questId}: ${JSON.stringify(problem)}`);
      return zone.quest.completions[before];
    },
  );
  check(done.questId === questId, `${zone.label}: ${done.questId} completed, expected ${questId}`);
  return done;
}

/** A target nearer than this is attacked at once (m; `balance.combat.max_target_distance_m` is 40). */
const ATTACK_FROM_M = 34;

/** Kills mobs of `templates` until `finished`. */
export async function hunt(
  joined: Joined,
  templates: readonly string[],
  finished: () => boolean,
): Promise<void> {
  const { zone } = joined;
  let lastProgress = Date.now();
  let kills = zone.quest.updates.length;
  let target = 0;
  let attackedAt = 0;
  while (!finished()) {
    if (zone.quest.updates.length > kills) {
      kills = zone.quest.updates.length;
      lastProgress = Date.now();
    }
    check(
      Date.now() - lastProgress < QUEST_LIMITS.kill,
      `${zone.label}: no quest progress for ${QUEST_LIMITS.kill} ms at ${describeOwn(joined)}; ` +
        `${JSON.stringify(zone.quest.view?.active)}; ${describeMobs(zone)}; ` +
        `last refusals ${JSON.stringify(zone.combatRejections.slice(-3))}, target #${target}`,
    );
    const current = zone.mob(target);
    if (!current || current.dead || Date.now() - attackedAt > 5_000) {
      const next = templates
        .map((template) => nearestAlive(joined, template))
        .find((mob) => mob !== undefined);
      const own = ownPosition(joined);
      if (next && own && distance(own, next) > ATTACK_FROM_M) {
        // The server refuses a target farther than 40 m, however often one asks: walk up to it first.
        zone.moveTo(next.x, next.z);
        await sleep(750);
      } else if (next) {
        target = next.id;
        attackedAt = Date.now();
        zone.attack(next.id);
      }
    }
    await sleep(250);
  }
}

/** Waits until the character has been out of combat long enough for an object or a real leave. */
export async function calmDown(joined: Joined): Promise<void> {
  const { zone } = joined;
  if (Date.now() - (zone.lastOwnCombatAt ?? 0) > QUEST_LIMITS.calm) return;
  zone.stop();
  await waitFor(
    `${zone.label}: out of combat`,
    QUEST_LIMITS.calm * 4,
    () => (Date.now() - (zone.lastOwnCombatAt ?? 0) > QUEST_LIMITS.calm ? true : undefined),
    () => describeMobs(zone),
  );
}

/** One channel at an object; resolves with the reason it ended for. */
export async function useObject(zone: ZoneClient, objectId: string, step?: Point): Promise<string> {
  await sleep(QUEST_LIMITS.pace);
  const before = zone.quest.useStates.length;
  const refusedBefore = zone.quest.rejections.length;
  zone.questUse(objectId);
  const state = (n: number, what: string) =>
    waitFor(`${zone.label}: quest_use_state ${what}`, QUEST_LIMITS.use, () => {
      const problem = zone.quest.rejections[refusedBefore];
      check(!problem, `${zone.label}: quest_use ${objectId}: ${JSON.stringify(problem)}`);
      return zone.quest.useStates[before + n];
    });
  const started = await state(0, 'started');
  check(
    started.objectId === objectId && started.castMs > 0,
    `${zone.label}: ${JSON.stringify(started)}`,
  );
  if (step) zone.moveTo(step.x, step.z);
  const ended = await state(1, 'ended');
  check(ended.objectId === null && ended.reason, `${zone.label}: ${JSON.stringify(ended)}`);
  return ended.reason;
}

const questsCli = (args: readonly string[]) =>
  cli([...questsCommand(), ...args], `quests ${args.join(' ')}`, E2E_QUESTS_CMD_ENV);

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runQuest(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const open: ZoneClient[] = [];
  const started = Date.now();
  let actor: Actor | undefined;
  let roleGranted = false;

  log(`quest: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    actor = await prepareActor(http, freshQuestPlayer(), e2ePassword(), log);
    const { name } = actor.character;
    await runModerationCli(['role', name, 'gm', '--operator', 'e2e']);
    roleGranted = true;
    let q = await enter(baseUrl, 'Q', actor);
    let { zone } = q;
    open.push(zone);

    // 1. The empty log ----------------------------------------------------------------------------
    log('1. quest_log after self: open, empty, with a contract day');
    const empty = zone.quest.logs.at(-1);
    check(
      empty?.active.length === 0 &&
        empty.done.length === 0 &&
        empty.acceptedToday === 0 &&
        /^\d{4}-\d{2}-\d{2}$/.test(empty.day) &&
        empty.resetInS > 0,
      `Q: quest_log ${JSON.stringify(empty)}`,
    );

    // 2. Accepting ---------------------------------------------------------------------------------
    log('2. no_session without a conversation, accepted at Matěj, already_active');
    await refused(zone, 'no_session', () => zone.questAccept(matej.id, first.id));
    await talk(q, matej);
    await accept(zone, matej, first.id);
    await refused(zone, 'already_active', () => zone.questAccept(matej.id, first.id));

    // 3. The first hand-in ---------------------------------------------------------------------------
    log('3. Vesna counts, Matěj is the wrong person, Hynek pays');
    await talk(q, vesna);
    await waitFor('Q: the talk with Vesna counts', TIMEOUTS.message, () =>
      entryOf(zone, first.id)?.counts.a === 1 ? true : undefined,
    );
    await talk(q, matej);
    await refused(zone, 'wrong_npc', () => zone.questTurnIn(matej.id, first.id));
    await talk(q, hynek);
    const goldBefore = bagOf(zone).currency;
    const draughtsBefore = quantityOf(bagOf(zone), first.item);
    const gainsBefore = zone.xpGains.length;
    const paid = await handIn(zone, hynek, first.id);
    check(
      paid.xp === first.xp && paid.currency === first.gold && paid.next === honey.id,
      `Q: ${JSON.stringify(paid)}`,
    );
    check(
      bagOf(zone).currency === goldBefore + first.gold &&
        quantityOf(bagOf(zone), first.item) === draughtsBefore + first.qty,
      `Q: bag after the hand-in: ${bagOf(zone).currency} gold, ${quantityOf(bagOf(zone), first.item)} draughts`,
    );
    check(
      zone.xpGains.slice(gainsBefore).some((gain) => gain.xp === first.xp),
      `Q: no xp_gain of ${first.xp}`,
    );

    // 4. Double click ---------------------------------------------------------------------------------
    log('4. five longears, then two hand-ins at once: one completion, one refusal');
    await accept(zone, hynek, honey.id);
    check((await walkRoute(q, [miluna])) === 'arrived', 'Q died on the way to the meadow');
    await hunt(q, [honey.mob], () => entryOf(zone, honey.id)?.counts.a === honey.kills);
    await talk(q, miluna);
    await sleep(QUEST_LIMITS.pace * 2);
    const doneBefore = zone.quest.completions.length;
    const refusedBefore = zone.quest.rejections.length;
    zone.questTurnIn(miluna.id, honey.id);
    zone.questTurnIn(miluna.id, honey.id);
    const second = await waitFor(
      'Q: the second click is refused',
      QUEST_LIMITS.handIn,
      () => zone.quest.rejections[refusedBefore],
    );
    check(
      second.action === 'turn_in' && ['busy', 'not_active'].includes(second.reason),
      `Q: ${JSON.stringify(second)}, expected busy or not_active`,
    );
    await waitFor(
      'Q: the hand-in is paid',
      QUEST_LIMITS.handIn,
      () => zone.quest.completions[doneBefore],
    );
    await sleep(1_000);
    check(
      zone.quest.completions.length === doneBefore + 1,
      `Q: ${zone.quest.completions.length - doneBefore} completions for one quest`,
    );

    // 5. Objects ---------------------------------------------------------------------------------------
    log('5. four herbs, the first channel interrupted by a step');
    await accept(zone, miluna, thyme.id);
    await calmDown(q);
    const [herb] = thyme.points;
    await walkRoute(q, [herb]);
    const why = await useObject(zone, thyme.object, { x: herb.x + 2, z: herb.z });
    check(why === 'moved', `Q: the step ended the channel with "${why}", expected moved`);
    check(!entryOf(zone, thyme.id)?.counts.a, 'Q: an interrupted channel counted');
    for (const point of thyme.points) {
      await sleep(500); // the step above ends first
      check((await walkRoute(q, [point])) === 'arrived', 'Q died between the herbs');
      const reason = await useObject(zone, thyme.object);
      check(reason === 'done', `Q: the channel ended with "${reason}"`);
    }
    await waitFor('Q: four herbs count', TIMEOUTS.message, () =>
      entryOf(zone, thyme.id)?.counts.a === thyme.uses ? true : undefined,
    );
    check(
      new Set(entryOf(zone, thyme.id)?.points?.a).size === thyme.uses,
      `Q: used points ${JSON.stringify(entryOf(zone, thyme.id)?.points)}`,
    );
    await talk(q, vesna);
    await handIn(zone, vesna, thyme.id);

    // 6. Leaving in the middle ----------------------------------------------------------------------------
    log('6. the wolves; leave in the middle, back at once and again after 3 s');
    await talk(q, hynek);
    await accept(zone, hynek, wolves.id);
    check((await walkRoute(q, [wolves.ford])) === 'arrived', 'Q died at the ford');
    await waitFor('Q: the ford opens the second stage', TIMEOUTS.message, () =>
      entryOf(zone, wolves.id)?.stage === 1 ? true : undefined,
    );
    check((await walkRoute(q, [wolves.meadow])) === 'arrived', 'Q died among the wolves');
    await hunt(q, wolves.mobs, () => (entryOf(zone, wolves.id)?.counts.b ?? 0) >= 2);
    await walkRoute(q, [wolves.ford]);
    // Out of combat, so the leave takes the character out of the world at once.
    await calmDown(q);
    const before = {
      log: questFingerprint(questsOf(zone)),
      progress: JSON.stringify(zone.progress),
      entity: q.self,
    };
    for (const pause of [0, 3_000]) {
      await zone.leave();
      if (pause > 0) await sleep(pause);
      q = await enter(baseUrl, pause === 0 ? 'Q2' : 'Q3', actor);
      ({ zone } = q);
      open.push(zone);
      check(q.self !== before.entity, `${zone.label}: the character never left the world`);
      before.entity = q.self;
      check(
        questFingerprint(questsOf(zone)) === before.log,
        `${zone.label}: log ${questFingerprint(questsOf(zone))}, expected ${before.log}`,
      );
      await waitFor(`${zone.label}: progress`, TIMEOUTS.message, () => zone.progress);
      check(
        JSON.stringify(zone.progress) === before.progress,
        `${zone.label}: progress ${JSON.stringify(zone.progress)}, expected ${before.progress}`,
      );
      check(zone.quest.completions.length === 0, `${zone.label}: paid a quest after a rejoin`);
    }

    // 7. A full bag ------------------------------------------------------------------------------------------
    log('7. a full bag: bag_full with the places missing; one item less: the class weapon');
    check((await walkRoute(q, [wolves.meadow])) === 'arrived', 'Q3 died among the wolves');
    await hunt(q, wolves.mobs, () => entryOf(zone, wolves.id)?.counts.b === wolves.kills);
    await talk(q, hynek);
    const bag = bagOf(zone);
    const free = bag.bagSlots - bag.items.filter((item) => item.slot.startsWith('bag:')).length;
    await gmOk(zone, { cmd: 'give', target: name, itemId: filler, qty: free });
    await waitFor('Q3: the bag is full', QUEST_LIMITS.handIn, () => {
      const used = bagOf(zone).items.filter((item) => item.slot.startsWith('bag:')).length;
      return used === bag.bagSlots ? true : undefined;
    });
    const full = await refused(zone, 'bag_full', () => zone.questTurnIn(hynek.id, wolves.id));
    check(full.params?.slots === 1, `Q3: ${JSON.stringify(full)}, expected one place missing`);
    check(entryOf(zone, wolves.id), 'Q3: a refused hand-in lost the quest');
    const spare = bagOf(zone).items.find(
      (item) => item.itemId === filler && item.slot.startsWith('bag:'),
    );
    check(spare, `Q3: no ${filler} in the bag`);
    await sleep(QUEST_LIMITS.pace);
    zone.itemDestroy(spare.instanceId);
    await waitFor('Q3: a free place', QUEST_LIMITS.handIn, () =>
      bagOf(zone).items.some((item) => item.instanceId === spare.instanceId) ? undefined : true,
    );
    const weapon = await handIn(zone, hynek, wolves.id);
    check(
      JSON.stringify(weapon.items) === JSON.stringify([{ itemId: wolves.reward, qty: 1 }]) &&
        quantityOf(bagOf(zone), wolves.reward) === 1,
      `Q3: ${JSON.stringify(weapon)}, expected the class weapon ${wolves.reward}`,
    );

    // 8. Contracts -----------------------------------------------------------------------------------------------
    // `progress` of the last hand-in may come just after `quest_completed`: here it can bring level 3.
    await sleep(QUEST_LIMITS.pace);
    const level = zone.progress?.level ?? 0;
    log(
      `8. contracts of Lipovec at level ${level}: the offered ones, too high, not today, abandon`,
    );
    await talk(q, matej);
    const taken: string[] = [];
    for (const contract of board.contracts) {
      if (contract.level > level) {
        const high = await refused(zone, 'level_too_low', () =>
          zone.questAccept(matej.id, contract.id),
        );
        check(high.params?.level === contract.level, `Q3: ${JSON.stringify(high)}`);
        continue;
      }
      await sleep(QUEST_LIMITS.pace);
      const answers = zone.quest.rejections.length;
      zone.questAccept(matej.id, contract.id);
      const answer = await waitFor(
        `Q3: an answer for ${contract.id}`,
        TIMEOUTS.message,
        () => zone.quest.rejections[answers] ?? entryOf(zone, contract.id),
      );
      if (!('reason' in answer)) taken.push(contract.id);
      else check(answer.reason === 'not_today', `Q3: ${contract.id}: ${JSON.stringify(answer)}`);
    }
    // The ones above the level may be on today's list too.
    const tooHigh = board.contracts.filter((contract) => contract.level > level).length;
    check(
      taken.length <= board.perDay && taken.length >= board.perDay - tooHigh && taken.length > 0,
      `Q3: ${taken.length} contracts on today's list (${taken.join(', ')}), ${tooHigh} above the level`,
    );
    const day = entryOf(zone, taken[0]!)?.period;
    check(day === questsOf(zone).day, `Q3: contract of ${day}, today is ${questsOf(zone).day}`);
    await change(zone, 'abandoned', taken[0]!, () => zone.questAbandon(taken[0]!));
    check(!entryOf(zone, taken[0]!), 'Q3: the abandoned contract is still there');
    await accept(zone, matej, taken[0]!);

    // 9. Stores ----------------------------------------------------------------------------------------------------
    log('9. quests show = the log of the client; ledger and inventory verify');
    const expected = questFingerprint(questsOf(zone));
    check(
      questsOf(zone).done.join() === [first.id, honey.id, thyme.id, wolves.id].join(),
      `Q3: done ${questsOf(zone).done.join()}`,
    );
    check(zone.errors.length === 0, `Q3: error messages ${JSON.stringify(zone.errors)}`);
    check(zone.inventoryGaps.length === 0, `Q3: ${zone.inventoryGaps.join('; ')}`);
    await zone.leave();
    await sleep(2_000);
    const stored = questsFromCli((await questsCli(['show', name, '--json'])).stdout);
    check(
      questFingerprint(stored) === expected,
      `quests show ${questFingerprint(stored)}, the client had ${expected}`,
    );
    check(stored.unpaid.length === 0, `quests show: XP not stored for ${stored.unpaid.join()}`);
    await inventoryCli(['verify', name]);
    const rewards = questRewardTransactions(
      (await inventoryCli(['ledger', name, '--limit', '200', '--json'])).stdout,
    );
    for (const { id } of [first, honey, thyme, wolves]) {
      check(
        rewards[`quest:${id}`] === 1,
        `ledger: ${rewards[`quest:${id}`] ?? 0} transactions for ${id}, expected one`,
      );
    }
    log(`quest: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    await Promise.all(open.map((client) => client.leaveQuietly()));
    if (roleGranted && actor) {
      await runModerationCli(['role', actor.character.name, 'player', '--operator', 'e2e']).catch(
        (error: unknown) => log(`  cleanup: ${String(error)}`),
      );
    }
  }
}
