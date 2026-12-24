/**
 * Players on the atlas of staff (ADR 0062 addendum): what `gm_map` holds, who gets it, and that nothing is
 * shown without the role and the audit row. No director of bots here: the map does not need one.
 */
import {
  type GmMapMessage,
  type GmResultMessage,
  type SelfMessage,
  STAFF_MAP_INTERVAL_MS,
  STAFF_MAP_LIMITS,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRole } from '../src/moderation/types';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import type { SocialMember } from '../src/rooms/zone-social';
import { type StaffMapCharacter, ZoneStaffMap } from '../src/rooms/zone-staff-map';
import { combatContent, COMBAT_ZONE, testDeps } from './fixtures';
import { eventually, joinAs, playerOf, type RoomHarness, startRoomServer } from './support-room';

describe('ZoneStaffMap', () => {
  let characters: StaffMapCharacter[];
  let asked: number;
  let connected: Set<SocialMember>;
  let sent: Array<[string, GmMapMessage]>;
  let nowMs: number;
  let map: ZoneStaffMap;

  const clientOf = (name: string) =>
    ({
      send: (_: string, message: unknown) => void sent.push([name, message as GmMapMessage]),
    }) as SocialMember['client'];
  function member(name: string, entity: number, role: AccountRole = 'gm') {
    const who = {
      record: { id: `char-${name}`, name },
      entity,
      social: { role },
      client: clientOf(name),
    } as unknown as { -readonly [K in keyof SocialMember]: SocialMember[K] };
    connected.add(who);
    return who;
  }
  const character = (id: number, over: Partial<StaffMapCharacter> = {}): StaffMapCharacter => ({
    id,
    name: `Postava ${id}`,
    level: 3,
    x: 10.4,
    z: 20.6,
    dead: false,
    bot: false,
    ...over,
  });
  const watch = (who: SocialMember) => map.start(who, map.wish(who, true));
  const step = (ms: number) => map.stepped((nowMs += ms));

  beforeEach(() => {
    characters = [character(1), character(2, { dead: true }), character(3, { bot: true })];
    asked = 0;
    connected = new Set();
    sent = [];
    nowMs = 5000;
    map = new ZoneStaffMap(
      'zone.test',
      {
        characters: () => {
          asked += 1;
          return characters;
        },
        isConnected: (who) => connected.has(who),
      },
      () => nowMs,
    );
  });

  it('sends everybody but the receiver: id, name, level and whole metres, nothing else', () => {
    expect(watch(member('Vlasta', 1))).toBe(true);
    expect(sent).toEqual([
      [
        'Vlasta',
        {
          zoneId: 'zone.test',
          entries: [
            { id: 2, name: 'Postava 2', level: 3, x: 10, z: 21, dead: true },
            { id: 3, name: 'Postava 3', level: 3, x: 10, z: 21, bot: true },
          ],
        },
      ],
    ]);
  });

  it('goes on every two seconds and computes nothing while nobody watches', () => {
    const gm = member('Vlasta', 1);
    step(STAFF_MAP_INTERVAL_MS * 3);
    expect(asked).toBe(0);
    watch(gm);
    step(100);
    expect(sent).toHaveLength(1);
    step(STAFF_MAP_INTERVAL_MS - 100);
    expect(sent).toHaveLength(2);
    map.wish(gm, false);
    step(STAFF_MAP_INTERVAL_MS * 3);
    expect(sent).toHaveLength(2);
    expect(asked).toBe(2);
  });

  it('forgets who left, lost the role or came back over a new connection', () => {
    const [gone, demoted, back, stays] = [
      member('Odesla', 11),
      member('Bezprava', 12),
      member('Navrat', 13),
      member('Zustava', 14, 'admin'),
    ];
    for (const who of [gone, demoted, back, stays]) watch(who);
    sent = [];
    connected.delete(gone);
    demoted.social.role = 'player';
    back.client = clientOf('Navrat');
    step(STAFF_MAP_INTERVAL_MS);
    expect(sent.map(([name]) => name)).toEqual(['Zustava']);
    // Nobody is watched again by itself.
    connected.add(gone);
    demoted.social.role = 'gm';
    step(STAFF_MAP_INTERVAL_MS);
    expect(sent.map(([name]) => name)).toEqual(['Zustava', 'Zustava']);
  });

  it('a slow opening never overtakes the closing after it, nor another page', () => {
    const gm = member('Vlasta', 1);
    const first = map.wish(gm, true);
    map.wish(gm, false);
    expect(map.start(gm, first)).toBe(true);
    const second = map.wish(gm, true);
    gm.client = clientOf('Vlasta');
    expect(map.start(gm, second)).toBe(true);
    step(STAFF_MAP_INTERVAL_MS);
    expect(sent).toEqual([]);
    connected.delete(gm);
    expect(watch(gm)).toBe(false);
  });

  it('is cut off at the limit, real players first', () => {
    characters = Array.from({ length: STAFF_MAP_LIMITS.maxEntries + 20 }, (_, i) =>
      character(i + 1, { bot: i < 30 }),
    );
    watch(member('Vlasta', 100));
    const entries = sent[0]?.[1].entries ?? [];
    expect(entries).toHaveLength(STAFF_MAP_LIMITS.maxEntries);
    expect(entries.filter(({ bot }) => !bot)).toHaveLength(STAFF_MAP_LIMITS.maxEntries - 11);
  });
});

describe('map_watch through the room', () => {
  let harness: RoomHarness;
  let moderation: MemoryModerationRepository;
  let used = 0;

  beforeAll(async () => {
    moderation = createMemoryModerationRepository();
    harness = await startRoomServer(({ tokens, characters }) =>
      testDeps({
        tokens,
        characters,
        zoneId: COMBAT_ZONE.id,
        content: combatContent(),
        moderation,
        moderationPollIntervalS: 1,
        reconnectWindowS: 5,
      }),
    );
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await harness.colyseus.cleanup();
  });
  afterAll(async () => {
    await harness.colyseus.shutdown();
  });

  async function player(name: string, role?: 'gm' | 'admin', at = { x: 150, z: 150 }) {
    const suffix = 'abcdefghijklmnop'[used++] ?? 'x';
    const character = harness.characters.add({
      name: `${name}${suffix}`,
      zoneId: COMBAT_ZONE.id,
      ...at,
    });
    if (role) moderation.setRole(character.accountId, role);
    const joined = await joinAs(harness, character);
    const { entityId } = await joined.log.next<SelfMessage>('self');
    return { ...joined, character, self: entityId };
  }
  type Joined = Awaited<ReturnType<typeof player>>;
  const send = (who: Joined, on: boolean) => {
    const count = who.log.all('gm_result').length + 1;
    who.room.send('gm_command', { cmd: 'map_watch', on });
    return who.log.next<GmResultMessage>('gm_result', count);
  };
  const maps = (who: Joined) => who.log.all<GmMapMessage>('gm_map');
  const auditOf = (who: Joined) =>
    moderation
      .audit()
      .filter(({ actorAccountId }) => actorAccountId === who.character.accountId)
      .map(({ command, result, applied, params }) => ({ command, result, applied, params }));

  it('shows a gm who is far away, with one audit row per opening', async () => {
    const gm = await player('Dohlizejici', 'gm');
    const far = await player('Vzdalena', undefined, { x: 20, z: 20 });
    expect(playerOf(gm.room, far.self)).toBeUndefined();
    expect(await send(gm, true)).toMatchObject({ ok: true, i18nKey: 'ui.gm.result.map_watch' });
    expect(maps(gm)[0]).toEqual({
      zoneId: COMBAT_ZONE.id,
      entries: [{ id: far.self, name: far.character.name, level: 1, x: 20, z: 20 }],
    });
    await gm.log.next('gm_map', 2);
    expect(await send(gm, false)).toMatchObject({ ok: true });
    const count = maps(gm).length;
    await new Promise((resolve) => setTimeout(resolve, STAFF_MAP_INTERVAL_MS + 300));
    expect(maps(gm)).toHaveLength(count);
    expect(auditOf(gm)).toEqual([
      { command: 'map_watch', result: 'ok', applied: true, params: { on: true } },
    ]);
    expect(maps(far)).toEqual([]);
  }, 12_000);

  it('keeps who lost the connection on the map; a resumed page asks again itself', async () => {
    const gm = await player('Vypadla', 'gm');
    const dropped = await player('Bezspojeni');
    void dropped.room.leave(false);
    await send(gm, true);
    await gm.log.next('gm_map', 2);
    expect(
      maps(gm)
        .at(-1)
        ?.entries.map(({ id }) => id),
    ).toEqual([dropped.self]);

    gm.room.reconnection.enabled = true;
    gm.room.reconnection.minUptime = 0;
    const back = new Promise<void>((resolve) => gm.room.onReconnect(() => resolve()));
    void gm.room.leave(false);
    await back;
    await gm.log.next('self', 2);
    const count = maps(gm).length;
    await new Promise((resolve) => setTimeout(resolve, STAFF_MAP_INTERVAL_MS + 300));
    expect(maps(gm)).toHaveLength(count);
    await send(gm, true);
    expect(maps(gm)).toHaveLength(count + 1);
    expect(auditOf(gm)).toHaveLength(2);
  }, 15_000);

  it('gives an ordinary player nothing', async () => {
    const someone = await player('Zvedava');
    await player('Druha');
    expect(await send(someone, true)).toMatchObject({ ok: false, reason: 'forbidden' });
    await new Promise((resolve) => setTimeout(resolve, STAFF_MAP_INTERVAL_MS + 300));
    expect(maps(someone)).toEqual([]);
    expect(auditOf(someone)).toEqual([]);
  }, 10_000);

  it('shows nothing when the audit row cannot be written', async () => {
    const gm = await player('Bezzaznamu', 'gm');
    vi.spyOn(moderation, 'appendAudit').mockRejectedValue(new Error('db down'));
    expect(await send(gm, true)).toMatchObject({ ok: false, reason: 'error' });
    await new Promise((resolve) => setTimeout(resolve, STAFF_MAP_INTERVAL_MS + 300));
    expect(maps(gm)).toEqual([]);
  }, 10_000);

  it('stops with the role', async () => {
    const gm = await player('Byvala', 'gm');
    await send(gm, true);
    moderation.setRole(gm.character.accountId, 'player');
    await eventually(() =>
      expect(gm.log.all<{ role: string }>('chat_status').at(-1)?.role).toBe('player'),
    );
    const count = maps(gm).length;
    await new Promise((resolve) => setTimeout(resolve, STAFF_MAP_INTERVAL_MS * 2 + 300));
    expect(maps(gm)).toHaveLength(count);
    expect(await send(gm, true)).toMatchObject({ ok: false, reason: 'forbidden' });
  }, 15_000);

  it('a banned gm gets no list and is sent away', async () => {
    const gm = await player('Zakazana', 'gm');
    moderation.setBannedUntil(gm.character.accountId, new Date(Date.now() + 60_000));
    const left = new Promise((resolve) => gm.room.onLeave(resolve));
    gm.room.send('gm_command', { cmd: 'map_watch', on: true });
    await left;
    expect(maps(gm)).toEqual([]);
  });
});
