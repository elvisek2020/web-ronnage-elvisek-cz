/**
 * P2 to P5 scenario `shoals` (docs/milestones/T2.md §8) through the public entrypoint: a fresh warden of level 22 in the staff test mode on Odlivové mělčiny.
 * The first two quests of chapter 9 are written into the test database.
 *
 * 1. A crab in a bucket is hunted like anything else.
 * 2. Čeněk gives `quest.the_order`; one knocks on the cabin in the sand (`encounter_start`), Pan domácí of one's own is beaten and the goal counts.
 * 3. CLI `events start event.high_water`, at any hour of the sea: the lamps are lit (`quest_use`), the step is won, the next one says when the sea
 *    ends it (`remainingMs`), CLI `events stop` puts the chain to rest, `events status` knows its window of the tide.
 * 4. Only with RONNAGE_E2E_WORLD_CLOCK_CMD: the server starts a moment before the flood. Pan domácí is not there, then he is; both lamps beside him
 *    burn for everybody (`lamps`); one blow, the contract of Háta is ready and he does not come back.
 *
 * Needs what `summit` needs, see tools/e2e/README.md. Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  API_ROUTES,
  type EventStateMessage,
  MetaResponseSchema,
  type MobStateView,
  PROTOCOL_VERSION,
} from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { order, restForeignFire } from './chain-scenario';
import { runModerationCli } from './chat-scenario';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { describeStates, EVENTS_LIMITS } from './events';
import { eventsCli, gmOk } from './events-scenario';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { joinWithRetry, spawnCommand, waitForHealth } from './maintenance-scenario';
import { type Actor, type Joined, ownPosition, prepareActor } from './m2';
import { describeMobs } from './m3';
import { distance, type Point } from './movement';
import { QUEST_LIMITS } from './quest';
import { accept, enter, entryOf, talk, useObject } from './quest-scenario';
import { beat, call, go } from './summit-scenario';
import { setCharacterPlace, setQuestsDone } from './test-db';
import { E2E_WORLD_CLOCK_CMD_ENV, offsetForEndOf, seaAt, worldClockCommand } from './tide-scenario';
import type { ZoneClient } from './zone';

/** Content the scenario relies on (shoals.test.ts compares it with the YAML). */
export const SHOALS_CONTENT = {
  level: 22,
  /** On the square of Brodec. */
  start: { x: 452, z: 1660 },
  past: ['quest.light_that_walks', 'quest.where_it_crosses'],
  cenek: { id: 'npc.tide_keeper_cenek', x: 441, z: 1673 },
  hata: { id: 'npc.ferrywoman_hata', x: 478, z: 1660.5 },
  tenant: { mob: 'mob.bucket_crab', at: { x: 370, z: 1774 } },
  quest: 'quest.the_order',
  cabin: {
    id: 'encounter.landlord',
    mob: 'mob.landlord_at_home',
    phases: 2,
    stand: { x: 312, z: 1690 },
  },
  chain: {
    id: 'event.high_water',
    first: 'lamps',
    next: 'stranded',
    object: 'tide_lamps',
    lamps: [
      { x: 401, z: 1710 },
      { x: 384, z: 1738 },
      { x: 416, z: 1738 },
    ],
    announceMs: 60_000,
  },
  landlord: { mob: 'mob.landlord', at: { x: 436, z: 1782 }, contract: 'contract.landlord_rent' },
  lamps: {
    id: 'dvorek_lamps',
    points: [
      { x: 421, z: 1776 },
      { x: 451, z: 1776 },
    ],
  },
} as const;

/** From the order to start again until the flood: the start, the join and the way to Dvorek fit in. */
const LEAD_S = 75;
const HEALTH_MS = 60_000;
const FIGHT_MS = 60_000;
/** A blow may lead a few steps away from the lamp. */
const AT_LAMP_M = 2;
/** He is beaten; so long nobody may take his place. */
const STAYS_AWAY_MS = 10_000;
const { cabin, cenek, chain, hata, lamps, landlord, level, past, quest, start, tenant } =
  SHOALS_CONTENT;

function freshPlayer(): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += String.fromCharCode(97 + randomInt(26));
  return {
    label: 'M',
    email: `e2e-shoals-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Mel${suffix}`,
    classId: 'class.warden',
  };
}

const aliveNear = (zone: ZoneClient, isWanted: (templateId: string) => boolean, at: Point) =>
  zone
    .mobs()
    .filter((mob) => !mob.dead && isWanted(mob.templateId) && distance(mob, at) < 20)
    .sort((a, b) => distance(a, at) - distance(b, at));

/** One blow of the staff test mode each, until nobody of them is left (`one` = until one has fallen). */
async function drive(
  { zone }: Joined,
  isWanted: (templateId: string) => boolean,
  at: Point,
  one = false,
): Promise<void> {
  const [first] = await waitFor(
    `${zone.label} sees somebody at ${at.x}, ${at.z}`,
    TIMEOUTS.visibility * 2,
    () => {
      const near = aliveNear(zone, isWanted, at);
      return near.length > 0 ? near : undefined;
    },
    () => describeMobs(zone),
  );
  let asked = 0;
  await waitFor(
    `${zone.label}: nobody is left at ${at.x}, ${at.z}`,
    FIGHT_MS,
    () => {
      const near = aliveNear(zone, isWanted, at);
      if (near.length === 0 || (one && !near.some(({ id }) => id === first!.id))) return true;
      if (Date.now() - asked > 1_500) {
        asked = Date.now();
        zone.attack((one ? first! : near[0]!).id);
      }
      return undefined;
    },
    () => describeMobs(zone),
  );
}

/** Who fights the character now. */
export const strikersOf = (mobs: readonly MobStateView[], self: number): MobStateView[] =>
  mobs.filter((mob) => !mob.dead && mob.targetId === self);

/**
 * Stands at `at` out of combat, as a lamp wants it. The crabs of the shoals live right beside the lamps: whoever strikes is driven away first,
 * waiting alone would never end the fight.
 */
export async function calmAt(joined: Joined, at: Point): Promise<void> {
  const { zone, self } = joined;
  const deadline = Date.now() + FIGHT_MS;
  for (;;) {
    zone.stop();
    let asked = 0;
    await waitFor(
      `${zone.label}: nobody strikes at ${at.x}, ${at.z}`,
      Math.max(0, deadline - Date.now()),
      () => {
        const [striker] = strikersOf(zone.mobs(), self);
        if (!striker) return Date.now() - (zone.lastOwnCombatAt ?? 0) > QUEST_LIMITS.calm;
        if (Date.now() - asked > 1_500) {
          asked = Date.now();
          zone.attack(striker.id);
        }
        return false;
      },
      () => describeMobs(zone),
    );
    const own = ownPosition(joined);
    if (own && distance(own, at) < AT_LAMP_M) return;
    await go(joined, at);
  }
}

/** A state of the chain among those that came after `from`. */
const stateOf = (
  zone: ZoneClient,
  from: number,
  step: string,
  phase: EventStateMessage['phase'],
  limitMs: number,
): Promise<EventStateMessage> =>
  waitFor(
    `${zone.label}: ${step} is ${phase}`,
    limitMs,
    () =>
      zone.eventStates
        .slice(from)
        .find((state) => state.id === chain.id && state.step === step && state.phase === phase),
    () => describeStates(zone.eventStates),
  );

/** Puts the chain to rest for its whole pause: somebody of its level is here for minutes. */
async function restChain(): Promise<void> {
  await eventsCli(['stop', chain.id, '--operator', 'e2e'], { allowFailure: true });
  await order('start', chain.id);
  await order('stop', chain.id);
}

async function highWater(joined: Joined, log: (line: string) => void): Promise<void> {
  const { zone } = joined;
  await go(joined, chain.lamps[0]);
  const from = zone.eventStates.length;
  await order('start', chain.id);
  const running = await stateOf(zone, from, chain.first, 'running', chain.announceMs + 15_000);
  check(running.need === chain.lamps.length, `M: ${JSON.stringify(running)}`);
  const isGuard = (templateId: string) => templateId.startsWith('mob.flood_');
  for (const [index, lamp] of chain.lamps.entries()) {
    await go(joined, lamp);
    if (aliveNear(zone, isGuard, lamp).length > 0 || index < 2) await drive(joined, isGuard, lamp);
    await calmAt(joined, lamp);
    const reason = await useObject(zone, chain.object);
    check(reason === 'done', `M: lamp ${index + 1} ended with "${reason}"`);
  }
  await stateOf(zone, from, chain.first, 'success', EVENTS_LIMITS.reward);
  await waitFor('M: event_reward', EVENTS_LIMITS.reward, () =>
    zone.eventRewards.find(({ id }) => id === chain.id),
  );
  const next = await stateOf(zone, from, chain.next, 'announced', 40_000);
  log(`  the lamps burn, "${next.step}" comes in ${Math.round((next.remainingMs ?? 0) / 1000)} s`);
  await order('stop', chain.id);
  const { stdout } = await eventsCli(['status']);
  check(
    new RegExp(`chain ${chain.id}: resting.*its window of the tide`).test(stdout),
    `events status: ${stdout.slice(-400)}`,
  );
}

async function visitor(joined: Joined, floodAtMs: number): Promise<void> {
  const { zone } = joined;
  const isHe = (templateId: string) => templateId === landlord.mob;
  await go(joined, lamps.points[0]);
  check(Date.now() < floodAtMs - 2_000, 'M came to Dvorek too late to see it empty');
  check(aliveNear(zone, isHe, landlord.at).length === 0, `M: ${describeMobs(zone)}`);
  await waitFor(
    'M: Pan domácí comes with the flood',
    floodAtMs - Date.now() + 10_000,
    () => aliveNear(zone, isHe, landlord.at)[0],
    () => describeMobs(zone),
  );
  await drive(joined, isHe, landlord.at, true);
  await waitFor('M: the contract counts him', TIMEOUTS.message * 2, () =>
    entryOf(zone, landlord.contract)?.counts.a === 1 ? true : undefined,
  );
  for (const point of lamps.points) {
    await go(joined, point);
    await calmAt(joined, point);
    const reason = await useObject(zone, lamps.id);
    check(reason === 'done', `M: the lamp ended with "${reason}"`);
  }
  const burning = zone.lamps.at(-1)?.groups.find(({ id }) => id === lamps.id);
  check(burning?.lit.length === lamps.points.length, `M: ${JSON.stringify(burning)}`);
  await sleep(STAYS_AWAY_MS);
  check(
    aliveNear(zone, isHe, landlord.at).length === 0,
    `M: he came twice in one tide: ${describeMobs(zone)}`,
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runShoals(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const started = Date.now();
  const clock = worldClockCommand();
  const open: Joined[] = [];
  let staff: Actor | undefined;
  let moved = false;
  const startServer = async (offsetS: number) => {
    const result = await spawnCommand(clock ?? [], 'world clock', E2E_WORLD_CLOCK_CMD_ENV, {
      WORLD_CLOCK_OFFSET_S: String(offsetS),
    });
    check(result.code === 0, `${E2E_WORLD_CLOCK_CMD_ENV}: exit ${result.code}`);
    await waitForHealth(http, HEALTH_MS);
  };
  log(`shoals: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(meta.protocolVersion === PROTOCOL_VERSION, `server protocol v${meta.protocolVersion}`);
    const actor = await prepareActor(http, freshPlayer(), e2ePassword(), log);
    await setCharacterPlace(actor.character.id, { level, ...start });
    await setQuestsDone(actor.character.id, past);
    await runModerationCli(['role', actor.character.name, 'gm', '--operator', 'e2e']);
    staff = actor;
    const m = await enter(baseUrl, 'M', actor);
    open.push(m);
    await restForeignFire(log);
    await restChain();

    log('1. a crab in a bucket');
    await go(m, tenant.at);
    await drive(m, (templateId) => templateId === tenant.mob, tenant.at, true);

    log('2. the cabin in the sand: one knocks, he comes, the order counts');
    await talk(m, cenek);
    await accept(m.zone, cenek, quest);
    m.zone.npcClose();
    const result = await beat(m, await call(m, cabin));
    check(result === 'won', `M: the fight ended "${result}"`);
    await waitFor('M: the order counts', TIMEOUTS.message, () =>
      entryOf(m.zone, quest)?.counts.a === 1 ? true : undefined,
    );

    log(`3. CLI events start ${chain.id}: three lamps`);
    await highWater(m, log);

    if (clock) {
      log('4. a moment before the flood: Pan domácí, his lamps, his rent');
      await go(m, { x: hata.x - 2, z: hata.z });
      await talk(m, hata);
      await accept(m.zone, hata, landlord.contract);
      m.zone.npcClose();
      await m.zone.leaveQuietly();
      moved = true;
      const floodAtMs = Date.now() + LEAD_S * 1000;
      await startServer(offsetForEndOf('rising', Date.now(), LEAD_S));
      const again = await joinWithRetry(baseUrl, 'M', actor, HEALTH_MS);
      open.push(again);
      const { zone } = again;
      await gmOk(zone, { cmd: 'super_mode', speed: true, health: true, oneHit: true });
      const ahead = await waitFor('M: walkers', TIMEOUTS.message, () => zone.walkers.offsetMs);
      check(seaAt(Date.now() + ahead).phase === 'rising', 'the sea is not where it was asked for');
      await visitor(again, floodAtMs);
    } else {
      log(
        `4. Pan domácí: skipped (set ${E2E_WORLD_CLOCK_CMD_ENV}, e.g. "docker compose up -d server")`,
      );
    }
    for (const { zone } of open)
      check(zone.errors.length === 0, `${zone.label}: ${JSON.stringify(zone.errors)}`);
    log(`shoals: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    for (const { zone } of open) await zone.leaveQuietly();
    if (staff) {
      await runModerationCli(['role', staff.character.name, 'player', '--operator', 'e2e']).catch(
        (error: unknown) => log(`  cleanup: ${String(error)}`),
      );
    }
    if (moved)
      await startServer(0).catch((error: unknown) =>
        log(`  cleanup: the clock is still moved: ${String(error)}`),
      );
  }
}
