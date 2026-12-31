/**
 * U1 (ADR 0106, docs/milestones/U1.md): „Uživatelé“ over real connections: only an admin, the role read from the database, the audit before the
 * answer, the answer to the asking admin alone, and no address or search text anywhere else.
 */
import { Writable } from 'node:stream';
import type {
  GmAccountItemsMessage,
  GmAccountMessage,
  GmAccountsMessage,
  GmCommandPayload,
  GmResultMessage,
  SelfMessage,
} from '@ronnage/protocol';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { type AccountRole, PERMANENT_BAN_UNTIL } from '../src/moderation/types';
import {
  createMemoryAccountsAdminRepository,
  createMemoryModerationRepository,
  type MemoryAccount,
  type MemoryAccountsAdminRepository,
  type MemoryModerationRepository,
} from '../src/persistence';
import { key, newCharacter, newPerson, PEOPLE_RULES } from './accounts-admin-cases';
import { OPEN_ZONE, testDeps, zoneContent } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

const ZONE = OPEN_ZONE.id;
const LIST = { cmd: 'accounts_list', kind: 'player', order: 'seen', offset: 0, limit: 25 } as const;
const UNKNOWN = '0b7e3c1a-4c55-4a5e-9d0e-6f1b2a3c4d5e';
/** Transport limit of gm_command. */
const PACE_MS = 550;

let harness: RoomHarness;
let moderation: MemoryModerationRepository;
let people: MemoryAccountsAdminRepository;
let logged = '';

beforeAll(async () => {
  people = createMemoryAccountsAdminRepository(PEOPLE_RULES);
  moderation = createMemoryModerationRepository(undefined, people);
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      logged += chunk.toString();
      done();
    },
  });
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      ...{ tokens, characters, moderation },
      zoneId: ZONE,
      content: zoneContent(OPEN_ZONE),
      logger: pino({ level: 'trace' }, sink),
    }),
  );
});
beforeEach(() => {
  people.before = () => Promise.resolve();
  logged = '';
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

type Joined = Player & { character: CharacterRecord; person: MemoryAccount };

let counter = 0;
/** Somebody the room and the database know; the database has an older level. */
async function enter(role: AccountRole, more: Partial<MemoryAccount> = {}): Promise<Joined> {
  counter += 1;
  const name = `Osoba${String.fromCharCode(96 + counter)}`;
  const at = { zoneId: ZONE, x: 150, z: 150 };
  const character = harness.characters.add({ name, level: 3, ...at });
  const { id, accountId } = character;
  const person = newPerson({
    id: accountId,
    role,
    characters: [newCharacter({ id, name, level: 1 })],
    ...more,
  });
  people.add(person);
  moderation.setRole(accountId, role);
  if (more.kind === 'bot') return { ...({} as Player), character, person };
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, character, person };
}

async function gm(player: Player, payload: GmCommandPayload): Promise<GmResultMessage> {
  const count = player.log.all('gm_result').length + 1;
  player.room.send('gm_command', payload);
  const result = await player.log.next<GmResultMessage>('gm_result', count);
  await new Promise((resolve) => setTimeout(resolve, PACE_MS));
  return result;
}
const auditOf = ({ person }: Joined) =>
  moderation
    .audit()
    .filter(({ actorAccountId }) => actorAccountId === person.id)
    .map(({ command, targetAccountId, targetLabel, params, result, applied, actorRole }) => ({
      ...{ command, targetAccountId, targetLabel, params, result, applied, actorRole },
    }));
const answersOf = (player: Player) =>
  ['gm_accounts', 'gm_account', 'gm_account_items'].flatMap((type) => player.log.all(type));

describe('„Uživatelé“ in the zone room', () => {
  it('an admin gets the page, with who is in the game and on which level now', async () => {
    const admin = await enter('admin');
    const other = await enter('admin');
    const player = await enter('player', { sessions: [key(1)] });
    const away = newPerson({
      bannedUntil: PERMANENT_BAN_UNTIL,
      mutes: [{ expiresAt: null, revokedAt: null }],
    });
    people.add(away);

    expect(await gm(admin, LIST)).toEqual({
      ...{ cmd: 'accounts_list', ok: true, i18nKey: 'ui.gm.result.accounts_listed' },
      params: { count: 4 },
    });
    const [page] = admin.log.all<GmAccountsMessage>('gm_accounts');
    expect(page).toMatchObject({ kind: 'player', order: 'seen', offset: 0, total: 4 });
    expect(page?.rows.find(({ id }) => id === player.person.id)).toEqual({
      id: player.person.id,
      ref: player.person.id.slice(0, 8),
      email: player.person.email,
      emailVerified: true,
      role: 'player',
      createdAt: player.person.createdAt.getTime(),
      lastLoginAt: player.person.sessions[0]?.createdAt.getTime(),
      lastPlayedAt: null,
      online: true,
      bannedUntil: null,
      mutedUntil: null,
      characters: [{ name: player.character.name, classId: 'class.warden', level: 3 }],
    });
    expect(page?.rows.find(({ id }) => id === away.id)).toMatchObject({
      ...{ online: false, bannedUntil: 0, mutedUntil: 0 },
    });
    // The answer comes right before `gm_result`, and to nobody else.
    const types = admin.log.messages.map(({ type }) => type);
    expect(types[types.lastIndexOf('gm_result') - 1]).toBe('gm_accounts');
    expect([...answersOf(other), ...answersOf(player)]).toEqual([]);
  });

  it('shows one person and what he has', async () => {
    const admin = await enter('admin');
    const items = [
      { itemId: 'item.test_herb', qty: 3, slot: 'bag:0' },
      { itemId: 'item.test_cap', qty: 1, slot: 'equip:head' },
    ];
    const live = newCharacter({ currency: 70, items });
    const gone = newCharacter({ deletedAt: new Date() });
    const person = newPerson({ characters: [gone, live], shared: { currency: 900, items: [] } });
    people.add(person);

    const account = person.id;
    expect(await gm(admin, { cmd: 'account_show', account })).toEqual({
      ...{ cmd: 'account_show', ok: true, i18nKey: 'ui.gm.result.account_shown' },
    });
    const [shown] = admin.log.all<GmAccountMessage>('gm_account');
    expect(shown).toMatchObject({
      ...{ id: account, kind: 'player', email: person.email, online: false },
      characters: [
        { id: live.id, bag: 1, worn: 1, chest: 0, currency: 70, online: false, deletedAt: null },
        { id: gone.id, deletedAt: gone.deletedAt?.getTime() },
      ],
      shared: { stacks: 0, currency: 900 },
    });
    expect(shown).not.toHaveProperty('leavesAt');

    const bag = { cmd: 'account_items', account, character: live.id, place: 'bag' } as const;
    expect(await gm(admin, bag)).toMatchObject({ ok: true });
    expect(await gm(admin, { cmd: 'account_items', account, place: 'shared' })).toMatchObject({
      ok: true,
    });
    expect(admin.log.all<GmAccountItemsMessage>('gm_account_items')).toEqual([
      { account, character: live.id, place: 'bag', currency: 70, slots: 40, items },
      { account, character: null, place: 'shared', currency: 900, slots: 48, items: [] },
    ]);
    const target = { targetAccountId: account, targetLabel: account.slice(0, 8), result: 'ok' };
    expect(auditOf(admin)).toMatchObject([
      { ...target, command: 'account_show', params: {} },
      { ...target, command: 'account_items', params: { place: 'bag', character: live.id } },
      { ...target, command: 'account_items', params: { place: 'shared' } },
    ]);
  });

  it('a guest has no address and goes some day, a bot is nobody', async () => {
    const admin = await enter('admin');
    const guest = newPerson({ kind: 'guest', sessions: [key(1)] });
    people.add(guest);
    const bot = await enter('player', { kind: 'bot' });
    expect(await gm(admin, { ...LIST, kind: 'guest' })).toMatchObject({ params: { count: 1 } });
    expect(await gm(admin, { cmd: 'account_show', account: guest.id })).toMatchObject({ ok: true });
    const [page] = admin.log.all<GmAccountsMessage>('gm_accounts');
    const [shown] = admin.log.all<GmAccountMessage>('gm_account');
    for (const one of [page?.rows[0], shown]) {
      expect(one).toMatchObject({ id: guest.id, email: null, emailVerified: false });
      expect(one?.leavesAt).toBeTypeOf('number');
    }
    expect(JSON.stringify(answersOf(admin))).not.toContain('invalid');

    const refused = { ok: false, reason: 'account_not_found' };
    expect(await gm(admin, { cmd: 'account_show', account: bot.person.id })).toMatchObject(refused);
    expect(await gm(admin, { cmd: 'account_show', account: UNKNOWN })).toMatchObject(refused);
    const noCharacter = { cmd: 'account_items', account: guest.id, place: 'bag' } as const;
    expect(await gm(admin, noCharacter)).toMatchObject(refused);
    expect(answersOf(admin)).toHaveLength(2);
    // The first row says that he asked, the second that there was nothing to show.
    expect(auditOf(admin).slice(-2)).toMatchObject([
      { command: 'account_items', result: 'ok', applied: true },
      { command: 'account_items', result: 'account_not_found', applied: false },
    ]);
  });

  it('a gm gets `admin_only`, a player `forbidden`, and the database decides who is what', async () => {
    const master = await enter('gm');
    const player = await enter('player');
    const former = await enter('admin');
    let reads = 0;
    people.before = () => {
      reads += 1;
      return Promise.resolve();
    };
    const account = player.person.id;
    const commands = [
      LIST,
      { cmd: 'account_show', account },
      { cmd: 'account_items', account, place: 'shared' },
    ] as const;
    for (const command of commands) {
      expect(await gm(master, command)).toMatchObject({ ok: false, reason: 'admin_only' });
      expect(await gm(player, command)).toMatchObject({ ok: false, reason: 'forbidden' });
    }
    expect(auditOf(master)).toMatchObject(
      commands.map(({ cmd }) => ({
        ...{ command: cmd, result: 'admin_only', applied: false, actorRole: 'gm' },
      })),
    );
    expect(auditOf(player)).toEqual([]);
    // Only the database knows yet that he is no admin any more.
    moderation.setRole(former.person.id, 'gm');
    expect(await gm(former, LIST)).toMatchObject({ reason: 'admin_only' });
    expect([master, player, former].flatMap(answersOf)).toEqual([]);
    expect(reads).toBe(0);
  });

  it('nothing is read before the audit row is written', async () => {
    const admin = await enter('admin');
    const rows: number[] = [];
    people.before = () => {
      rows.push(auditOf(admin).length);
      return Promise.resolve();
    };
    expect(await gm(admin, LIST)).toMatchObject({ ok: true });
    expect(rows).toEqual([1]);
    moderation.failMethod('appendAudit');
    try {
      expect(await gm(admin, LIST)).toMatchObject({ ok: false, reason: 'error' });
    } finally {
      moderation.failMethod('appendAudit', false);
    }
    expect(rows).toEqual([1]);
    expect(admin.log.all('gm_accounts')).toHaveLength(1);
  });

  it('an address or a search text goes to the asking admin and nowhere else', async () => {
    const admin = await enter('admin');
    const found = newPerson({ email: 'needle@ronnage.test' });
    people.add(found);
    const search = { ...LIST, query: 'needle@ronn' };
    expect(await gm(admin, search)).toMatchObject({ params: { count: 1 } });
    // A failed statement of drizzle carries its parameters, also in its message.
    people.before = () =>
      Promise.reject(
        Object.assign(new Error('Failed query: select … params: needle@ronn'), {
          ...{ query: 'select …', params: ['needle@ronn'] },
          cause: Object.assign(new Error('canceling statement'), { code: '57014' }),
        }),
      );
    expect(await gm(admin, search)).toEqual({
      ...{ cmd: 'accounts_list', ok: false, reason: 'error', i18nKey: 'error.server_error' },
    });
    people.before = () => Promise.resolve();
    // Refused by the schema: too long, and an unknown field.
    admin.room.send('gm_command', { ...search, query: `needle${'x'.repeat(80)}` });
    admin.room.send('gm_command', { ...search, email: 'needle@ronnage.test' });
    await admin.log.next('error');

    const base = { kind: 'player', order: 'seen', offset: 0, search: true };
    expect(auditOf(admin)).toMatchObject([
      { command: 'accounts_list', targetLabel: null, params: base, result: 'ok' },
      { command: 'accounts_list', targetLabel: null, params: base, result: 'ok' },
      { command: 'accounts_list', targetLabel: null, params: base, result: 'error' },
    ]);
    expect(logged).toContain('gm accounts: read failed');
    const metrics = await harness.deps.metrics.registry.metrics();
    const told = admin.log.messages.filter(({ type }) => type !== 'gm_accounts');
    for (const place of [logged, metrics, JSON.stringify([moderation.audit(), told])]) {
      expect(place).not.toMatch(/needle|ronnage\.test/);
    }
    const { gmCommands } = harness.deps.metrics;
    expect(await counterValue(gmCommands, { cmd: 'accounts_list', result: 'ok' })).toBeGreaterThan(
      0,
    );
  });

  it.each([
    ['gm', 'admin_only'],
    ['player', 'forbidden'],
  ] as const)(
    'an admin the room knows to be a %s before the answer is here gets none',
    async (role, reason) => {
      const admin = await enter('admin');
      const gate = Promise.withResolvers<void>();
      let reads = 0;
      people.before = () => {
        reads += 1;
        return gate.promise;
      };
      admin.room.send('gm_command', LIST);
      await eventually(() => expect(reads).toBe(1));
      await new Promise((resolve) => setTimeout(resolve, PACE_MS));
      moderation.setRole(admin.person.id, role);
      // The next command tells the room, as the poll would.
      expect(await gm(admin, { cmd: 'who' })).toMatchObject({ ok: role === 'gm' });
      gate.resolve();
      const result = await admin.log.next<GmResultMessage>('gm_result', 2);
      expect(result).toMatchObject({ cmd: 'accounts_list', ok: false, reason });
      expect(answersOf(admin)).toEqual([]);
      const rows = auditOf(admin).filter(({ command }) => command === 'accounts_list');
      expect(rows).toMatchObject([
        { result: 'ok', applied: true, actorRole: 'admin' },
        { result: reason, applied: false, actorRole: role },
      ]);
    },
  );

  it('a slow database holds up neither the game nor other commands', async () => {
    const admin = await enter('admin');
    const gate = Promise.withResolvers<void>();
    people.before = () => gate.promise;
    admin.room.send('gm_command', LIST);
    await new Promise((resolve) => setTimeout(resolve, PACE_MS));
    expect(await gm(admin, { cmd: 'who' })).toMatchObject({ cmd: 'who', ok: true });
    expect(admin.log.all('gm_accounts')).toEqual([]);
    gate.resolve();
    await admin.log.next('gm_accounts');
  });
});
