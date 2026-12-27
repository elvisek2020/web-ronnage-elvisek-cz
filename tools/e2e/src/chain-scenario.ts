/**
 * R2.3 scenario `chain` (docs/milestones/R2.md §20.2) through the public entrypoint: the engine of the chains of events, played on
 * the drill „Cvičný oheň“ (one fire before the west gate of the camp U Hlásky, one whelp). Two fresh verified characters get a level
 * and a place in the camp from the test database.
 *
 * 1. CLI `events start event.fire_drill` → A hears the words of the zone and sees the step announced, then running with one fire.
 * 2. B joins in the middle: the running step comes by itself, the fire is as open as for A.
 * 3. A drives the whelp away and puts the fire out (`quest_use`, no quest is needed): the step is won, A has its part and is paid
 *    exactly once, also after a new join (`inventory ledger`); B did nothing and gets nothing.
 * 4. A second start: before the step runs the fire is of no use; CLI `events stop event.fire_drill` ends it, nobody is paid.
 *    CLI `events status` knows the chain.
 *
 * The real chain is not played here (it takes a quarter of an hour): tools/sim-runner chain.test.ts plays all its ways, and
 * `restForeignFire` keeps it asleep for the scenarios that spend their time in the waste. Needs the mail sink, the events and
 * inventory CLIs of `events` and the test database, see tools/e2e/README.md. Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  API_ROUTES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type EventStateMessage,
} from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import {
  EVENTS_LIMITS,
  cliSaidOk,
  describeStates,
  eventRewardCurrencyRows,
  eventsCommand,
  latestState,
  rewardProblems,
} from './events';
import { eventsCli, inventoryCli } from './events-scenario';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, type Joined } from './m2';
import { describeMobs, describeOwn, walkRoute } from './m3';
import { distance } from './movement';
import { calmDown, useObject } from './quest-scenario';
import { setCharacterPlace } from './test-db';
import type { ZoneClient } from './zone';

/** Content the scenario relies on (chain.test.ts compares it with the YAML). */
export const CHAIN_CONTENT = {
  drill: 'event.fire_drill',
  drillNameKey: 'event.fire_drill.name',
  step: 'spark',
  notice: 'event.fire_drill.spark.notice',
  object: 'drill_fire',
  fire: { x: 804, z: 734 },
  guard: 'mob.ashen_whelp',
  reward: { xp: 50, sp: 5, currency: 20 },
  /** Below the level of the real chain, so that nobody here ever starts it. */
  level: 10,
  /** Inside the west gate. */
  start: { x: 819, z: 744 },
  /** The chain that starts by itself when somebody of its level is in the waste. */
  real: 'event.foreign_fire',
} as const;

const FIGHT_MS = 60_000;
/** Near enough to put it out (m; `use_radius_m` is 3). */
const AT_FIRE_M = 2;

function freshChainPlayer(label: string): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += String.fromCharCode(97 + randomInt(26));
  return {
    label,
    email: `e2e-chain-${label.toLowerCase()}-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Hasic${suffix}`,
    classId: 'class.warden',
  };
}

const operator = ['--wait', String(EVENTS_LIMITS.cliWaitS), '--operator', 'e2e'];

/** `events start|stop <id>`, answered by the room. */
export async function order(kind: 'start' | 'stop', eventId: string): Promise<void> {
  const { stdout } = await eventsCli([kind, eventId, ...operator]);
  check(cliSaidOk(stdout), `events ${kind} ${eventId}: ${stdout.slice(-300)}`);
}

/**
 * Puts „Cizí oheň“ to rest for its whole pause (an hour and a half): it would start by itself as soon as a character of its level
 * is in the waste for two minutes. Another chain that runs is ended first. Only once somebody has joined: after a start of the
 * server the zone opens with its first player, before that nobody answers the CLI.
 */
export async function restForeignFire(log: (line: string) => void): Promise<void> {
  for (const id of [CHAIN_CONTENT.drill, CHAIN_CONTENT.real]) {
    // Refused when it neither runs nor left anything behind.
    await eventsCli(['stop', id, ...operator], { allowFailure: true });
  }
  await order('start', CHAIN_CONTENT.real);
  await order('stop', CHAIN_CONTENT.real);
  log(`  ${CHAIN_CONTENT.real} rests`);
}

const stateOf = (zone: ZoneClient): EventStateMessage | undefined =>
  latestState(zone.eventStates, 'chain');

/** Waits for a phase of the drill among the states that came after `from`. */
const phase = (
  zone: ZoneClient,
  wanted: EventStateMessage['phase'],
  from: number,
  limitMs: number = EVENTS_LIMITS.running,
): Promise<EventStateMessage> =>
  waitFor(
    `${zone.label}: event_state ${wanted} of the drill`,
    limitMs,
    () =>
      zone.eventStates
        .slice(from)
        .find((state) => state.id === CHAIN_CONTENT.drill && state.phase === wanted),
    () => describeStates(zone.eventStates),
  );

/** Drives the whelp away that guards the fire. */
async function clearFire({ zone }: Joined): Promise<void> {
  const { fire, guard } = CHAIN_CONTENT;
  const guards = () =>
    zone
      .mobs()
      .filter(
        (mob) => !mob.dead && mob.eventMob && mob.templateId === guard && distance(mob, fire) < 12,
      );
  await waitFor(
    `${zone.label} sees the guard of the fire`,
    TIMEOUTS.visibility * 2,
    () => guards()[0],
    () => describeMobs(zone),
  );
  let asked = 0;
  await waitFor(
    `${zone.label}: nobody guards the fire any more`,
    FIGHT_MS,
    () => {
      const [next] = guards();
      if (!next) return true;
      if (Date.now() - asked > 1_500) {
        asked = Date.now();
        zone.attack(next.id);
      }
      return undefined;
    },
    () => describeMobs(zone),
  );
}

/** Goes to the fire; returns once nobody has struck for a while. */
async function standAtFire(joined: Joined): Promise<void> {
  const { fire } = CHAIN_CONTENT;
  check(
    (await walkRoute(joined, [fire])) === 'arrived',
    `${joined.zone.label} died on the way: ${describeOwn(joined)}`,
  );
  await calmDown(joined);
  const own = ownPosition(joined);
  check(
    own && distance(own, fire) <= AT_FIRE_M,
    `${joined.zone.label} is not at the fire: ${describeOwn(joined)}`,
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runChain(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const started = Date.now();
  const { drill, drillNameKey, step, notice, object, reward, level, start } = CHAIN_CONTENT;
  let isBegun = false;
  log(`chain: ${baseUrl} (protocol v${PROTOCOL_VERSION}), CLI ${eventsCommand().join(' ')}`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(meta.protocolVersion === PROTOCOL_VERSION, `server protocol v${meta.protocolVersion}`);
    const actorA = await prepareActor(http, freshChainPlayer('A'), password, log);
    const actorB = await prepareActor(http, freshChainPlayer('B'), password, log);
    await setCharacterPlace(actorA.character.id, { level, ...start });
    await setCharacterPlace(actorB.character.id, { level, ...start });
    const enter = async (label: string, actor: typeof actorA): Promise<Joined> => {
      const joined = await join(baseUrl, label, actor);
      open.push(joined.zone);
      return joined;
    };
    const a = await enter('A', actorA);
    await restForeignFire(log);

    log(`1. CLI events start ${drill}: the words of the zone, announced, one fire`);
    let from = a.zone.eventStates.length;
    isBegun = true;
    await order('start', drill);
    const announced = await phase(a.zone, 'announced', from, EVENTS_LIMITS.announced);
    check(
      announced.kind === 'chain' && announced.step === step && announced.nameKey === drillNameKey,
      `A: ${JSON.stringify(announced)}`,
    );
    await waitFor(
      `A hears ${notice}`,
      TIMEOUTS.message,
      () => a.zone.systemMessages.find(({ i18nKey }) => i18nKey === notice),
      () => JSON.stringify(a.zone.systemMessages.slice(-3)),
    );
    const running = await phase(a.zone, 'running', from);
    check(
      running.need === 1 && running.done === 0 && running.out?.length === 0,
      `A: ${JSON.stringify(running)}, expected one open fire`,
    );

    log('2. B joins in the middle and gets the running step');
    const b = await enter('B', actorB);
    const seen = await phase(b.zone, 'running', 0, TIMEOUTS.message);
    check(seen.step === step && seen.need === 1 && seen.done === 0, `B: ${JSON.stringify(seen)}`);

    log('3. A drives the whelp away and puts the fire out: paid once, B gets nothing');
    await clearFire(a);
    await standAtFire(a);
    const ended = await useObject(a.zone, object);
    check(ended === 'done', `A: the channel at the fire ended with "${ended}"`);
    for (const { zone } of [a, b]) {
      const won = await phase(zone, 'success', 0, EVENTS_LIMITS.reward);
      check(won.done === 1 && won.out?.[0] === 0, `${zone.label}: ${JSON.stringify(won)}`);
    }
    check(
      a.zone.eventProgress.some(({ id, eligible }) => id === drill && eligible),
      `A: no eligible event_progress (${JSON.stringify(a.zone.eventProgress)})`,
    );
    const paid = await waitFor(
      'A: event_reward',
      EVENTS_LIMITS.reward,
      () => a.zone.eventRewards[0],
    );
    const problems = rewardProblems(paid, { id: drill, nameKey: drillNameKey, ...reward });
    check(problems.length === 0, `A: event_reward: ${problems.join('; ')}`);
    check(paid.partial === undefined, 'A: a step that was won pays in full');
    await waitFor('A: inventory_delta event_reward', TIMEOUTS.message, () =>
      a.zone.inventoryDeltas.find((delta) => delta.reason === 'event_reward'),
    );
    await a.zone.leave();
    const again = await enter('A2', actorA);
    await sleep(EVENTS_LIMITS.noDuplicate);
    check(
      again.zone.eventRewards.length === 0 && a.zone.eventRewards.length === 1,
      'A: paid a second time',
    );
    check(b.zone.eventRewards.length === 0, `B: ${JSON.stringify(b.zone.eventRewards)}`);
    const rowsOf = async (name: string) =>
      eventRewardCurrencyRows(
        (await inventoryCli(['ledger', name, '--limit', '100', '--json'])).stdout,
      );
    const [rowsA, rowsB] = [
      await rowsOf(actorA.character.name),
      await rowsOf(actorB.character.name),
    ];
    check(
      rowsA.length === 1 && rowsA[0]?.currencyDelta === reward.currency && rowsB.length === 0,
      `inventory ledger: A ${JSON.stringify(rowsA)}, B ${JSON.stringify(rowsB)}`,
    );

    log('4. a second start: no use before it runs, then the CLI stops it and nobody is paid');
    await waitFor(
      'B: the first drill is over',
      EVENTS_LIMITS.ended,
      () => (stateOf(b.zone)?.phase === 'ended' ? true : undefined),
      () => describeStates(b.zone.eventStates),
    );
    await standAtFire(b);
    from = b.zone.eventStates.length;
    await order('start', drill);
    await phase(b.zone, 'announced', from, EVENTS_LIMITS.announced);
    if (stateOf(b.zone)?.phase === 'announced') {
      const refused = b.zone.quest.rejections.length;
      b.zone.questUse(object);
      const answer = await waitFor('B: quest_rejected', TIMEOUTS.message, () =>
        b.zone.quest.rejections.at(refused),
      );
      check(answer.reason === 'not_needed', `B: ${JSON.stringify(answer)}`);
    }
    await order('stop', drill);
    isBegun = false;
    const stopped = await phase(b.zone, 'ended', from, EVENTS_LIMITS.announced);
    check(stopped.outcome === 'stopped', `B: ${JSON.stringify(stopped)}`);
    const status = await eventsCli(['status']);
    check(
      status.stdout.includes(`chain ${drill}: resting`),
      `events status: ${status.stdout.slice(-400)}`,
    );
    await sleep(1_000);
    check(
      b.zone.eventRewards.length === 0 && again.zone.eventRewards.length === 0,
      'a stopped drill was paid',
    );

    for (const zone of open) {
      check(zone.errors.length === 0, `${zone.label}: ${JSON.stringify(zone.errors)}`);
    }
    log(`chain: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    if (isBegun) {
      await eventsCli(['stop', drill, ...operator], { allowFailure: true }).catch(() => undefined);
    }
    for (const zone of open) await zone.leaveQuietly();
  }
}
