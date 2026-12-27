/**
 * R2.4 scenario `summit` (docs/milestones/R2.md §27.2) through the public entrypoint: the arch to the top of Černá Hláska, a guardian
 * nobody else sees and the end of chapter 7. Two fresh verified wardens of level 20 get their past written into the test database: V has the
 * last quest before it, W behind it.
 *
 * 1. The arch sleeps for V: `portal_use` → `locked`; the bowl is far → `encounter_start` `too_far`.
 * 2. Ignác gives `quest.last_ember`, the same arch leads up (`travel_state` with `portal`), the visit counts, no cooldown follows.
 * 3. W comes up too. Its fire wants nothing (`not_needed`), V's calls the guardian: `encounter_state`, phase 1. V sees him, W never does, neither
 *    in the state nor in a number nor a mark, only that V fights something (`encounter_fighters`).
 * 4. V's fight ends by one blow of the staff test mode (`won`), W's list is empty again, the bowl takes the things.
 * 5. Down again by the arch, which never asks; Ignác pays gold and the big piece of the class, no XP, and greets with other words.
 * 6. His contract calls the guardian a second time: three embers.
 *
 * Needs the mail sink, the moderation and events CLIs and the test database like `ashfolk`, see tools/e2e/README.md. Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  API_ROUTES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  type EncounterResult,
  type EncounterStateMessage,
} from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { restForeignFire } from './chain-scenario';
import { runModerationCli } from './chat-scenario';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectOk } from './http';
import { quantityOf } from './inventory';
import type { E2eOptions } from './m1';
import { join, ownPosition, prepareActor, type Actor, type Joined } from './m2';
import { describeMobs, describeOwn, walkRoute } from './m3';
import { distance, type Point } from './movement';
import { accept, bagOf, calmDown, enter, entryOf, handIn, talk, useObject } from './quest-scenario';
import { setCharacterPlace, setQuestsDone } from './test-db';

/** Content the scenario relies on (summit.test.ts compares it with the YAML). */
export const SUMMIT_CONTENT = {
  level: 20,
  /** West of Ignác, beside the lower arch. */
  start: { x: 698, z: 602 },
  /** What the chapter asks for; V has done all of it, W the last quest as well. */
  past: [
    'quest.black_watch',
    'quest.ninth_voice',
    'quest.cold_footprints',
    'quest.man_at_the_stone',
    'quest.what_they_burn',
    'quest.three_things',
  ],
  ignac: { id: 'npc.hermit_ignac', x: 703, z: 604 },
  quest: {
    id: 'quest.last_ember',
    gold: 370,
    piece: 'item.keeper_armor',
    object: 'hlaska_bowl',
  },
  contract: { id: 'contract.kept_flame', gold: 260, ember: 'item.turquoise_ember', embers: 3 },
  up: { id: 'hlaska_up', at: { x: 707, z: 600 }, arrive: { x: 746, z: 613 }, castMs: 3_000 },
  down: { id: 'hlaska_down', at: { x: 746, z: 618.5 }, arrive: { x: 703, z: 600 }, castMs: 3_000 },
  encounter: {
    id: 'encounter.kept_flame',
    mob: 'mob.kept_flame',
    phases: 3,
    bowl: { x: 746, z: 603 },
    /** Beside the bowl: it is closed itself. */
    stand: { x: 746, z: 605 },
  },
} as const;

/** Near enough to use an arch (m; `use_radius_m` is 3). */
const AT_ARCH_M = 2;
/** Channel, jump and the first picture up there. */
const PORTAL_MS = 10_000;
const FIGHT_MS = 45_000;
/** The guardian stands where W could see him; so long nothing of him may reach it. */
const WATCH_MS = 16_000;
const LANDED_M = 2;

function freshSummitPlayer(label: string): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += String.fromCharCode(97 + randomInt(26));
  return {
    label,
    email: `e2e-summit-${label.toLowerCase()}-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Vrch${suffix}`,
    classId: 'class.warden',
  };
}

const { level, start, past, ignac, quest, contract, up, down, encounter } = SUMMIT_CONTENT;
export interface Way {
  id: string;
  at: Point;
  arrive: Point;
  castMs: number;
}

/** What a fight of one's own needs to be told: its id, its creature and where one begins it. */
export interface PrivateFight {
  id: string;
  mob: string;
  phases: number;
  stand: Point;
}

/** Beside an arch, where one can use it. */
const beside = ({ x, z }: Point, dx: number, dz: number): Point => ({ x: x + dx, z: z + dz });
export const FOOT_OF_ARCH = beside(up.at, -1.5, 0);
export const TOP_OF_ARCH = beside(down.at, 0, -1.5);

export async function go(joined: Joined, at: Point): Promise<void> {
  check(
    (await walkRoute(joined, [at])) === 'arrived',
    `${joined.zone.label} died on the way: ${describeOwn(joined)}`,
  );
  const own = ownPosition(joined);
  check(own && distance(own, at) < AT_ARCH_M, `${joined.zone.label}: ${describeOwn(joined)}`);
}

/** Through an arch it stands at: the channel, the jump, and no pause afterwards. */
export async function pass(joined: Joined, way: Way): Promise<void> {
  const { zone } = joined;
  await calmDown(joined);
  const before = zone.travelStates.length;
  const refusedBefore = zone.travelRejections.length;
  zone.portalUse(way.id);
  const began = await waitFor(
    `${zone.label}: ${way.id} begins`,
    TIMEOUTS.message,
    () => {
      const refused = zone.travelRejections[refusedBefore];
      check(!refused, `${zone.label}: ${way.id} refused: ${refused?.reason}`);
      return zone.travelStates.slice(before).find(({ message }) => message.to === way.id)?.message;
    },
    () => describeOwn(joined),
  );
  check(
    began.portal === true && began.castMs === way.castMs,
    `${zone.label}: ${JSON.stringify(began)}`,
  );
  await waitFor(
    `${zone.label} stands at the other end of ${way.id}`,
    PORTAL_MS,
    () => {
      const own = ownPosition(joined);
      return own && distance(own, way.arrive) < LANDED_M ? true : undefined;
    },
    () => describeOwn(joined),
  );
  const last = zone.travelStates.at(-1)?.message;
  check(!last?.cooldownMs, `${zone.label}: a portal left a cooldown: ${JSON.stringify(last)}`);
}

/** `encounter_start` that must be refused. */
export async function noFight(
  { zone }: Joined,
  reason: 'too_far' | 'not_needed',
  id: string = encounter.id,
): Promise<void> {
  const before = zone.encounter.rejections.length;
  zone.encounterStart(id);
  const answer = await waitFor(
    `${zone.label}: encounter_rejected ${reason}`,
    TIMEOUTS.message,
    () => zone.encounter.rejections[before],
  );
  check(answer.reason === reason, `${zone.label}: ${JSON.stringify(answer)}, expected ${reason}`);
}

/** Calls the creature of a fight (the guardian); returns the first state once it is in sight. */
export async function call(
  joined: Joined,
  fight: PrivateFight = encounter,
): Promise<EncounterStateMessage> {
  const { zone } = joined;
  await go(joined, fight.stand);
  await calmDown(joined);
  const before = zone.encounter.states.length;
  const refusedBefore = zone.encounter.rejections.length;
  zone.encounterStart(fight.id);
  const state = await waitFor(`${zone.label}: ${fight.mob} comes`, TIMEOUTS.message, () => {
    const refused = zone.encounter.rejections[refusedBefore];
    check(!refused, `${zone.label}: ${fight.id} refused: ${refused?.reason}`);
    return zone.encounter.states[before];
  });
  check(
    state.id === fight.id && state.phase === 1 && state.phases === fight.phases,
    `${zone.label}: ${JSON.stringify(state)}`,
  );
  await waitFor(
    `${zone.label} sees ${fight.mob}`,
    TIMEOUTS.visibility * 2,
    () => (zone.mob(state.mob)?.templateId === fight.mob ? true : undefined),
    () => describeMobs(zone),
  );
  return state;
}

/** One blow of the staff test mode ends him in any phase, once the prelude is over. */
export async function beat(joined: Joined, state: EncounterStateMessage): Promise<EncounterResult> {
  const { zone } = joined;
  let asked = 0;
  return waitFor(
    `${zone.label}: the fight is over`,
    FIGHT_MS,
    () => {
      const ended = zone.encounter.states.findLast(({ mob }) => mob === state.mob)?.result;
      if (ended) return ended;
      if (Date.now() - asked > 1_500) {
        asked = Date.now();
        zone.attack(state.mob);
      }
      return undefined;
    },
    () => `${JSON.stringify(zone.encounter.states.at(-1))}; ${describeMobs(zone)}`,
  );
}

/** Who else fights, as the client hears it: the last list. */
const fightersOf = ({ zone }: Joined) => zone.encounter.fighters.at(-1)?.entities ?? [];

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runSummit(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const started = Date.now();
  const open: Joined[] = [];
  let staff: Actor | undefined;
  log(`summit: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(meta.protocolVersion === PROTOCOL_VERSION, `server protocol v${meta.protocolVersion}`);
    const actorV = await prepareActor(http, freshSummitPlayer('V'), password, log);
    const actorW = await prepareActor(http, freshSummitPlayer('W'), password, log);
    await setCharacterPlace(actorV.character.id, { level, ...start });
    await setCharacterPlace(actorW.character.id, { level, ...start });
    await setQuestsDone(actorV.character.id, past);
    await setQuestsDone(actorW.character.id, [...past, quest.id]);
    await runModerationCli(['role', actorV.character.name, 'gm', '--operator', 'e2e']);
    staff = actorV;
    const v = await enter(baseUrl, 'V', actorV);
    open.push(v);
    const { zone } = v;
    // Ignác would speak of the fire instead.
    await restForeignFire(log);

    log('1. the arch sleeps, and the bowl is far');
    await go(v, FOOT_OF_ARCH);
    await calmDown(v);
    zone.portalUse(up.id);
    const locked = await waitFor(
      'V: the arch answers',
      TIMEOUTS.message,
      () => zone.travelRejections[0],
    );
    check(locked.reason === 'locked', `V: ${JSON.stringify(locked)}, expected locked`);
    await noFight(v, 'too_far');

    log('2. Ignác opens it; up, and the visit counts');
    await talk(v, ignac);
    await accept(zone, ignac, quest.id);
    zone.npcClose();
    await go(v, FOOT_OF_ARCH);
    await pass(v, up);
    await waitFor('V: the top counts', TIMEOUTS.message, () =>
      entryOf(zone, quest.id)?.stage === 1 ? true : undefined,
    );

    log('3. two on the top, one guardian, and only V sees him');
    const w = await join(baseUrl, 'W', actorW);
    open.push(w);
    await waitFor('W: open quest_log', TIMEOUTS.message * 2, () => w.zone.quest.view?.available);
    await go(w, FOOT_OF_ARCH);
    await pass(w, up);
    await go(w, encounter.stand);
    await noFight(w, 'not_needed');
    const fight = await call(v);
    await waitFor(
      'W: V fights something',
      TIMEOUTS.message * 2,
      () => (fightersOf(w).includes(v.self) ? true : undefined),
      () => JSON.stringify(w.zone.encounter.fighters),
    );
    // V stands still and is struck: his marks and numbers are what W must never hear of.
    const until = Date.now() + WATCH_MS;
    while (Date.now() < until) {
      check(!w.zone.mob(fight.mob), `W sees the guardian of V: ${describeMobs(w.zone)}`);
      await sleep(100);
    }

    log('4. one blow, won; the bowl takes the things');
    const result = await beat(v, fight);
    check(result === 'won', `V: the fight ended "${result}"`);
    await waitFor('V: the guardian counts', TIMEOUTS.message, () =>
      entryOf(zone, quest.id)?.stage === 2 ? true : undefined,
    );
    await waitFor('W: nobody fights any more', TIMEOUTS.message * 2, () =>
      fightersOf(w).length === 0 ? true : undefined,
    );
    const heard = w.zone.combatEvents.filter(
      ({ src, dst }) => src === fight.mob || dst === fight.mob,
    );
    check(heard.length === 0, `W heard ${JSON.stringify(heard.slice(0, 3))}`);
    const isHis = ({ source }: { source: number }) => source === fight.mob;
    check(zone.groundMarks.some(isHis), 'V: the guardian announced nothing in all the time');
    check(!w.zone.groundMarks.some(isHis), 'W saw a mark of the guardian of V');
    check(w.zone.encounter.states.length === 0, 'W: got the state of a foreign fight');
    await go(v, encounter.stand);
    await calmDown(v);
    const reason = await useObject(zone, quest.object);
    check(reason === 'done', `V: ${quest.object} ended with "${reason}"`);

    log('5. down again; Ignác pays gold and the big piece, no XP');
    await go(v, TOP_OF_ARCH);
    await pass(v, down);
    await talk(v, ignac);
    const goldBefore = bagOf(zone).currency;
    const gainsBefore = zone.xpGains.length;
    const paid = await handIn(zone, ignac, quest.id);
    check(paid.xp === 0 && paid.currency === quest.gold, `V: ${JSON.stringify(paid)}`);
    check(
      bagOf(zone).currency === goldBefore + quest.gold &&
        quantityOf(bagOf(zone), quest.piece) === 1,
      `V: ${bagOf(zone).currency} gold, ${quantityOf(bagOf(zone), quest.piece)} ${quest.piece}`,
    );
    check(zone.xpGains.length === gainsBefore, `V: ${quest.id} gave XP`);
    zone.npcClose();
    await sleep(1_000);
    await talk(v, ignac);
    const greeting = zone.npc.dialogues.at(-1)?.textKey;
    check(greeting === 'npc_text.hermit_ignac.after', `V: Ignác says ${greeting}`);

    log('6. his contract: the guardian once more, three embers');
    await accept(zone, ignac, contract.id);
    zone.npcClose();
    await go(v, FOOT_OF_ARCH);
    await pass(v, up);
    const again = await beat(v, await call(v));
    check(again === 'won', `V: the second fight ended "${again}"`);
    await go(v, TOP_OF_ARCH);
    await pass(v, down);
    await talk(v, ignac);
    const embersBefore = quantityOf(bagOf(zone), contract.ember);
    const reward = await handIn(zone, ignac, contract.id);
    check(reward.currency === contract.gold, `V: ${JSON.stringify(reward)}`);
    check(
      quantityOf(bagOf(zone), contract.ember) === embersBefore + contract.embers,
      `V: ${quantityOf(bagOf(zone), contract.ember)} embers, had ${embersBefore}`,
    );

    for (const { zone: own } of open)
      check(own.errors.length === 0, `${own.label}: ${JSON.stringify(own.errors)}`);
    log(`summit: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    for (const { zone } of open) await zone.leaveQuietly();
    if (staff) {
      await runModerationCli(['role', staff.character.name, 'player', '--operator', 'e2e']).catch(
        (error: unknown) => log(`  cleanup: ${String(error)}`),
      );
    }
  }
}
