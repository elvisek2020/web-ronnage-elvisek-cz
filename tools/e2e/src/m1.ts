/**
 * M1 end-to-end scenario through the public entrypoint (docs/milestones/M1.md §10.3). M4.9
 * step 3b: account A fills its character slots (`maxCharacters` 3) with random letters-only names,
 * the next creation answers `409 character_limit_reached {max: 3}`, and A joins with its second
 * character.
 * Pure of console output; `cli.ts` prints. Fails fast: the first failed check rejects with a
 * descriptive E2eError. Tokens, cookies and the password never appear in messages.
 */
import {
  API_ROUTES,
  ERROR_CODES,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  SessionResponseSchema,
  type CharacterSummary,
  type PlayerStateView,
} from '@ronnage/protocol';
import {
  ensureCharacter,
  expectClearedRefreshCookie,
  expectRefreshCookie,
  fillCharacterSlots,
  loginOrRegister,
  type E2eSession,
} from './api';
import { E2eError, check, sleep, waitFor } from './assert';
import { E2E_PLAYERS, TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectError, expectOk, expectStatus } from './http';
import { pathLength } from './movement';
import { expectJoinRejected, joinOptions, joinZone, type ZoneClient } from './zone';

export interface E2eOptions {
  /** Public entrypoint, e.g. http://127.0.0.1:8080 (nginx) or http://127.0.0.1:5173 (Vite). */
  baseUrl: string;
  log: (line: string) => void;
}

/** Float32 state fields vs. float64 saved positions. */
const POSITION_EPSILON = 1e-3;

/** M4.9: content/balance.yaml `character.max_per_account` (checked by m1.test.ts). */
export const M1_MAX_CHARACTERS = 3;

interface Actor {
  player: E2ePlayer;
  session: E2eSession;
  character: CharacterSummary;
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runM1(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];

  log(`m1: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    // 1. Health and meta ---------------------------------------------------------------
    log('1. health + meta');
    const health = await http.get('/health');
    expectStatus(health, 200);
    const healthStatus = (health.body as { status?: unknown } | null)?.status;
    check(healthStatus === 'ok', `GET /health: status ${String(healthStatus)}, expected ok`);
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const classIds = meta.classes.map((c) => c.id);
    for (const player of Object.values(E2E_PLAYERS)) {
      check(
        classIds.includes(player.classId),
        `GET ${API_ROUTES.meta}: class ${player.classId} missing (classes: ${classIds.join(', ')})`,
      );
    }
    log(`  server ${meta.serverVersion}, classes ${classIds.join(', ')}`);

    // 2.-3. Accounts and characters ----------------------------------------------------
    log('2. accounts (login, register when missing) + 3. characters');
    expectError(await http.get(API_ROUTES.characters), 401, 'unauthorized');
    const a = await prepareActor(http, E2E_PLAYERS.a, password, log);
    const b = await prepareActor(http, E2E_PLAYERS.b, password, log);
    check(a.character.id !== b.character.id, 'A and B share a character id');

    // 3b. More characters (M4.9) -------------------------------------------------------
    log(`3b. more characters on A (up to ${M1_MAX_CHARACTERS}), then character_limit_reached`);
    const filled = await fillCharacterSlots(http, a.session, a.player, M1_MAX_CHARACTERS, log);
    check(
      filled.characters[0]?.id === a.character.id,
      `A: the first character is ${filled.characters[0]?.name}, expected ${a.character.name}`,
    );
    const second = filled.characters[1];
    check(second, 'A: no second character after filling the slots');
    log(
      `  A: ${filled.characters.length}/${filled.maxCharacters} characters (${filled.created} created now), 409 at the limit`,
    );
    const zoneSecond = track(
      open,
      await joinZone(
        baseUrl,
        'A (second character)',
        joinOptions(a.session.accessToken, second.id),
      ),
    );
    const readySecond = await zoneSecond.ready();
    check(
      readySecond.welcome.zone.id === second.zoneId,
      `A (second character): welcome.zone.id ${readySecond.welcome.zone.id}, expected ${second.zoneId}`,
    );
    await waitFor(
      'A (second character) sees itself',
      TIMEOUTS.visibility,
      () => zoneSecond.player(readySecond.self)?.name === second.name,
      () => zoneSecond.describe(),
    );
    await zoneSecond.leave();
    log(`  A joined with the second character ${second.name} and left`);

    // 4. Negative joins ----------------------------------------------------------------
    log('4. rejected joins');
    await expectJoinRejected(
      baseUrl,
      'garbage token',
      joinOptions('not-a-valid-access-token', a.character.id),
      ERROR_CODES.unauthorized.code,
    );
    await expectJoinRejected(
      baseUrl,
      "A's token + B's character",
      joinOptions(a.session.accessToken, b.character.id),
      ERROR_CODES.character_not_found.code,
    );
    await expectJoinRejected(
      baseUrl,
      'outdated protocol',
      {
        ...joinOptions(a.session.accessToken, a.character.id),
        protocolVersion: PROTOCOL_VERSION - 1,
      },
      ERROR_CODES.outdated_client.code,
    );

    // 5. Both join and see each other --------------------------------------------------
    log('5. A and B join and see each other');
    const zoneA = track(
      open,
      await joinZone(baseUrl, 'A', joinOptions(a.session.accessToken, a.character.id)),
    );
    const readyA = await zoneA.ready();
    check(
      readyA.welcome.protocolVersion === PROTOCOL_VERSION,
      `A: welcome.protocolVersion ${readyA.welcome.protocolVersion}, expected ${PROTOCOL_VERSION}`,
    );
    check(
      readyA.welcome.zone.id === a.character.zoneId,
      `A: welcome.zone.id ${readyA.welcome.zone.id}, expected the character's zone ${a.character.zoneId}`,
    );
    const zoneB = track(
      open,
      await joinZone(baseUrl, 'B', joinOptions(b.session.accessToken, b.character.id)),
    );
    const readyB = await zoneB.ready();
    check(readyA.self !== readyB.self, `A and B got the same entity id ${readyA.self}`);
    await regroup(zoneA, readyA.self, zoneB, readyB.self, log);

    for (const viewer of [zoneA, zoneB]) {
      await waitFor(
        `${viewer.label} sees A and B`,
        TIMEOUTS.visibility,
        () => matches(viewer.player(readyA.self), a) && matches(viewer.player(readyB.self), b),
        () => viewer.describe(),
      );
    }
    log(`  ${zoneA.describe()}`);
    const beforeLeave = zoneA.player(readyA.self);
    check(beforeLeave, 'A: own player missing from the state');
    const savedA = { x: beforeLeave.x, z: beforeLeave.z };

    // 6. A leaves -> B sees the removal ------------------------------------------------
    log('6. A leaves');
    await zoneA.leave();
    await waitFor(
      'B sees A removed',
      TIMEOUTS.visibility,
      () => zoneB.player(readyA.self) === undefined,
      () => zoneB.describe(),
    );

    // 7. A rejoins at the saved position -----------------------------------------------
    log('7. A rejoins');
    const zoneA2 = track(
      open,
      await joinZone(baseUrl, 'A (rejoin)', joinOptions(a.session.accessToken, a.character.id)),
    );
    const readyA2 = await zoneA2.ready();
    const rejoined = await waitFor(
      'A (rejoin) sees its own player',
      TIMEOUTS.visibility,
      () => zoneA2.player(readyA2.self),
      () => zoneA2.describe(),
    );
    check(
      Math.abs(rejoined.x - savedA.x) < POSITION_EPSILON &&
        Math.abs(rejoined.z - savedA.z) < POSITION_EPSILON,
      `A (rejoin): position (${rejoined.x}, ${rejoined.z}), expected the position before leaving (${savedA.x}, ${savedA.z})`,
    );
    await waitFor(
      'B sees A again',
      TIMEOUTS.visibility,
      () => matches(zoneB.player(readyA2.self), a),
      () => zoneB.describe(),
    );

    // 8. Duplicate login of B ----------------------------------------------------------
    log('8. duplicate login of B');
    const zoneB2 = track(
      open,
      await joinZone(baseUrl, 'B (second tab)', joinOptions(b.session.accessToken, b.character.id)),
    );
    const readyB2 = await zoneB2.ready();
    check(
      readyB2.self === readyB.self,
      `B (second tab): self entity ${readyB2.self}, expected the taken-over entity ${readyB.self}`,
    );
    await waitFor(
      'the first B connection is closed',
      TIMEOUTS.leave,
      () => zoneB.leftWith !== undefined,
    );
    const kick = zoneB.errors.find((e) => e.code === ERROR_CODES.kicked_duplicate_login.code);
    check(
      kick,
      `B (first tab): closed without an error ${ERROR_CODES.kicked_duplicate_login.code} message (errors: ${JSON.stringify(zoneB.errors)})`,
    );
    check(
      kick.i18nKey === ERROR_CODES.kicked_duplicate_login.i18nKey,
      `B (first tab): kick i18nKey ${kick.i18nKey}, expected ${ERROR_CODES.kicked_duplicate_login.i18nKey}`,
    );
    await expectExactlyTwo(zoneA2, readyA2.self, readyB.self);
    await waitFor(
      'B (second tab) sees A and B',
      TIMEOUTS.visibility,
      () => matches(zoneB2.player(readyA2.self), a) && matches(zoneB2.player(readyB.self), b),
      () => zoneB2.describe(),
    );

    // 9. Refresh rotation, conflict, logout --------------------------------------------
    log('9. refresh rotation + logout');
    await checkRefreshFlow(http, a.session);

    // 10. Everybody leaves -------------------------------------------------------------
    log('10. everybody leaves');
    await zoneB2.leave();
    await waitFor(
      'A sees B removed',
      TIMEOUTS.visibility,
      () => zoneA2.player(readyB.self) === undefined,
      () => zoneA2.describe(),
    );
    await zoneA2.leave();
  } finally {
    await Promise.all(open.map((zone) => zone.leaveQuietly()));
  }
}

async function prepareActor(
  http: E2eHttp,
  player: E2ePlayer,
  password: string,
  log: (line: string) => void,
): Promise<Actor> {
  const session = await loginOrRegister(http, player, password, log);
  const character = await ensureCharacter(http, session, player, log);
  return { player, session, character };
}

/** A walks next to B when they stand farther apart than this (well inside one AOI cell). */
const REGROUP_DISTANCE_M = 12;

/**
 * The test characters are ordinary saved characters: a manual browser session with e2e-a (the
 * documented test account) can leave A anywhere in the zone, outside B's AOI. Then A walks
 * (repeated clicks, partial paths allowed) to a point next to B before the visibility checks.
 */
async function regroup(
  zoneA: ZoneClient,
  selfA: number,
  zoneB: ZoneClient,
  selfB: number,
  log: (line: string) => void,
): Promise<void> {
  const own = async (zone: ZoneClient, self: number): Promise<PlayerStateView> =>
    waitFor(
      `${zone.label} sees itself`,
      TIMEOUTS.visibility,
      () => zone.player(self),
      () => zone.describe(),
    );
  const b = await own(zoneB, selfB);
  const goal = { x: b.x + 2, z: b.z };
  const far = (p: PlayerStateView): boolean =>
    Math.hypot(p.x - goal.x, p.z - goal.z) > REGROUP_DISTANCE_M;
  if (!far(await own(zoneA, selfA))) return;
  log(`  A stands far from B (stale position from a manual session): walking to B`);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const seq = zoneA.moveTo(goal.x, goal.z);
    const answer = await waitFor(
      `A: answer to move_to #${seq}`,
      TIMEOUTS.visibility,
      () =>
        zoneA.paths.find((p) => p.seq === seq && p.retimed !== true) ??
        zoneA.moveRejections.find((r) => r.seq === seq),
      () => zoneA.describe(),
    );
    check(
      'points' in answer,
      `A: regroup move_to rejected (${'reason' in answer ? answer.reason : '?'})`,
    );
    const seconds = Math.ceil(pathLength(answer.points) / Math.max(answer.speed, 1)) + 3;
    await waitFor(
      'A stops walking',
      seconds * 1000,
      () => {
        const a = zoneA.player(selfA);
        return a && !a.moving && (zoneA.paths.at(-1)?.seq ?? seq) === seq ? a : undefined;
      },
      () => zoneA.describe(),
    );
    const a = zoneA.player(selfA);
    if (a && !far(a)) return;
  }
  throw new E2eError(`A could not reach B for the visibility checks: ${zoneA.describe()}`);
}

function track(open: ZoneClient[], zone: ZoneClient): ZoneClient {
  open.push(zone);
  return zone;
}

function matches(view: PlayerStateView | undefined, actor: Actor): boolean {
  return (
    view !== undefined &&
    view.name === actor.character.name &&
    view.classId === actor.character.classId
  );
}

/** A must see exactly A and B, and keep seeing exactly them for a moment (no ghost of the old B). */
async function expectExactlyTwo(viewer: ZoneClient, selfA: number, selfB: number): Promise<void> {
  const exact = (): boolean => {
    const ids = viewer.players().map((p) => p.id);
    return ids.length === 2 && ids.includes(selfA) && ids.includes(selfB);
  };
  await waitFor('A sees exactly A and B', TIMEOUTS.visibility, exact, () => viewer.describe());
  await sleep(TIMEOUTS.settle);
  check(exact(), `after the duplicate login: ${viewer.describe()}, expected exactly A and B`);
  const count = viewer.state?.playerCount;
  check(count === 2, `after the duplicate login: playerCount ${String(count)}, expected 2`);
}

/**
 * Rotation (200 + new cookie), CSRF guard, reuse of the rotated cookie inside the grace window
 * (409 refresh_conflict), logout (204, cookie cleared) and refresh after logout (401).
 */
async function checkRefreshFlow(http: E2eHttp, session: E2eSession): Promise<void> {
  const original = session.refreshCookie;

  expectError(await http.post(API_ROUTES.refresh, { refreshCookie: original }), 403, 'csrf_failed');

  const rotated = await http.post(API_ROUTES.refresh, { refreshCookie: original, csrf: true });
  const refreshed = expectOk(rotated, 200, SessionResponseSchema);
  check(refreshed.account.id === session.accountId, 'refresh: session belongs to another account');
  const next = expectRefreshCookie(rotated, 'refresh');
  check(next !== original, 'refresh: the refresh cookie was not rotated');

  const reused = await http.post(API_ROUTES.refresh, { refreshCookie: original, csrf: true });
  if (reused.status !== 409) {
    throw new E2eError(
      `refresh with the rotated cookie: expected 409 refresh_conflict inside the grace window, got ${reused.status}` +
        ' (REFRESH_REUSE_GRACE_S too small or reuse revoked the family)',
    );
  }
  expectError(reused, 409, 'refresh_conflict');

  const logout = await http.post(API_ROUTES.logout, { refreshCookie: next, csrf: true });
  expectStatus(logout, 204);
  expectClearedRefreshCookie(logout, 'logout');

  const afterLogout = await http.post(API_ROUTES.refresh, { refreshCookie: next, csrf: true });
  expectError(afterLogout, 401, 'session_expired');
}
