/**
 * M4.7 GM commands through the zone room (docs/milestones/M4.7.md §6.3, ADR 0024): DB role check
 * on every command (non-staff forbidden and not audited), protected/self rules, audit first,
 * mute/unmute, announce, kick (4009, despawn without linger even in combat), teleport_to and
 * summon through `gm.teleport`, audit-write failure -> nothing happens.
 */
import { CloseCode } from '@colyseus/core';
import {
  type ChatMessage,
  type ChatRejectedMessage,
  type ChatStatusMessage,
  type CombatEventsMessage,
  ERROR_CODES,
  type GmCommandPayload,
  type GmResultMessage,
  type SelfMessage,
  type SystemMessage,
} from '@ronnage/protocol';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AccountRole } from '../src/moderation/types';
import type { CharacterRecord } from '../src/characters/types';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { combatContent, COMBAT_ZONE, testDeps, WEAK_MOB, WEAK_MOB_AT } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  leftWith,
  mobsOf,
  near,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';

const ZONE = COMBAT_ZONE.id;
let harness: RoomHarness;
let moderation: MemoryModerationRepository;
/** Warnings and errors of the room (JSON lines). */
const logLines: Array<{ msg?: string; accountId?: string; why?: string }> = [];

beforeAll(async () => {
  moderation = createMemoryModerationRepository();
  const logger = pino(
    { level: 'warn' },
    { write: (line: string) => void logLines.push(JSON.parse(line) as (typeof logLines)[number]) },
  );
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, zoneId: ZONE, content: combatContent(), moderation, logger }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The transport limit of `gm_command` is 2/s. */
const PACE_MS = 550;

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

async function joinAt(base: string, x: number, z: number, role?: AccountRole): Promise<Joined> {
  const character = harness.characters.add({ name: uniqueName(base), zoneId: ZONE, x, z });
  if (role) moderation.setRole(character.accountId, role);
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character };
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

describe('ZoneRoom GM role checks', () => {
  it('refuses a player and never audits the attempt', async () => {
    const before = await counterValue(harness.deps.metrics.gmCommands, {
      cmd: 'announce',
      result: 'forbidden',
    });
    const player = await joinAt('Zvedavec', 150, 150);
    expect(await gm(player, { cmd: 'announce', text: 'Jsem správce!' })).toEqual({
      cmd: 'announce',
      ok: false,
      reason: 'forbidden',
      i18nKey: 'ui.gm.result.forbidden',
    });
    expect(auditOf(player.character.accountId)).toEqual([]);
    expect(
      await counterValue(harness.deps.metrics.gmCommands, { cmd: 'announce', result: 'forbidden' }),
    ).toBe(before + 1);
  });

  it('reads the role from the DB on every command and updates chat_status', async () => {
    const player = await joinAt('Povyseny', 150, 152);
    await player.log.next<ChatStatusMessage>('chat_status');
    moderation.setRole(player.character.accountId, 'gm');
    expect(await gm(player, { cmd: 'announce', text: 'Teď už smím.' })).toMatchObject({ ok: true });
    expect(await player.log.next<ChatStatusMessage>('chat_status', 2)).toEqual({
      role: 'gm',
      mutedUntil: null,
    });
    moderation.setRole(player.character.accountId, 'player');
    expect(await gm(player, { cmd: 'announce', text: 'A teď?' })).toMatchObject({
      ok: false,
      reason: 'forbidden',
    });
  });

  it('refuses a banned admin at once and closes the connection like the poll (4008)', async () => {
    const admin = await joinAt('Vyhosteny', 150, 156, 'admin');
    const witness = await joinAt('Divak', 150, 158);
    await witness.log.next<SystemMessage>('system_msg');
    const left = leftWith(admin.room);
    moderation.setBannedUntil(admin.character.accountId, new Date(Date.now() + 86_400_000));
    // The role stays admin (CLI `ban` never touches it); the ban alone takes the powers away.
    expect(await moderation.roleOf(admin.character.accountId)).toBe('admin');
    admin.room.send('gm_command', { cmd: 'announce', text: 'Ještě můžu?' });
    expect(await admin.log.next<GmResultMessage>('gm_result')).toEqual({
      cmd: 'announce',
      ok: false,
      reason: 'forbidden',
      i18nKey: 'ui.gm.result.forbidden',
    });
    expect(await admin.log.next('error')).toEqual(ERROR_CODES.banned);
    expect(await left).toBe(CloseCode.CONSENTED);
    expect(auditOf(admin.character.accountId)).toEqual([]);
    await sleep(200);
    expect(witness.log.all<SystemMessage>('system_msg')).toHaveLength(1);
  });

  it('logs refusals at most once per account per minute but counts every one', async () => {
    const player = await joinAt('Dotiravy', 150, 160);
    const before = await counterValue(harness.deps.metrics.gmCommands, {
      cmd: 'announce',
      result: 'forbidden',
    });
    const refusals = () =>
      logLines.filter(
        (l) => l.msg === 'gm command refused' && l.accountId === player.character.accountId,
      );
    for (const text of ['jedna', 'dvě', 'tři']) {
      expect(await gm(player, { cmd: 'announce', text })).toMatchObject({ reason: 'forbidden' });
    }
    expect(refusals()).toHaveLength(1);
    expect(refusals()[0]).toMatchObject({ why: 'not_staff' });
    expect(
      await counterValue(harness.deps.metrics.gmCommands, { cmd: 'announce', result: 'forbidden' }),
    ).toBe(before + 3);
  });

  it('answers error when the role cannot be read (not audited)', async () => {
    const admin = await joinAt('Nesmela', 150, 154, 'admin');
    moderation.failMethod('staffStatusOf');
    try {
      expect(await gm(admin, { cmd: 'announce', text: 'Haló' })).toEqual({
        cmd: 'announce',
        ok: false,
        reason: 'error',
        i18nKey: 'error.server_error',
      });
    } finally {
      moderation.failMethod('staffStatusOf', false);
    }
    expect(auditOf(admin.character.accountId)).toEqual([]);
  });

  it('audits not_found, self and protected and changes nothing', async () => {
    const gmA = await joinAt('Strazce', 140, 140, 'gm');
    const gmB = await joinAt('Kolega', 142, 140, 'gm');
    const admin = await joinAt('Vrchni', 144, 140, 'admin');
    expect(await gm(gmA, { cmd: 'kick', target: 'Nikdotakovy' })).toEqual({
      cmd: 'kick',
      ok: false,
      reason: 'not_found',
      i18nKey: 'ui.gm.result.not_found',
      params: { name: 'Nikdotakovy' },
    });
    expect(await gm(gmA, { cmd: 'mute', target: gmA.character.name, minutes: 5 })).toMatchObject({
      reason: 'self',
    });
    expect(await gm(gmA, { cmd: 'teleport_to', target: gmA.character.name })).toMatchObject({
      reason: 'self',
    });
    expect(await gm(gmA, { cmd: 'mute', target: gmB.character.name, minutes: 5 })).toEqual({
      cmd: 'mute',
      ok: false,
      reason: 'protected',
      i18nKey: 'ui.gm.result.protected',
      params: { name: gmB.character.name },
    });
    expect(await gm(gmA, { cmd: 'kick', target: admin.character.name })).toMatchObject({
      reason: 'protected',
    });
    expect(auditOf(gmA.character.accountId).map((a) => [a.command, a.result, a.applied])).toEqual([
      ['kick', 'not_found', false],
      ['mute', 'self', false],
      ['teleport_to', 'self', false],
      ['mute', 'protected', false],
      ['kick', 'protected', false],
    ]);
    expect(auditOf(gmA.character.accountId)[3]).toMatchObject({
      source: 'game',
      actorLabel: `gm:${gmA.character.name}`,
      actorRole: 'gm',
      targetAccountId: gmB.character.accountId,
      targetLabel: gmB.character.name,
      params: { target: gmB.character.name, minutes: 5 },
    });
    expect(moderation.sanctions().filter((s) => s.accountId === gmB.character.accountId)).toEqual(
      [],
    );
    // An admin may act on a gm (but teleport_to needs no rank at all).
    expect(await gm(admin, { cmd: 'mute', target: gmB.character.name, minutes: 1 })).toMatchObject({
      ok: true,
    });
  });
});

describe('ZoneRoom GM mute, unmute and announce', () => {
  it('mutes and unmutes with status and system lines for the target', async () => {
    const gmA = await joinAt('Umlcovatel', 160, 160, 'gm');
    const target = await joinAt('Kecal', 162, 160);
    await target.log.next<ChatStatusMessage>('chat_status');
    const before = Date.now();
    expect(
      await gm(gmA, { cmd: 'mute', target: target.character.name, minutes: 15, reason: 'spam' }),
    ).toEqual({
      cmd: 'mute',
      ok: true,
      i18nKey: 'ui.gm.result.muted',
      params: { name: target.character.name, minutes: 15 },
    });
    const status = await target.log.next<ChatStatusMessage>('chat_status', 2);
    expect(status.mutedUntil).toBeGreaterThanOrEqual(before + 15 * 60_000);
    expect(target.log.all<SystemMessage>('system_msg')).toContainEqual({
      i18nKey: 'system.muted',
      params: { until: status.mutedUntil! },
    });
    const sanction = moderation.sanctions().find((s) => s.accountId === target.character.accountId);
    expect(sanction).toMatchObject({
      kind: 'mute',
      reason: 'spam',
      createdByAccountId: gmA.character.accountId,
      createdByLabel: `gm:${gmA.character.name}`,
    });
    expect(sanction?.expiresAt?.getTime()).toBe(status.mutedUntil);

    target.room.send('chat', { channel: 'say', text: 'proč?' });
    expect(await target.log.next<ChatRejectedMessage>('chat_rejected')).toMatchObject({
      reason: 'muted',
      params: { until: status.mutedUntil! },
    });

    expect(await gm(gmA, { cmd: 'unmute', target: target.character.name })).toMatchObject({
      ok: true,
      i18nKey: 'ui.gm.result.unmuted',
    });
    expect(await target.log.next<ChatStatusMessage>('chat_status', 3)).toEqual({
      role: 'player',
      mutedUntil: null,
    });
    expect(target.log.all<SystemMessage>('system_msg').at(-1)).toEqual({
      i18nKey: 'system.unmuted',
    });
    target.room.send('chat', { channel: 'say', text: 'díky' });
    expect(await gmA.log.next<ChatMessage>('chat_message')).toMatchObject({ text: 'díky' });
    expect(auditOf(gmA.character.accountId).map((a) => [a.command, a.result, a.applied])).toEqual([
      ['mute', 'ok', true],
      ['unmute', 'ok', true],
    ]);
  });

  it('announces to the whole zone and audits the text', async () => {
    const before = await counterValue(harness.deps.metrics.chatAnnouncements);
    const admin = await joinAt('Hlasatel', 150, 160, 'admin');
    const near1 = await joinAt('Posluchac', 152, 160);
    const far = await joinAt('Samotar', 20, 280);
    expect(await gm(admin, { cmd: 'announce', text: 'Restart za 5 minut' })).toEqual({
      cmd: 'announce',
      ok: true,
      i18nKey: 'ui.gm.result.announced',
    });
    const expected = {
      i18nKey: 'system.announce',
      params: { text: 'Restart za 5 minut', from: admin.character.name },
    };
    for (const p of [admin, near1, far]) {
      await eventually(() => expect(p.log.all('system_msg')).toContainEqual(expected));
    }
    expect(auditOf(admin.character.accountId)).toEqual([
      expect.objectContaining({
        command: 'announce',
        actorRole: 'admin',
        params: { text: 'Restart za 5 minut' },
        targetAccountId: null,
        result: 'ok',
        applied: true,
      }),
    ]);
    expect(await counterValue(harness.deps.metrics.chatAnnouncements)).toBe(before + 1);
  });

  it('does nothing when the audit cannot be written', async () => {
    const gmA = await joinAt('Bezaudit', 170, 170, 'gm');
    const target = await joinAt('Stastlivec', 172, 170);
    moderation.failMethod('appendAudit');
    moderation.failMethod('mute');
    try {
      expect(await gm(gmA, { cmd: 'kick', target: target.character.name })).toMatchObject({
        ok: false,
        reason: 'error',
      });
      expect(
        await gm(gmA, { cmd: 'mute', target: target.character.name, minutes: 5 }),
      ).toMatchObject({ ok: false, reason: 'error' });
      expect(await gm(gmA, { cmd: 'announce', text: 'nic' })).toMatchObject({ reason: 'error' });
    } finally {
      moderation.failMethod('appendAudit', false);
      moderation.failMethod('mute', false);
    }
    await sleep(200);
    expect(target.log.all('error')).toEqual([]);
    expect(target.log.all('system_msg')).toEqual([{ i18nKey: 'system.welcome' }]);
    expect(auditOf(gmA.character.accountId)).toEqual([]);
    target.room.send('chat', { channel: 'say', text: 'pořád tu' });
    expect(await gmA.log.next<ChatMessage>('chat_message')).toMatchObject({ text: 'pořád tu' });
  });
});

describe('ZoneRoom GM kick', () => {
  it('kicks with 4009 and despawns at once even in combat', async () => {
    const kicksBefore = await counterValue(harness.deps.metrics.moderationKicks, {
      reason: 'kick',
    });
    const gmA = await joinAt('Vyhazovac', 150, 150, 'gm');
    const target = await joinAt('Rvac', WEAK_MOB_AT.x, WEAK_MOB_AT.z + 1.5);
    let mob: number | undefined;
    await eventually(() => {
      mob = mobsOf(target.room).find((m) => m.templateId === WEAK_MOB.id && !m.dead)?.id;
      expect(mob).toBeDefined();
    });
    target.room.send('attack', { entityId: mob!, seq: 1 });
    await eventually(() => {
      const events = target.log.all<CombatEventsMessage>('combat_events').flatMap((m) => m.events);
      expect(events.some((e) => e.src === target.self)).toBe(true);
    }, 5000);
    const countBefore = stateOf(gmA.room).playerCount;
    const left = leftWith(target.room);
    expect(await gm(gmA, { cmd: 'kick', target: target.character.name, reason: 'test' })).toEqual({
      cmd: 'kick',
      ok: true,
      i18nKey: 'ui.gm.result.kicked',
      params: { name: target.character.name },
    });
    expect(await target.log.next('error')).toEqual(ERROR_CODES.kicked);
    expect(await left).toBe(CloseCode.CONSENTED);
    // A combat logout would keep it in the world for `out_of_combat_s` (8 s).
    await eventually(() => expect(stateOf(gmA.room).playerCount).toBe(countBefore - 1), 1500);
    await eventually(() => expect(harness.characters.savesOf(target.character.id)).toHaveLength(1));
    expect(await counterValue(harness.deps.metrics.moderationKicks, { reason: 'kick' })).toBe(
      kicksBefore + 1,
    );
    expect(auditOf(gmA.character.accountId)).toEqual([
      expect.objectContaining({
        command: 'kick',
        params: { target: target.character.name, reason: 'test' },
        result: 'ok',
        applied: true,
      }),
    ]);

    // The player can come back.
    const back = await joinAs(harness, target.character);
    await back.log.next<SelfMessage>('self');
  }, 20_000);
});

describe('ZoneRoom GM teleports', () => {
  it('teleport_to moves the GM to the target, summon the target to the GM', async () => {
    const gmA = await joinAt('Cestovatel', 150, 150, 'gm');
    const target = await joinAt('Ztraceny', 100, 120);
    expect(await gm(gmA, { cmd: 'teleport_to', target: target.character.name })).toEqual({
      cmd: 'teleport_to',
      ok: true,
      i18nKey: 'ui.gm.result.teleported',
      params: { name: target.character.name },
    });
    await eventually(() =>
      expect(playerOf(gmA.room, gmA.self)).toMatchObject({ x: near(100), z: near(120) }),
    );
    await eventually(() => expect(playerOf(gmA.room, target.self)).toBeDefined());

    const summoned = await joinAt('Privolany', 200, 100);
    expect(await gm(gmA, { cmd: 'summon', target: summoned.character.name })).toMatchObject({
      ok: true,
      i18nKey: 'ui.gm.result.summoned',
    });
    await eventually(() =>
      expect(playerOf(summoned.room, summoned.self)).toMatchObject({ x: near(100), z: near(120) }),
    );
    expect(summoned.log.all('system_msg')).toContainEqual({ i18nKey: 'system.teleported' });
    expect(auditOf(gmA.character.accountId).map((a) => [a.command, a.result])).toEqual([
      ['teleport_to', 'ok'],
      ['summon', 'ok'],
    ]);
  });

  it('may teleport to a GM of equal rank but not summon one', async () => {
    const gmA = await joinAt('Navstevnik', 150, 150, 'gm');
    const gmB = await joinAt('Hostitel', 120, 150, 'gm');
    expect(await gm(gmA, { cmd: 'teleport_to', target: gmB.character.name })).toMatchObject({
      ok: true,
    });
    expect(await gm(gmA, { cmd: 'summon', target: gmB.character.name })).toMatchObject({
      ok: false,
      reason: 'protected',
    });
  });
});

describe('ZoneRoom admin menu without a maintenance repository (M4.10)', () => {
  it('answers maintenance_disabled (audited) while who still works', async () => {
    const admin = await joinAt('Bezudrzby', 150, 170, 'admin');
    expect(await gm(admin, { cmd: 'maintenance_announce', inS: 600 })).toEqual({
      cmd: 'maintenance_announce',
      ok: false,
      reason: 'maintenance_disabled',
      i18nKey: 'ui.gm.result.maintenance_disabled',
    });
    expect(await gm(admin, { cmd: 'maintenance_cancel' })).toMatchObject({
      ok: false,
      reason: 'maintenance_disabled',
    });
    expect(await gm(admin, { cmd: 'who' })).toMatchObject({ ok: true, params: { count: 1 } });
    expect(admin.log.all('gm_who')).toHaveLength(1);
    expect(auditOf(admin.character.accountId).map((a) => [a.command, a.result, a.applied])).toEqual(
      [
        ['maintenance_announce', 'maintenance_disabled', false],
        ['maintenance_cancel', 'maintenance_disabled', false],
        ['who', 'ok', true],
      ],
    );
  });
});

describe('ZoneRoom admin menu without a bug report repository (M4.12)', () => {
  it('answers bug_reports_disabled (audited) for every inbox command', async () => {
    const staff = await joinAt('Bezhlaseni', 150, 172, 'gm');
    const id = '11111111-2222-4333-8444-555555555555';
    expect(await gm(staff, { cmd: 'bug_reports_list', status: 'new', limit: 20 })).toEqual({
      cmd: 'bug_reports_list',
      ok: false,
      reason: 'bug_reports_disabled',
      i18nKey: 'ui.gm.result.bug_reports_disabled',
    });
    expect(await gm(staff, { cmd: 'bug_report_show', id })).toMatchObject({
      reason: 'bug_reports_disabled',
    });
    expect(await gm(staff, { cmd: 'bug_report_mark', id, status: 'seen' })).toMatchObject({
      reason: 'bug_reports_disabled',
    });
    expect(staff.log.all('gm_bug_reports')).toEqual([]);
    expect(auditOf(staff.character.accountId).map((a) => [a.command, a.result, a.applied])).toEqual(
      [
        ['bug_reports_list', 'bug_reports_disabled', false],
        ['bug_report_show', 'bug_reports_disabled', false],
        ['bug_report_mark', 'bug_reports_disabled', false],
      ],
    );
  });
});
