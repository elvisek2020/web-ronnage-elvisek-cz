/**
 * R2.2 scenario `ashfolk` (docs/milestones/R2.md §14.2) through the public entrypoint: the camps of the Popeláři and the first three
 * quests of chapter 7. One fresh verified warden of level 20 gets the story before the chapter written into the test
 * database and joins in the camp U Hlásky.
 *
 * 1. Blanka greets, Drahomíra gives `quest.cold_footprints`: the foot of Černá Hláska, then three cold fires round the camp, which
 *    can be reached without being seen by anybody.
 * 2. `quest.man_at_the_stone`: the talk with Ignác counts. One of a pair is hit: exactly the two of it come, and one of them casts
 *    what it announces (`MobState.casting`).
 * 3. Six people and four of their scarves (from the ground, by the drop that only they have), the hand-in at Ignác takes the scarves.
 * 4. `quest.what_they_burn`: four things on the edges of Jižní ohniště, the talk with Blanka, and Ignác's last word afterwards.
 *
 * No XP anywhere, the gold of every hand-in exactly once. Needs the mail sink, the moderation and events CLIs and the test database, see
 * tools/e2e/README.md. Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { API_ROUTES, MetaResponseSchema, PROTOCOL_VERSION } from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { restForeignFire } from './chain-scenario';
import { runModerationCli } from './chat-scenario';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { gmOk } from './events-scenario';
import { E2eHttp, expectOk } from './http';
import { quantityOf } from './inventory';
import type { E2eOptions } from './m1';
import { ownPosition, prepareActor, type Actor, type Joined } from './m2';
import { describeMobs, describeOwn, walkRoute } from './m3';
import { distance, type Point } from './movement';
import {
  accept,
  bagOf,
  calmDown,
  enter,
  entryOf,
  handIn,
  hunt,
  talk,
  useObject,
} from './quest-scenario';
import { setCharacterPlace, setQuestsDone } from './test-db';
import type { ZoneClient } from './zone';

/** Content the scenario relies on (ashfolk.test.ts compares it with the YAML). */
export const ASHFOLK_CONTENT = {
  level: 20,
  start: { x: 830, z: 748 },
  /** What the greetings and the chapter ask for. */
  past: ['quest.black_watch', 'quest.ninth_voice'],
  drahomira: { id: 'npc.warden_drahomira', x: 829, z: 737 },
  blanka: { id: 'npc.runaway_blanka', x: 836.5, z: 749.2 },
  ignac: { id: 'npc.hermit_ignac', x: 703, z: 604 },
  people: [
    'mob.ash_stoker',
    'mob.ash_smoker',
    'mob.ash_shieldbearer',
    'mob.ash_brander',
    'mob.ash_bellringer',
    'mob.ash_master',
  ],
  footprints: {
    id: 'quest.cold_footprints',
    gold: 520,
    /** At the foot of the rock, inside the area `black_watch`. */
    foot: { x: 704, z: 598 },
    object: 'cold_fire_pit',
    points: [
      { x: 673, z: 634 },
      { x: 653, z: 668.5 },
      { x: 693.5, z: 653 },
    ],
    /** The way to each of them that keeps out of sight: round the camp, not through it. */
    ways: [
      [],
      [
        { x: 645, z: 640 },
        { x: 644, z: 660 },
      ],
      [
        { x: 655, z: 684 },
        { x: 690, z: 682 },
      ],
    ],
  },
  stone: {
    id: 'quest.man_at_the_stone',
    gold: 760,
    scarf: 'item.sooty_scarf',
    scarves: 4,
    kills: 6,
  },
  /** The pair of the main camp one meets from the east: a shield and a brander stand in the south-west, these two do not mark. */
  pair: {
    at: { x: 666, z: 662 },
    way: [
      { x: 645, z: 632 },
      { x: 646, z: 668 },
    ],
    outside: { x: 655, z: 672 },
    mobs: ['mob.ash_shieldbearer', 'mob.ash_brander'],
    casts: ['skill.ash_rush', 'skill.ash_brand'],
  },
  burnt: {
    id: 'quest.what_they_burn',
    /** East of Jižní ohniště, out of sight. */
    before: { x: 688, z: 966 },
    gold: 680,
    things: [
      { object: 'burnt_ring', goal: 'c', x: 668.5, z: 974 },
      { object: 'burnt_letter', goal: 'a', x: 651.5, z: 992 },
      { object: 'burnt_toy', goal: 'b', x: 663.5, z: 995 },
      { object: 'burnt_board', goal: 'd', x: 648, z: 980 },
    ],
  },
} as const;

/** Both of a pair come within a second or two of the first blow; a third one would too. */
const JOIN_MS = 5_000;
const CAST_MS = 30_000;
const WALK_MS = 90_000;
/** Near enough to strike, too far to be seen (m). */
const BLOW_FROM_M = 24;
const CLEAR_MS = 45_000;
/** Near enough to use a thing (m; `use_radius_m` is 3). */
const AT_THING_M = 2;
/** Nobody was after the player for this long. */
const QUIET_MS = 1_500;
/** Scarves lie where somebody ran away, sometimes there is none. */
const SCARVES_MS = 420_000;

function freshAshfolkPlayer(): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += String.fromCharCode(97 + randomInt(26));
  return {
    label: 'P',
    email: `e2e-ashfolk-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Pop${suffix}`,
    classId: 'class.warden',
  };
}

const isPopelar = (templateId: string) => ASHFOLK_CONTENT.people.some((id) => id === templateId);
/** A few steps before somebody: far enough for a click, near enough to be there. */
const beside = ({ x, z }: Point): Point => ({ x: x - 6, z });
const greeting = (zone: ZoneClient) => zone.npc.dialogues.at(-1)?.textKey;

/** Fights the player: strikes at it, or casts right now (a cast ends the plain blows, so `targetId` is 0 meanwhile). */
export const isAfter = (
  mob: { dead: boolean; targetId: number; casting: string },
  self: number,
): boolean => !mob.dead && (mob.targetId === self || mob.casting !== '');

/** Everybody of the band who is after the player. */
const after = ({ zone, self }: Joined) =>
  zone.mobs().filter((mob) => isAfter(mob, self) && isPopelar(mob.templateId));

/** Beats whoever is after the player, beasts of the waste too: nobody rests or uses anything in a fight. */
async function fendOff(joined: Joined): Promise<string[]> {
  const { zone, self } = joined;
  const seen = new Map<number, string>();
  let quietSince = Date.now();
  let asked = 0;
  await waitFor(
    `${zone.label}: nobody is after it any more`,
    CLEAR_MS,
    () => {
      const enemies = zone.mobs().filter((mob) => isAfter(mob, self));
      for (const { id, templateId } of enemies) seen.set(id, templateId);
      if (enemies.length > 0) quietSince = Date.now();
      if (enemies[0] && Date.now() - asked > 1_500) {
        asked = Date.now();
        zone.attack(enemies[0].id);
      }
      return Date.now() - quietSince > QUIET_MS ? true : undefined;
    },
    () => describeMobs(zone),
  );
  return [...seen.values()];
}

/** Walks there and gets rid of whoever followed; returns the templates of those. */
async function go(joined: Joined, ...points: readonly Point[]): Promise<string[]> {
  check(
    (await walkRoute(joined, points)) === 'arrived',
    `${joined.zone.label} died on the way: ${describeOwn(joined)}`,
  );
  return fendOff(joined);
}

/** Drives everybody of the band away who lives at a place, from a distance: nobody interrupts what happens there afterwards. */
async function clearAround(joined: Joined, at: Point): Promise<void> {
  const { zone } = joined;
  const own = () => ownPosition(joined) ?? { x: Infinity, z: Infinity };
  if (distance(own(), at) > BLOW_FROM_M) {
    zone.moveTo(at.x, at.z, true);
    await waitFor(
      `${zone.label} comes near (${at.x}, ${at.z})`,
      WALK_MS,
      () => (distance(own(), at) <= BLOW_FROM_M ? true : undefined),
      () => describeOwn(joined),
    );
  }
  const living = () =>
    zone
      .mobs()
      .filter(
        (mob) =>
          !mob.dead &&
          isPopelar(mob.templateId) &&
          (distance(mob, at) < 9 || isAfter(mob, joined.self)),
      );
  let asked = 0;
  await waitFor(
    `${zone.label}: nobody is left at (${at.x}, ${at.z})`,
    CLEAR_MS,
    () => {
      const [next] = living();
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

/** Uses a thing; returns who came on the way there. */
async function use(
  joined: Joined,
  object: string,
  at: Point,
  way: readonly Point[] = [],
): Promise<string[]> {
  const followers = await go(joined, ...way, at);
  await calmDown(joined);
  // Whoever had to be fended off led it away from the thing.
  const isAway = () =>
    distance(ownPosition(joined) ?? { x: Infinity, z: Infinity }, at) > AT_THING_M;
  for (let tries = 0; isAway(); tries += 1) {
    check(
      tries < 5,
      `${joined.zone.label}: never left alone at ${object}: ${followers.join(', ')}`,
    );
    followers.push(...(await go(joined, at)));
    await calmDown(joined);
  }
  const reason = await useObject(joined.zone, object);
  check(reason === 'done', `${joined.zone.label}: ${object} ended with "${reason}"`);
  return followers;
}

/** Hands a quest in and checks that it pays its gold and no XP. */
async function paid(
  { zone }: Joined,
  person: { id: string } & Point,
  questId: string,
  gold: number,
): Promise<void> {
  const before = bagOf(zone).currency;
  const xpBefore = zone.xpGains.length;
  const done = await handIn(zone, person, questId);
  check(done.xp === 0 && done.currency === gold, `${zone.label}: ${JSON.stringify(done)}`);
  check(
    bagOf(zone).currency === before + gold,
    `${zone.label}: ${bagOf(zone).currency} gold after ${questId}, expected ${before + gold}`,
  );
  check(zone.xpGains.length === xpBefore, `${zone.label}: ${questId} gave XP`);
}

/** One of the pair is hit: the two of it come, nobody else, and one of them announces an attack. */
async function onePair(joined: Joined, log: (line: string) => void): Promise<void> {
  const { zone, self } = joined;
  const { pair } = ASHFOLK_CONTENT;
  // Endless health, but ordinary blows: the pair has to live long enough to cast.
  await gmOk(zone, { cmd: 'super_mode', speed: true, health: true, oneHit: false });
  await go(joined, ...pair.way, pair.outside);
  const isOfPair = (id: string) => pair.mobs.some((mob) => mob === id);
  const first = await waitFor(
    'P sees the pair',
    TIMEOUTS.message * 2,
    () =>
      zone
        .mobs()
        .filter((mob) => !mob.dead && isOfPair(mob.templateId))
        .sort((a, b) => distance(a, pair.at) - distance(b, pair.at))[0],
    () => describeMobs(zone),
  );
  // Everybody who was after the player since the first blow: between two casts one of them is easily missed.
  const came = new Map<number, string>();
  let cast = '';
  const since = Date.now();
  zone.attack(first.id);
  await waitFor(
    'P: both of the pair come and one of them announces an attack',
    CAST_MS,
    () => {
      for (const { id, templateId, casting } of after(joined)) {
        came.set(id, templateId);
        if (pair.casts.some((skill) => skill === casting))
          cast ||= `${templateId} casts ${casting}`;
      }
      return came.size > 1 && cast !== '' && Date.now() - since > JOIN_MS ? true : undefined;
    },
    () => `${[...came.values()].join(', ')}, cast "${cast}"; ${describeMobs(zone)}`,
  );
  const attackers = [...came.values()];
  check(
    attackers.length === 2 && attackers.every(isOfPair),
    `P: ${attackers.join(', ')} are after #${self}, expected ${pair.mobs.join(' and ')}`,
  );
  log(`  ${attackers.join(' and ')} came, ${cast}`);
  await gmOk(zone, { cmd: 'super_mode', speed: true, health: true, oneHit: true });
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runAshfolk(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const started = Date.now();
  const { drahomira, blanka, ignac, people, footprints, stone, burnt, past, level, start } =
    ASHFOLK_CONTENT;
  let actor: Actor | undefined;
  let joined: Joined | undefined;
  let roleGranted = false;
  log(`ashfolk: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(meta.protocolVersion === PROTOCOL_VERSION, `server protocol v${meta.protocolVersion}`);
    actor = await prepareActor(http, freshAshfolkPlayer(), e2ePassword(), log);
    await setCharacterPlace(actor.character.id, { level, ...start });
    await setQuestsDone(actor.character.id, past);
    await runModerationCli(['role', actor.character.name, 'gm', '--operator', 'e2e']);
    roleGranted = true;
    const p = await enter(baseUrl, 'P', actor);
    joined = p;
    // R2.3: five minutes in the waste would wake the chain, and Ignác would speak of the fire.
    await restForeignFire(log);
    const { zone } = p;

    log('1. Blanka greets; three cold fires round the camp, seen by nobody');
    await talk(p, blanka);
    check(greeting(zone) === 'npc_text.runaway_blanka.first', `P: Blanka says ${greeting(zone)}`);
    await talk(p, drahomira);
    await accept(zone, drahomira, footprints.id);
    await go(p, footprints.foot);
    await waitFor('P: the foot of Hláska counts', TIMEOUTS.message, () =>
      entryOf(zone, footprints.id)?.stage === 1 ? true : undefined,
    );
    for (const [i, point] of footprints.points.entries()) {
      const followers = await use(p, footprints.object, point, footprints.ways[i]);
      check(!followers.some(isPopelar), `P was seen at the cold fire by ${followers.join(', ')}`);
    }
    await go(p, start);
    await talk(p, drahomira);
    await paid(p, drahomira, footprints.id, footprints.gold);

    log('2. Ignác counts; one is hit and the two of the pair come');
    await accept(zone, drahomira, stone.id);
    await go(p, beside(ignac));
    await talk(p, ignac);
    check(greeting(zone) === 'npc_text.hermit_ignac.first', `P: Ignác says ${greeting(zone)}`);
    await waitFor('P: the talk with Ignác counts', TIMEOUTS.message, () =>
      entryOf(zone, stone.id)?.stage === 1 ? true : undefined,
    );
    await onePair(p, log);

    log('3. six people and four scarves; Ignác takes the scarves');
    zone.setAutoLoot(true);
    const scarves = () => quantityOf(bagOf(zone), stone.scarf);
    await hunt(p, people, () => (entryOf(zone, stone.id)?.counts.b ?? 0) >= stone.kills);
    const deadline = Date.now() + SCARVES_MS;
    let [asked, struck] = [0, 0];
    while (scarves() < stone.scarves) {
      check(Date.now() < deadline, `P: ${scarves()} scarves only`);
      const own = ownPosition(p);
      const next = zone
        .mobs()
        .filter((mob) => !mob.dead && isPopelar(mob.templateId))
        .sort((a, b) => (own ? distance(a, own) - distance(b, own) : 0))[0];
      if (Date.now() - asked > 1_000) {
        asked = Date.now();
        // What fell a few steps away; a refusal only means that nothing lies there.
        zone.lootPickupNearest();
      }
      if (next && Date.now() - struck > 5_000) {
        struck = Date.now();
        zone.attack(next.id);
      }
      await sleep(250);
    }
    await go(p, beside(ignac));
    await talk(p, ignac);
    const had = scarves();
    await paid(p, ignac, stone.id, stone.gold);
    check(
      scarves() === had - stone.scarves,
      `P: ${scarves()} scarves after the hand-in, had ${had}`,
    );

    log('4. four things from Jižní ohniště, Blanka, and Ignác looks up');
    await accept(zone, ignac, burnt.id);
    await go(p, burnt.before);
    for (const { object, goal, ...at } of burnt.things) {
      await clearAround(p, at);
      await use(p, object, at);
      await waitFor(`P: ${object} counts`, TIMEOUTS.message, () =>
        entryOf(zone, burnt.id)?.stage === 1 || entryOf(zone, burnt.id)?.counts[goal] === 1
          ? true
          : undefined,
      );
    }
    await go(p, start);
    await talk(p, blanka);
    check(greeting(zone) === 'npc_text.runaway_blanka.quest', `P: Blanka says ${greeting(zone)}`);
    await go(p, beside(ignac));
    await talk(p, ignac);
    await paid(p, ignac, burnt.id, burnt.gold);
    zone.npcClose();
    await sleep(1_000);
    await talk(p, ignac);
    check(greeting(zone) === 'npc_text.hermit_ignac.quest', `P: Ignác says ${greeting(zone)}`);

    check(zone.errors.length === 0, `${zone.label}: ${JSON.stringify(zone.errors)}`);
    check(ownPosition(p) !== undefined, 'P: gone at the end');
    log(`ashfolk: all checks passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    await joined?.zone.leaveQuietly();
    if (roleGranted && actor) {
      await runModerationCli(['role', actor.character.name, 'player', '--operator', 'e2e']).catch(
        (error: unknown) => log(`  cleanup: ${String(error)}`),
      );
    }
  }
}
