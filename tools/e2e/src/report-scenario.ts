/**
 * P1 scenario `report` (docs/milestones/P1.md §10, ADR 0019): the in-game bug report endpoint
 * `POST /api/bug-report` through the public entrypoint. A fresh verified account with one
 * character sends invalid and valid reports. That the server drops a foreign character id and
 * redacts the client errors is checked by the server tests (the API does not echo the row).
 * Pure of console output; `cli.ts` prints. Tokens and the password never appear in messages.
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import {
  API_ROUTES,
  BUG_REPORT_LIMITS,
  BugReportResponseSchema,
  PROTOCOL_VERSION,
  bugReportReference,
  type BugReportRequest,
} from '@ronnage/protocol';
import { ensureCharacter, loginOrRegister } from './api';
import { check } from './assert';
import { e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectError, expectOk } from './http';
import type { E2eOptions } from './m1';

/** Letters of the random character-name suffix (letters only, as the name rules require). */
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** Client version the scenario reports (CalVer shape, marks the rows as E2E). */
const E2E_CLIENT_VERSION = '00000000.0000-e2e';

/**
 * A fresh identity on the reserved `.test` domain: random e-mail and a letters-only character
 * name ("Hlasatel" + 8 letters, 16 characters, within 3..16). Password: the shared E2E password.
 */
export function freshReportPlayer(random: (n: number) => number = randomInt): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += NAME_LETTERS[random(NAME_LETTERS.length)];
  return {
    label: 'R',
    email: `e2e-report-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Hlasatel${suffix}`,
    classId: 'class.warden',
  };
}

/**
 * A complete valid report: category `graphics`, the given character and zone, a position, a
 * viewport and two fake client errors, one with an e-mail-like string the server must redact.
 */
export function sampleBugReport(
  characterId: string | null,
  zoneId: string | null,
  nowMs: number,
): BugReportRequest {
  return {
    description:
      '  E2E: strom u brodu bliká při otáčení kamery, po chvíli zmizí úplně (automatický test).  ',
    category: 'graphics',
    context: {
      clientVersion: E2E_CLIENT_VERSION,
      characterId,
      zoneId,
      position: { x: 512.25, z: 498.5 },
      viewport: { width: 1280, height: 720 },
      errors: [
        {
          atMs: nowMs - 2_000,
          kind: 'error',
          message: 'TypeError: e2e fake error for hrac.e2e@ronnage.test',
          source: '/assets/index-e2e.js:1:42',
        },
        { atMs: nowMs - 1_000, kind: 'console', message: 'e2e fake console error' },
      ],
    },
  };
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runReport(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const player = freshReportPlayer();

  log(`report: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);

  // 1. Verified account with a character ---------------------------------------------------
  log('1. fresh verified account with a character');
  const session = await loginOrRegister(http, player, e2ePassword(), log);
  const character = await ensureCharacter(http, session, player, log);
  const bearer = session.accessToken;
  const valid = sampleBugReport(character.id, character.zoneId, Date.now());

  // 2. Authentication and validation -------------------------------------------------------
  log('2. without Bearer → 401, empty or short body → 400');
  expectError(await http.post(API_ROUTES.bugReport, { json: valid }), 401, 'unauthorized');
  expectError(await http.post(API_ROUTES.bugReport, { bearer, json: {} }), 400, 'invalid_request');
  const short = 'x'.repeat(Math.max(1, BUG_REPORT_LIMITS.descriptionMinLength - 5));
  expectError(
    await http.post(API_ROUTES.bugReport, { bearer, json: { ...valid, description: short } }),
    400,
    'invalid_request',
  );

  // 3. Valid reports ----------------------------------------------------------------------
  log('3. full report → 201 {id}; foreign character id → 201 (dropped by the server)');
  const stored = expectOk(
    await http.post(API_ROUTES.bugReport, { bearer, json: valid }),
    201,
    BugReportResponseSchema,
  );
  const foreign = sampleBugReport(randomUUID(), character.zoneId, Date.now());
  const second = expectOk(
    await http.post(API_ROUTES.bugReport, { bearer, json: foreign }),
    201,
    BugReportResponseSchema,
  );
  check(stored.id !== second.id, `POST ${API_ROUTES.bugReport}: two reports got the same id`);
  log(`  reports ${bugReportReference(stored.id)} and ${bugReportReference(second.id)} stored`);
}
