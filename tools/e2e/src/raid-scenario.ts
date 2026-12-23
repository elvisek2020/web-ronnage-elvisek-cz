/**
 * M4.16 scenario `raid` (docs/milestones/M4.16.md §10): the whole town raid with its rewards by level.
 * Long (about 3 minutes), so in no list. Uses the operator CLIs of `events`.
 *
 * 0. Fresh accounts: A (warden, GM through the moderation CLI), B (rune mage, a beginner) at the east
 *    gate, C (rune mage) on the market square.
 * 1. A turns the super mode on and starts the raid; A waits until B has earned its part with its own
 *    blows (`event_progress {eligible: true}`), then fells everything.
 * 2. Success: A and B get exactly one `event_reward`, each the XP, SP and gold of its own level and two
 *    draughts (or a hood); C, who only watched, gets nothing.
 * 3. B leaves and joins again: no second reward, one `event_reward` row in its ledger.
 * 4. Cleanup (always): a running raid stopped, the role back to player.
 */
import type { EventRewardMessage } from '@ronnage/protocol';
import { runModerationCli } from './chat-scenario';
import { E2eError, check, describeError, sleep, waitFor } from './assert';
import { TIMEOUTS, e2ePassword } from './config';
import {
  describeStates,
  eventRewardCurrencyRows,
  EVENTS_CONTENT,
  EVENTS_LIMITS,
  freshEventsPlayers,
  invasionActive,
  invasionPhase,
  RAID_CONTENT,
  RAID_LIMITS,
  raidRewardOf,
} from './events';
import { gm, gmOk, inventoryCli, reviveIfDead } from './events-scenario';
import { E2eHttp } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, type Actor, type Joined } from './m2';
import { walkRoute } from './m3';
import { distance } from './movement';
import type { ZoneClient } from './zone';

/** Attacks the nearest living invasion mob when the character does not fight already. */
async function fightNearest(joined: Joined, log: (line: string) => void): Promise<void> {
  await reviveIfDead(joined, log);
  const { zone } = joined;
  const own = ownPosition(joined);
  const target = zone.autoAttacks.at(-1)?.target ?? null;
  const current = target === null ? undefined : zone.mob(target);
  if (!own || (current && !current.dead)) return;
  const [nearest] = zone
    .mobs()
    .filter((mob) => mob.eventMob && !mob.dead)
    .sort((a, b) => distance(own, a) - distance(own, b));
  if (nearest) zone.attack(nearest.id);
}

/** The single reward of a character against the level it had when the raid was won. */
function checkReward(
  zone: ZoneClient,
  before: { level: number; xpToNext: number },
  log: (line: string) => void,
): EventRewardMessage {
  const [reward, ...more] = zone.eventRewards;
  check(reward && more.length === 0, `${zone.label}: ${zone.eventRewards.length} rewards`);
  const expected = raidRewardOf(before.level, before.xpToNext);
  check(
    reward.id === RAID_CONTENT.id &&
      reward.xp === expected.xp &&
      reward.currency === expected.currency,
    `${zone.label}: level ${before.level}: ${JSON.stringify(reward)}, expected ${JSON.stringify(expected)}`,
  );
  check(
    reward.items.length === 1 || (reward.itemsForfeited ?? false),
    `${zone.label}: items ${JSON.stringify(reward.items)}, expected one stack`,
  );
  log(
    `  ${zone.label}: level ${before.level}: ${reward.xp} XP, ${reward.sp} SP, ${reward.currency} gold, ${JSON.stringify(reward.items)}`,
  );
  return reward;
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runRaid(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  let staff: Actor | null = null;
  let a: Joined | null = null;

  log(`raid: ${baseUrl}`);
  try {
    log('0. accounts A (GM), B (beginner) at the east gate, C on the square');
    const players = freshEventsPlayers();
    const third = freshEventsPlayers().b;
    const actorA = await prepareActor(http, players.a, password, log);
    const actorB = await prepareActor(http, players.b, password, log);
    const actorC = await prepareActor(http, { ...third, label: 'C' }, password, log);
    await runModerationCli(['role', actorA.character.name, 'gm', '--operator', 'e2e']);
    staff = actorA;
    a = await join(baseUrl, 'A', actorA);
    let b = await join(baseUrl, 'B', actorB);
    const c = await join(baseUrl, 'C', actorC);
    open.push(a.zone, b.zone, c.zone);
    const { x, z } = EVENTS_CONTENT.gateInside;
    const walks = await Promise.all([walkRoute(a, [{ x, z }]), walkRoute(b, [{ x: x - 2, z }])]);
    check(
      walks.every((walk) => walk === 'arrived'),
      'A or B died on the way to the gate',
    );

    log('1. super mode, start; B earns its part, then A fells everything');
    if (invasionActive(a.zone.eventStates)) throw new E2eError('an invasion is running already');
    await gmOk(a.zone, { cmd: 'super_mode', speed: true, health: true, oneHit: true });
    await gmOk(a.zone, { cmd: 'event_start', eventId: RAID_CONTENT.id });
    await waitFor(
      'the raid is running',
      RAID_LIMITS.running,
      () => invasionPhase(b.zone.eventStates, 'running', RAID_CONTENT.id),
      () => describeStates(b.zone.eventStates),
    );
    const eligibleBy = Date.now() + RAID_LIMITS.eligible;
    while (!b.zone.eventProgress.some((progress) => progress.eligible)) {
      check(
        Date.now() < eligibleBy,
        `B is not eligible: ${JSON.stringify(b.zone.eventProgress.slice(-3))}`,
      );
      await fightNearest(b, log);
      await sleep(300);
    }
    log(`  B is eligible: ${JSON.stringify(b.zone.eventProgress.at(-1))}`);
    const wonBy = Date.now() + RAID_LIMITS.fight;
    while (!invasionPhase(a.zone.eventStates, 'success', RAID_CONTENT.id)) {
      check(Date.now() < wonBy, `not won: ${describeStates(a.zone.eventStates)}`);
      await fightNearest(a, log);
      await sleep(100);
    }

    log('2. one reward each by the own level, nothing for C');
    for (const { zone } of [a, b]) {
      await waitFor(
        `${zone.label}: event_reward`,
        EVENTS_LIMITS.reward,
        () => zone.eventRewards[0],
      );
      const before = zone.progressAtSuccess;
      check(before, `${zone.label}: no progress before the end`);
      checkReward(zone, before, log);
    }
    await sleep(EVENTS_LIMITS.noDuplicate);
    check(
      a.zone.eventRewards.length === 1 && b.zone.eventRewards.length === 1,
      'a reward came twice',
    );
    check(c.zone.eventRewards.length === 0, `C got ${JSON.stringify(c.zone.eventRewards)}`);

    log('3. B joins again: nothing more; one ledger row');
    const paid = b.zone.eventRewards[0]?.currency;
    await b.zone.leave();
    b = await join(baseUrl, 'B2', actorB);
    open.push(b.zone);
    await sleep(EVENTS_LIMITS.noDuplicate);
    check(b.zone.eventRewards.length === 0, 'B2: a second reward after the rejoin');
    const ledger = await inventoryCli([
      'ledger',
      actorB.character.name,
      '--limit',
      '100',
      '--json',
    ]);
    const rows = eventRewardCurrencyRows(ledger.stdout);
    check(
      rows.length === 1 && rows[0]?.currencyDelta === paid,
      `ledger of B: ${JSON.stringify(rows)}, expected one row of +${paid}`,
    );
    for (const zone of open) {
      check(zone.errors.length === 0, `${zone.label}: errors ${JSON.stringify(zone.errors)}`);
    }
  } finally {
    if (a && a.zone.leftWith === undefined && invasionActive(a.zone.eventStates)) {
      await gm(a.zone, { cmd: 'event_stop' }).catch(() => undefined);
      await sleep(TIMEOUTS.message / 10);
    }
    if (staff) {
      await runModerationCli(['role', staff.character.name, 'player', '--operator', 'e2e']).catch(
        (error: unknown) => log(`  cleanup: role reset failed: ${describeError(error)}`),
      );
    }
    for (const zone of open) await zone.leaveQuietly();
  }
}
