/**
 * Helpers for the zone room tests: a map-backed AccessTokenVerifier, a tiny in-memory
 * CharacterRepository (independent of src/persistence/memory.ts), a game server on an ephemeral
 * port and an SDK message recorder. Ids are random uuids; no real-looking personal data.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { ColyseusTestServer } from '@colyseus/testing';
import {
  type MaintenanceInfo,
  type MaintenanceReason,
  PROTOCOL_VERSION,
  ZONE_ROOM_NAME,
  type MobStateView,
  type PlayerStateView,
  type ZoneStateView,
} from '@ronnage/protocol';
import type { ContentBundle } from '@ronnage/content-schema';
import { createSimulation, GAME_MODULES } from '@ronnage/sim';
import { expect, vi } from 'vitest';
import { createGameServer, type GameServerDeps } from '../src/app';
import type { AccessClaims, AccessTokenVerifier } from '../src/auth/types';
import type {
  CharacterRecord,
  CharacterRepository,
  CharacterStateUpdate,
  CreateCharacterResult,
  DeleteDecision,
  SaveCharacterResult,
  SoftDeleteResult,
} from '../src/characters/types';
import type {
  MaintenanceListener,
  MaintenanceMonitor,
  MaintenanceWindowView,
} from '../src/maintenance/types';
import { markMemoryQuestXp, type MemoryQuestStore } from '../src/persistence/memory-quests';
import { TEST_BALANCE, TEST_CLASS, TEST_ZONE } from './fixtures';

/** Access tokens are random strings mapped to account ids (no JWT involved). */
export class FakeTokens implements AccessTokenVerifier {
  private readonly tokens = new Map<string, AccessClaims>();

  issue(accountId: string): string {
    const token = `tok-${randomBytes(12).toString('base64url')}`;
    this.tokens.set(token, { accountId, expiresAtMs: Number.MAX_SAFE_INTEGER });
    return token;
  }

  /** M4.19: a token issued for a bot of the server. */
  issueBot(accountId: string): string {
    const token = `bot-${randomBytes(12).toString('base64url')}`;
    this.tokens.set(token, { accountId, expiresAtMs: Number.MAX_SAFE_INTEGER, bot: true });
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
  private questStore: MemoryQuestStore | null = null;
  /** M6.1: the store shared with the memory quest and inventory repositories. */
  get quests(): MemoryQuestStore | null {
    return this.questStore;
  }
  set quests(store: MemoryQuestStore | null) {
    this.questStore = store;
    if (!store) return;
    // R3: a candle and its answer are one transaction.
    store.answered = (characterId, answer) => {
      const record = this.records.get(characterId);
      if (!record) return;
      const answerRank = Math.max(record.answerRank, 1);
      this.records.set(characterId, { ...record, answer, answerRank });
    };
  }
  /** M4.11: soft-deleted character ids. */
  readonly deleted = new Set<string>();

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
      answer: null,
      answerRank: 0,
      appearance: {},
      version: 1,
      createdAt: new Date(0),
      lastPlayedAt: null,
      ...overrides,
    };
    this.records.set(record.id, record);
    return record;
  }

  listByAccount(accountId: string): Promise<CharacterRecord[]> {
    return Promise.resolve(
      [...this.records.values()].filter(
        (r) => r.accountId === accountId && !this.deleted.has(r.id),
      ),
    );
  }

  findOwned(accountId: string, characterId: string): Promise<CharacterRecord | null> {
    if (this.failFindOwned) return Promise.reject(new Error('database unavailable'));
    const record = this.records.get(characterId);
    return Promise.resolve(
      record?.accountId === accountId && !this.deleted.has(characterId) ? record : null,
    );
  }

  /** M4.11: oldest row of the account (insertion order), deleted ones included. */
  firstCharacterIdOfAccount(accountId: string): Promise<string | null> {
    const first = [...this.records.values()].find((r) => r.accountId === accountId);
    return Promise.resolve(first?.id ?? null);
  }

  /** G1: likewise. */
  chooseName: CharacterRepository['chooseName'] = (accountId, characterId, { name }, decide) => {
    const record = this.records.get(characterId);
    if (!record || record.accountId !== accountId || this.deleted.has(characterId)) {
      return Promise.resolve({ ok: false, reason: 'not_found' });
    }
    const decision = decide(record);
    if (decision !== 'ok') return Promise.resolve({ ok: false, reason: decision });
    const character = { ...record, name };
    this.records.set(characterId, character);
    return Promise.resolve({ ok: true, character });
  };

  /** M4.11: synchronous like the locked DB transaction. */
  softDelete(
    accountId: string,
    characterId: string,
    decide: (record: CharacterRecord) => DeleteDecision,
  ): Promise<SoftDeleteResult> {
    const record = this.records.get(characterId);
    if (!record || record.accountId !== accountId || this.deleted.has(characterId)) {
      return Promise.resolve({ ok: false, reason: 'not_found' });
    }
    const decision = decide(record);
    if (decision !== 'ok') return Promise.resolve({ ok: false, reason: decision });
    this.deleted.add(characterId);
    const deleted = { ...record, version: record.version + 1 };
    this.records.set(characterId, deleted);
    return Promise.resolve({ ok: true, character: deleted });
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
      answer: record.answer ?? update.answered?.answer ?? null,
      answerRank: update.answered?.rank ?? record.answerRank,
      version,
      lastPlayedAt: new Date(),
    });
    if (this.quests) markMemoryQuestXp(this.quests, record.id, update.questXp ?? []);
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
      // M4.8 (protocol v8).
      sitting: p.sitting,
      appearance: p.appearance,
      // M5 (protocol v9)
      weapon: p.weapon,
      offhand: p.offhand,
      // M7 (protocol v9).
      casting: p.casting,
      castMs: p.castMs,
      targetId: p.targetId,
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
      rare: m.rare,
      // M7 (protocol v9).
      casting: m.casting,
      castMs: m.castMs,
      // M5.1 (protocol v9).
      eventMob: m.eventMob,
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

/** Positions travel as 16-bit quantised floats (~3.1 cm steps, error at most 1.6 cm): compare within this tolerance. */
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
  /** M4.8: seated (default false). */
  sitting?: boolean;
  /** M4.3: encoded appearance; any string unless given. */
  appearance?: string;
  /** M5: equipped weapon / off-hand item ids; any string unless given. */
  weapon?: string;
  offhand?: string;
  /** M7: cast skill id ('' unless given), cast length, selected target (any number unless given). */
  casting?: string;
  castMs?: number;
  targetId?: number;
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
    sitting: player.sitting ?? false,
    appearance: player.appearance ?? (expect.any(String) as unknown),
    weapon: player.weapon ?? (expect.any(String) as unknown),
    offhand: player.offhand ?? (expect.any(String) as unknown),
    casting: player.casting ?? '',
    castMs: player.castMs ?? 0,
    targetId: player.targetId === undefined ? (expect.any(Number) as unknown) : player.targetId,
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
  // Only a failing wait lasts this long. Three seconds were shorter than a stall of a busy machine.
  timeout = 10_000,
): Promise<void> {
  await vi.waitFor(assertion, { timeout, interval: 20 });
}

/**
 * P1.2: a hand-written MaintenanceMonitor whose open window the test sets (`set` notifies the
 * listeners like a poll that saw a change). Independent of the repository implementations.
 */
export class FakeMaintenanceMonitor implements MaintenanceMonitor {
  private window: MaintenanceWindowView | null = null;
  private readonly listeners = new Set<MaintenanceListener>();

  /** Opens (or replaces) the window: shutdown at `shutdownAtMs`, optional reason. */
  open(
    shutdownAtMs: number,
    reason: MaintenanceReason | null = null,
    id = randomUUID(),
  ): MaintenanceWindowView {
    const window = { id, shutdownAtMs, reason, announcedAtMs: Date.now() };
    this.set(window);
    return window;
  }

  set(window: MaintenanceWindowView | null): void {
    this.window = window;
    for (const listener of [...this.listeners]) listener(window);
  }

  listenerCount(): number {
    return this.listeners.size;
  }

  start(): Promise<void> {
    return Promise.resolve();
  }
  stop(): void {}
  pollNow(): Promise<void> {
    return Promise.resolve();
  }
  current(): MaintenanceWindowView | null {
    return this.window;
  }
  isClosed(nowMs: number): boolean {
    return this.window !== null && nowMs >= this.window.shutdownAtMs;
  }
  info(nowMs: number): MaintenanceInfo | null {
    if (!this.window) return null;
    const { shutdownAtMs, reason } = this.window;
    return {
      shutdownAt: shutdownAtMs,
      remainingMs: Math.max(0, shutdownAtMs - nowMs),
      reason,
      closed: nowMs >= shutdownAtMs,
    };
  }
  subscribe(listener: MaintenanceListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

// --- M5: loot and inventory (docs/milestones/M5.md §12.1 server/W2) ------------------------------

/**
 * Whether the sim implements a command yet (the M5 sim bodies are written in parallel, writer W1):
 * a stub answers `not_implemented` even to a system command with an empty payload. Room tests that
 * need the real sim behaviour run only once it is there (`describe.skipIf(!simImplements(…))`).
 */
export function simImplements(content: ContentBundle, commandType: string): boolean {
  const sim = createSimulation({ modules: GAME_MODULES, content, seed: 1, tickMs: 100 });
  sim.enqueue({ type: commandType, actor: null, payload: {} });
  const result = sim.step().commands[0]?.result;
  return !(result && !result.ok && result.reason === 'not_implemented');
}

/** Test items (own names, no real content): ids used by the M5 room tests. */
export const INV_ITEMS = {
  club: 'item.test_club',
  axe: 'item.test_axe',
  blade: 'item.test_blade',
  buckler: 'item.test_buckler',
  wand: 'item.test_wand',
  draught: 'item.test_draught',
  hide: 'item.test_hide',
} as const;

/** Item templates of the M5 room tests (schema-valid, fixed numbers). */
export const INV_ITEM_TEMPLATES: ContentBundle['items'] = {
  [INV_ITEMS.club]: {
    id: INV_ITEMS.club,
    name_key: 'item.test_club.name',
    type: 'weapon',
    slot: 'right_hand',
    grade: 'none',
    rarity: 'common',
    icon: 'cudgel',
    req_level: 1,
    stats: { patk: 4 },
    price: 1,
    stackable: false,
    enchantable: false,
  },
  [INV_ITEMS.axe]: {
    id: INV_ITEMS.axe,
    name_key: 'item.test_axe.name',
    type: 'weapon',
    slot: 'right_hand',
    grade: 'none',
    rarity: 'uncommon',
    icon: 'mace',
    req_level: 1,
    stats: { patk: 10 },
    price: 1,
    stackable: false,
    enchantable: false,
  },
  [INV_ITEMS.blade]: {
    id: INV_ITEMS.blade,
    name_key: 'item.test_blade.name',
    type: 'weapon',
    slot: 'right_hand',
    grade: 'none',
    rarity: 'rare',
    icon: 'sword',
    req_level: 5,
    stats: { patk: 20 },
    price: 1,
    stackable: false,
    enchantable: false,
  },
  [INV_ITEMS.buckler]: {
    id: INV_ITEMS.buckler,
    name_key: 'item.test_buckler.name',
    type: 'armor',
    slot: 'left_hand',
    grade: 'none',
    rarity: 'common',
    icon: 'shield',
    req_level: 1,
    stats: { pdef: 3 },
    price: 1,
    stackable: false,
    enchantable: false,
  },
  [INV_ITEMS.wand]: {
    id: INV_ITEMS.wand,
    name_key: 'item.test_wand.name',
    type: 'weapon',
    slot: 'right_hand',
    grade: 'none',
    rarity: 'common',
    icon: 'staff',
    classes: ['class.test_mystic'],
    req_level: 1,
    stats: { matk: 6 },
    price: 1,
    stackable: false,
    enchantable: false,
  },
  [INV_ITEMS.draught]: {
    id: INV_ITEMS.draught,
    name_key: 'item.test_draught.name',
    type: 'consumable',
    grade: 'none',
    rarity: 'common',
    icon: 'potion_red',
    req_level: 1,
    use: { kind: 'restore_hp', amount: 30 },
    price: 1,
    stackable: true,
    enchantable: false,
  },
  [INV_ITEMS.hide]: {
    id: INV_ITEMS.hide,
    name_key: 'item.test_hide.name',
    type: 'material',
    grade: 'none',
    rarity: 'common',
    icon: 'hide',
    req_level: 1,
    price: 1,
    stackable: true,
    enchantable: false,
  },
};

/**
 * `content` with the M5 test items and a starter kit for TEST_CLASS: the club goes to the right
 * hand, two draughts onto `bag:0`, the axe (right hand taken) to `bag:1`, the buckler to the left
 * hand. `balance` overrides (e.g. shorter loot timers) are merged into `content.balance`.
 */
export function withInventoryContent(
  content: ContentBundle,
  balance: { loot?: Partial<ContentBundle['balance']['loot']> } = {},
): ContentBundle {
  const classes = Object.fromEntries(
    Object.entries(content.classes).map(([id, cls]) => [
      id,
      {
        ...cls,
        starting_items: [
          INV_ITEMS.club,
          INV_ITEMS.draught,
          INV_ITEMS.draught,
          INV_ITEMS.axe,
          INV_ITEMS.buckler,
        ],
      },
    ]),
  );
  return {
    ...content,
    items: { ...content.items, ...INV_ITEM_TEMPLATES },
    classes,
    balance: {
      ...content.balance,
      loot: { ...TEST_BALANCE.loot, ...content.balance.loot, ...balance.loot },
    },
  };
}
