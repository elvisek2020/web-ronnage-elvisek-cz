/**
 * M5.1 events through the zone room (docs/milestones/M5.1.md §7.6, ADR 0033): GM `/gm event
 * start|stop|xp` (role re-read, audit rows, results), `event_state` to every client and after
 * `self`, `MobState.eventMob`, two contributors fight the drill and each gets exactly one
 * `event_reward` and one `event_reward` ledger claim (also across a rejoin while the reward
 * transaction is in flight), the XP boost doubles the XP of a kill, a maintenance drain aborts a
 * run without rewards, and a new room on the same repository closes the open run (`aborted`) and
 * restores the manual boost. Schedule and CLI requests with an injected clock: zone-events.test.ts.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  ERROR_CODES,
  type EventProgressMessage,
  type EventRewardMessage,
  type EventStateMessage,
  type GmCommandPayload,
  type GmResultMessage,
  type InventoryDeltaMessage,
  type SelfMessage,
  type SystemMessage,
  type XpGainMessage,
} from '@ronnage/protocol';
import { EVENTS_COMMANDS } from '@ronnage/sim';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { inventoryRulesOf } from '../src/inventory';
import type { AccountRole } from '../src/moderation/types';
import {
  createMemoryEventRepository,
  type MemoryEventRepository,
} from '../src/persistence/memory-events';
import {
  createMemoryInventoryRepository,
  type MemoryInventoryRepository,
} from '../src/persistence/memory-inventory';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import { testDeps } from './fixtures';
import {
  DRILL_ID,
  DRILL_REWARD,
  EVENT_MOB,
  EVENT_SPAWN,
  EVENT_ZONE,
  eventsTestContent,
} from './support-events';
import {
  counterValue,
  eventually,
  FakeMaintenanceMonitor,
  joinAs,
  MessageLog,
  mobsOf,
  type Player,
  playerOf,
  type RoomHarness,
  simImplements,
  startRoomServer,
  withInventoryContent,
} from './support-room';

// The real weekend window must not change kill XP while the suite runs on a weekend.
const CONTENT: ContentBundle = (() => {
  const content = withInventoryContent(eventsTestContent());
  return {
    ...content,
    events: { ...content.events!, xp_boost: { ...content.events!.xp_boost, windows: [] } },
  };
})();
const SIM_READY = simImplements(CONTENT, EVENTS_COMMANDS.start);
const NAME_KEY = `${DRILL_ID}.name`;

let harness: RoomHarness;
let moderation: MemoryModerationRepository;
let inventory: MemoryInventoryRepository;
let events: MemoryEventRepository;
let monitor: FakeMaintenanceMonitor;

beforeAll(async () => {
  moderation = createMemoryModerationRepository();
  inventory = createMemoryInventoryRepository(inventoryRulesOf(CONTENT));
  events = createMemoryEventRepository();
  monitor = new FakeMaintenanceMonitor();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: EVENT_ZONE.id,
      content: CONTENT,
      moderation,
      inventory,
      events,
      maintenance: monitor,
      maintenanceDrainTimeoutS: 5,
      eventsPollIntervalS: 0,
      // Dropped sockets wait for a reconnection (rewards delivered meanwhile, security-2).
      reconnectWindowS: 10,
    }),
  );
});
afterEach(async () => {
  monitor.set(null);
  inventory.setApplyDelayMs(0);
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Drops the connection without consent (network loss): the room waits for a reconnection. */
async function drop(player: Player): Promise<string> {
  const token = player.room.reconnectionToken;
  player.room.reconnection.enabled = false;
  void player.room.leave(false);
  await sleep(150);
  return token;
}

/** Reconnects a dropped connection (the same character, no new `onAuth`). */
async function reconnect(token: string): Promise<Player> {
  const room = await harness.colyseus.sdk.reconnect(token);
  room.reconnection.enabled = false;
  return { room, log: new MessageLog(room) };
}
/** The transport limit of `gm_command` is 2/s. */
const PACE_MS = 550;

type Joined = Player & { self: number; character: CharacterRecord };

let counter = 0;
function uniqueName(base: string): string {
  counter += 1;
  return `${base}${String.fromCharCode(96 + counter)}`;
}

/** Joins near the invasion spawn circle (mobs appear 4 m away). */
async function joinNear(
  base: string,
  role?: AccountRole,
  character?: CharacterRecord,
): Promise<Joined> {
  const record =
    character ??
    harness.characters.add({
      name: uniqueName(base),
      zoneId: EVENT_ZONE.id,
      x: EVENT_SPAWN.x - 3,
      z: EVENT_SPAWN.z,
    });
  if (role) moderation.setRole(record.accountId, role);
  const player = await joinAs(harness, record);
  const count = player.log.all('self').length + 1;
  const { entityId } = await player.log.next<SelfMessage>('self', count);
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  return { ...player, self: entityId, character: record };
}

async function gm(player: Joined, payload: GmCommandPayload): Promise<GmResultMessage> {
  const count = player.log.all('gm_result').length + 1;
  player.room.send('gm_command', payload);
  const result = await player.log.next<GmResultMessage>('gm_result', count);
  await sleep(PACE_MS);
  return result;
}

const statesOf = (player: Player, kind: EventStateMessage['kind']) =>
  player.log.all<EventStateMessage>('event_state').filter((s) => s.kind === kind);

async function waitForPhase(
  player: Player,
  phase: EventStateMessage['phase'],
  timeout = 5000,
): Promise<EventStateMessage> {
  await eventually(
    () => expect(statesOf(player, 'invasion').some((s) => s.phase === phase)).toBe(true),
    timeout,
  );
  return statesOf(player, 'invasion').find((s) => s.phase === phase)!;
}

const eventMobsOf = (player: Player) =>
  mobsOf(player.room).filter((mob) => mob.eventMob && !mob.dead && mob.templateId === EVENT_MOB.id);

/** Both players hit every invasion mob until none is left alive. */
async function fightAll(players: readonly Joined[]): Promise<void> {
  let seq = 1;
  await eventually(() => expect(eventMobsOf(players[0]!).length).toBeGreaterThan(0), 5000);
  for (let round = 0; round < 10; round++) {
    const alive = eventMobsOf(players[0]!);
    if (alive.length === 0) return;
    const target = alive[0]!.id;
    for (const player of players) player.room.send('attack', { entityId: target, seq: seq++ });
    await eventually(
      () => expect(eventMobsOf(players[0]!).some((mob) => mob.id === target)).toBe(false),
      8000,
    );
  }
}

const rewardRows = (characterId: string) =>
  inventory.ledger.filter(
    (row) => row.characterId === characterId && row.reason === 'event_reward',
  );
const claimsOf = (characterId: string) =>
  [...inventory.lootKeys].filter(
    (key) => key.startsWith('event:') && key.endsWith(`:${characterId}`),
  );
const auditOf = (accountId: string) =>
  moderation
    .audit()
    .filter((a) => a.actorAccountId === accountId && a.command.startsWith('event_'));

describe.skipIf(!SIM_READY)('ZoneRoom events', { timeout: 30_000 }, () => {
  it('GM commands are audited; two contributors fight the drill and are rewarded once each', async () => {
    const admin = await joinNear('Strazny', 'gm');
    const fighter = await joinNear('Bojovnik');

    // A player may not run event commands (role re-read: not staff).
    expect(await gm(fighter, { cmd: 'event_start', eventId: DRILL_ID })).toMatchObject({
      ok: false,
      reason: 'forbidden',
    });
    expect(await gm(admin, { cmd: 'event_start', eventId: 'event.nope' })).toMatchObject({
      ok: false,
      reason: 'unknown_event',
      params: { name: 'event.nope' },
    });
    expect(await gm(admin, { cmd: 'event_xp', factor: 5 })).toMatchObject({
      ok: false,
      reason: 'invalid_factor',
      params: { max: 3 },
    });
    expect(await gm(admin, { cmd: 'event_stop' })).toMatchObject({ ok: false, reason: 'no_event' });
    expect(await gm(admin, { cmd: 'event_start', eventId: DRILL_ID })).toEqual({
      cmd: 'event_start',
      ok: true,
      i18nKey: 'ui.gm.result.event_started',
      params: { event: NAME_KEY },
    });
    expect(await gm(admin, { cmd: 'event_start', eventId: DRILL_ID })).toMatchObject({
      ok: false,
      reason: 'event_running',
    });

    // Every client of the zone sees the announcement, the running phase and the system lines.
    for (const player of [admin, fighter]) {
      expect(await waitForPhase(player, 'announced')).toMatchObject({
        id: DRILL_ID,
        wave: 0,
        waves: 1,
      });
      expect(await waitForPhase(player, 'running')).toMatchObject({ wave: 1, mobsLeft: 2 });
      const keys = player.log.all<SystemMessage>('system_msg').map((m) => m.i18nKey);
      expect(keys).toEqual(
        expect.arrayContaining(['notice.event.announced', 'notice.event.started']),
      );
    }
    await eventually(() => expect(eventMobsOf(fighter)).toHaveLength(2));

    await fightAll([admin, fighter]);
    for (const player of [admin, fighter]) {
      expect(await waitForPhase(player, 'success')).toMatchObject({ outcome: 'success' });
      const reward = await player.log.next<EventRewardMessage>('event_reward', 1, 5000);
      expect(reward).toEqual({ id: DRILL_ID, nameKey: NAME_KEY, ...DRILL_REWARD, items: [] });
      const progress = player.log.all<EventProgressMessage>('event_progress').at(-1);
      expect(progress).toMatchObject({ id: DRILL_ID, eligible: true });
      await eventually(() =>
        expect(
          player.log
            .all<InventoryDeltaMessage>('inventory_delta')
            .some((d) => d.reason === 'event_reward'),
        ).toBe(true),
      );
    }
    await waitForPhase(fighter, 'ended');
    await sleep(500);
    for (const player of [admin, fighter]) {
      expect(player.log.all('event_reward')).toHaveLength(1);
      expect(claimsOf(player.character.id)).toHaveLength(1);
      const currency = rewardRows(player.character.id).filter((row) => row.currencyDelta !== 0);
      expect(currency.map((row) => row.currencyDelta)).toEqual([DRILL_REWARD.currency]);
    }

    expect(auditOf(admin.character.accountId).map((a) => [a.command, a.result, a.applied])).toEqual(
      [
        ['event_start', 'unknown_event', false],
        ['event_xp', 'invalid_factor', false],
        ['event_stop', 'no_event', false],
        ['event_start', 'ok', true],
        ['event_start', 'event_running', false],
      ],
    );
    const run = events.runs().find((r) => r.eventId === DRILL_ID && r.outcome === 'success');
    expect(run).toMatchObject({
      startedBy: `gm:${admin.character.name}`,
      wavesTotal: 1,
      wavesCleared: 1,
      contributors: 2,
      rewarded: 2,
    });
    expect(
      await counterValue(harness.deps.metrics.eventRewards, { result: 'delivered' }),
    ).toBeGreaterThanOrEqual(2);
  });

  it('the XP boost doubles the XP of a kill and is shown to joiners', async () => {
    const admin = await joinNear('Vladce', 'gm');
    expect(await gm(admin, { cmd: 'event_xp', factor: 2 })).toEqual({
      cmd: 'event_xp',
      ok: true,
      i18nKey: 'ui.gm.result.event_xp_set',
      params: { factor: 2 },
    });
    await eventually(() =>
      expect(statesOf(admin, 'xp_boost').at(-1)).toMatchObject({
        phase: 'running',
        xpFactor: 2,
        xpSource: 'manual',
      }),
    );
    // A later joiner gets the boost right after `self`.
    const late = await joinNear('Opozdilec');
    await eventually(() =>
      expect(statesOf(late, 'xp_boost').at(-1)).toMatchObject({ phase: 'running', xpFactor: 2 }),
    );

    await gm(admin, { cmd: 'event_start', eventId: DRILL_ID });
    await waitForPhase(admin, 'running');
    await fightAll([admin]);
    await eventually(() => expect(admin.log.all('xp_gain').length).toBeGreaterThanOrEqual(2), 5000);
    const kills = admin.log.all<XpGainMessage>('xp_gain').filter((g) => g.source !== null);
    expect(kills.length).toBeGreaterThanOrEqual(1);
    for (const gain of kills)
      expect(gain).toMatchObject({ xp: 2 * EVENT_MOB.xp, sp: EVENT_MOB.sp });
    // The event reward itself is not boosted.
    expect(await admin.log.next<EventRewardMessage>('event_reward', 1, 5000)).toMatchObject({
      xp: DRILL_REWARD.xp,
    });

    expect(await gm(admin, { cmd: 'event_xp', factor: null })).toEqual({
      cmd: 'event_xp',
      ok: true,
      i18nKey: 'ui.gm.result.event_xp_off',
    });
    await eventually(() =>
      expect(statesOf(late, 'xp_boost').at(-1)).toMatchObject({ phase: 'ended' }),
    );
    expect(admin.log.all<SystemMessage>('system_msg').map((m) => m.i18nKey)).toEqual(
      expect.arrayContaining(['notice.event.xp_boost_on', 'notice.event.xp_boost_off']),
    );
  });

  it('a rejoin while the reward transaction is in flight never duplicates the reward', async () => {
    const admin = await joinNear('Velitel', 'gm');
    const fighter = await joinNear('Strelec');
    await gm(admin, { cmd: 'event_start', eventId: DRILL_ID });
    await waitForPhase(fighter, 'running');
    inventory.setApplyDelayMs(800);
    await fightAll([admin, fighter]);
    await waitForPhase(fighter, 'success');
    // Leave at once (the reward transaction is in flight or about to start) and come back.
    await fighter.room.leave();
    const again = await joinNear('Strelec', undefined, fighter.character);
    await sleep(3000);
    const rewards = [...fighter.log.all('event_reward'), ...again.log.all('event_reward')];
    expect(rewards).toHaveLength(1);
    expect(claimsOf(fighter.character.id)).toHaveLength(1);
    expect(rewardRows(fighter.character.id).filter((r) => r.currencyDelta !== 0)).toHaveLength(1);
    // Rejoining once more changes nothing.
    await again.room.leave();
    const third = await joinNear('Strelec', undefined, fighter.character);
    await sleep(1000);
    expect(third.log.all('event_reward')).toEqual([]);
    expect(claimsOf(fighter.character.id)).toHaveLength(1);
  });

  it('a contributor that comes back during the run gets its contribution right after self', async () => {
    const admin = await joinNear('Hlidac', 'gm');
    const fighter = await joinNear('Zapalny');
    await gm(admin, { cmd: 'event_start', eventId: DRILL_ID });
    await waitForPhase(fighter, 'running');
    await eventually(() => expect(eventMobsOf(fighter).length).toBeGreaterThan(0), 5000);
    fighter.room.send('attack', { entityId: eventMobsOf(fighter)[0]!.id, seq: 1 });
    const first = await fighter.log.next<EventProgressMessage>('event_progress', 1, 5000);
    expect(first).toMatchObject({ id: DRILL_ID, share: 1, eligible: true });
    // A second tab takes the character over: its share has not moved (solo, 100 %), yet the new
    // connection gets it at once instead of after the next change.
    const tab = await joinNear('Zapalny', undefined, fighter.character);
    const progress = await tab.log.next<EventProgressMessage>('event_progress', 1, 1500);
    expect(progress).toEqual(first);
    expect(statesOf(tab, 'invasion').at(-1)?.phase).toMatch(/running|success/);
    await gm(admin, { cmd: 'event_stop' });
  });

  it('a reward delivered while the socket waits for a reconnection is sent after it', async () => {
    const admin = await joinNear('Kapitan', 'gm');
    const fighter = await joinNear('Bezdratovy');
    await gm(admin, { cmd: 'event_start', eventId: DRILL_ID });
    await waitForPhase(fighter, 'running');
    inventory.setApplyDelayMs(800);
    await fightAll([admin, fighter]);
    await waitForPhase(fighter, 'success');
    // The reward transaction is in flight; the socket drops and the commit lands meanwhile.
    const token = await drop(fighter);
    await eventually(() => expect(claimsOf(fighter.character.id)).toHaveLength(1), 5000);
    await sleep(300);
    const back = await reconnect(token);
    const reward = await back.log.next<EventRewardMessage>('event_reward', 1, 3000);
    expect(reward).toEqual({ id: DRILL_ID, nameKey: NAME_KEY, ...DRILL_REWARD, items: [] });
    await sleep(500);
    expect([...fighter.log.all('event_reward'), ...back.log.all('event_reward')]).toHaveLength(1);
    expect(rewardRows(fighter.character.id).filter((r) => r.currencyDelta !== 0)).toHaveLength(1);
    await back.room.leave();
  });

  it('a maintenance drain during success delivers each reward through the ledger exactly once', async () => {
    const admin = await joinNear('Purkrabi', 'gm');
    const fighter = await joinNear('Hradni');
    await gm(admin, { cmd: 'event_start', eventId: DRILL_ID });
    await waitForPhase(fighter, 'running');
    // Long enough that the drain's despawns run before the reward transactions commit.
    inventory.setApplyDelayMs(1200);
    await fightAll([admin, fighter]);
    await waitForPhase(fighter, 'success');
    monitor.open(Date.now() + 100, 'update');
    for (const player of [admin, fighter]) {
      const error = await player.log.next<{ code: number }>('error', 1, 8000);
      expect(error.code).toBe(ERROR_CODES.maintenance.code);
    }
    // The drain waited for the in-flight commits: one claim and one currency row each.
    for (const player of [admin, fighter]) {
      expect(claimsOf(player.character.id)).toHaveLength(1);
      expect(rewardRows(player.character.id).filter((r) => r.currencyDelta !== 0)).toHaveLength(1);
    }
    // The run ended as a success (the drain only ended its display), not aborted.
    expect(
      events
        .runs()
        .filter((r) => r.kind === 'invasion')
        .at(-1),
    ).toMatchObject({ outcome: 'success', rewarded: 2 });
    // The commits landed after the despawns: the XP waited for the character (never reported as
    // granted). Back in the same room after the window, the XP comes with the reward card.
    monitor.set(null);
    const xpBefore = fighter.log.all<XpGainMessage>('xp_gain').length;
    let back: Joined | null = null;
    await eventually(async () => {
      back = await joinNear('Hradni', undefined, fighter.character);
    });
    if (back === null) throw new Error('no rejoin');
    const reward = await (back as Joined).log.next<EventRewardMessage>('event_reward', 1, 3000);
    expect(reward).toEqual({ id: DRILL_ID, nameKey: NAME_KEY, ...DRILL_REWARD, items: [] });
    await eventually(() =>
      expect((back as Joined).log.all<XpGainMessage>('xp_gain')).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ xp: DRILL_REWARD.xp, sp: DRILL_REWARD.sp, source: null }),
        ]),
      ),
    );
    expect(fighter.log.all<XpGainMessage>('xp_gain').length).toBe(xpBefore);
    expect(fighter.log.all('event_reward')).toEqual([]);
    // A new room instance on the same repositories never writes the reward again.
    await harness.colyseus.cleanup();
    const again = await joinNear('Hradni', undefined, fighter.character);
    await sleep(1000);
    expect(again.log.all('event_reward')).toEqual([]);
    for (const player of [admin, fighter]) {
      expect(claimsOf(player.character.id)).toHaveLength(1);
      expect(rewardRows(player.character.id).filter((r) => r.currencyDelta !== 0)).toHaveLength(1);
    }
  });

  it('a maintenance drain aborts a running invasion without rewards', async () => {
    const admin = await joinNear('Spravce', 'gm');
    await gm(admin, { cmd: 'event_start', eventId: DRILL_ID });
    await waitForPhase(admin, 'running');
    monitor.open(Date.now() + 300, 'update');
    const error = await admin.log.next<{ code: number }>('error', 1, 8000);
    expect(error.code).toBe(ERROR_CODES.maintenance.code);
    await eventually(() =>
      expect(
        events
          .runs()
          .filter((r) => r.kind === 'invasion')
          .at(-1),
      ).toMatchObject({
        outcome: 'aborted',
        endedBy: 'maintenance',
        rewarded: 0,
      }),
    );
    expect(admin.log.all('event_reward')).toEqual([]);
    expect(rewardRows(admin.character.id)).toEqual([]);
  });

  it('a new room closes the open run (aborted) and restores the manual boost', async () => {
    const admin = await joinNear('Kastelan', 'gm');
    await gm(admin, { cmd: 'event_xp', factor: 1.5 });
    await gm(admin, { cmd: 'event_start', eventId: DRILL_ID });
    await waitForPhase(admin, 'announced');
    await eventually(() =>
      expect(
        events
          .runs()
          .filter((r) => r.endedAt === null)
          .map((r) => r.kind)
          .sort(),
      ).toEqual(['invasion', 'xp_boost']),
    );
    // Disposes the room without a SIGTERM (like a crash): the open invasion row stays open.
    await harness.colyseus.cleanup();

    const back = await joinNear('Kastelan', undefined, admin.character);
    await eventually(() =>
      expect(statesOf(back, 'xp_boost').at(-1)).toMatchObject({
        phase: 'running',
        xpFactor: 1.5,
        xpSource: 'manual',
      }),
    );
    expect(statesOf(back, 'invasion')).toEqual([]);
    await eventually(() =>
      expect(
        events
          .runs()
          .filter((r) => r.kind === 'invasion')
          .at(-1),
      ).toMatchObject({
        outcome: 'aborted',
        endedBy: 'server_restart',
      }),
    );
    await gm(back, { cmd: 'event_xp', factor: null });
    await eventually(() =>
      expect(events.runs().filter((r) => r.kind === 'xp_boost' && r.endedAt === null)).toEqual([]),
    );
  });
});
