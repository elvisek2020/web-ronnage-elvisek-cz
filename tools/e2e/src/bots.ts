/**
 * M4.19 scenario `bots` (docs/milestones/M4.19.md §10): the server's bots switched from the game. About 6
 * minutes and alone in the zone, so in no list; the stack needs the profile `bots` with its token.
 *
 * 1. A fresh account gets the role admin; `bots_watch` → `gm_bots {enabled: true}`, the service is `ok`.
 * 2. `bots_life` with room for 3 bots beside the people → three online one after another; `gm_who` lists them apart
 *    from the players. `bots_reset` → gone, and back as new characters.
 * 3. `bots_load_start` with 6 bots for 5 minutes → 3, then 6 around the own character, all in its sight with
 *    the sign `bot`; then spread; `gm_bots_reports`: finished, five steps with sensible numbers. No bot is in
 *    the hall of fame.
 * 4. The life goes on by itself. `bots_stop all` → nobody is left within `STOP_MS`.
 * 5. Cleanup (always): `bots_stop all`, the role back to player.
 */
import { randomBytes } from 'node:crypto';
import {
  BOTS_LIMITS,
  type BotsLoadStep,
  type GmBotsMessage,
  type GmBotsReport,
  type GmBotsReportsMessage,
} from '@ronnage/protocol';
import { check, describeError, waitFor } from './assert';
import { runModerationCli } from './chat-scenario';
import { e2ePassword } from './config';
import { freshEventsPlayers } from './events';
import { gm, gmOk } from './events-scenario';
import { readFame } from './fame-scenario';
import { E2eHttp } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, type Actor, type Joined } from './m2';
import { distance } from './movement';

const LIFE_BOTS = 3;
const LOAD_BOTS = 6;
const LOAD_MINUTES = BOTS_LIMITS.minLoadMinutes;
/** The service calls every 2 s. */
const SERVICE_MS = 20_000;
/** `life.arrival_s` is at most 40 s between two bots. */
const LIFE_MS = LIFE_BOTS * 45_000 + 30_000;
/** The place of a person who left is kept 3 minutes: the players of the scenario before this one hold theirs that long. */
const KEPT_MS = 3 * 60_000;
/** A step starts, the service hears of it, a join every 0.7 s. */
const GATHER_MS = 40_000;
/** Dismissed at once, told every 2 s. */
const STOP_MS = 4_000;

/** What is wrong with a finished report (empty = fine). Pure. */
export function reportProblems(report: GmBotsReport, count: number): string[] {
  const problems: string[] = [];
  if (report.outcome !== 'finished') problems.push(`outcome ${report.outcome}`);
  if (report.count !== count) problems.push(`count ${report.count}, expected ${count}`);
  if (report.steps.length < 3) problems.push(`${report.steps.length} steps`);
  report.steps.forEach((step: BotsLoadStep, index) => {
    const at = `step ${index} (${step.place} ${step.count})`;
    if (step.joined !== step.count) problems.push(`${at}: ${step.joined} joined`);
    if (!(step.seconds > 0)) problems.push(`${at}: not measured`);
    const ordered = [step.tickMeanMs, step.tickP95Ms, step.tickP99Ms, step.tickMaxMs];
    if (
      !(step.tickMeanMs > 0) ||
      step.tickP95Ms > step.tickP99Ms ||
      step.tickP99Ms > step.tickMaxMs
    )
      problems.push(`${at}: ticks ${ordered.join(' / ')}`);
    if (!(step.cpuPct > 0) || !(step.rssMb > 0))
      problems.push(`${at}: cpu ${step.cpuPct} %, memory ${step.rssMb} MB`);
    if (step.errors > 0) problems.push(`${at}: ${step.errors} errors`);
  });
  return problems;
}

/** Bots the character sees, and the farthest of them. */
function seenBots(joined: Joined): { count: number; farthest: number } {
  const own = ownPosition(joined);
  const bots = joined.zone.players().filter((player) => player.bot === true);
  return {
    count: bots.length,
    farthest: own ? Math.max(0, ...bots.map((bot) => distance(own, bot))) : 0,
  };
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runBotsScenario(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  let staff: Actor | null = null;
  let joined: Joined | null = null;

  log(`bots: ${baseUrl}`);
  try {
    log('1. an admin watches the tab „Boti“; the service is running');
    const tag = randomBytes(6).toString('hex');
    const player = { ...freshEventsPlayers().a, email: `e2e-bots-${tag}@ronnage.test` };
    staff = await prepareActor(http, player, e2ePassword(), log);
    await runModerationCli(['role', staff.character.name, 'admin', '--operator', 'e2e']);
    joined = await join(baseUrl, 'A', staff);
    const { zone } = joined;
    const admin = joined;
    const statuses: GmBotsMessage[] = [];
    const reports: GmBotsReportsMessage[] = [];
    zone.room.onMessage('gm_bots', (message: GmBotsMessage) => void statuses.push(message));
    zone.room.onMessage('gm_bots_reports', (message: GmBotsReportsMessage) => {
      reports.push(message);
    });
    const now = () => statuses.at(-1);
    const describe = () => {
      const { regions: _, ...status } = now() ?? { regions: [] };
      return JSON.stringify(status);
    };
    await gmOk(zone, { cmd: 'bots_watch', on: true });
    const first = await waitFor('gm_bots', SERVICE_MS, now);
    check(first.enabled, 'bots are off: the server has no BOTS_SERVICE_TOKEN');
    await waitFor(
      'the service calls (profile `bots`)',
      SERVICE_MS,
      () => now()?.service.state === 'ok' || undefined,
      describe,
    );
    await gm(zone, { cmd: 'bots_stop', what: 'all' });

    log(`2. life with ${LIFE_BOTS} bots`);
    await gmOk(zone, {
      cmd: 'bots_life',
      on: true,
      // People and bots together: the bots fill what the people leave.
      count: LIFE_BOTS + (zone.state?.playerCount ?? 1),
      hours: null,
      regions: [],
      minutes: 30,
    });
    await waitFor(
      `${LIFE_BOTS} bots in the game`,
      KEPT_MS + LIFE_MS,
      () => now()?.online === LIFE_BOTS || undefined,
      describe,
    );
    const players = zone.state?.playerCount ?? 0;
    await gmOk(zone, { cmd: 'who' });
    const who = zone.gmWhos.at(-1);
    check(
      who?.bots === LIFE_BOTS && who.total === players,
      `who: ${who?.bots} bots, ${who?.total} players (state says ${players})`,
    );

    log('   … everybody starts again as a new character');
    await gmOk(zone, { cmd: 'bots_reset' });
    await waitFor(
      'the new ones are here',
      LIFE_MS,
      () => now()?.online === LIFE_BOTS || undefined,
      describe,
    );
    await gmOk(zone, { cmd: 'who' });
    const fresh = zone.gmWhos.at(-1)?.players.filter((entry) => entry.bot) ?? [];
    check(
      fresh.length === LIFE_BOTS && fresh.every((entry) => entry.level <= 2),
      `after the new start: ${JSON.stringify(fresh.map((entry) => entry.level))}`,
    );

    log(`3. load test with ${LOAD_BOTS} bots, ${LOAD_MINUTES} minutes`);
    const known = reports.length;
    await gmOk(zone, { cmd: 'bots_load_start', count: LOAD_BOTS, minutes: LOAD_MINUTES });
    const load = await waitFor(
      'the test runs',
      SERVICE_MS,
      () => now()?.load ?? undefined,
      describe,
    );
    for (const [index, step] of load.steps.entries()) {
      await waitFor(
        `step ${index} (${step.place})`,
        load.remainingMs,
        () => (now()?.load?.step ?? load.steps.length) >= index || undefined,
        describe,
      );
      await waitFor(
        `step ${index}: ${step.count} bots online`,
        GATHER_MS,
        () => now()?.online === step.count || undefined,
        describe,
      );
      if (step.place === 'gathered') {
        const { farthest } = await waitFor(
          `all ${step.count} in sight`,
          GATHER_MS,
          () => {
            const seen = seenBots(admin);
            return seen.count === step.count ? seen : undefined;
          },
          () => JSON.stringify(seenBots(admin)),
        );
        log(`  step ${index}: ${step.count} bots, the farthest ${farthest.toFixed(0)} m away`);
      } else
        log(`  step ${index}: ${step.place}, ${step.count} bots, ${seenBots(admin).count} seen`);
    }
    const [report] = (
      await waitFor(
        'the report',
        load.remainingMs + SERVICE_MS,
        () => reports.slice(known).find((message) => message.reports.length > 0),
        describe,
      )
    ).reports;
    check(report, 'no report');
    const problems = reportProblems(report, LOAD_BOTS);
    check(problems.length === 0, `report: ${problems.join('; ')}`);
    for (const step of report.steps) {
      log(
        `  ${step.place} ${step.count}: tick p99 ${step.tickP99Ms.toFixed(1)} ms, CPU ${step.cpuPct.toFixed(0)} %, ` +
          `${step.rssMb.toFixed(0)} MB, ${step.msgsInPerS.toFixed(0)} messages/s`,
      );
    }

    // Older than a minute by now: the numbers of the hall of fame would have them.
    const names = new Set(zone.players().flatMap((p) => (p.bot === true ? [p.name] : [])));
    who?.players.forEach((entry) => entry.bot && names.add(entry.name));
    const fame = await readFame(http, staff.session.accessToken);
    const guest = Object.values(fame.boards)
      .flat()
      .find((row) => names.has(row.name));
    check(names.size > 0 && !guest, `a bot in the hall of fame: ${guest?.name}`);

    log('4. the life goes on, then everybody leaves at once');
    await waitFor(
      'a bot of the life is back',
      LIFE_MS,
      () => (now()?.load === null && (now()?.online ?? 0) > 0) || undefined,
      describe,
    );
    await gmOk(zone, { cmd: 'bots_stop', what: 'all' });
    await waitFor('nobody left', STOP_MS, () => now()?.online === 0 || undefined, describe);
    // The number comes with a message, the figures leave with the next step of the state.
    await waitFor(
      'no bot in sight',
      SERVICE_MS,
      () => seenBots(admin).count === 0 || undefined,
      describe,
    );
    check(zone.errors.length === 0, `errors ${JSON.stringify(zone.errors)}`);
  } finally {
    if (joined && joined.zone.leftWith === undefined) {
      await gm(joined.zone, { cmd: 'bots_stop', what: 'all' }).catch(() => undefined);
    }
    if (staff) {
      await runModerationCli(['role', staff.character.name, 'player', '--operator', 'e2e']).catch(
        (error: unknown) => log(`  cleanup: role reset failed: ${describeError(error)}`),
      );
    }
    await joined?.zone.leaveQuietly();
  }
}
