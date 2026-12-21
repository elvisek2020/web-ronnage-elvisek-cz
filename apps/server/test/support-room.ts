/**
 * Helpers for the zone room tests: a map-backed AccessTokenVerifier, a tiny in-memory
 * CharacterRepository (independent of src/persistence/memory.ts), a game server on an ephemeral
 * port and an SDK message recorder. Ids are random uuids; no real-looking personal data.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { ColyseusTestServer } from '@colyseus/testing';
import {
  PROTOCOL_VERSION,
  ZONE_ROOM_NAME,
  type MobStateView,
  type PlayerStateView,
  type ZoneStateView,
} from '@ronnage/protocol';
import { expect, vi } from 'vitest';
import { createGameServer, type GameServerDeps } from '../src/app';
import type { AccessClaims, AccessTokenVerifier } from '../src/auth/types';
import type {
  CharacterRecord,
  CharacterRepository,
  CharacterStateUpdate,
  CreateCharacterResult,
  SaveCharacterResult,
} from '../src/characters/types';
import { TEST_CLASS, TEST_ZONE } from './fixtures';

/** Access tokens are random strings mapped to account ids (no JWT involved). */
export class FakeTokens implements AccessTokenVerifier {
  private readonly tokens = new Map<string, AccessClaims>();

  issue(accountId: string): string {
    const token = `tok-${randomBytes(12).toString('base64url')}`;
    this.tokens.set(token, { accountId, expiresAtMs: Number.MAX_SAFE_INTEGER });
    return token;
  }

  verify(token: string): Promise<AccessClaims | null> {
    return Promise.resolve(this.tokens.get(token) ?? null);
  }
}

export type SaveMode = 'ok' | 'conflict' | 'throw';

/** In-memory characters with the optimistic `version` rule of the real repository. */
export class FakeCharacters implements CharacterRepository {
  readonly records = new Map<string, CharacterRecord>();
  /** Every saveState call, in order (also failed ones). */
  readonly saves: CharacterStateUpdate[] = [];
  saveMode: SaveMode = 'ok';
  failFindOwned = false;

  /** Adds a character (defaults: TEST_CLASS in TEST_ZONE at (10, 20), version 1). */
  add(overrides: Partial<CharacterRecord> = {}): CharacterRecord {
    const record: CharacterRecord = {
      id: randomUUID(),
      accountId: randomUUID(),
      name: `Postava${this.records.size + 1}`,
      classId: TEST_CLASS.id,
      level: 1,
      xp: 0,
      sp: 0,
      zoneId: TEST_ZONE.id,
      x: 10,
      z: 20,
      heading: 0.5,
      hp: 100,
      mp: 50,
      karma: 0,
      pkCount: 0,
      appearance: {},
      version: 1,
      createdAt: new Date(0),
      ...overrides,
    };
    this.records.set(record.id, record);
    return record;
  }

  listByAccount(accountId: string): Promise<CharacterRecord[]> {
    return Promise.resolve([...this.records.values()].filter((r) => r.accountId === accountId));
  }

  findOwned(accountId: string, characterId: string): Promise<CharacterRecord | null> {
    if (this.failFindOwned) return Promise.reject(new Error('database unavailable'));
    const record = this.records.get(characterId);
    return Promise.resolve(record?.accountId === accountId ? record : null);
  }

  create(): Promise<CreateCharacterResult> {
    return Promise.reject(new Error('not used in room tests'));
  }

  saveState(update: CharacterStateUpdate): Promise<SaveCharacterResult> {
    this.saves.push(update);
    if (this.saveMode === 'throw') return Promise.reject(new Error('database unavailable'));
    if (this.saveMode === 'conflict')
      return Promise.resolve({ ok: false, reason: 'version_conflict' });
    const record = this.records.get(update.characterId);
    if (!record) return Promise.resolve({ ok: false, reason: 'not_found' });
    if (record.version !== update.expectedVersion) {
      return Promise.resolve({ ok: false, reason: 'version_conflict' });
    }
    const { zoneId, x, z, heading, hp, mp } = update;
    const version = record.version + 1;
    // M4: absent progress fields leave the stored ones unchanged (like the real repositories).
    const level = update.level ?? record.level;
    const xp = update.xp ?? record.xp;
    const sp = update.sp ?? record.sp;
    this.records.set(record.id, {
      ...record,
      zoneId,
      x,
      z,
      heading,
      hp,
      mp,
      level,
      xp,
      sp,
      version,
    });
    return Promise.resolve({ ok: true, version });
  }

  savesOf(characterId: string): CharacterStateUpdate[] {
    return this.saves.filter((save) => save.characterId === characterId);
  }
}

export interface RoomHarness {
  readonly colyseus: ColyseusTestServer;
  readonly tokens: FakeTokens;
  readonly characters: FakeCharacters;
  readonly deps: GameServerDeps;
}

/**
 * Starts the game server on an ephemeral port (`boot()` from @colyseus/testing always binds
 * 2568, which collides with other test files running in parallel workers).
 */
export async function startRoomServer(
  makeDeps: (fakes: { tokens: FakeTokens; characters: FakeCharacters }) => GameServerDeps,
): Promise<RoomHarness> {
  const tokens = new FakeTokens();
  const characters = new FakeCharacters();
  const deps = makeDeps({ tokens, characters });
  const server = createGameServer(deps);
  await server.listen(0, '127.0.0.1');
  const { port } = server.transport.server?.address() as AddressInfo;
  // ColyseusTestServer builds its SDK endpoint from `server.port` (0 after listen(0)).
  (server as unknown as { port: number }).port = port;
  return { colyseus: new ColyseusTestServer(server), tokens, characters, deps };
}

export type JoinedRoom = Awaited<ReturnType<ColyseusTestServer['sdk']['joinOrCreate']>>;

/** Records every server message of a room (handlers via `onMessage('*')`). */
export class MessageLog {
  readonly messages: Array<{ type: string | number; payload: unknown }> = [];

  constructor(room: JoinedRoom) {
    room.onMessage('*', (type: string | number, payload: unknown) => {
      this.messages.push({ type, payload });
    });
  }

  all<T = unknown>(type: string): T[] {
    return this.messages.filter((m) => m.type === type).map((m) => m.payload as T);
  }

  /** Resolves with the n-th (1-based) message of a type once it arrived. */
  async next<T = unknown>(type: string, count = 1, timeout = 3000): Promise<T> {
    await vi.waitFor(
      () => {
        if (this.all(type).length < count) throw new Error(`waiting for "${type}" #${count}`);
      },
      { timeout, interval: 20 },
    );
    return this.all<T>(type)[count - 1]!;
  }
}

export interface Player {
  readonly room: JoinedRoom;
  readonly log: MessageLog;
}

/** Joins the zone with the protocol's join options for a character (token issued for its account; `resume` = automatic rejoin). */
export async function joinAs(
  harness: RoomHarness,
  character: CharacterRecord,
  options: { token?: string; resume?: boolean } = {},
): Promise<Player> {
  const accessToken = options.token ?? harness.tokens.issue(character.accountId);
  const room = await harness.colyseus.sdk.joinOrCreate(ZONE_ROOM_NAME, {
    protocolVersion: PROTOCOL_VERSION,
    accessToken,
    characterId: character.id,
    ...(options.resume === undefined ? {} : { resume: options.resume }),
  });
  // Kicks and drops in tests must not trigger the SDK's own auto-reconnect unless a test opts in.
  room.reconnection.enabled = false;
  return { room, log: new MessageLog(room) };
}

/** Typed view of the decoded room state. */
export function stateOf(room: JoinedRoom): ZoneStateView {
  return room.state as ZoneStateView;
}

/** Players of the decoded state as plain objects, sorted by name. */
export function playersOf(room: JoinedRoom): PlayerStateView[] {
  const players: PlayerStateView[] = [];
  // `players` is undefined until the first state arrived.
  (stateOf(room).players as ZoneStateView['players'] | undefined)?.forEach((p) => {
    players.push({
      id: p.id,
      name: p.name,
      classId: p.classId,
      x: p.x,
      z: p.z,
      heading: p.heading,
      level: p.level,
      hpPct: p.hpPct,
      dead: p.dead,
      moving: p.moving,
      appearance: p.appearance,
    });
  });
  return players.sort((a, b) => a.name.localeCompare(b.name));
}

/** Mobs of the decoded state as plain objects, sorted by entity id. */
export function mobsOf(room: JoinedRoom): MobStateView[] {
  const mobs: MobStateView[] = [];
  // `mobs` is undefined until the first state arrived.
  (stateOf(room).mobs as ZoneStateView['mobs'] | undefined)?.forEach((m) => {
    mobs.push({
      id: m.id,
      templateId: m.templateId,
      nameKey: m.nameKey,
      level: m.level,
      model: m.model,
      color: m.color,
      scale: m.scale,
      x: m.x,
      z: m.z,
      heading: m.heading,
      moving: m.moving,
      hpPct: m.hpPct,
      dead: m.dead,
      aggressive: m.aggressive,
      targetId: m.targetId,
    });
  });
  return mobs.sort((a, b) => a.id - b.id);
}

/** Current value of a counter (optionally for one label set). */
export async function counterValue(
  counter: { get(): Promise<{ values: Array<{ value: number; labels: object }> }> },
  labels: Record<string, string> = {},
): Promise<number> {
  const { values } = await counter.get();
  return values
    .filter((v) =>
      Object.entries(labels).every(
        ([k, want]) => (v.labels as Record<string, unknown>)[k] === want,
      ),
    )
    .reduce((sum, v) => sum + v.value, 0);
}

/** Number of observations of a histogram (optionally for one label set). */
export async function histogramCount(
  histogram: {
    get(): Promise<{ values: Array<{ value: number; labels: object; metricName?: string }> }>;
  },
  labels: Record<string, string> = {},
): Promise<number> {
  const { values } = await histogram.get();
  return values
    .filter((v) => v.metricName?.endsWith('_count'))
    .filter((v) =>
      Object.entries(labels).every(
        ([k, want]) => (v.labels as Record<string, unknown>)[k] === want,
      ),
    )
    .reduce((sum, v) => sum + v.value, 0);
}

/** Current value of a gauge for one label set (undefined when never set). */
export async function gaugeValue(
  gauge: { get(): Promise<{ values: Array<{ value: number; labels: object }> }> },
  labels: Record<string, string>,
): Promise<number | undefined> {
  const { values } = await gauge.get();
  return values.find((v) =>
    Object.entries(labels).every(([k, want]) => (v.labels as Record<string, unknown>)[k] === want),
  )?.value;
}

/** Positions travel as 16-bit quantised floats (~1.6 cm steps): compare within this tolerance. */
export const POSITION_TOLERANCE_M = 0.02;

/**
 * Asymmetric matcher for quantised state fields: `expect(players).toEqual([{ x: near(12.5) }])`.
 * Matches numbers within `tolerance` of `expected`.
 */
export function near(expected: number, tolerance = POSITION_TOLERANCE_M) {
  return {
    asymmetricMatch: (actual: unknown) =>
      typeof actual === 'number' && Math.abs(actual - expected) <= tolerance,
    toString: () => `near(${expected} ± ${tolerance})`,
    toAsymmetricMatcher: () => `near(${expected} ± ${tolerance})`,
  };
}

/** A player entry as `playersOf` returns it, positions and heading compared with `near`. */
export function playerNear(player: {
  id?: unknown;
  name: string;
  classId: string;
  x: number;
  z: number;
  heading: number;
  moving?: boolean;
  level?: number;
  hpPct?: number;
  dead?: boolean;
  /** M4.3: encoded appearance; any string unless given. */
  appearance?: string;
}) {
  return {
    id: player.id === undefined ? (expect.any(Number) as unknown) : player.id,
    name: player.name,
    classId: player.classId,
    x: near(player.x),
    z: near(player.z),
    heading: near(player.heading),
    moving: player.moving ?? false,
    // M3: a fresh test character (level 1, saved hp = TEST_CLASS.base_hp) is alive at full HP.
    level: player.level ?? 1,
    hpPct: player.hpPct ?? 100,
    dead: player.dead ?? false,
    appearance: player.appearance ?? (expect.any(String) as unknown),
  };
}

/** Names of the players a client currently receives (its AOI), sorted. */
export function visibleNames(room: JoinedRoom): string[] {
  return playersOf(room).map((p) => p.name);
}

/** The decoded entry of one player (by entity id), or undefined when outside the client's AOI. */
export function playerOf(room: JoinedRoom, entityId: number): PlayerStateView | undefined {
  return playersOf(room).find((p) => p.id === entityId);
}

/** Resolves with the close code once the SDK room has left. */
export function leftWith(room: JoinedRoom): Promise<number> {
  return new Promise((resolve) => room.onLeave((code: number) => resolve(code)));
}

/** Waits until an assertion passes (state patches and server events are asynchronous). */
export async function eventually(
  assertion: () => void | Promise<void>,
  timeout = 3000,
): Promise<void> {
  await vi.waitFor(assertion, { timeout, interval: 20 });
}
