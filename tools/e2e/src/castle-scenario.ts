/**
 * H1 scenario `castle` (docs/milestones/H1.md §10) through the public entrypoint: what the castle promises to everybody. A guest of level 1 walks from Lipovec
 * to the castle Strážov, all the way in it and up the tower, and nobody touches him. Needs a server that takes guests (GUESTS_MAX), nothing else: no mail sink,
 * no database, no CLI. About five minutes, nearly all of it is the walk.
 *
 * 1. A new guest walks the way on which no creature sees him to the outer gate; at the foot of the rock he has discovered nothing yet.
 * 2. Behind the gate the castle is discovered, once; over the bridge into the court.
 * 3. Kunhuta greets him as somebody new, Nikdo is mentioned, and she has no work for level 1.
 * 4. Up the grand stairs through both upper rooms to the walls, round to the eastern wall and up the tower.
 * 5. Not one blow the whole time, no death; he comes back to the place where he left.
 */
import { API_ROUTES, GuestResponseSchema, MetaResponseSchema } from '@ronnage/protocol';
import { check, sleep, waitFor } from './assert';
import { TIMEOUTS } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, type Joined } from './m2';
import { describeOwn, walkRoute } from './m3';
import { distance, type Point } from './movement';

/** Content the scenario relies on (castle.test.ts compares it with the plan, the zone and the creatures). */
export const CASTLE_CONTENT = {
  area: 'strazov',
  discoverXp: 600,
  kunhuta: { id: 'npc.keykeeper_kunhuta', x: 976, z: 512 },
  greeting: 'npc_text.keykeeper_kunhuta.first',
  /** The first quest of hers opens here. */
  questsFrom: 14,
  /** Lipovec → Návrší → Rákosná → Sedlo → Pobořená brána → the outer gate: nobody who attacks sees any of it. */
  toGate: [
    { x: 61, z: 141 },
    { x: 128, z: 136 },
    { x: 203, z: 211 },
    { x: 273, z: 277 },
    { x: 348, z: 350 },
    { x: 398, z: 394 },
    { x: 404, z: 392 },
    { x: 479, z: 383 },
    { x: 514, z: 378 },
    { x: 548, z: 380 },
    { x: 584, z: 392 },
    { x: 604, z: 404 },
    { x: 679, z: 451 },
    { x: 753, z: 459 },
    { x: 788, z: 463 },
    { x: 792, z: 479 },
    { x: 826, z: 543 },
    { x: 883, z: 600 },
    { x: 895, z: 590 },
    { x: 899, z: 589 },
  ],
  toCourt: [
    { x: 940, z: 586 },
    { x: 954, z: 578 },
    { x: 954, z: 540 },
  ],
  toKitchen: [
    { x: 964, z: 522 },
    { x: 964, z: 516 },
    { x: 976, z: 515 },
  ],
  /** Hall → vestibule → grand stairs → chamber → library → the northern wall → the eastern one → round the tower to its top. */
  toTower: [
    { x: 960, z: 516 },
    { x: 954, z: 515.5 },
    { x: 954, z: 511 },
    { x: 942, z: 511 },
    { x: 932.5, z: 511 },
    { x: 932.5, z: 501 },
    { x: 988, z: 501 },
    { x: 988, z: 538 },
    { x: 973.8, z: 539.3 },
    { x: 973.7, z: 530.1 },
    { x: 980, z: 533 },
  ],
} as const satisfies Record<string, unknown>;

/** He is on the way for four minutes; so long after the last step nothing may have followed him. */
const QUIET_MS = 3_000;
const STANDS_M = 1.5;

async function go(joined: Joined, route: readonly Point[]): Promise<void> {
  check(
    (await walkRoute(joined, route)) === 'arrived',
    `the guest died on the way: ${describeOwn(joined)}`,
  );
}

/** Nobody has touched him so far. */
function checkUnhurt({ zone, self }: Joined, where: string): void {
  const blows = zone.combatEvents.filter(({ dst }) => dst === self);
  check(blows.length === 0, `${where}: ${JSON.stringify(blows.slice(0, 3))}`);
  check(zone.deaths.length === 0, `${where}: he died`);
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runCastle(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const { area, discoverXp, greeting, kunhuta, toCourt, toGate, toKitchen, toTower } =
    CASTLE_CONTENT;
  const http = new E2eHttp(baseUrl);
  const open: Joined[] = [];
  log(`castle: ${baseUrl}`);
  const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
  if (meta.guests?.open !== true) {
    log('castle: skipped, the server takes no guests');
    return;
  }
  try {
    const wanted = { classId: 'class.warden' };
    const guest = expectOk(
      await http.post(API_ROUTES.guest, { json: wanted, csrf: true }),
      201,
      GuestResponseSchema,
    );
    const { accessToken, character } = guest;
    const enter = async () => {
      const actor = { session: { accessToken }, character } as Parameters<typeof join>[2];
      const joined = await join(baseUrl, 'guest', actor);
      open.push(joined);
      return joined;
    };
    let g = await enter();
    const found = () =>
      g.zone.discoveryFound.filter(({ kind, id }) => kind === 'landmark' && id === area);

    log(`1. ${character.name}, level ${character.level}, walks from Lipovec to the outer gate`);
    await go(g, toGate);
    checkUnhurt(g, 'on the way');
    check(found().length === 0, 'the castle was discovered before its gate');

    log('2. through the gate and over the bridge into the court');
    await go(g, toCourt);
    await waitFor('the castle is discovered', TIMEOUTS.message, () => found()[0]);
    check(found().length === 1 && found()[0]!.xp === discoverXp, JSON.stringify(found()));

    log('3. Kunhuta in her kitchen');
    await go(g, toKitchen);
    g.zone.npcInteract(kunhuta.id);
    const words = await waitFor('npc_dialogue of Kunhuta', TIMEOUTS.message, () => {
      const refused = g.zone.npc.rejected.at(-1);
      check(!refused, `Kunhuta does not talk: ${JSON.stringify(refused)}`);
      return g.zone.npc.dialogues.at(-1);
    });
    check(words.textKey === greeting, `Kunhuta says ${words.textKey}`);
    g.zone.npcClose();

    log('4. up the grand stairs, over the walls and round the tower to its top');
    await go(g, toTower);
    const top = toTower.at(-1)!;
    await sleep(QUIET_MS);
    checkUnhurt(g, 'in the castle');
    check(found().length === 1, 'the castle was discovered twice');

    log('5. he leaves and comes back to the top of the tower');
    await g.zone.leave();
    g = await enter();
    const own = await waitFor('his place', TIMEOUTS.visibility, () => ownPosition(g));
    check(distance(own, top) < STANDS_M, `he woke at ${JSON.stringify(own)}`);
    log('castle: OK');
  } finally {
    await Promise.allSettled(open.map(({ zone }) => zone.leave()));
  }
}
