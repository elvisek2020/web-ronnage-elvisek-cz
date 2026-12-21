/**
 * M4.7 scenario `chat` (docs/milestones/M4.7.md §11.1, ADR 0023, ADR 0024): two fresh verified
 * accounts chat in Okolí and by whisper, run into the filter and the rate limit, block and report
 * each other, and one of them becomes a GM through the operator CLI (mute, unmute, announce, kick)
 * until the CLI bans the other one (live 4008, join 4008, login 403). Cleanup: unban, role player.
 *
 * Needs the dev mail sink (verification, like `verify`) and the operator CLI `moderation` with
 * access to the stack's database: RONNAGE_E2E_MODERATION_CMD (default
 * `npx --yes pnpm@12.30.1 --filter @ronnage/server moderation`, run with
 * DATABASE_URL=$RONNAGE_E2E_DATABASE_URL; compose stack: `docker compose exec -T server node
 * dist/moderation.js`). RONNAGE_E2E_MODERATION_POLL_S = the server's MODERATION_POLL_INTERVAL_S.
 * Pure of console output; `cli.ts` prints. Tokens, the password and the database URL never appear
 * in messages; chat texts are the scenario's own.
 */
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  API_ROUTES,
  CLIENT_MESSAGE_RATE_LIMITS,
  ERROR_CODES,
  PROTOCOL_VERSION,
  SYSTEM_MESSAGE_KEYS,
  type CharacterSummary,
  type ChatMessage,
  type ChatPayload,
  type ChatRejectReason,
  type ChatRejectedMessage,
  type GmCommandPayload,
  type GmRejectReason,
  type GmResultMessage,
  type SocialAction,
  type SocialResultMessage,
} from '@ronnage/protocol';
import { ensureCharacter, loginOrRegister, type E2eSession } from './api';
import { E2eError, check, describeError, fail, sleep, waitFor } from './assert';
import {
  E2E_DATABASE_URL_ENV,
  E2E_MODERATION_CMD_ENV,
  chatAnswer,
  findReportWithContext,
  firstExactBlockedWord,
  freshChatPlayers,
  jsonRows,
  missingAuditEntries,
  moderationCommand,
  moderationPollS,
  parseCliJson,
  redactSecrets,
  uniqueChatText,
  type ChatAnswer,
} from './chat';
import { TIMEOUTS, e2ePassword, type E2ePlayer } from './config';
import { E2eHttp, expectError } from './http';
import type { E2eOptions } from './m1';
import { joinOptions, joinZone, expectJoinRejected, type ZoneClient } from './zone';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const MODERATION_FILE = fileURLToPath(new URL('../../../content/moderation.yaml', import.meta.url));

/** Both characters must be this close for Okolí (`moderation.chat.say_radius_m` is 30 m). */
const SAY_DISTANCE_M = 25;
/** How long "nothing arrived" must hold (§11.1 check 4: 2 s). */
const SILENCE_MS = 2_000;
/** Added to `retryInS` before the next message (bucket refill vs. timer jitter). */
const PACE_SLACK_MS = 250;
/** Rate-limited retries of one paced message before the run gives up. */
const MAX_PACE_RETRIES = 4;
/** One CLI call (npx + tsx start-up included). */
const CLI_TIMEOUT_MS = 120_000;
/** A live ban may take the poll interval plus this long (§11.1 check 10). */
const BAN_SLACK_MS = 3_000;
/** Letters for the unknown whisper target. */
/**
 * Transport limit of `gm_command` is 2/s (bucket of 2): a GM typing commands never hits it, but
 * the scenario sends them back to back, so it keeps at least this gap between two commands.
 */
const GM_COMMAND_GAP_MS = 1_000 / CLIENT_MESSAGE_RATE_LIMITS.gm_command + 100;
const lastGmCommandAt = new WeakMap<object, number>();
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

interface Chatter {
  player: E2ePlayer;
  session: E2eSession;
  character: CharacterSummary;
  zone: ZoneClient;
}

/** Runs the operator CLI with `args`; resolves with stdout, rejects with a redacted error. */
export async function runModerationCli(args: readonly string[]): Promise<string> {
  const [command, ...prefix] = moderationCommand();
  check(command, `${E2E_MODERATION_CMD_ENV} is empty`);
  const env: NodeJS.ProcessEnv = { ...process.env };
  const databaseUrl = process.env[E2E_DATABASE_URL_ENV]?.trim();
  if (databaseUrl) env.DATABASE_URL = databaseUrl;
  const what = `moderation ${args.join(' ')}`;
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, [...prefix, ...args], {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    const timer = setTimeout(() => child.kill('SIGTERM'), CLI_TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(
        new E2eError(
          `${what}: cannot start "${command}": ${describeError(error)} (set ${E2E_MODERATION_CMD_ENV})`,
        ),
      );
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(stdout);
        return;
      }
      const output = redactSecrets((stderr.trim() || stdout.trim()).slice(-600));
      reject(
        new E2eError(
          `${what}: exit ${code ?? signal ?? '?'}${output ? `: ${output}` : ''} ` +
            `(CLI: ${E2E_MODERATION_CMD_ENV}, database: ${E2E_DATABASE_URL_ENV})`,
        ),
      );
    });
  });
}

/** `--json` listing of the CLI as rows. */
async function cliRows(args: readonly string[], keys: readonly string[]) {
  const stdout = await runModerationCli([...args, '--json']);
  try {
    return jsonRows(parseCliJson(stdout), keys);
  } catch (error) {
    throw new E2eError(`moderation ${args.join(' ')} --json: ${describeError(error)}`);
  }
}

function distance(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

async function join(baseUrl: string, chatter: Omit<Chatter, 'zone'>): Promise<ZoneClient> {
  const zone = await joinZone(
    baseUrl,
    chatter.player.label,
    joinOptions(chatter.session.accessToken, chatter.character.id),
  );
  await zone.ready();
  return zone;
}

/** Sends one `chat` and waits for its echo or rejection. */
async function chatOnce(c: Chatter, payload: ChatPayload): Promise<ChatAnswer> {
  const from = c.zone.chatLog.length;
  c.zone.chat(payload);
  return waitFor(`${c.player.label}: answer to chat ${payload.channel}`, TIMEOUTS.message, () =>
    chatAnswer(
      c.zone.chatLog,
      from,
      { entityId: c.zone.self, name: c.character.name },
      payload.text,
    ),
  );
}

/**
 * `chatOnce`, but an unexpected `rate_limited` (fresh characters: one message per 4 s, burst 2)
 * waits `retryInS` and sends again, so the checks do not depend on the exact pacing.
 */
async function chatPaced(c: Chatter, payload: ChatPayload): Promise<ChatAnswer> {
  for (let attempt = 0; attempt <= MAX_PACE_RETRIES; attempt++) {
    const answer = await chatOnce(c, payload);
    if (answer.kind === 'rejected' && answer.message.reason === 'rate_limited') {
      await sleep(Math.max(1, answer.message.retryInS ?? 1) * 1000 + PACE_SLACK_MS);
      continue;
    }
    return answer;
  }
  return fail(`${c.player.label}: chat still rate_limited after ${MAX_PACE_RETRIES} waits`);
}

function describeAnswer(answer: ChatAnswer): string {
  return answer.kind === 'delivered'
    ? `delivered (${answer.message.channel})`
    : `rejected ${answer.message.reason} (${answer.message.i18nKey})`;
}

async function expectDelivered(c: Chatter, payload: ChatPayload): Promise<ChatMessage> {
  const answer = await chatPaced(c, payload);
  if (answer.kind !== 'delivered') {
    fail(`${c.player.label}: chat ${payload.channel}: ${describeAnswer(answer)}, expected an echo`);
  }
  check(
    answer.message.channel === payload.channel,
    `${c.player.label}: echo channel ${answer.message.channel}, expected ${payload.channel}`,
  );
  return answer.message;
}

async function expectRejected(
  c: Chatter,
  payload: ChatPayload,
  reason: ChatRejectReason,
  paced = true,
): Promise<ChatRejectedMessage> {
  const answer = paced ? await chatPaced(c, payload) : await chatOnce(c, payload);
  if (answer.kind !== 'rejected' || answer.message.reason !== reason) {
    fail(
      `${c.player.label}: chat ${payload.channel}: ${describeAnswer(answer)}, expected ${reason}`,
    );
  }
  return answer.message;
}

/** Waits until `to` received a line from `from` with `text` on `channel`. */
async function expectReceived(
  to: Chatter,
  from: Chatter,
  channel: ChatMessage['channel'],
  text: string,
): Promise<ChatMessage> {
  const message = await waitFor(
    `${to.player.label} receives ${from.player.label}'s ${channel} line`,
    TIMEOUTS.message,
    () =>
      to.zone
        .chatMessages()
        .find(
          (m) => m.channel === channel && m.fromName === from.character.name && m.text === text,
        ),
    () => `${to.zone.chatMessages().length} chat line(s)`,
  );
  if (message.fromEntityId !== undefined) {
    check(
      message.fromEntityId === from.zone.self,
      `${to.player.label}: fromEntityId ${message.fromEntityId}, expected ${from.zone.self}`,
    );
  }
  return message;
}

function receivedFrom(to: Chatter, from: Chatter, texts: readonly string[]): ChatMessage[] {
  return to.zone
    .chatMessages()
    .filter((m) => m.fromName === from.character.name && texts.includes(m.text));
}

async function gmCommand(
  gm: Chatter,
  payload: GmCommandPayload,
  expected: 'ok' | GmRejectReason,
): Promise<GmResultMessage> {
  const since = Date.now() - (lastGmCommandAt.get(gm) ?? 0);
  if (since < GM_COMMAND_GAP_MS) await sleep(GM_COMMAND_GAP_MS - since);
  lastGmCommandAt.set(gm, Date.now());
  const from = gm.zone.gmResults.length;
  gm.zone.gm(payload);
  const result = await waitFor(
    `${gm.player.label}: gm_result for ${payload.cmd}`,
    TIMEOUTS.message,
    () => gm.zone.gmResults.slice(from).find((r) => r.cmd === payload.cmd),
  );
  const actual = result.ok ? 'ok' : (result.reason ?? '?');
  check(
    actual === expected,
    `${gm.player.label}: gm ${payload.cmd}: ${actual} (${result.i18nKey}), expected ${expected}`,
  );
  return result;
}

async function socialResult(
  c: Chatter,
  action: SocialAction,
  send: () => void,
): Promise<SocialResultMessage> {
  const from = c.zone.socialResults.length;
  send();
  const result = await waitFor(
    `${c.player.label}: social_result for ${action}`,
    TIMEOUTS.message,
    () => c.zone.socialResults.slice(from).find((r) => r.action === action),
  );
  check(
    result.ok,
    `${c.player.label}: ${action}: ${result.reason ?? '?'} (${result.i18nKey}), expected ok`,
  );
  return result;
}

/** Brings A within Okolí range of B (both spawn in town; walk if the spawn spread is wide). */
async function ensureNear(a: Chatter, b: Chatter, log: (line: string) => void): Promise<void> {
  const positions = await waitFor(
    'A and B see each other',
    TIMEOUTS.visibility,
    () => {
      const self = a.zone.self !== undefined ? a.zone.player(a.zone.self) : undefined;
      const other = b.zone.self !== undefined ? a.zone.player(b.zone.self) : undefined;
      const seen = a.zone.self !== undefined && b.zone.player(a.zone.self);
      return self && other && seen ? { self, other } : undefined;
    },
    () => `${a.zone.describe()}; ${b.zone.describe()}`,
  );
  const start = distance(positions.self, positions.other);
  if (start <= SAY_DISTANCE_M) {
    log(`  A and B are ${start.toFixed(1)} m apart`);
    return;
  }
  log(`  A walks to B (${start.toFixed(1)} m apart)`);
  a.zone.moveTo(positions.other.x, positions.other.z);
  const speed = a.zone.welcome?.playerSpeedMps ?? 5;
  await waitFor(
    `A within ${SAY_DISTANCE_M} m of B`,
    (start / speed) * 1000 + TIMEOUTS.walkSlack,
    () => {
      const self = a.zone.self !== undefined ? a.zone.player(a.zone.self) : undefined;
      const other = b.zone.self !== undefined ? a.zone.player(b.zone.self) : undefined;
      return self && other && distance(self, other) <= SAY_DISTANCE_M;
    },
  );
}

/** Resolves when every check passed; rejects with a descriptive Error on the first failure. */
export async function runChat(options: E2eOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  const http = new E2eHttp(baseUrl);
  const password = e2ePassword();
  const pollS = moderationPollS();
  const blockedWord = firstExactBlockedWord(readFileSync(MODERATION_FILE, 'utf8'));
  check(blockedWord, `no whole-word entry in filter.blocked of ${MODERATION_FILE}`);
  const players = freshChatPlayers();
  let counter = 0;
  const text = (base: string): string => uniqueChatText(base, ++counter);
  let a: Chatter | undefined;
  let b: Chatter | undefined;
  let roleGranted = false;
  let banned = false;
  let failure: unknown;

  log(
    `chat: ${baseUrl} (protocol v${PROTOCOL_VERSION}), moderation poll ${pollS} s, ` +
      `CLI ${moderationCommand().join(' ')}`,
  );
  try {
    // 0. The operator CLI reaches the database --------------------------------------------
    log('0. operator CLI: moderation audit --limit 1 --json');
    await cliRows(['audit', '--limit', '1'], ['audit', 'entries', 'rows']);

    // 1. Two fresh verified accounts in the zone, say ----------------------------------------
    log('1. two fresh verified accounts; A says, B hears it');
    const accounts = [];
    for (const player of [players.a, players.b]) {
      const session = await loginOrRegister(http, player, password, log);
      const character = await ensureCharacter(http, session, player, log);
      accounts.push({ player, session, character });
    }
    const [accountA, accountB] = accounts;
    check(accountA && accountB, 'chat: accounts missing');
    a = { ...accountA, zone: await join(baseUrl, accountA) };
    b = { ...accountB, zone: await join(baseUrl, accountB) };
    const A = a;
    const B = b;
    for (const c of [A, B]) {
      const status = await waitFor(
        `${c.player.label} receives chat_status`,
        TIMEOUTS.message,
        () => c.zone.chatStatus,
      );
      check(
        status.role === 'player' && status.mutedUntil === null,
        `${c.player.label}: chat_status ${JSON.stringify(status)}, expected player without mute`,
      );
      const list = await waitFor(`${c.player.label} receives block_list`, TIMEOUTS.message, () =>
        c.zone.blockLists.at(-1),
      );
      check(
        list.entries.length === 0,
        `${c.player.label}: block_list of a fresh account is not empty`,
      );
    }
    await ensureNear(A, B, log);
    const hello = text('Ahoj z návsi, je tu někdo');
    await expectDelivered(A, { channel: 'say', text: hello });
    await expectReceived(B, A, 'say', hello);

    // 2. Whisper, unknown target ------------------------------------------------------------
    log('2. B whispers A; whisper to an unknown name → not_found');
    const whisper = text('Psst, sejdeme se u studny');
    const echo = await expectDelivered(B, {
      channel: 'whisper',
      to: A.character.name,
      text: whisper,
    });
    check(
      echo.toName === A.character.name,
      `B: whisper echo toName ${String(echo.toName)}, expected ${A.character.name}`,
    );
    await expectReceived(A, B, 'whisper', whisper);
    let nobody = 'Nikdo';
    for (let i = 0; i < 10; i++) nobody += NAME_LETTERS[randomInt(NAME_LETTERS.length)];
    const notFound = await expectRejected(
      A,
      { channel: 'whisper', to: nobody, text: text('Haló, slyšíš mě') },
      'not_found',
    );
    check(
      notFound.params?.name === nobody,
      `A: not_found params.name ${String(notFound.params?.name)}, expected the typed name`,
    );

    // 3. Filter and rate limit --------------------------------------------------------------
    log('3. link → link, blocked word → blocked_word, three quick messages → rate_limited');
    await expectRejected(A, { channel: 'say', text: text('Mrkni na www.priklad.cz') }, 'link');
    await expectRejected(A, { channel: 'say', text: `to je ${blockedWord}` }, 'blocked_word');
    const quick = [text('Rychlá zpráva'), text('Ještě jedna rychlá'), text('A ještě jedna')];
    const quickFrom = A.zone.chatLog.length;
    for (const line of quick) A.zone.chat({ channel: 'say', text: line });
    const answers = await waitFor('A: answers to three quick messages', TIMEOUTS.message, () => {
      const found: ChatAnswer[] = [];
      for (const entry of A.zone.chatLog.slice(quickFrom)) {
        if (entry.kind === 'rejected') found.push(entry);
        else if (entry.message.fromName === A.character.name && quick.includes(entry.message.text))
          found.push({ kind: 'delivered', message: entry.message });
      }
      return found.length >= quick.length ? found : undefined;
    });
    const limited = answers.flatMap((answer) =>
      answer.kind === 'rejected' && answer.message.reason === 'rate_limited'
        ? [answer.message]
        : [],
    );
    const firstLimited = limited[0];
    check(
      firstLimited,
      `A: three quick messages: ${answers.map(describeAnswer).join(', ')}; expected a rate_limited`,
    );
    for (const message of limited) {
      check(
        typeof message.retryInS === 'number' &&
          Number.isInteger(message.retryInS) &&
          message.retryInS >= 1,
        `A: rate_limited retryInS ${String(message.retryInS)}, expected a whole number ≥ 1`,
      );
      check(
        message.params?.seconds === message.retryInS,
        `A: rate_limited params.seconds ${String(message.params?.seconds)} ≠ retryInS ${message.retryInS}`,
      );
    }
    const wait = Math.max(...limited.map((m) => m.retryInS ?? 1));
    log(`  rate_limited with retryInS ${wait} s; waiting`);
    await sleep(wait * 1000 + PACE_SLACK_MS);

    // 4. Block and unblock ------------------------------------------------------------------
    log('4. A blocks B: B’s say and whisper never reach A; unblock → say arrives again');
    await socialResult(A, 'block', () => A.zone.block(B.character.name));
    const afterBlock = await waitFor(
      'A receives block_list with B',
      TIMEOUTS.message,
      () =>
        A.zone.blockLists.at(-1)?.entries.some((e) => e.name === B.character.name) &&
        A.zone.blockLists.at(-1),
    );
    check(afterBlock.max > 0, `A: block_list max ${afterBlock.max}, expected a positive limit`);
    const hidden = [text('Tohle by neměl nikdo z blokujících vidět'), text('Ani tenhle šepot')];
    await expectDelivered(B, { channel: 'say', text: hidden[0] ?? '' });
    await expectDelivered(B, { channel: 'whisper', to: A.character.name, text: hidden[1] ?? '' });
    await sleep(SILENCE_MS);
    const leaked = receivedFrom(A, B, hidden);
    check(
      leaked.length === 0,
      `A received ${leaked.length} line(s) of the blocked B (${leaked.map((m) => m.channel).join(', ')})`,
    );
    await socialResult(A, 'unblock', () => A.zone.unblock(B.character.name));
    await waitFor('A receives block_list without B', TIMEOUTS.message, () => {
      const list = A.zone.blockLists.at(-1);
      return list && !list.entries.some((e) => e.name === B.character.name);
    });
    const again = text('Zase mě slyšíš');
    await expectDelivered(B, { channel: 'say', text: again });
    await expectReceived(A, B, 'say', again);

    // 5. Report with context ------------------------------------------------------------------
    log('5. A reports B (spam); the CLI lists it with B’s lines as context');
    await socialResult(A, 'report', () =>
      A.zone.reportPlayer(B.character.name, 'spam', 'E2E: automatický test nahlášení'),
    );
    const reports = await cliRows(
      ['reports', 'list', '--status', 'new', '--limit', '100'],
      ['reports', 'entries', 'rows'],
    );
    const report = findReportWithContext(reports, B.character.name, [whisper, ...hidden, again]);
    check(
      report,
      `moderation reports list: no new report about ${B.character.name} with one of B's lines in context (${reports.length} row(s))`,
    );
    log(`  report ${String(report.id).slice(0, 8)} stored`);

    // 6. GM: forbidden, role via CLI, mute, unmute -------------------------------------------
    log('6. player gm_command → forbidden; CLI role B gm; B mutes and unmutes A');
    await gmCommand(B, { cmd: 'announce', text: text('Tohle nesmím') }, 'forbidden');
    await runModerationCli(['role', B.character.name, 'gm', '--operator', 'e2e']);
    roleGranted = true;
    // A connection cached as `player` is refused without a DB read while the moderation poll
    // runs (pre-release hardening), so the promotion counts only after the poll delivered it.
    await waitFor(
      `B receives chat_status with role gm (poll ${pollS} s)`,
      pollS * 1000 + BAN_SLACK_MS,
      () => B.zone.chatStatuses.find((s) => s.role === 'gm'),
    );
    const statusFrom = A.zone.chatStatuses.length;
    const systemFrom = A.zone.systemMessages.length;
    const muted = await gmCommand(B, { cmd: 'mute', target: A.character.name, minutes: 1 }, 'ok');
    check(
      muted.params?.name === A.character.name,
      `B: gm mute params.name ${String(muted.params?.name)}, expected ${A.character.name}`,
    );
    const mutedStatus = await waitFor('A receives chat_status with a mute', TIMEOUTS.message, () =>
      A.zone.chatStatuses.slice(statusFrom).find((s) => s.mutedUntil !== null),
    );
    check(
      typeof mutedStatus.mutedUntil === 'number' && mutedStatus.mutedUntil > 0,
      `A: chat_status.mutedUntil ${String(mutedStatus.mutedUntil)}, expected an end time`,
    );
    await waitFor('A receives system_msg system.muted', TIMEOUTS.message, () =>
      A.zone.systemMessages
        .slice(systemFrom)
        .find((m) => m.i18nKey === SYSTEM_MESSAGE_KEYS.muted && m.params?.until !== undefined),
    );
    await expectRejected(A, { channel: 'say', text: text('Jsem umlčený?') }, 'muted');
    const unmuteFrom = A.zone.chatStatuses.length;
    const unmuteSystemFrom = A.zone.systemMessages.length;
    await gmCommand(B, { cmd: 'unmute', target: A.character.name }, 'ok');
    await waitFor('A receives chat_status without a mute', TIMEOUTS.message, () =>
      A.zone.chatStatuses.slice(unmuteFrom).find((s) => s.mutedUntil === null),
    );
    await waitFor('A receives system_msg system.unmuted', TIMEOUTS.message, () =>
      A.zone.systemMessages
        .slice(unmuteSystemFrom)
        .find((m) => m.i18nKey === SYSTEM_MESSAGE_KEYS.unmuted),
    );
    const free = text('Už zase můžu mluvit');
    await expectDelivered(A, { channel: 'say', text: free });
    await expectReceived(B, A, 'say', free);

    // 7. Announce -------------------------------------------------------------------------------
    log('7. B announces; A receives system.announce');
    const announceFrom = A.zone.systemMessages.length;
    const announcement = text('Oznámení správce: test oznámení');
    await gmCommand(B, { cmd: 'announce', text: announcement }, 'ok');
    const announced = await waitFor('A receives system_msg system.announce', TIMEOUTS.message, () =>
      A.zone.systemMessages
        .slice(announceFrom)
        .find((m) => m.i18nKey === SYSTEM_MESSAGE_KEYS.announce),
    );
    check(
      announced.params?.text === announcement && announced.params.from === B.character.name,
      `A: system.announce params ${JSON.stringify(announced.params)}, expected the text from ${B.character.name}`,
    );

    // 8. Audit ------------------------------------------------------------------------------------
    log('8. moderation audit lists the GM commands (game) and the role change (cli)');
    const audit = await cliRows(['audit', '--limit', '100'], ['audit', 'entries', 'rows']);
    const missing = missingAuditEntries(audit, {
      gmLabel: `gm:${B.character.name}`,
      gameCommands: ['mute', 'unmute', 'announce'],
      roleTarget: B.character.name,
    });
    check(missing.length === 0, `moderation audit: missing ${missing.join('; ')}`);

    // 9. Kick ------------------------------------------------------------------------------------
    log(`9. B kicks A → error ${ERROR_CODES.kicked.code}, A rejoins`);
    await gmCommand(B, { cmd: 'kick', target: A.character.name }, 'ok');
    const kicked = A.zone;
    await waitFor(
      `A receives error ${ERROR_CODES.kicked.code} and is disconnected`,
      TIMEOUTS.leave,
      () =>
        kicked.errors.some((e) => e.code === ERROR_CODES.kicked.code) &&
        kicked.leftWith !== undefined,
      () =>
        `errors ${kicked.errors.map((e) => e.code).join(',') || 'none'}, left ${String(kicked.leftWith)}`,
    );
    A.zone = await join(baseUrl, A);
    await waitFor(
      'A receives chat_status after the rejoin',
      TIMEOUTS.message,
      () => A.zone.chatStatus,
    );

    // 10. Ban through the CLI ----------------------------------------------------------------------
    log(
      `10. CLI ban A → live ${ERROR_CODES.banned.code} within ${pollS} s + 3 s, join ${ERROR_CODES.banned.code}, login 403`,
    );
    const live = A.zone;
    await runModerationCli([
      'ban',
      A.character.name,
      '--days',
      '1',
      '--reason',
      'E2E test',
      '--operator',
      'e2e',
    ]);
    banned = true;
    await waitFor(
      `A receives error ${ERROR_CODES.banned.code} and is disconnected`,
      pollS * 1000 + BAN_SLACK_MS,
      () =>
        live.errors.some((e) => e.code === ERROR_CODES.banned.code) && live.leftWith !== undefined,
      () =>
        `errors ${live.errors.map((e) => e.code).join(',') || 'none'}, left ${String(live.leftWith)}`,
    );
    await expectJoinRejected(
      baseUrl,
      'banned A',
      joinOptions(A.session.accessToken, A.character.id),
      ERROR_CODES.banned.code,
    );
    expectError(
      await http.post(API_ROUTES.login, { json: { email: A.player.email, password } }),
      403,
      'account_banned',
    );
  } catch (error) {
    failure = error;
  } finally {
    await a?.zone.leaveQuietly();
    await b?.zone.leaveQuietly();
  }

  // Cleanup: the accounts are throwaway, but no ban or GM role is left behind.
  const cleanup: string[] = [];
  if (banned && a) {
    log('  cleanup: moderation unban A');
    await runModerationCli(['unban', a.character.name, '--operator', 'e2e']).catch(
      (error: unknown) => cleanup.push(describeError(error)),
    );
  }
  if (roleGranted && b) {
    log('  cleanup: moderation role B player');
    await runModerationCli(['role', b.character.name, 'player', '--operator', 'e2e']).catch(
      (error: unknown) => cleanup.push(describeError(error)),
    );
  }
  if (failure !== undefined) {
    throw failure instanceof Error ? failure : new E2eError(describeError(failure));
  }
  if (cleanup.length > 0) throw new E2eError(`chat cleanup failed: ${cleanup.join('; ')}`);
}
