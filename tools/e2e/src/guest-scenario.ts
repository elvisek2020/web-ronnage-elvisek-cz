/**
 * G1 scenario `guest` (docs/milestones/G1.md, ADR 0098): „Hrát jako host“ from the first press to a player with a name. Needs a server with
 * guests (GUESTS_MAX above 0, the door open) and, when it requires a confirmed e-mail, the dev mail sink. Tokens, cookies, links and the
 * password never appear in messages.
 *
 * 1. A guest: the header against foreign pages, his one character with a given name, no e-mail in the account.
 * 2. What needs an account is refused; the hall of fame he may read.
 * 3. He plays: the world lets him in, the chat does not take his words.
 * 4. He opens the page again, twice with the same key (it does not rotate): the same character with the same things.
 * 5. He asks for an account: an address that is taken is refused and changes nothing, his own gets a link.
 * 6. The link from the mail sink makes the same account one of a player; the key goes on.
 * 7. His own name, once: not while he is in the world, not one of the given ones.
 * 8. The chat takes his words; signing in with the new password finds the same character with the same things.
 */
import { randomBytes } from 'node:crypto';
import { extractVerificationToken, waitForMessage } from '@ronnage/mail-sink';
import {
  API_ROUTES,
  CharacterListResponseSchema,
  characterNamePath,
  GuestAccountResponseSchema,
  GuestResponseSchema,
  HallOfFameResponseSchema,
  MeResponseSchema,
  MetaResponseSchema,
  NameCharacterResponseSchema,
  SessionResponseSchema,
  type ChatRejectReason,
} from '@ronnage/protocol';
import { expectRefreshCookie, loginOrRegister } from './api';
import { check, sleep, waitFor } from './assert';
import { chatAnswer } from './chat';
import { e2eMailSinkUrl, e2ePassword, TIMEOUTS } from './config';
import { freshDeletePlayers } from './delete';
import { E2eHttp, errorCodeOf, expectError, expectOk, expectStatus } from './http';
import { inventoryFingerprint } from './inventory';
import type { E2eOptions } from './m1';
import { postVerifyEmail } from './verify';
import { joinOptions, joinZone, type ZoneClient } from './zone';

/** Whoever left a moment ago may still be on his way out of the zone. */
const NAME_PATIENCE_MS = 35_000;

/** What he carries, for comparing: which things, where, how many, and how much gold. */
function belongings({ inventory }: ZoneClient): string {
  check(inventory, 'the server did not send the inventory');
  return inventoryFingerprint(inventory);
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runGuest(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const { a, b } = freshDeletePlayers();
  const zones: ZoneClient[] = [];
  const enter = async (label: string, accessToken: string, characterId: string) => {
    const zone = await joinZone(baseUrl, label, joinOptions(accessToken, characterId));
    zones.push(zone);
    await zone.ready();
    await waitFor(`${label} receives the inventory`, TIMEOUTS.message, () => zone.inventory);
    return zone;
  };
  /** One line of the chat; the reason why it was refused, null = it came back as an echo. */
  const say = async (zone: ZoneClient, name: string): Promise<ChatRejectReason | null> => {
    const text = `Ahoj ${randomBytes(3).toString('hex')}`;
    const from = zone.chatLog.length;
    zone.chat({ channel: 'say', text });
    const answer = await waitFor(`${zone.label}: answer to the chat`, TIMEOUTS.message, () =>
      chatAnswer(zone.chatLog, from, { entityId: zone.self, name }, text),
    );
    return answer.kind === 'rejected' ? answer.message.reason : null;
  };

  log(`guest: ${baseUrl}`);
  try {
    log('1. a new guest: one character with a given name, no e-mail');
    const meta = expectOk(await http.get(API_ROUTES.meta), 200, MetaResponseSchema);
    check(
      meta.guests?.open === true,
      'the server takes no guests (GUESTS_MAX is 0, or the staff closed the door in „Správa hry“)',
    );
    const wanted = { classId: a.classId };
    expectError(await http.post(API_ROUTES.guest, { json: wanted }), 403, 'csrf_failed');
    expectError(
      await http.post(API_ROUTES.guest, { json: { classId: 'class.nobody' }, csrf: true }),
      400,
      'class_unknown',
    );
    const started = await http.post(API_ROUTES.guest, { json: wanted, csrf: true });
    const guest = expectOk(started, 201, GuestResponseSchema);
    const key = expectRefreshCookie(started, 'guest');
    const { id, name } = guest.character;
    check(
      guest.account.guest === true && guest.account.email === '' && !guest.account.pendingEmail,
      'the account does not say that it is one of a guest',
    );
    check(guest.character.nameGiven === true, `the name ${name} is not marked as a given one`);
    log(`  ${name}`);

    log('2. what needs an account is refused');
    const bearer = guest.accessToken;
    for (const [route, json] of [
      [API_ROUTES.characters, { name: a.characterName, classId: a.classId }],
      [characterNamePath(id), { name: a.characterName }],
    ] as const) {
      expectError(await http.post(route, { bearer, json }), 403, 'guest_not_allowed');
    }
    const hall = `${API_ROUTES.hallOfFame}?character=${id}`;
    // He reads the names of the others, without an e-mail; his own is never among them.
    const fame = expectOk(await http.get(hall, { bearer }), 200, HallOfFameResponseSchema);
    check(fame.own === null, 'the hall of fame has a place for a guest');
    check(!JSON.stringify(fame.boards).includes(name), 'a guest stands in the hall of fame');

    log('3. he plays, silently');
    let zone = await enter('guest', bearer, id);
    const refused = await say(zone, name);
    check(refused === 'guest', `the chat answered ${refused ?? 'with an echo'}, expected guest`);
    const before = belongings(zone);
    await zone.leave();

    log('4. the page opened again, twice with the same key: the same character, the same things');
    let accessToken = bearer;
    for (let n = 0; n < 2; n++) {
      const renewed = await http.post(API_ROUTES.refresh, { refreshCookie: key, csrf: true });
      const session = expectOk(renewed, 200, SessionResponseSchema);
      check(
        expectRefreshCookie(renewed, 'renewal') === key,
        'the key of a guest was rotated: one lost answer would cost him the character',
      );
      check(session.account.id === guest.account.id, 'the key belongs to another account');
      accessToken = session.accessToken;
    }
    const list = async (token: string) =>
      expectOk(
        await http.get(API_ROUTES.characters, { bearer: token }),
        200,
        CharacterListResponseSchema,
      );
    const own = await list(accessToken);
    check(
      own.maxCharacters === 1 && own.characters.length === 1 && own.characters[0]?.id === id,
      `the lobby shows ${own.characters.length} of ${own.maxCharacters} characters`,
    );
    zone = await enter('guest again', accessToken, id);
    check(belongings(zone) === before, 'he carries something else than before');

    log('5. an account: a taken address changes nothing, his own gets a link');
    await loginOrRegister(http, b, password, log);
    const ask = (email: string) =>
      http.post(API_ROUTES.guestAccount, { bearer: accessToken, json: { email, password } });
    expectError(await ask(b.email), 409, 'email_taken');
    const asked = expectOk(await ask(a.email), 202, GuestAccountResponseSchema).account;
    const me = async (token: string) =>
      expectOk(await http.get(API_ROUTES.me, { bearer: token }), 200, MeResponseSchema).account;

    if (meta.emailVerification.required) {
      check(
        asked.guest === true && asked.pendingEmail === a.email && asked.email === '',
        'he is no guest any more, or nobody knows where the link went',
      );
      log('6. the link makes him a player; the running game goes on as it was');
      const mail = await waitForMessage(e2eMailSinkUrl(), a.email, { timeoutMs: TIMEOUTS.mail });
      const token = extractVerificationToken(mail.text);
      check(token, `sink message ${mail.id} has no link of a verification`);
      const outcome = await postVerifyEmail(http, token);
      check(outcome === 'verified', `the link is ${outcome}`);
    } else {
      log('6. no address is confirmed here: he is a player at once');
    }
    const player = await me(accessToken);
    check(
      player.id === guest.account.id && player.guest === undefined && player.email === a.email,
      'the account is not the same one of a player',
    );
    check(
      (await say(zone, name)) === 'guest',
      'a player under a given name may write: nobody could tell him from a guest',
    );

    log('7. his own name, once');
    const rename = (wish: string) =>
      http.post(characterNamePath(id), { bearer: accessToken, json: { name: wish } });
    expectError(await rename(a.characterName), 409, 'character_online');
    await zone.leave();
    expectError(await rename(name), 400, 'character_name_reserved');
    let named = await rename(a.characterName);
    for (const since = Date.now(); Date.now() - since < NAME_PATIENCE_MS;) {
      if (errorCodeOf(named) !== 'character_online') break;
      await sleep(1000);
      named = await rename(a.characterName);
    }
    const { character } = expectOk(named, 200, NameCharacterResponseSchema);
    check(
      character.id === id && character.name === a.characterName && !character.nameGiven,
      `the character is called ${character.name}`,
    );
    expectError(await rename(`${a.characterName.slice(0, 15)}a`), 409, 'name_already_chosen');

    log('8. he may write, and the new password finds the same character with the same things');
    const signedIn = await loginOrRegister(http, a, password, log);
    check(signedIn.accountId === guest.account.id, 'the password opens another account');
    const lobby = await list(signedIn.accessToken);
    check(
      lobby.maxCharacters > 1 && lobby.characters.length === 1 && lobby.characters[0]?.id === id,
      'the lobby of the player does not show his character',
    );
    zone = await enter('player', signedIn.accessToken, id);
    const words = await say(zone, a.characterName);
    check(words === null, `the chat refuses the player: ${words}`);
    check(belongings(zone) === before, 'something got lost on the way to the account');
    await zone.leave();
    expectStatus(
      await http.post(API_ROUTES.logout, { refreshCookie: signedIn.refreshCookie, csrf: true }),
      204,
    );
  } finally {
    for (const zone of zones) await zone.leaveQuietly();
  }
}
