/**
 * M4.12 admin tools through the zone room (docs/milestones/M4.12.md §6.2–§6.5, ADR 0045):
 * - in-game `ban` / `unban` for gm and admin, only on a LOWER role read from the DB, never on the
 *   own account (also its other character); audit row in the same transaction as the sanction;
 *   every live connection of the banned account gets 4008 (also one waiting for its
 *   reconnection); an offline ban refuses the next join; a failing ban changes nothing;
 * - `mute` / `unmute` of an OFFLINE character (the account's live character gets `chat_status`),
 *   `kick` stays online-only;
 * - `player_lookup` → `gm_player` right before `gm_result` (online/offline, own, role, ban/mute
 *   values, ≤ 10 sanctions newest first, never an e-mail or the full account id);
 * - the bug report inbox (`bug_reports_list|show|mark`): keyset pages, filters, counts, detail,
 *   status changes, unknown ids, deleted characters, read errors after the audit;
 * - non-staff are refused without an audit row. `bug_reports_disabled` is in zone-room-gm.test.ts.
 */
import { CloseCode } from '@colyseus/core';
import {
  type ChatStatusMessage,
  ERROR_CODES,
  type GmAnnouncementsMessage,
  type GmBugReportMessage,
  type GmBugReportsMessage,
  type GmCommandPayload,
  type GmPlayerMessage,
  type GmResultMessage,
  type SelfMessage,
  type SystemMessage,
} from '@ronnage/protocol';
import { characterNameKey } from '@ronnage/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { PERMANENT_BAN_UNTIL, type AccountRole } from '../src/moderation/types';
import {
  createMemoryBugReportRepository,
  type MemoryBugReportRepository,
} from '../src/persistence/memory-bug-reports';
import { createMemoryHotbarRepository } from '../src/persistence/memory-hotbars';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { reportInput } from './bug-report-cases';
import { OPEN_ZONE, testDeps, zoneContent } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  leftWith,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';

const ZONE = OPEN_ZONE.id;
const DAY_MS = 86_400_000;
/** The transport limit of `gm_command` is 2/s. */
const PACE_MS = 550;
const RECONNECT_WINDOW_S = 10;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let harness: RoomHarness;
let moderation: MemoryModerationRepository;
let reports: MemoryBugReportRepository;
/** Runs while the join of a character loads its action bar (after onAuth read the ban status). */
const duringAuth = new Map<string, () => Promise<unknown>>();

beforeAll(async () => {
  const bars = createMemoryHotbarRepository();
  moderation = createMemoryModerationRepository();
  reports = createMemoryBugReportRepository();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: zoneContent(OPEN_ZONE),
      moderation,
      reconnectWindowS: RECONNECT_WINDOW_S,
      bugReports: reports,
      hotbars: {
        load: async (characterId) => {
          await duringAuth.get(characterId)?.();
          return bars.load(characterId);
        },
        save: (characterId, slots) => bars.save(characterId, slots),
      },
    }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

let counter = 0;
function uniqueName(base: string): string {
  counter += 1;
  let n = counter;
  let suffix = '';
  while (n > 0) {
    suffix = String.fromCharCode(97 + ((n - 1) % 26)) + suffix;
    n = Math.floor((n - 1) / 26);
  }
  return `${base}${suffix}`;
}

type Joined = Player & { self: number; character: CharacterRecord };

/** A stored character (the moderation repository knows it too); not joined. */
function offline(
  base: string,
  options: { role?: AccountRole; accountId?: string; level?: number } = {},
): CharacterRecord {
  const character = harness.characters.add({
    name: uniqueName(base),
    zoneId: ZONE,
    x: 150,
    z: 150,
    level: options.level ?? 1,
    ...(options.accountId ? { accountId: options.accountId } : {}),
  });
  if (options.role) moderation.setRole(character.accountId, options.role);
  moderation.addCharacter({
    id: character.id,
    name: character.name,
    accountId: character.accountId,
    level: character.level,
    classId: character.classId,
  });
  return character;
}

async function join(character: CharacterRecord): Promise<Joined> {
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character };
}

function joinNew(
  base: string,
  options: { role?: AccountRole; accountId?: string; level?: number } = {},
): Promise<Joined> {
  return join(offline(base, options));
}

/** Sends a GM command and returns the next `gm_result` of that client. */
async function gm(player: Joined, payload: GmCommandPayload): Promise<GmResultMessage> {
  const count = player.log.all('gm_result').length + 1;
  player.room.send('gm_command', payload);
  const result = await player.log.next<GmResultMessage>('gm_result', count);
  await sleep(PACE_MS);
  return result;
}

const auditOf = (accountId: string) =>
  moderation.audit().filter((a) => a.actorAccountId === accountId);
const sanctionsOf = (accountId: string) =>
  moderation.sanctions().filter((s) => s.accountId === accountId);

/** Index of the last message of `type` in the client's log. */
const lastIndexOf = (player: Joined, type: string) =>
  player.log.messages.map((m) => m.type).lastIndexOf(type);

describe('in-game ban (M4.12)', () => {
  it('a gm bans a player: every connection of the account gets 4008, the rejoin is refused', async () => {
    const staff = await joinNew('Strazce', { role: 'gm' });
    const main = await joinNew('Podvodnik');
    const alt = await joinNew('Podvodnikdva', { accountId: main.character.accountId });
    const bystander = await joinNew('Svedek');
    await eventually(() => expect(stateOf(staff.room).playerCount).toBe(4));
    const kicksBefore = await counterValue(harness.deps.metrics.moderationKicks, {
      reason: 'ban',
    });
    const leftMain = leftWith(main.room);
    const leftAlt = leftWith(alt.room);
    const before = Date.now();
    expect(
      await gm(staff, { cmd: 'ban', target: main.character.name, days: 3, reason: 'Podvody' }),
    ).toEqual({
      cmd: 'ban',
      ok: true,
      i18nKey: 'ui.gm.result.banned',
      params: { name: main.character.name, days: 3 },
    });
    expect(await main.log.next('error')).toEqual(ERROR_CODES.banned);
    expect(await alt.log.next('error')).toEqual(ERROR_CODES.banned);
    expect(await leftMain).toBe(CloseCode.CONSENTED);
    expect(await leftAlt).toBe(CloseCode.CONSENTED);
    await eventually(() => expect(stateOf(staff.room).playerCount).toBe(2));
    expect(bystander.log.all('error')).toEqual([]);
    expect(await counterValue(harness.deps.metrics.moderationKicks, { reason: 'ban' })).toBe(
      kicksBefore + 2,
    );

    const accountId = main.character.accountId;
    expect(sanctionsOf(accountId)).toEqual([
      expect.objectContaining({
        kind: 'ban',
        reason: 'Podvody',
        createdByAccountId: staff.character.accountId,
        createdByLabel: `gm:${staff.character.name}`,
      }),
    ]);
    const until = moderation.bannedUntilOf(accountId)!.getTime();
    expect(until).toBeGreaterThanOrEqual(before + 3 * DAY_MS);
    expect(until).toBeLessThanOrEqual(Date.now() + 3 * DAY_MS);
    expect(moderation.revokedSessions(accountId)).toBe(1);
    expect(auditOf(staff.character.accountId)).toEqual([
      expect.objectContaining({
        source: 'game',
        actorRole: 'gm',
        command: 'ban',
        targetAccountId: accountId,
        targetLabel: main.character.name,
        params: { target: main.character.name, days: 3, reason: 'Podvody' },
        result: 'ok',
        applied: true,
      }),
    ]);
    await expect(joinAs(harness, main.character)).rejects.toMatchObject({
      code: ERROR_CODES.banned.code,
    });
    expect(
      await counterValue(harness.deps.metrics.gmCommands, { cmd: 'ban', result: 'ok' }),
    ).toBeGreaterThanOrEqual(1);
  }, 20_000);

  it('bans an offline character permanently (own key) and refuses its later join', async () => {
    const staff = await joinNew('Hlidac', { role: 'admin' });
    const away = offline('Nepritomny');
    expect(await gm(staff, { cmd: 'ban', target: away.name, days: null, reason: 'Boti' })).toEqual({
      cmd: 'ban',
      ok: true,
      i18nKey: 'ui.gm.result.banned_permanent',
      params: { name: away.name },
    });
    expect(moderation.bannedUntilOf(away.accountId)).toEqual(PERMANENT_BAN_UNTIL);
    expect(sanctionsOf(away.accountId)[0]).toMatchObject({ expiresAt: null, reason: 'Boti' });
    expect(auditOf(staff.character.accountId).at(-1)).toMatchObject({
      params: { target: away.name, days: null, reason: 'Boti' },
      result: 'ok',
    });
    await expect(joinAs(harness, away)).rejects.toMatchObject({ code: ERROR_CODES.banned.code });
  }, 15_000);

  it('a connection still joining when the ban commits is refused too (no poll needed)', async () => {
    const staff = await joinNew('Pohotovy', { role: 'gm' });
    // Banned after onAuth read the profile, before onJoin.
    const early = offline('Uprchlik');
    let result: GmResultMessage | undefined;
    duringAuth.set(early.id, async () => {
      result = await gm(staff, { cmd: 'ban', target: early.name, days: 1, reason: 'Podvody' });
    });
    try {
      await expect(joinAs(harness, early)).rejects.toMatchObject({ code: ERROR_CODES.banned.code });
    } finally {
      duringAuth.delete(early.id);
    }
    expect(result).toMatchObject({ ok: true });

    // Banned right after onJoin, around the spawn tick.
    const lateCharacter = offline('Opozdilec');
    const late = await joinAs(harness, lateCharacter);
    await late.log.next('welcome');
    const left = leftWith(late.room);
    expect(
      await gm(staff, { cmd: 'ban', target: lateCharacter.name, days: 1, reason: 'Podvody' }),
    ).toMatchObject({ ok: true });
    expect(await late.log.next('error')).toEqual(ERROR_CODES.banned);
    expect(await left).toBe(CloseCode.CONSENTED);

    // After an unban the account joins again at once.
    expect(await gm(staff, { cmd: 'unban', target: early.name })).toMatchObject({ ok: true });
    await join(early);
  }, 20_000);

  it('a reused name: the lookup warns, `account` reaches the former owner, the audit says deleted', async () => {
    const staff = await joinNew('Patrac', { role: 'gm' });
    const former = offline('Dvojnik');
    moderation.deleteCharacterNameKey(former.accountId, characterNameKey(former.name));
    const reuser = harness.characters.add({ name: former.name, zoneId: ZONE, x: 150, z: 150 });
    moderation.addCharacter({ ...reuser });
    const live = await join(reuser);
    const refOf = (character: CharacterRecord) => character.accountId.slice(0, 8);
    const lookup = async (account?: string) => {
      const target = former.name;
      const payload = { cmd: 'player_lookup', target, ...(account ? { account } : {}) } as const;
      expect(await gm(staff, payload)).toMatchObject({ ok: true });
      return staff.log.all<GmPlayerMessage>('gm_player').at(-1)!;
    };
    const current = await lookup();
    expect(current).toMatchObject({
      accountRef: refOf(reuser),
      online: true,
      otherAccounts: [refOf(former)],
    });
    expect(current).not.toHaveProperty('deleted');
    expect(await lookup(refOf(former))).toMatchObject({
      accountRef: refOf(former),
      deleted: true,
      online: false,
      otherAccounts: [refOf(reuser)],
    });

    // With the account the online owner of the name stays untouched.
    const target = former.name;
    const account = refOf(former);
    expect(await gm(staff, { cmd: 'mute', target, minutes: 5, account })).toMatchObject({
      ok: true,
      params: { name: target, minutes: 5 },
    });
    expect(
      await gm(staff, { cmd: 'ban', target, days: 1, reason: 'Podvody', account }),
    ).toMatchObject({ ok: true });
    expect(sanctionsOf(former.accountId).map((s) => s.kind)).toEqual(['mute', 'ban']);
    expect(sanctionsOf(reuser.accountId)).toEqual([]);
    expect(live.log.all('error')).toEqual([]);
    expect(auditOf(staff.character.accountId).at(-1)).toMatchObject({
      command: 'ban',
      targetAccountId: former.accountId,
      targetLabel: `${target} (deleted)`,
      params: { target, days: 1, reason: 'Podvody', account },
    });
    // Without the account `unban` means the live owner, who has no ban.
    expect(await gm(staff, { cmd: 'unban', target })).toMatchObject({ reason: 'not_banned' });
    expect(await gm(staff, { cmd: 'unban', target, account })).toMatchObject({ ok: true });
    expect(await gm(staff, { cmd: 'player_lookup', target, account: '00000000' })).toMatchObject({
      reason: 'not_found',
    });
  }, 20_000);

  it('only a lower role: gm → player; admin → player and gm; nobody → admin; never the own account', async () => {
    const staff = await joinNew('Dozor', { role: 'gm' });
    const admin = await joinNew('Vrchnost', { role: 'admin' });
    const otherGm = offline('Kolegyne', { role: 'gm' });
    const otherAdmin = offline('Sefova', { role: 'admin' });
    const ownAlt = offline('Dozordva', { accountId: staff.character.accountId, role: 'gm' });
    const ban = (target: string) => ({ cmd: 'ban', target, days: 1, reason: 'Zkouška' }) as const;

    expect(await gm(staff, ban(otherGm.name))).toMatchObject({
      ok: false,
      reason: 'protected',
      params: { name: otherGm.name },
    });
    expect(await gm(staff, ban(otherAdmin.name))).toMatchObject({ reason: 'protected' });
    expect(await gm(staff, ban(ownAlt.name))).toMatchObject({ reason: 'self' });
    expect(await gm(staff, { cmd: 'unban', target: otherGm.name })).toMatchObject({
      reason: 'protected',
    });
    expect(await gm(admin, ban(otherAdmin.name))).toMatchObject({ reason: 'protected' });
    expect(sanctionsOf(otherGm.accountId)).toEqual([]);
    expect(sanctionsOf(otherAdmin.accountId)).toEqual([]);
    expect(sanctionsOf(staff.character.accountId)).toEqual([]);
    expect(auditOf(staff.character.accountId).map((a) => [a.command, a.result])).toEqual([
      ['ban', 'protected'],
      ['ban', 'protected'],
      ['ban', 'self'],
      ['unban', 'protected'],
    ]);
    expect(auditOf(staff.character.accountId).every((a) => !a.applied)).toBe(true);

    expect(await gm(admin, ban(otherGm.name))).toMatchObject({ ok: true });
    expect(moderation.bannedUntilOf(otherGm.accountId)).not.toBeNull();
    expect(await gm(admin, { cmd: 'unban', target: otherGm.name })).toEqual({
      cmd: 'unban',
      ok: true,
      i18nKey: 'ui.gm.result.unbanned',
      params: { name: otherGm.name },
    });
    expect(moderation.bannedUntilOf(otherGm.accountId)).toBeNull();
  }, 20_000);

  it('unban: not_banned when no ban is in force (audited); unknown name → not_found', async () => {
    const staff = await joinNew('Smirce', { role: 'gm' });
    const clean = offline('Bezuhonny');
    expect(await gm(staff, { cmd: 'unban', target: clean.name })).toEqual({
      cmd: 'unban',
      ok: false,
      reason: 'not_banned',
      i18nKey: 'ui.gm.result.not_banned',
      params: { name: clean.name },
    });
    expect(await gm(staff, { cmd: 'ban', target: 'Nikdotakovy', days: 1, reason: 'x' })).toEqual({
      cmd: 'ban',
      ok: false,
      reason: 'not_found',
      i18nKey: 'ui.gm.result.not_found',
      params: { name: 'Nikdotakovy' },
    });
    expect(auditOf(staff.character.accountId).map((a) => [a.command, a.result])).toEqual([
      ['unban', 'not_banned'],
      ['ban', 'not_found'],
    ]);
    expect(auditOf(staff.character.accountId)[1]).toMatchObject({
      targetAccountId: null,
      targetLabel: 'Nikdotakovy',
    });
  }, 15_000);

  it('a missing reason is refused by the schema (invalid_message, no audit)', async () => {
    const staff = await joinNew('Formalni', { role: 'gm' });
    const target = offline('Bezduvodu');
    staff.room.send('gm_command', { cmd: 'ban', target: target.name, days: 1 });
    expect(await staff.log.next('error')).toEqual(ERROR_CODES.invalid_message);
    staff.room.send('gm_command', { cmd: 'ban', target: target.name, days: 0, reason: 'x' });
    expect(await staff.log.next('error', 2)).toEqual(ERROR_CODES.invalid_message);
    await sleep(200);
    expect(staff.log.all('gm_result')).toEqual([]);
    expect(auditOf(staff.character.accountId)).toEqual([]);
    expect(sanctionsOf(target.accountId)).toEqual([]);
  });

  it('a failing ban transaction answers error and changes nothing (no sanction, no kick)', async () => {
    const staff = await joinNew('Nesmely', { role: 'gm' });
    const target = await joinNew('Stastlivec');
    moderation.failMethod('ban');
    try {
      expect(
        await gm(staff, { cmd: 'ban', target: target.character.name, days: 1, reason: 'x' }),
      ).toMatchObject({ ok: false, reason: 'error' });
    } finally {
      moderation.failMethod('ban', false);
    }
    expect(sanctionsOf(target.character.accountId)).toEqual([]);
    expect(moderation.bannedUntilOf(target.character.accountId)).toBeNull();
    expect(auditOf(staff.character.accountId)).toEqual([]);
    expect(target.log.all('error')).toEqual([]);
    expect(stateOf(staff.room).playerCount).toBe(2);
  });

  it('a DB error while resolving the target answers error without an audit row', async () => {
    const staff = await joinNew('Opatrny', { role: 'gm' });
    moderation.failMethod('findCharacterAccount');
    try {
      expect(await gm(staff, { cmd: 'player_lookup', target: 'Kdokoli' })).toMatchObject({
        reason: 'error',
      });
      expect(await gm(staff, { cmd: 'mute', target: 'Kdokoli', minutes: 5 })).toMatchObject({
        reason: 'error',
      });
    } finally {
      moderation.failMethod('findCharacterAccount', false);
    }
    expect(auditOf(staff.character.accountId)).toEqual([]);
  });

  it('a banned staff sender is refused (forbidden, not audited) and closed with 4008', async () => {
    const staff = await joinNew('Padly', { role: 'gm' });
    const target = offline('Cil');
    const left = leftWith(staff.room);
    moderation.setBannedUntil(staff.character.accountId, new Date(Date.now() + DAY_MS));
    staff.room.send('gm_command', { cmd: 'ban', target: target.name, days: 1, reason: 'x' });
    expect(await staff.log.next<GmResultMessage>('gm_result')).toMatchObject({
      cmd: 'ban',
      reason: 'forbidden',
    });
    expect(await staff.log.next('error')).toEqual(ERROR_CODES.banned);
    expect(await left).toBe(CloseCode.CONSENTED);
    expect(auditOf(staff.character.accountId)).toEqual([]);
    expect(sanctionsOf(target.accountId)).toEqual([]);
  });

  it('a ban while the target waits for its reconnection ends the wait', async () => {
    const staff = await joinNew('Bdely', { role: 'gm' });
    const target = await joinNew('Odpojeny');
    await eventually(() => expect(stateOf(staff.room).playerCount).toBe(2));
    const token = target.room.reconnectionToken;
    void target.room.leave(false);
    await sleep(150);
    expect(
      await gm(staff, { cmd: 'ban', target: target.character.name, days: 1, reason: 'x' }),
    ).toMatchObject({ ok: true });
    await eventually(() => expect(stateOf(staff.room).playerCount).toBe(1), 2000);
    await expect(harness.colyseus.sdk.reconnect(token)).rejects.toBeDefined();
  }, 15_000);
});

describe('offline mute and unmute (M4.12)', () => {
  it('mutes and unmutes an offline character; the account’s live character follows', async () => {
    const staff = await joinNew('Tisitel', { role: 'gm' });
    const live = await joinNew('Mluvka');
    const away = offline('Mluvkadva', { accountId: live.character.accountId });
    await live.log.next<ChatStatusMessage>('chat_status');
    const statusCount = live.log.all('chat_status').length;
    expect(
      await gm(staff, { cmd: 'mute', target: away.name, minutes: 60, reason: 'Spam' }),
    ).toEqual({
      cmd: 'mute',
      ok: true,
      i18nKey: 'ui.gm.result.muted',
      params: { name: away.name, minutes: 60 },
    });
    const muted = await live.log.next<ChatStatusMessage>('chat_status', statusCount + 1);
    expect(muted.mutedUntil).toBeGreaterThan(Date.now());
    await eventually(() =>
      expect(live.log.all<SystemMessage>('system_msg').at(-1)?.i18nKey).toBe('system.muted'),
    );
    expect(sanctionsOf(live.character.accountId)).toEqual([
      expect.objectContaining({
        kind: 'mute',
        reason: 'Spam',
        createdByLabel: `gm:${staff.character.name}`,
      }),
    ]);
    expect(auditOf(staff.character.accountId).at(-1)).toMatchObject({
      command: 'mute',
      targetAccountId: live.character.accountId,
      targetLabel: away.name,
      result: 'ok',
    });

    expect(await gm(staff, { cmd: 'unmute', target: away.name })).toMatchObject({
      ok: true,
      params: { name: away.name },
    });
    expect(
      (await live.log.next<ChatStatusMessage>('chat_status', statusCount + 2)).mutedUntil,
    ).toBeNull();
    expect(sanctionsOf(live.character.accountId)[0]?.revokedAt).not.toBeNull();
  }, 15_000);

  it('self (own account, also its other character online or offline) and protected apply offline', async () => {
    const staff = await joinNew('Uzkostny', { role: 'gm' });
    const ownOnline = await joinNew('Uzkostnydva', {
      accountId: staff.character.accountId,
      role: 'gm',
    });
    const ownOffline = offline('Uzkostnytri', { accountId: staff.character.accountId });
    const peer = offline('Rovny', { role: 'gm' });
    expect(
      await gm(staff, { cmd: 'mute', target: ownOnline.character.name, minutes: 5 }),
    ).toMatchObject({ reason: 'self' });
    expect(await gm(staff, { cmd: 'mute', target: ownOffline.name, minutes: 5 })).toMatchObject({
      reason: 'self',
    });
    expect(await gm(staff, { cmd: 'unmute', target: peer.name })).toMatchObject({
      reason: 'protected',
      params: { name: peer.name },
    });
    expect(sanctionsOf(staff.character.accountId)).toEqual([]);
  }, 15_000);

  it('kick stays online-only; an unknown name is not_found for mute (audited)', async () => {
    const staff = await joinNew('Vyhazovac', { role: 'gm' });
    const away = offline('Doma');
    expect(await gm(staff, { cmd: 'kick', target: away.name })).toMatchObject({
      reason: 'not_found',
      params: { name: away.name },
    });
    expect(await gm(staff, { cmd: 'mute', target: 'Neexistujici', minutes: 5 })).toMatchObject({
      reason: 'not_found',
      params: { name: 'Neexistujici' },
    });
    expect(auditOf(staff.character.accountId).map((a) => [a.command, a.result])).toEqual([
      ['kick', 'not_found'],
      ['mute', 'not_found'],
    ]);
  });
});

describe('player lookup (M4.12)', () => {
  it('online player: gm_player right before gm_result ok, audited, quiet data only', async () => {
    const staff = await joinNew('Zkoumavy', { role: 'gm' });
    const target = await joinNew('Hledany', { level: 4 });
    expect(await gm(staff, { cmd: 'player_lookup', target: target.character.name })).toEqual({
      cmd: 'player_lookup',
      ok: true,
      i18nKey: 'ui.gm.result.player_found',
      params: { name: target.character.name },
    });
    const message = staff.log.all<GmPlayerMessage>('gm_player').at(-1)!;
    expect(lastIndexOf(staff, 'gm_player')).toBeLessThan(lastIndexOf(staff, 'gm_result'));
    expect(message).toEqual({
      name: target.character.name,
      level: 4,
      classId: target.character.classId,
      accountRef: target.character.accountId.slice(0, 8),
      role: 'player',
      online: true,
      own: false,
      bannedUntil: null,
      mutedUntil: null,
      sanctions: [],
    });
    const json = JSON.stringify(message);
    expect(json).not.toContain('@');
    expect(json).not.toContain(target.character.accountId);
    expect(auditOf(staff.character.accountId)).toEqual([
      expect.objectContaining({
        command: 'player_lookup',
        targetAccountId: target.character.accountId,
        targetLabel: target.character.name,
        params: { target: target.character.name },
        result: 'ok',
      }),
    ]);
  });

  it('offline: permanent ban and mute as 0, at most 10 sanctions newest first; own account', async () => {
    const staff = await joinNew('Archivar', { role: 'admin' });
    const ownAlt = offline('Archivardva', { accountId: staff.character.accountId, role: 'admin' });
    const away = offline('Hrisnik', { role: 'gm' });
    const by = { accountId: null, label: 'cli:ops' };
    const audit = {
      source: 'cli' as const,
      actorAccountId: null,
      actorLabel: 'cli:ops',
      actorRole: null,
      command: 'mute',
      targetAccountId: away.accountId,
      targetLabel: away.name,
      params: {},
      result: 'ok',
      applied: true,
    };
    const base = Date.now() - 60 * 60_000;
    for (let i = 0; i < 11; i++) {
      await moderation.mute(
        { accountId: away.accountId, kind: 'mute', reason: `r${i}`, expiresAt: null, by },
        audit,
        new Date(base + i * 60_000),
      );
    }
    await moderation.ban(
      { accountId: away.accountId, kind: 'ban', reason: 'konec', expiresAt: null, by },
      { ...audit, command: 'ban' },
      new Date(base + 30 * 60_000),
    );
    expect(await gm(staff, { cmd: 'player_lookup', target: away.name })).toMatchObject({
      ok: true,
    });
    const message = staff.log.all<GmPlayerMessage>('gm_player').at(-1)!;
    expect(message).toMatchObject({
      name: away.name,
      role: 'gm',
      online: false,
      own: false,
      bannedUntil: 0,
      mutedUntil: 0,
    });
    expect(message.sanctions).toHaveLength(10);
    expect(message.sanctions[0]).toEqual({
      kind: 'ban',
      createdAt: base + 30 * 60_000,
      expiresAt: null,
      revokedAt: null,
      by: 'cli:ops',
      reason: 'konec',
    });
    expect(message.sanctions.slice(1).map((s) => s.reason)).toEqual([
      'r10',
      'r9',
      'r8',
      'r7',
      'r6',
      'r5',
      'r4',
      'r3',
      'r2',
    ]);

    expect(await gm(staff, { cmd: 'player_lookup', target: ownAlt.name })).toMatchObject({
      ok: true,
    });
    expect(staff.log.all<GmPlayerMessage>('gm_player').at(-1)).toMatchObject({
      name: ownAlt.name,
      own: true,
      online: false,
      role: 'admin',
    });
  }, 15_000);

  it('a failing sanction read after the audit writes a second audit row and answers error', async () => {
    const staff = await joinNew('Smolar', { role: 'gm' });
    const target = offline('Neviditelny');
    moderation.failMethod('listSanctions');
    try {
      expect(await gm(staff, { cmd: 'player_lookup', target: target.name })).toMatchObject({
        reason: 'error',
      });
    } finally {
      moderation.failMethod('listSanctions', false);
    }
    expect(staff.log.all('gm_player')).toEqual([]);
    expect(auditOf(staff.character.accountId).map((a) => a.result)).toEqual(['ok', 'error']);
  });

  it('a player is refused (forbidden) without an audit row and without data', async () => {
    const player = await joinNew('Zvedavy');
    const target = offline('Tajny');
    expect(await gm(player, { cmd: 'player_lookup', target: target.name })).toMatchObject({
      reason: 'forbidden',
    });
    expect(await gm(player, { cmd: 'bug_reports_list', status: 'all', limit: 5 })).toMatchObject({
      reason: 'forbidden',
    });
    expect(player.log.all('gm_player')).toEqual([]);
    expect(player.log.all('gm_bug_reports')).toEqual([]);
    expect(auditOf(player.character.accountId)).toEqual([]);
  });
});

describe('announcement and maintenance history (M4.12 round 2)', () => {
  it('announce_history: the last applied announcements newest first, audited, gm and admin', async () => {
    const admin = await joinNew('Hlasatel', { role: 'admin' });
    const gmPlayer = await joinNew('Pomocnik', { role: 'gm' });
    expect(await gm(admin, { cmd: 'announce', text: 'Prvni zprava' })).toMatchObject({ ok: true });
    expect(await gm(gmPlayer, { cmd: 'announce', text: 'Druha zprava' })).toMatchObject({
      ok: true,
    });
    const result = await gm(gmPlayer, { cmd: 'announce_history' });
    expect(result).toMatchObject({ ok: true, cmd: 'announce_history' });
    const message = gmPlayer.log.all<GmAnnouncementsMessage>('gm_announcements').at(-1)!;
    expect(lastIndexOf(gmPlayer, 'gm_announcements')).toBeLessThan(
      lastIndexOf(gmPlayer, 'gm_result'),
    );
    expect(message.entries.slice(0, 2).map(({ by, text }) => ({ by, text }))).toEqual([
      { by: `gm:${gmPlayer.character.name}`, text: 'Druha zprava' },
      { by: `gm:${admin.character.name}`, text: 'Prvni zprava' },
    ]);
    expect(message.entries.every((entry) => Number.isFinite(entry.at))).toBe(true);
    expect(result.params?.count).toBe(message.entries.length);
    expect(auditOf(gmPlayer.character.accountId).map((a) => [a.command, a.result])).toContainEqual([
      'announce_history',
      'ok',
    ]);
  });

  it('maintenance_history without a repository answers maintenance_disabled (audited); players are refused', async () => {
    const admin = await joinNew('Udrzbar', { role: 'admin' });
    expect(await gm(admin, { cmd: 'maintenance_history' })).toMatchObject({
      ok: false,
      reason: 'maintenance_disabled',
    });
    expect(auditOf(admin.character.accountId).map((a) => [a.command, a.result])).toContainEqual([
      'maintenance_history',
      'maintenance_disabled',
    ]);
    const player = await joinNew('Zvidavy');
    expect(await gm(player, { cmd: 'announce_history' })).toMatchObject({ reason: 'forbidden' });
    expect(player.log.all('gm_announcements')).toEqual([]);
    expect(auditOf(player.character.accountId)).toEqual([]);
  });
});

describe('bug report inbox (M4.12)', () => {
  /** Stores `count` reports of a fresh account, newest last; returns them. */
  async function seed(count: number, at: number, sameTime = false) {
    const reporter = offline('Hlasitel');
    reports.setCharacterName(reporter.id, reporter.name);
    const rows = [];
    for (let i = 0; i < count; i++) {
      rows.push(
        await reports.insert(
          reportInput(reporter.accountId, { characterId: reporter.id, description: `Chyba ${i}` }),
          new Date(sameTime ? at : at + i * 1000),
        ),
      );
    }
    return { reporter, rows };
  }

  it('pages newest first with counts (keyset, equal timestamps), filters by status', async () => {
    const staff = await joinNew('Tridic', { role: 'gm' });
    // Far in the future, so these rows are the newest of the shared repository.
    const at = Date.now() + 1000 * DAY_MS;
    const { reporter, rows } = await seed(22, at);
    const tied = await seed(3, at + 100 * 1000, true);
    const newest = [...tied.rows].sort((a, b) => (a.id < b.id ? 1 : -1));
    const counts = await reports.countByStatus();

    expect(await gm(staff, { cmd: 'bug_reports_list', status: 'all', limit: 20 })).toEqual({
      cmd: 'bug_reports_list',
      ok: true,
      i18nKey: 'ui.gm.result.bug_reports_listed',
      params: { count: 20 },
    });
    expect(lastIndexOf(staff, 'gm_bug_reports')).toBeLessThan(lastIndexOf(staff, 'gm_result'));
    const first = staff.log.all<GmBugReportsMessage>('gm_bug_reports').at(-1)!;
    expect(first).toMatchObject({ status: 'all', before: null, hasMore: true, counts });
    expect(first.reports.slice(0, 3).map((r) => r.id)).toEqual(newest.map((r) => r.id));
    expect(first.reports[3]).toMatchObject({
      id: rows[21]!.id,
      ref: rows[21]!.id.slice(0, 8),
      preview: 'Chyba 21',
      status: 'new',
      characterName: reporter.name,
      errorCount: 1,
    });
    const last = first.reports.at(-1)!;

    expect(
      await gm(staff, { cmd: 'bug_reports_list', status: 'all', limit: 20, before: last.id }),
    ).toMatchObject({ ok: true });
    const second = staff.log.all<GmBugReportsMessage>('gm_bug_reports').at(-1)!;
    expect(second.before).toBe(last.id);
    expect(second.reports.slice(0, 5).map((r) => r.id)).toEqual(
      rows
        .slice(0, 5)
        .reverse()
        .map((r) => r.id),
    );

    await reports.setStatus(rows[0]!.id, 'resolved', 1, new Date());
    expect(
      await gm(staff, { cmd: 'bug_reports_list', status: 'resolved', limit: 50 }),
    ).toMatchObject({ ok: true });
    const resolved = staff.log.all<GmBugReportsMessage>('gm_bug_reports').at(-1)!;
    expect(resolved.reports.every((r) => r.status === 'resolved')).toBe(true);
    expect(resolved.reports.map((r) => r.id)).toContain(rows[0]!.id);
    expect(resolved.counts.resolved).toBe(counts.resolved + 1);
    expect(auditOf(staff.character.accountId).map((a) => a.params)).toEqual([
      { status: 'all', limit: 20 },
      { status: 'all', limit: 20, before: last.id },
      { status: 'resolved', limit: 50 },
    ]);
    expect(JSON.stringify(staff.log.all('gm_bug_reports'))).not.toContain('@');
  }, 20_000);

  it('shows a report in full without changing its status; marks it (audited, counts updated)', async () => {
    const staff = await joinNew('Opravar', { role: 'admin' });
    const { reporter, rows } = await seed(1, Date.now());
    const report = rows[0]!;
    const ref = report.id.slice(0, 8);
    expect(await gm(staff, { cmd: 'bug_report_show', id: report.id })).toEqual({
      cmd: 'bug_report_show',
      ok: true,
      i18nKey: 'ui.gm.result.bug_report_shown',
      params: { ref },
    });
    const shown = staff.log.all<GmBugReportMessage>('gm_bug_report').at(-1)!;
    expect(shown.report).toMatchObject({
      id: report.id,
      ref,
      status: 'new',
      characterName: reporter.name,
      accountRef: reporter.accountId.slice(0, 8),
      description: 'Chyba 0',
      position: { x: 10.5, z: -4 },
      viewport: { width: 1280, height: 720 },
      userAgent: 'TestAgent/1.0',
      errors: [{ atMs: 1, kind: 'error', message: 'boom', source: 'main.js:1:1' }],
      statusChangedAt: null,
    });
    expect((await reports.findById(report.id))?.status).toBe('new');

    for (const status of ['seen', 'resolved', 'new'] as const) {
      expect(await gm(staff, { cmd: 'bug_report_mark', id: report.id, status })).toEqual({
        cmd: 'bug_report_mark',
        ok: true,
        i18nKey: 'ui.gm.result.bug_report_marked',
        params: { ref, status },
      });
      const marked = staff.log.all<GmBugReportMessage>('gm_bug_report').at(-1)!;
      expect(marked.report.status).toBe(status);
      expect(marked.counts).toEqual(await reports.countByStatus());
    }
    expect(auditOf(staff.character.accountId).map((a) => [a.command, a.targetLabel])).toEqual([
      ['bug_report_show', `bug:${ref}`],
      ['bug_report_mark', `bug:${ref}`],
      ['bug_report_mark', `bug:${ref}`],
      ['bug_report_mark', `bug:${ref}`],
    ]);
    expect(auditOf(staff.character.accountId)[1]).toMatchObject({
      targetAccountId: reporter.accountId,
      params: { id: report.id, status: 'seen' },
      applied: true,
    });
  }, 15_000);

  it('a gm marks too; an unknown id → bug_report_not_found (audited); a deleted character keeps its name', async () => {
    const staff = await joinNew('Pomocnik', { role: 'gm' });
    const { reporter, rows } = await seed(1, Date.now());
    reports.setCharacterName(reporter.id, reporter.name, true);
    expect(
      await gm(staff, { cmd: 'bug_report_mark', id: rows[0]!.id, status: 'seen' }),
    ).toMatchObject({ ok: true });
    expect(staff.log.all<GmBugReportMessage>('gm_bug_report').at(-1)?.report).toMatchObject({
      status: 'seen',
      characterName: reporter.name,
      characterDeleted: true,
    });
    const unknown = '00000000-0000-4000-8000-000000000000';
    expect(await gm(staff, { cmd: 'bug_report_show', id: unknown })).toEqual({
      cmd: 'bug_report_show',
      ok: false,
      reason: 'bug_report_not_found',
      i18nKey: 'ui.gm.result.bug_report_not_found',
    });
    expect(
      await gm(staff, { cmd: 'bug_report_mark', id: unknown, status: 'resolved' }),
    ).toMatchObject({ reason: 'bug_report_not_found' });
    expect(auditOf(staff.character.accountId).slice(1)).toEqual([
      expect.objectContaining({
        command: 'bug_report_show',
        targetAccountId: null,
        targetLabel: 'bug:00000000',
        result: 'bug_report_not_found',
        applied: false,
      }),
      expect.objectContaining({ command: 'bug_report_mark', result: 'bug_report_not_found' }),
    ]);
  }, 15_000);

  it('a read error after the audit writes a second audit row; before the audit none', async () => {
    const staff = await joinNew('Nestastny', { role: 'gm' });
    const { rows } = await seed(1, Date.now());
    reports.failMethod('inbox');
    try {
      expect(await gm(staff, { cmd: 'bug_reports_list', status: 'new', limit: 5 })).toMatchObject({
        reason: 'error',
      });
    } finally {
      reports.failMethod('inbox', false);
    }
    reports.failMethod('findById');
    try {
      expect(await gm(staff, { cmd: 'bug_report_show', id: rows[0]!.id })).toMatchObject({
        reason: 'error',
      });
    } finally {
      reports.failMethod('findById', false);
    }
    expect(auditOf(staff.character.accountId).map((a) => [a.command, a.result])).toEqual([
      ['bug_reports_list', 'ok'],
      ['bug_reports_list', 'error'],
    ]);
    expect(staff.log.all('gm_bug_reports')).toEqual([]);
  });
});
