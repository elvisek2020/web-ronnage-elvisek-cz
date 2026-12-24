/**
 * M4.19 scenario `fame` (docs/milestones/M4.19.md §7, ADR 0065): „Síň slávy“ through `GET /api/hall-of-fame`
 * on two fresh accounts, at most a bit over a minute (the numbers are computed once a minute). The window opens at
 * the totems of the settlements, so the last step goes to one like the client does.
 *
 * 1. Refused: no token 401, a broken character id 400.
 * 2. The three boards: order, ranks and length; no e-mail and no id in the answer.
 * 3. A fresh character appears with the next numbers: level 1, no place among quests and discoveries.
 * 4. A stranger does not learn the place of a foreign character.
 * 5. From the spawn to the totem of Lipovec: the post itself is no ground, the character stops before it within the
 *    reach of the window and reads the names there, still in the game.
 */
import {
  API_ROUTES,
  HALL_OF_FAME_BOARDS,
  HALL_OF_FAME_LIMITS,
  type HallOfFameBoard,
  type HallOfFameResponse,
  HallOfFameResponseSchema,
  type HallOfFameRow,
} from '@ronnage/protocol';
import { ensureCharacter, loginOrRegister } from './api';
import { check, sleep } from './assert';
import { e2ePassword } from './config';
import { freshDeletePlayers } from './delete';
import { E2eHttp, expectError, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, ownPosition, requestMove, type Actor, type Joined } from './m2';
import { distance, walkGoal, type Point } from './movement';
import { walkTo } from './town-walk';

const ROUTE = API_ROUTES.hallOfFame;
/** The route allows 20 reads a minute and account. */
const READ_EVERY_MS = 7_000;

/** The totem of Lipovec (tools/map-gen/src/totems.ts, checked against the map in ./fame.test.ts). */
export const LIPOVEC_TOTEM: Point = { x: 74, z: 143 };
/** The client opens the window this near (`balance.npc.talk_range_m`) and stops the walk this far from the post (m). */
const REACH_M = 2.5;
const BESIDE_M = 1.5;

/** What the board is ordered by: greater = better. */
const resultOf: Record<HallOfFameBoard, (row: HallOfFameRow) => number> = {
  level: ({ level, xpPct }) => level * 1000 + xpPct,
  quests: ({ quests }) => quests,
  discoveries: ({ discoveries }) => discoveries,
};

/** What is wrong with the boards (empty = fine). Pure. */
export function fameProblems({ boards, total }: HallOfFameResponse): string[] {
  const problems: string[] = [];
  for (const id of HALL_OF_FAME_BOARDS) {
    const rows = boards[id];
    const most = Math.min(HALL_OF_FAME_LIMITS.top, total);
    if (rows.length > most) problems.push(`${id}: ${rows.length} rows, at most ${most}`);
    rows.forEach((row, index) => {
      const before = rows[index - 1];
      if (row.rank > index + 1 || row.rank < (before?.rank ?? 1)) {
        problems.push(`${id}: row ${index + 1} has the rank ${row.rank}`);
      }
      if (before && resultOf[id](row) > resultOf[id](before)) {
        problems.push(`${id}: row ${index + 1} is better than the one above it`);
      }
      if (id !== 'level' && resultOf[id](row) === 0) problems.push(`${id}: ${row.name} has none`);
    });
  }
  return problems;
}

/** The boards as the account of `bearer` gets them, checked. */
export async function readFame(
  http: E2eHttp,
  bearer: string,
  characterId?: string,
): Promise<HallOfFameResponse> {
  const query = characterId === undefined ? '' : `?character=${characterId}`;
  const answer = await http.get(`${ROUTE}${query}`, { bearer });
  const fame = expectOk(answer, 200, HallOfFameResponseSchema);
  const problems = fameProblems(fame);
  check(problems.length === 0, `hall of fame: ${problems.slice(0, 3).join('; ')}`);
  return fame;
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runFame(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const players = freshDeletePlayers();

  log(`fame: ${baseUrl}`);
  log('1. refusals: no token 401, a broken character id 400');
  expectError(await http.get(ROUTE), 401, 'unauthorized');
  const owner = await loginOrRegister(http, players.a, password, log);
  const broken = await http.get(`${ROUTE}?character=1`, { bearer: owner.accessToken });
  expectError(broken, 400, 'invalid_request');

  log('2. the boards: order, ranks, length, nothing private');
  const character = await ensureCharacter(http, owner, players.a, log);
  const raw = await http.get(ROUTE, { bearer: owner.accessToken });
  check(
    !/@|"\w*(account|email)\w*":/i.test(JSON.stringify(raw.body)),
    'the answer names an account or an e-mail',
  );
  const first = await readFame(http, owner.accessToken);
  check(first.own === null, 'an own place without a character');

  log('3. the fresh character appears with the next numbers');
  const deadline = Date.now() + (HALL_OF_FAME_LIMITS.cacheS + 15) * 1000;
  let fame = await readFame(http, owner.accessToken, character.id);
  while (!fame.own && Date.now() < deadline) {
    await sleep(READ_EVERY_MS);
    fame = await readFame(http, owner.accessToken, character.id);
  }
  const { own, total } = fame;
  check(own, 'the character is not there after a refresh');
  check(
    own.level?.name === character.name && own.level.level === 1,
    `own place ${JSON.stringify(own.level)}`,
  );
  check(own.quests === null && own.discoveries === null, 'a place for quests or discoveries');
  log(`  place ${own.level.rank} of ${total}`);

  log('4. a stranger does not learn it');
  const stranger = await loginOrRegister(http, players.b, password, log);
  const seen = await readFame(http, stranger.accessToken, character.id);
  check(seen.own === null, 'the place of a foreign character');

  log('5. at the totem of Lipovec');
  const actor: Actor = { player: players.a, session: owner, character };
  const joined = await join(baseUrl, players.a.label, actor);
  try {
    await readAtTotem(joined);
    const read = await readFame(http, owner.accessToken, character.id);
    check(
      read.own?.level?.name === character.name,
      'the names at the totem miss the own character',
    );
    check(ownPosition(joined), 'the character left the game while reading');
  } finally {
    await joined.zone.leave();
  }
}

/** The walk of the client: up beside the post, on the side the character comes from. */
async function readAtTotem(joined: Joined): Promise<void> {
  const into = await requestMove(joined, LIPOVEC_TOTEM);
  // The server refuses a closed goal or ends beside it, never in the post.
  if (into.path) {
    const off = distance(walkGoal(into.path), LIPOVEC_TOTEM);
    check(off > 0.5, `a walk into the totem ends ${off.toFixed(2)} m from its middle`);
  }
  const from = ownPosition(joined);
  check(from, 'no own position');
  const away = distance(from, LIPOVEC_TOTEM);
  const side = (a: number, b: number) => a + ((b - a) / away) * BESIDE_M;
  const beside = { x: side(LIPOVEC_TOTEM.x, from.x), z: side(LIPOVEC_TOTEM.z, from.z) };
  await walkTo(joined, beside, 'the totem');
  const own = ownPosition(joined);
  const off = own ? distance(own, LIPOVEC_TOTEM) : Number.POSITIVE_INFINITY;
  check(off <= REACH_M, `the character stands ${off.toFixed(2)} m from the totem`);
}
