/**
 * M4.3 end-to-end scenario `look` (docs/milestones/M4.3.md §12): character appearance through the
 * public entrypoint. Two fresh, verified test accounts (random `.test` e-mails, so every run
 * starts without characters) read the catalog from `GET /api/meta`, try an invalid option
 * (`400 appearance_invalid` with `params.slot`), create a warden and a rune mage with explicit,
 * different appearances, see them resolved in `GET /api/characters`, join the zone at the spawn
 * and each sees the other's `PlayerState.appearance` equal to `encodeAppearance(resolved,
 * slotOrder)`. B leaves and rejoins: A sees the same appearance again.
 *
 * `runLookAssets` (compose stack only, part of `all`): `/CREDITS.md` is served and one GLB of
 * `content/assets.yaml` answers 200 `model/gltf-binary` with an immutable cache header.
 * Never logs credentials.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  API_ROUTES,
  CharacterListResponseSchema,
  CreateCharacterResponseSchema,
  HttpErrorBodySchema,
  MetaResponseSchema,
  PROTOCOL_VERSION,
  encodeAppearance,
  type CharacterSummary,
  type MetaResponse,
} from '@ronnage/protocol';
import { loginOrRegister } from './api';
import { E2eError, check, describeError, waitFor } from './assert';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectOk } from './http';
import type { E2eOptions } from './m1';
import { join, type Actor, type Joined } from './m2';
import type { ZoneClient } from './zone';

/** Letters for generated character names (letters only, balance.character.name). */
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * A fresh identity for the look scenario: random `.test` e-mail and a letters-only name
 * ("Vzhled" + 8 letters = 14 characters, within 3..16). Password = the shared E2E test password.
 */
export function freshLookPlayer(
  label: string,
  classId: string,
  random: (n: number) => number = randomInt,
): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += NAME_LETTERS[random(NAME_LETTERS.length)];
  return {
    label,
    email: `e2e-look-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Vzhled${suffix}`,
    classId,
  };
}

/**
 * A complete, explicit appearance for `classId` from the meta catalog: per slot an offered option
 * (no class limit or allowed for the class, and one that goes with the chosen body) that differs from the class default when possible –
 * the first such option (`pick: 'first'`) or the last (`'last'`), so two players differ.
 */
export function pickAppearance(
  meta: Pick<MetaResponse, 'appearance' | 'classes'>,
  classId: string,
  pick: 'first' | 'last',
): Record<string, string> {
  const defaults = meta.classes.find((entry) => entry.id === classId)?.appearanceDefaults ?? {};
  const selection: Record<string, string> = {};
  for (const slot of meta.appearance.slots) {
    const offered = slot.options.filter(
      ({ classes, bodies }) =>
        (classes === undefined || classes.includes(classId)) &&
        (bodies === undefined || bodies.includes(selection.body ?? '')),
    );
    const others = offered.filter((option) => option.id !== defaults[slot.id]);
    const chosen =
      (pick === 'first' ? others[0] : others[others.length - 1]) ??
      offered.find((option) => option.id === defaults[slot.id]) ??
      offered[0];
    if (chosen) selection[slot.id] = chosen.id;
  }
  return selection;
}

/** A slot of the catalog and an option id that is not one of its options (for the 400 check). */
export function invalidChoice(meta: Pick<MetaResponse, 'appearance'>): {
  slot: string;
  option: string;
} {
  const slot = meta.appearance.slots[meta.appearance.slots.length - 1];
  if (!slot) throw new E2eError(`GET ${API_ROUTES.meta}: appearance catalog has no slots`);
  let option = 'e2e_nonexistent';
  while (slot.options.some((candidate) => candidate.id === option)) option += '_x';
  return { slot: slot.id, option };
}

const ASSETS_MANIFEST_FILE = fileURLToPath(
  new URL('../../../content/assets.yaml', import.meta.url),
);

/**
 * The first GLB of an asset manifest (`content/assets.yaml`) as a served URL
 * (`/<file>?v=<first 8 of sha256>`, like the client's `assetUrl`), or undefined. A line scan is
 * enough (the YAML is validated by `pnpm content:check`; the e2e tool has no YAML dependency).
 */
export function firstGlbUrl(yaml: string): string | undefined {
  let file: string | undefined;
  for (const line of yaml.split(/\r?\n/)) {
    if (/^ {2}\S/.test(line)) file = undefined; // a new top-level entry of `files`/`packs`
    const fileMatch = /^\s+file:\s*'?(game\/[\w./-]+\.glb)'?\s*$/.exec(line);
    if (fileMatch) file = fileMatch[1];
    const shaMatch = /^\s+sha256:\s*'?([0-9a-f]{64})'?\s*$/.exec(line);
    if (file && shaMatch) return `/${file}?v=${shaMatch[1]?.slice(0, 8)}`;
  }
  return undefined;
}

async function fetchChecked(baseUrl: string, path: string): Promise<Response> {
  try {
    return await fetch(`${baseUrl}${path}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUTS.http),
    });
  } catch (error) {
    throw new E2eError(`GET ${path}: request failed: ${describeError(error)}`);
  }
}

/** Asset delivery of the nginx entrypoint (compose stack only; M4.3 §4.7, §12). */
export async function runLookAssets(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  log(`look assets: ${baseUrl}`);

  const credits = await fetchChecked(baseUrl, '/CREDITS.md');
  const creditsType = credits.headers.get('content-type') ?? '';
  const creditsText = await credits.text();
  check(credits.status === 200, `GET /CREDITS.md: expected 200, got ${credits.status}`);
  check(
    !creditsType.includes('text/html') && !creditsText.trimStart().startsWith('<'),
    `GET /CREDITS.md: got the SPA (${creditsType}) instead of the credits file`,
  );
  check(creditsText.includes('CC0'), 'GET /CREDITS.md: the credits do not mention CC0');
  log(`  /CREDITS.md 200 (${creditsType}, ${creditsText.length} B)`);

  const url = firstGlbUrl(readFileSync(ASSETS_MANIFEST_FILE, 'utf8'));
  check(url, 'content/assets.yaml lists no game/*.glb file');
  const glb = await fetchChecked(baseUrl, url);
  const bytes = new Uint8Array(await glb.arrayBuffer());
  check(glb.status === 200, `GET ${url}: expected 200, got ${glb.status}`);
  const type = glb.headers.get('content-type') ?? '';
  check(
    type.split(';')[0]?.trim() === 'model/gltf-binary',
    `GET ${url}: content-type "${type}", expected model/gltf-binary`,
  );
  const cache = glb.headers.get('cache-control') ?? '';
  check(
    /\bimmutable\b/.test(cache) && /max-age=\d{6,}/.test(cache),
    `GET ${url}: cache-control "${cache}", expected a long max-age with immutable`,
  );
  // Binary glTF magic "glTF" (fetch already undid a gzip transfer encoding).
  check(
    bytes.length >= 12 && new TextDecoder().decode(bytes.subarray(0, 4)) === 'glTF',
    `GET ${url}: body is not a binary glTF (${bytes.length} B)`,
  );
  log(`  ${url} 200 ${type}, ${cache}`);

  // Sounds: kept for good with the version of the file, asked about without it, and never the SPA.
  const sound = '/audio/music/exploration.m4a';
  for (const [path, status, wanted] of [
    [`${sound}?v=${'0'.repeat(8)}`, 200, /\bimmutable\b/],
    [sound, 200, /\bno-cache\b/],
    ['/audio/music/not_there.m4a', 404, null],
  ] as const) {
    const answer = await fetchChecked(baseUrl, path);
    const header = answer.headers.get('cache-control') ?? '';
    await answer.arrayBuffer();
    check(answer.status === status, `GET ${path}: expected ${status}, got ${answer.status}`);
    check(!wanted || wanted.test(header), `GET ${path}: cache-control "${header}"`);
  }
  log(`  ${sound}: kept with ?v=, revalidated without`);
}

async function createWithAppearance(
  http: E2eHttp,
  actor: Omit<Actor, 'character'>,
  appearance: Record<string, string>,
): Promise<CharacterSummary> {
  const created = await http.post(API_ROUTES.characters, {
    bearer: actor.session.accessToken,
    json: { name: actor.player.characterName, classId: actor.player.classId, appearance },
  });
  const { character } = expectOk(created, 201, CreateCharacterResponseSchema);
  check(
    character.classId === actor.player.classId,
    `create ${actor.player.label}: class ${character.classId}, expected ${actor.player.classId}`,
  );
  check(
    JSON.stringify(character.appearance) === JSON.stringify(appearance),
    `create ${actor.player.label}: appearance ${JSON.stringify(character.appearance)}, expected ${JSON.stringify(appearance)}`,
  );
  return character;
}

/** Waits until `viewer` sees `entity` with the expected encoded appearance. */
async function expectSeen(viewer: Joined, entity: number, name: string, expected: string) {
  const zone: ZoneClient = viewer.zone;
  await waitFor(
    `${zone.label} sees ${name} (#${entity}) with appearance "${expected}"`,
    TIMEOUTS.visibility,
    () => zone.player(entity)?.appearance === expected,
    () => {
      const seen = zone.player(entity);
      return seen ? `appearance "${seen.appearance}"` : zone.describe();
    },
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runLook(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const open: ZoneClient[] = [];
  const track = (joined: Joined): Joined => {
    open.push(joined.zone);
    return joined;
  };

  log(`look: ${baseUrl} (protocol v${PROTOCOL_VERSION})`);
  try {
    // 1. Catalog ---------------------------------------------------------------------------
    log('1. appearance catalog from /api/meta');
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.protocolVersion === PROTOCOL_VERSION,
      `GET ${API_ROUTES.meta}: server protocol v${meta.protocolVersion}, this script speaks v${PROTOCOL_VERSION}`,
    );
    const slotOrder = meta.appearance.slots.map((slot) => slot.id);
    check(slotOrder.length > 0, `GET ${API_ROUTES.meta}: appearance catalog has no slots`);
    for (const classId of ['class.warden', 'class.rune_mage']) {
      const entry = meta.classes.find((candidate) => candidate.id === classId);
      check(entry, `GET ${API_ROUTES.meta}: class ${classId} missing`);
      check(
        slotOrder.every((slot) => typeof entry.appearanceDefaults[slot] === 'string'),
        `GET ${API_ROUTES.meta}: ${classId} appearanceDefaults ${JSON.stringify(entry.appearanceDefaults)} do not cover every slot`,
      );
    }
    log(`  slots: ${slotOrder.join(', ')}`);

    // 2. Accounts, invalid choice, creation ------------------------------------------------
    log('2. two fresh accounts, invalid option, create warden and rune mage');
    const playerA = freshLookPlayer('LA', 'class.warden');
    const playerB = freshLookPlayer('LB', 'class.rune_mage');
    const sessionA = await loginOrRegister(http, playerA, password, log);
    const sessionB = await loginOrRegister(http, playerB, password, log);

    const bad = invalidChoice(meta);
    const rejected = await http.post(API_ROUTES.characters, {
      bearer: sessionA.accessToken,
      json: {
        name: playerA.characterName,
        classId: playerA.classId,
        appearance: { [bad.slot]: bad.option },
      },
    });
    const error = HttpErrorBodySchema.safeParse(rejected.body);
    check(
      rejected.status === 400 &&
        error.success &&
        error.data.error.code === 'appearance_invalid' &&
        error.data.error.params?.slot === bad.slot,
      `POST ${API_ROUTES.characters} with ${bad.slot}=${bad.option}: expected 400 appearance_invalid with params.slot "${bad.slot}", got ${rejected.status} ${JSON.stringify(rejected.body)}`,
    );
    log(`  ${bad.slot}=${bad.option} -> 400 appearance_invalid (slot ${bad.slot})`);

    const lookA = pickAppearance(meta, playerA.classId, 'first');
    const lookB = pickAppearance(meta, playerB.classId, 'last');
    check(
      encodeAppearance(lookA, slotOrder) !== encodeAppearance(lookB, slotOrder),
      'the two chosen appearances are equal (catalog too small?)',
    );
    const a: Actor = {
      player: playerA,
      session: sessionA,
      character: await createWithAppearance(http, { player: playerA, session: sessionA }, lookA),
    };
    const b: Actor = {
      player: playerB,
      session: sessionB,
      character: await createWithAppearance(http, { player: playerB, session: sessionB }, lookB),
    };
    const encodedA = encodeAppearance(a.character.appearance, slotOrder);
    const encodedB = encodeAppearance(b.character.appearance, slotOrder);
    log(`  A ${a.character.name}: ${encodedA}`);
    log(`  B ${b.character.name}: ${encodedB}`);

    for (const actor of [a, b]) {
      const list = expectOk(
        await http.get(API_ROUTES.characters, { bearer: actor.session.accessToken }),
        200,
        CharacterListResponseSchema,
      );
      const listed = list.characters.find((character) => character.id === actor.character.id);
      check(
        listed && JSON.stringify(listed.appearance) === JSON.stringify(actor.character.appearance),
        `GET ${API_ROUTES.characters} ${actor.player.label}: appearance ${JSON.stringify(listed?.appearance)}, expected ${JSON.stringify(actor.character.appearance)}`,
      );
    }
    log('  GET /api/characters returns both appearances resolved');

    // 3. Both join and see each other ------------------------------------------------------
    log('3. join, each sees the other appearance');
    const zoneA = track(await join(baseUrl, 'LA', a));
    let zoneB = track(await join(baseUrl, 'LB', b));
    await expectSeen(zoneA, zoneA.self, a.character.name, encodedA);
    await expectSeen(zoneA, zoneB.self, b.character.name, encodedB);
    await expectSeen(zoneB, zoneA.self, a.character.name, encodedA);
    await expectSeen(zoneB, zoneB.self, b.character.name, encodedB);
    log('  A and B see both appearances');

    // 4. Leave and rejoin keeps it ---------------------------------------------------------
    log('4. B leaves and rejoins');
    await zoneB.zone.leave();
    zoneB = track(await join(baseUrl, 'LB', b));
    await expectSeen(zoneA, zoneB.self, b.character.name, encodedB);
    await expectSeen(zoneB, zoneA.self, a.character.name, encodedA);
    log('  appearance unchanged after the rejoin');
  } finally {
    await Promise.all(open.map((zone) => zone.leaveQuietly()));
  }
}
