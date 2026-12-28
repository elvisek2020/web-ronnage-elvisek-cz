/**
 * M4.20 step R1: the trace of the zone room. One log in one order of everything the room does to the outside
 * and to the simulation: messages (at `client.enqueueRaw`, where `send` and `broadcast` meet), commands with
 * payload, calls of the repositories with their answers, changed fields of the state, what each client's view
 * holds, warnings, and the counters at the end. A rebuild that keeps the behaviour keeps the files in
 * `__traces__` byte by byte.
 *
 * Nothing here waits for real time: the scene steps the room itself (Colyseus' timer is caught), the clock is
 * faked on a Wednesday noon, and the sockets are objects of this file. Everything between them (seat
 * reservation, join, reconnection, closing) is the real Colyseus.
 */
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import {
  type AuthContext,
  ClientState,
  CloseCode,
  connectClientToRoom,
  matchMaker,
  Protocol,
  Room,
  type Server,
} from '@colyseus/core';
import { decode } from '@colyseus/schema';
import { WebSocketClient } from '@colyseus/ws-transport';
import {
  type ClientMessage,
  type ClientMessageType,
  PROTOCOL_VERSION,
  type ServerMessageType,
  ZONE_ROOM_NAME,
} from '@ronnage/protocol';
import type { Command, Simulation, TickReport } from '@ronnage/sim';
import { pino } from 'pino';
import { expect, it, vi } from 'vitest';
import { createGameServer, type GameServerDeps } from '../src/app';
import { CharacterDeletionGate } from '../src/characters/presence-gate';
import { CharacterSaveBarrier } from '../src/characters/save-barrier';
import { createCharacterService } from '../src/characters/service';
import type { CharacterRecord } from '../src/characters/types';
import { inventoryRulesOf } from '../src/inventory';
import { createMemoryDiscoveryRepository } from '../src/persistence/memory-discoveries';
import { createMemoryEventRepository } from '../src/persistence/memory-events';
import { createMemoryHotbarRepository } from '../src/persistence/memory-hotbars';
import {
  createMemoryInventoryRepository,
  type MemoryInventoryRepository,
} from '../src/persistence/memory-inventory';
import type { GuestDoor } from '../src/guests/types';
import {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from '../src/persistence/memory-moderation';
import {
  createMemoryQuestRepository,
  createMemoryQuestStore,
  type MemoryQuestDoneRow,
  memoryQuestKey,
} from '../src/persistence/memory-quests';
import { createMemoryTelemetryHeatRepository } from '../src/persistence/memory-telemetry';
import type * as KeyedSeeds from '../src/rooms/keyed-seeds';
import type { ZoneState } from '../src/rooms/zone-state';
import { TEST_CLASS, testDeps } from './fixtures';
import { FakeBotsDirector } from './support-bots';
import { FakeCharacters, FakeMaintenanceMonitor, FakeTokens } from './support-room';
import { TRACE_CONTENT, TRACE_ZONE_ID } from './support-trace-world';

// The room draws a secret key for the rolls nobody may predict (drops, where raiders look): a fixed one here.
vi.mock('../src/rooms/keyed-seeds', async (original) => {
  const real = await original<typeof KeyedSeeds>();
  const key = Buffer.alloc(real.KEYED_SEED_KEY_BYTES, 7);
  return { ...real, createKeyedSeeds: () => real.createKeyedSeeds(key) };
});

/** Wednesday 23 December 2026, 12:00 in Prague: far from the change of day and from a weekend. */
export const WEDNESDAY_NOON = Date.parse('2026-12-23T11:00:00Z');
/** Length of a step (`tickRateHz` 10). */
const STEP_MS = 100;
/** Real turns of the event loop after which nothing of a scene can still be running. */
const QUIET_TURNS = 4;
/** An answer of a repository is only a reminder in the log, not its subject. */
const ANSWER_CHARS = 200;

// msgpackr is a dependency of Colyseus, not of the server: read the frames with the very same copy.
const { unpack } = createRequire(createRequire(import.meta.url).resolve('@colyseus/core'))(
  'msgpackr',
) as { unpack: (bytes: Uint8Array) => unknown };

// --- how things are written down ------------------------------------------------------------------

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const ISO_TIME = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g;
/** Any number above it is a wall clock time in ms (September 2020). */
const EPOCH_FROM = 1.6e12;

/** Turns values into short text without random ids, absolute times and digits below 1/1000. */
class Writer {
  private readonly names = new Map<string, string>();
  private unnamed = 0;

  constructor(private readonly startMs: number) {}

  name(id: string, name: string): void {
    this.names.set(id, name);
  }

  private idOf(id: string): string {
    let name = this.names.get(id);
    if (name === undefined) {
      name = `#${++this.unnamed}`;
      this.names.set(id, name);
    }
    return name;
  }

  private time(ms: number): string {
    const s = Math.round(ms - this.startMs) / 1000;
    return `T${s < 0 ? '' : '+'}${s}s`;
  }

  text(value: string): string {
    return value
      .replace(UUID, (id) => this.idOf(id))
      .replace(ISO_TIME, (iso) => this.time(Date.parse(iso)));
  }

  show(value: unknown): string {
    if (value === undefined) return 'undefined';
    if (value === null || typeof value === 'boolean') return String(value);
    if (typeof value === 'number') {
      if (value > EPOCH_FROM && Number.isFinite(value)) return this.time(value);
      const rounded = Math.round(value * 1000) / 1000;
      return String(rounded === 0 ? 0 : rounded);
    }
    if (typeof value === 'string') return JSON.stringify(this.text(value));
    if (typeof value !== 'object') return `<${typeof value}>`;
    if (value instanceof Date) return this.time(value.getTime());
    if (value instanceof Error) return `Error(${this.show(value.message)})`;
    if (Array.isArray(value)) return `[${value.map((item) => this.show(item)).join(', ')}]`;
    if (value instanceof Map) return this.show(Object.fromEntries(value));
    if (value instanceof Set) return this.show([...value]);
    // Sorted: the order of keys is nothing a player could notice.
    const fields = Object.entries(value)
      .filter(([, field]) => field !== undefined)
      .filter(([key, field]) => !isNoAnswer(value, key, field))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, field]) => `${key}: ${this.show(field)}`);
    return fields.length === 0 ? '{}' : `{${fields.join(', ')}}`;
  }
}

/**
 * R3 (ADR 0093): whoever has no answer plays the game of before, and the traces of before prove it word by word: a character and a player without
 * one do not mention it. An answer is always written.
 */
const isNoAnswer = (holder: object, key: string, field: unknown): boolean =>
  (key === 'answer' && (field === '' || (field === null && 'answerRank' in holder))) ||
  (key === 'answerRank' && field === 0);

// --- repositories with a gate -----------------------------------------------------------------------

type Call = `${string}.${string}`;

interface Rule {
  /** `call` = the repository does the work after the release; `answer` = at once, only its answer waits. */
  readonly at: 'call' | 'answer';
  readonly open: Promise<void>;
  /** Replaces the answer (`error` = rejects). */
  readonly instead?: { readonly value?: unknown; readonly error?: string };
  /** Calls it is good for. */
  left: number;
}

export interface Held {
  release(): Promise<void>;
}

/** The part of the room the scenes call by name (`rebuild.md` §9 keeps these names). */
interface RoomInside {
  readonly roomId: string;
  readonly sim: Simulation;
  readonly state: ZoneState;
  readonly clients: { includes(client: unknown): boolean };
  readonly clock: { tick(): void };
  handleMessage(client: unknown, type: string, payload: unknown): void;
  autosave(): void;
}

/** The other end of a connection; closing it takes until the next pause, like a real answer. */
class Socket extends EventEmitter {
  readyState = 1;
  closing: number | null = null;
  joined = false;

  constructor(private readonly log: (text: string) => void) {
    super();
  }

  send(data: Uint8Array, _options: unknown, done?: () => void): void {
    if (data[0] === Protocol.JOIN_ROOM) this.joined = true;
    if (data[0] === Protocol.ERROR) {
      const at = { offset: 1 };
      this.log(`refused ${decode.number(data, at)} ${decode.string(data, at)}`);
    }
    done?.();
  }

  close(code = 1000): void {
    if (this.readyState !== 1) return;
    this.log(`closed by the server ${code}`);
    this.readyState = 2;
    this.closing = code;
  }

  gone(code: number): void {
    this.closing = null;
    this.readyState = 3;
    this.emit('close', code);
  }
}

/** One connection of a character. */
export interface Link {
  /** `Alfa.2` = the second connection of Alfa. */
  readonly name: string;
  readonly character: CharacterRecord;
  readonly socket: Socket;
  readonly client: WebSocketClient;
  /** Every message sent to it, for the few decisions a scene has to take. */
  readonly got: Array<{ type: string; message: unknown }>;
}

export interface TraceOptions {
  readonly startMs?: number;
  /** Server telemetry (off otherwise): a sample every second, the heat map every five. */
  readonly telemetry?: boolean;
  /** G1: the door for guests; without it nobody is one. */
  readonly guests?: GuestDoor;
  /** What a previous process left in the stores, before the room is created. */
  readonly before?: (trace: Trace) => Promise<unknown>;
  readonly deps?: Partial<GameServerDeps>;
}

export class Trace {
  readonly lines: string[] = [];
  readonly characters = new FakeCharacters();
  readonly tokens = new FakeTokens();
  readonly questStore = createMemoryQuestStore();
  readonly quests = createMemoryQuestRepository(this.questStore);
  readonly inventory: MemoryInventoryRepository;
  readonly moderation: MemoryModerationRepository;
  readonly discoveries = createMemoryDiscoveryRepository();
  readonly hotbars = createMemoryHotbarRepository();
  readonly events = createMemoryEventRepository();
  readonly maintenance = new FakeMaintenanceMonitor();
  readonly bots = new FakeBotsDirector();
  /** What `DELETE /api/characters/:id` asks. */
  readonly gate = new CharacterDeletionGate();
  /** What the list of characters waits for. */
  private readonly barrier = new CharacterSaveBarrier();

  private readonly writer: Writer;
  private readonly rules = new Map<Call, Rule[]>();
  /** Answers held and not released yet. */
  private readonly gates = new Set<() => void>();
  private readonly links: Link[] = [];
  private readonly joins = new Map<string, number>();
  private readonly seen = new Map<string, Record<string, unknown>>();
  private readonly views = new Map<Link, Set<string>>();
  private readonly known = new WeakSet<Command>();
  /** Message types whose next sending throws. */
  private readonly broken = new Set<string>();
  /** `state.tick` minus the steps so far: a constant. */
  private tickAhead = 0;
  private header: string | null = null;
  private steps = 0;
  private silent = false;
  /** After the disposal nobody steps the room any more. */
  private stopped = false;
  private stepRoom: (() => void) | null = null;
  private inside: RoomInside | null = null;
  private server!: Server;
  private metrics!: GameServerDeps['metrics'];

  constructor(private readonly options: TraceOptions) {
    this.writer = new Writer(options.startMs ?? WEDNESDAY_NOON);
    this.moderation = createMemoryModerationRepository(options.guests);
    this.characters.quests = this.questStore;
    const rules = inventoryRulesOf(options.deps?.content ?? TRACE_CONTENT);
    this.inventory = createMemoryInventoryRepository(rules, {
      quests: this.questStore,
      // M6.5: whose shared chest it is.
      accountOf: (id) => this.characters.records.get(id)?.accountId ?? id,
    });
  }

  // --- the log ---------------------------------------------------------------------------------------

  private log(line: string): void {
    if (this.silent) return;
    if (this.header !== null) {
      this.lines.push('', this.header);
      this.header = null;
    }
    this.lines.push(line);
  }

  /** A heading of the scene's script. */
  note(text: string): void {
    this.header = null;
    this.lines.push('', `=== ${text}`);
  }

  private show(value: unknown): string {
    return this.writer.show(value);
  }

  // --- start and end -----------------------------------------------------------------------------------

  async open(): Promise<void> {
    vi.useFakeTimers({
      now: this.options.startMs ?? WEDNESDAY_NOON,
      toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    const { catchRoom } = this;
    vi.spyOn(Room.prototype, 'setFixedTimestep').mockImplementation(function (this: Room, step) {
      catchRoom(this, step as () => void);
    });
    const { sent } = this;
    type Enqueue = (
      this: WebSocketClient,
      ...args: Parameters<WebSocketClient['enqueueRaw']>
    ) => void;
    const enqueueRaw: Enqueue = Reflect.get<WebSocketClient, 'enqueueRaw'>(
      WebSocketClient.prototype,
      'enqueueRaw',
    );
    vi.spyOn(WebSocketClient.prototype, 'enqueueRaw').mockImplementation(function (
      this: WebSocketClient,
      data,
      options,
    ) {
      sent(this, data);
      enqueueRaw.call(this, data, options);
    });
    const deps = testDeps({
      zoneId: TRACE_ZONE_ID,
      content: TRACE_CONTENT,
      tokens: this.tokens,
      characters: this.watched('characters', this.characters),
      inventory: this.watched('inventory', this.inventory),
      quests: this.watched('quests', this.quests),
      discoveries: this.watched('discoveries', this.discoveries),
      hotbars: this.watched('hotbars', this.hotbars),
      events: this.watched('events', this.events),
      moderation: this.watched('moderation', this.moderation),
      maintenance: this.maintenance,
      maintenanceDrainTimeoutS: 5,
      bots: this.bots,
      characterGate: this.gate,
      saveBarrier: this.barrier,
      ...(this.options.telemetry
        ? {
            telemetry: {
              settings: { enabled: true, sampleIntervalMs: 1000, heatFlushIntervalMs: 5000 },
              heat: this.watched('heat', createMemoryTelemetryHeatRepository()),
            },
          }
        : {}),
      reconnectWindowS: 3,
      saveRetryDelaysMs: [200],
      // Every poll is off; `eventsScheduleEnabled` alone would double XP on a weekend.
      autosaveIntervalS: 0,
      moderationPollIntervalS: 0,
      eventsPollIntervalS: 0,
      eventsScheduleEnabled: false,
      logger: pino(
        { level: 'warn', base: null, timestamp: false },
        { write: (line: string) => this.warned(line) },
      ),
      ...this.options.deps,
    });
    this.metrics = deps.metrics;
    // The room reports to the director every second: only the end of a load test (zone closed) matters.
    const observe = this.bots.observe.bind(this.bots);
    this.bots.observe = (view) => {
      if (view.closed !== (this.bots.views.at(-1)?.closed ?? false)) {
        this.log(`bots are told: closed ${view.closed}`);
      }
      observe(view);
    };
    this.server = createGameServer(deps);
    await matchMaker.accept();
  }

  /** Shuts the room down without a trace (a scene about the shutdown did it already). */
  async close(): Promise<void> {
    this.silent = true;
    try {
      // A scene that failed half-way may still hold an answer.
      for (const open of this.gates) open();
      let done = false;
      void this.server.gracefullyShutdown(false).finally(() => (done = true));
      for (let i = 0; !done && i < 200; i++) {
        vi.advanceTimersByTime(STEP_MS);
        await this.quiet();
      }
      if (!done) throw new Error('the server did not stop');
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  }

  private readonly catchRoom = (room: Room, step: () => void): void => {
    this.stepRoom = step;
    // The timer runs on until Colyseus disposes of the room, which may be a second after SIGTERM.
    const dispose = room.onDispose?.bind(room);
    room.onDispose = () => {
      this.stopped = true;
      this.log('the room is disposed of');
      return dispose?.();
    };
    this.inside = room as unknown as RoomInside;
    const { sim } = this.inside;
    const enqueue = sim.enqueue.bind(sim);
    const stepSim = sim.step.bind(sim);
    sim.enqueue = (command) => {
      this.known.add(command);
      this.log(`cmd ${command.type} ${command.actor ?? '-'} ${this.show(command.payload)}`);
      enqueue(command);
    };
    sim.step = () => {
      const report = stepSim();
      this.outcomes(report);
      return report;
    };
  };

  private outcomes(report: TickReport): void {
    for (const { command, result } of report.commands) {
      // Queued while the room was created, before its sim could be watched.
      const early = this.known.has(command) ? '' : ` ${this.show(command.payload)}`;
      if (early) this.log(`cmd (at the start) ${command.type}${early}`);
      if (!result.ok) this.log(`cmd refused ${command.type}: ${result.reason}`);
    }
  }

  // --- what is written down ----------------------------------------------------------------------------

  private readonly sent = (client: WebSocketClient, data: Uint8Array): void => {
    const link = this.links.find((candidate) => candidate.client === client);
    const at = { offset: 1 };
    const type = decode.string(data, at);
    const message = at.offset < data.length ? unpack(data.subarray(at.offset)) : undefined;
    link?.got.push({ type, message });
    // Colyseus drops what is sent to a closed connection.
    const lost = client.state !== ClientState.JOINED && client._enqueuedMessages === undefined;
    let shown = message;
    if (type === 'welcome') shown = { ...(message as object), serverVersion: '-' };
    if (type === 'server_perf') shown = { ...(message as object), cpuPct: '-', rssMb: '-' };
    this.log(`${link?.name ?? '?'} <${lost ? ' LOST' : ''} ${type} ${this.show(shown)}`);
    if (this.broken.delete(type)) throw new Error(`sending ${type} failed`);
  };

  private warned(line: string): void {
    const { level, msg, err } = JSON.parse(line) as {
      level: number;
      msg?: string;
      err?: { message?: string };
    };
    const why = err?.message === undefined ? '' : `: ${this.writer.text(err.message)}`;
    // Colyseus logs a whole stack with paths and the random id of the room.
    const what = this.writer.text((msg ?? '').split('\n')[0]!);
    this.log(`log ${level >= 50 ? 'error' : 'warn'} ${what}${why}`);
  }

  /** The repository as the room gets it: every call and its answer in the log, and behind the gate. */
  private watched<T extends object>(name: string, repository: T): T {
    return new Proxy(repository, {
      get: (target, key) => {
        const method = Reflect.get(target, key) as unknown;
        if (typeof method !== 'function' || typeof key !== 'string') return method;
        return (...args: unknown[]) =>
          this.call(`${name}.${key}`, args, () => {
            return (method as (...a: unknown[]) => unknown).apply(target, args);
          });
      },
    });
  }

  private async call(call: Call, args: unknown[], run: () => unknown): Promise<unknown> {
    this.log(`db ${call} ${args.map((arg) => this.show(arg)).join(' ')}`);
    const rule = this.takeRule(call);
    try {
      if (rule?.at === 'call') await rule.open;
      let answer = !rule?.instead || rule.at === 'answer' ? await run() : undefined;
      if (rule?.at === 'answer') await rule.open;
      if (rule?.instead?.error !== undefined) throw new Error(rule.instead.error);
      if (rule?.instead) answer = rule.instead.value;
      const text = this.show(answer);
      const more = text.length > ANSWER_CHARS ? `${text.slice(0, ANSWER_CHARS)}…` : text;
      this.log(`db ${call} -> ${more}`);
      return answer;
    } catch (error) {
      this.log(`db ${call} -> ${this.show(error)}`);
      throw error;
    }
  }

  private takeRule(call: Call): Rule | undefined {
    const rule = this.rules.get(call)?.[0];
    if (rule && --rule.left === 0) this.dropRule(call, rule);
    return rule;
  }

  private dropRule(call: Call, rule: Rule): void {
    const rest = this.rules.get(call)?.filter((other) => other !== rule) ?? [];
    if (rest.length > 0) this.rules.set(call, rest);
    else this.rules.delete(call);
  }

  private addRule(call: Call, rule: Rule): void {
    this.rules.set(call, [...(this.rules.get(call) ?? []), rule]);
  }

  /** Holds every call from now on (or only the next `times`) until the release; then it may answer `instead` of what the repository says. */
  hold(call: Call, at: Rule['at'] = 'call', times = Infinity, instead?: Rule['instead']): Held {
    let open = () => {};
    const rule: Rule = {
      ...{ at, open: new Promise((resolve) => (open = resolve)), left: times },
      ...(instead && { instead }),
    };
    this.gates.add(open);
    this.addRule(call, rule);
    return {
      release: async () => {
        this.note(`the database answers: ${call}`);
        this.dropRule(call, rule);
        this.gates.delete(open);
        open();
        await this.settle();
      },
    };
  }

  /** The next `times` calls reject, or answer `value`; `done` = after the repository did its work. */
  spoil(
    call: Call,
    instead: { value?: unknown; error?: string },
    { times = 1, done = false } = {},
  ): void {
    this.addRule(call, {
      at: done ? 'answer' : 'call',
      open: Promise.resolve(),
      instead,
      left: times,
    });
  }

  /** The next message of this type throws while it is sent: one part of the room fails in the middle of a step. */
  breakSending(type: ServerMessageType): void {
    this.broken.add(type);
  }

  // --- time ----------------------------------------------------------------------------------------------

  /** Until no promise, no memory repository and no closing socket has anything left to do. */
  private async quiet(): Promise<void> {
    for (let turn = 0; turn < QUIET_TURNS; turn++) {
      await new Promise((resolve) => setImmediate(resolve));
      for (const { socket } of this.links) {
        if (socket.closing === null) continue;
        socket.gone(socket.closing);
        turn = 0;
      }
    }
  }

  private async settle(): Promise<void> {
    await this.quiet();
    this.compare();
  }

  /** Steps of the room; what happened between two steps (timers, answers) stands before the step. */
  async step(count = 1): Promise<void> {
    for (let i = 0; i < count; i++) {
      // What the last action still had to do (answers, closing sockets) belongs to it, not to the step.
      await this.quiet();
      this.steps++;
      this.header = `--- step ${this.steps}`;
      vi.advanceTimersByTime(STEP_MS);
      await this.quiet();
      if (!this.stopped) {
        // As Colyseus' own timer does it: first the intervals of the room (polls, autosave), then the step.
        this.inside?.clock.tick();
        this.stepRoom?.();
      }
      await this.settle();
      this.header = null;
    }
  }

  /** The simulation of the room, for tests that ask it themselves. */
  get sim(): Simulation {
    if (!this.inside) throw new Error('no room yet');
    return this.inside.sim;
  }

  /** The number of the last step. */
  get tick(): number {
    return this.steps;
  }

  /** Steps until `link` got a message of `type` (a further one with every call). */
  async until(link: Link, type: string, max = 100): Promise<void> {
    const count = link.got.filter((entry) => entry.type === type).length;
    for (let i = 0; i < max; i++) {
      await this.step();
      if (link.got.filter((entry) => entry.type === type).length > count) return;
    }
    throw new Error(`${link.name} got no ${type} within ${max} steps\n${this.tail()}`);
  }

  // --- the state ------------------------------------------------------------------------------------------

  private *entries(): Iterable<[string, object]> {
    const { state } = this.inside!;
    for (const kind of ['players', 'mobs', 'loot'] as const) {
      const entries: Array<[string, object]> = [];
      state[kind].forEach((entry: object, key: string) => entries.push([`${kind} ${key}`, entry]));
      yield* entries;
    }
  }

  /** Changed fields of the state and changed views since the last time. */
  private compare(): void {
    if (!this.inside || this.stopped) return;
    const { state, clients } = this.inside;
    const now = new Map<string, object>(this.entries());
    now.set('zone', {
      toJSON: () => ({ characterCount: state.characterCount, playerCount: state.playerCount }),
    });
    for (const [key, entry] of now) {
      const fields = (entry as { toJSON(): Record<string, unknown> }).toJSON();
      const before = this.seen.get(key);
      const changed = Object.fromEntries(
        Object.entries(fields).filter(([field, value]) => before?.[field] !== value),
      );
      this.seen.set(key, fields);
      if (!before) this.log(`state + ${key} ${this.show(fields)}`);
      else if (Object.keys(changed).length > 0) this.log(`state ${key} ${this.show(changed)}`);
    }
    const ahead = state.tick - this.steps;
    if (ahead !== this.tickAhead) this.log(`state tick is ${ahead} ahead of the steps`);
    this.tickAhead = ahead;
    for (const key of [...this.seen.keys()]) {
      if (now.has(key)) continue;
      this.seen.delete(key);
      this.log(`state - ${key}`);
    }
    for (const link of this.links) {
      const before = this.views.get(link) ?? new Set<string>();
      const after = new Set<string>();
      const { view } = link.client as unknown as { view?: { has(entry: object): boolean } };
      if (view && clients.includes(link.client)) {
        for (const [key, entry] of this.entries()) if (view.has(entry)) after.add(key);
      }
      const added = [...after].filter((key) => !before.has(key)).map((key) => `+${key}`);
      const removed = [...before].filter((key) => !after.has(key)).map((key) => `-${key}`);
      this.views.set(link, after);
      if (added.length + removed.length > 0) {
        this.log(`view ${link.name} ${[...added, ...removed].join(', ')}`);
      }
    }
  }

  // --- characters and connections ----------------------------------------------------------------------------

  /** A stored character; ids are fixed, so nothing depends on them. */
  character(name: string, overrides: Partial<CharacterRecord> = {}): CharacterRecord {
    const n = this.characters.records.size + 1;
    const id = (kind: number) => `0000000${kind}-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const level = overrides.level ?? 1;
    const record = this.characters.add({
      id: id(1),
      accountId: id(2),
      name,
      zoneId: TRACE_ZONE_ID,
      // Full health: regeneration would only fill the log.
      hp: TEST_CLASS.base_hp + TEST_CLASS.hp_per_level * (level - 1),
      mp: TEST_CLASS.base_mp + TEST_CLASS.mp_per_level * (level - 1),
      ...overrides,
    });
    this.writer.name(record.id, `<${name}>`);
    this.writer.name(record.accountId, `<account of ${name}>`);
    const { accountId, classId } = record;
    this.moderation.addCharacter({ id: record.id, name, accountId, classId, level });
    return record;
  }

  /** What the character owns before the scene starts. */
  async owns(
    { id }: CharacterRecord,
    ops: Parameters<typeof this.inventory.apply>[0]['ops'],
  ): Promise<void> {
    const revision = this.inventory.snapshotOf(id)?.revision ?? 0;
    const given = await this.inventory.apply({
      characterId: id,
      reason: 'gm_grant',
      expectedRevision: revision,
      ops,
    });
    if (!given.ok) throw new Error(`owns: ${given.reason}`);
  }

  /** A quest the character took before the scene starts. */
  async does({ id }: CharacterRecord, questId: string, counts: Record<string, number> = {}) {
    const row = { questId, period: '', stage: 0, counts, points: {} };
    await this.quests.saveActive(id, { insert: [row] });
  }

  /** A quest the character has finished long ago. */
  did({ id }: CharacterRecord, questId: string): void {
    const rows = this.questStore.done.get(id) ?? new Map<string, MemoryQuestDoneRow>();
    const row = { questId, period: '', xp: 0, sp: 0, xpApplied: true };
    this.questStore.done.set(id, rows.set(memoryQuestKey(row), row));
  }

  /** Starts a join that may have to wait for a held answer; `null` = refused. */
  async joining(
    character: CharacterRecord,
    { bot = false, resume }: { bot?: boolean; resume?: boolean } = {},
  ): Promise<Link | null> {
    this.note(`${character.name} joins${resume ? ' again by itself' : ''}`);
    const accessToken = bot
      ? this.tokens.issueBot(character.accountId)
      : this.tokens.issue(character.accountId);
    const context: AuthContext = { token: '', headers: new Headers(), ip: '127.0.0.1' };
    let seat;
    try {
      seat = await matchMaker.joinOrCreate(
        ZONE_ROOM_NAME,
        {
          protocolVersion: PROTOCOL_VERSION,
          accessToken,
          characterId: character.id,
          ...(resume === undefined ? {} : { resume }),
        },
        context,
      );
    } catch (error) {
      const { code, message } = error as { code?: number; message: string };
      this.log(`join of ${character.name} refused ${code ?? ''} ${message}`);
      return null;
    }
    return this.connect(character, seat.sessionId, context, {});
  }

  async join(...args: Parameters<Trace['joining']>): Promise<Link> {
    const joining = this.joining(...args);
    let waits = true;
    void joining.then(
      () => (waits = false),
      () => (waits = false),
    );
    await this.quiet();
    // Rather say so than hang until the test times out.
    if (waits) throw new Error('the join waits for a held answer: use joining()');
    const link = await joining;
    await this.settle();
    if (!link) throw new Error(`the join was refused\n${this.tail()}`);
    return link;
  }

  private async connect(
    character: CharacterRecord,
    sessionId: string,
    context: AuthContext,
    options: { reconnectionToken?: string; skipHandshake?: boolean },
  ): Promise<Link | null> {
    const count = (this.joins.get(character.id) ?? 0) + 1;
    this.joins.set(character.id, count);
    const name = `${character.name}.${count}`;
    const socket = new Socket((text) => this.log(`${name} ${text}`));
    const client = new WebSocketClient(sessionId, socket as never);
    const link: Link = { name, character, socket, client, got: [] };
    this.links.push(link);
    const room = matchMaker.getLocalRoomById(this.inside!.roomId);
    try {
      await connectClientToRoom(room, client, context, options);
    } catch (error) {
      const { code, message } = error as { code: number; message: string };
      client.error(code, message, () => socket.close(CloseCode.WITH_ERROR));
      return null;
    }
    // The SDK answers the handshake; only then Colyseus sends what waited.
    if (socket.joined) socket.emit('message', Buffer.from([Protocol.JOIN_ROOM]));
    return link;
  }

  /** The network of a client is gone; it may come back within the window (3 s). */
  async drop(link: Link): Promise<void> {
    this.note(`${link.name} loses the connection`);
    link.socket.gone(1006);
    await this.settle();
  }

  /** The same page is back; `null` = refused. */
  async reconnect(link: Link): Promise<Link | null> {
    this.note(`${link.name} is back`);
    const { reconnectionToken } = link.client;
    let back: Link | null = null;
    try {
      const { roomId } = this.inside!;
      const seat = await matchMaker.reconnect(roomId, { reconnectionToken });
      const context: AuthContext = { token: '', headers: new Headers(), ip: '127.0.0.1' };
      back = await this.connect(link.character, seat.sessionId, context, {
        reconnectionToken,
        skipHandshake: true,
      });
    } catch (error) {
      const { code, message } = error as { code?: number; message: string };
      this.log(`reconnection of ${link.name} refused ${code ?? ''} ${message}`);
    }
    await this.settle();
    return back;
  }

  async back(link: Link): Promise<Link> {
    const back = await this.reconnect(link);
    if (!back) throw new Error(`the reconnection was refused\n${this.tail()}`);
    return back;
  }

  /** The player leaves on purpose. */
  async leave(link: Link): Promise<void> {
    this.leaveNow(link);
    await this.settle();
  }

  /** The same without a pause: what follows happens before the room could step. */
  leaveNow(link: Link): void {
    this.note(`${link.name} leaves`);
    link.socket.emit('message', Buffer.from([Protocol.LEAVE_ROOM]));
  }

  /** A message of a client, straight into the room: the network does not decide the step. */
  say<K extends ClientMessageType>(link: Link, type: K, payload: ClientMessage<K>): void {
    this.raw(link, type, payload);
  }

  /** Whatever a foreign client may send. */
  raw(link: Link, type: string, payload: unknown): void {
    this.note(`${link.name} > ${type} ${this.show(payload)}`);
    this.inside!.handleMessage(link.client, type, payload);
  }

  // --- the server --------------------------------------------------------------------------------------------

  /** A living mob of a template. */
  mob(templateId: string, nth = 0): number {
    const found: number[] = [];
    this.inside!.state.mobs.forEach((mob) => {
      if (mob.templateId === templateId && !mob.dead) found.push(mob.id);
    });
    const id = found[nth];
    if (id === undefined) throw new Error(`no living ${templateId}`);
    return id;
  }

  /** The first stored stack of an item. */
  item({ character }: Link, itemId: string): string {
    const found = this.inventory
      .snapshotOf(character.id)
      ?.items.find((item) => item.itemId === itemId);
    if (!found) throw new Error(`${character.name} has no ${itemId}`);
    return found.instanceId;
  }

  /** What the HTTP API learns about a character: may it be deleted, does its list wait for a save. */
  outside({ id, accountId }: CharacterRecord): void {
    const present = this.gate.isPresent(id);
    this.log(`outside ${this.show({ id, present, saves: this.barrier.holdsOf(accountId) })}`);
  }

  /** The list of characters in the lobby: which of them was played last, and since when the zone has them. */
  async lobby({ accountId }: CharacterRecord): Promise<void> {
    const service = createCharacterService({
      characters: this.characters,
      content: TRACE_CONTENT,
      gate: this.gate,
    });
    const { characters } = await service.list(accountId);
    for (const { id, name, lastPlayedAt = 'never' } of characters) {
      const entered = this.gate.enteredAtMs(id);
      this.log(`lobby ${name} ${this.show({ entered, lastPlayedAt })}`);
    }
  }

  async autosave(): Promise<void> {
    this.note('autosave');
    this.inside!.autosave();
    await this.settle();
  }

  /** The operator announces maintenance `inMs` from now; the room sees it in its next step. */
  announce(inMs: number): void {
    this.note(`maintenance in ${inMs / 1000} s`);
    this.maintenance.open(Date.now() + inMs, 'update', '00000003-0000-4000-8000-000000000001');
  }

  /** Lets the wall clock run on without a step. */
  setTime(ms: number): void {
    this.note(`the clock shows ${new Date(ms).toISOString()}`);
    vi.setSystemTime(ms);
  }

  /** SIGTERM; `done` turns true when the process would exit. */
  async shutdown(): Promise<{ done: boolean }> {
    this.note('shutdown');
    const state = { done: false };
    void this.server.gracefullyShutdown(false).then(() => {
      state.done = true;
      this.log('the server has stopped');
    });
    await this.settle();
    return state;
  }

  // --- the end -------------------------------------------------------------------------------------------------

  /** What the stores hold: a reward paid twice or a lost level would show here. */
  stored(): void {
    this.note('stored');
    for (const record of this.characters.records.values()) {
      const { id, name, level, xp, sp, hp, mp, x, z, version } = record;
      this.log(`${name} ${this.show({ level, xp, sp, hp, mp, x, z, version })}`);
      const { answer, answerRank } = record;
      if (answer !== null) this.log(`${name} answered ${answer}, rank ${answerRank}`); // R3
      const bag = this.inventory.snapshotOf(id);
      if (bag) {
        const items = bag.items.map(({ slot, itemId, qty }) => `${slot} ${itemId} ${qty}`);
        this.log(`${name} has ${bag.currency} gold, revision ${bag.revision}, ${items.join(', ')}`);
      }
      for (const kind of ['own', 'shared'] as const) {
        const chest = this.inventory.chestOf(id, kind);
        if (!chest) continue;
        const items = chest.items.map(({ slot, itemId, qty }) => `${slot} ${itemId} ${qty}`);
        const holds = `${chest.currency} gold, revision ${chest.revision}, ${items.join(', ')}`;
        this.log(`${name}, ${kind} chest: ${holds}`);
      }
      const active = [...(this.questStore.active.get(id)?.values() ?? [])];
      if (active.length > 0) this.log(`${name} does ${this.show(active)}`);
      const done = [...(this.questStore.done.get(id)?.values() ?? [])];
      if (done.length > 0) this.log(`${name} did ${this.show(done)}`);
      const places = this.discoveries.rows.get(`${id}|${TRACE_ZONE_ID}`) ?? [];
      if (places.length > 0) this.log(`${name} knows ${this.show(places)}`);
    }
  }

  /**
   * Counters and gauges of the game that are not zero, and all of the zone (a closed room takes its own away); of
   * histograms the number of observations.
   */
  async counters(): Promise<void> {
    this.note('counters');
    const metrics = await this.metrics.registry.getMetricsAsJSON();
    // The order in which metrics are made is nobody's business.
    for (const metric of metrics.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const { name, values } = metric as unknown as {
        name: string;
        values: Array<{ value: number; labels: Record<string, string>; metricName?: string }>;
      };
      if (/^ronnage_(process|nodejs)_/.test(name)) continue;
      const rows = values
        .filter((v) => v.value !== 0 || (v.labels.zone !== undefined && !v.metricName))
        .filter(
          (v) =>
            v.metricName === undefined || v.metricName === name || v.metricName === `${name}_count`,
        )
        .map(({ value, labels }) => `${name} ${this.show(labels)} ${this.show(value)}`);
      for (const row of rows.sort()) this.log(row);
    }
  }

  /** A held or spoiled call that never came would make the scene show less than it says. */
  expectNothingLeft(): void {
    if (this.rules.size > 0) throw new Error(`never called: ${[...this.rules.keys()].join(', ')}`);
    if (this.broken.size > 0) throw new Error(`never sent: ${[...this.broken].join(', ')}`);
  }

  /** The last message of a type a connection got. */
  last<T>(link: Link, type: string): T {
    const found = link.got.filter((entry) => entry.type === type).at(-1);
    if (!found) throw new Error(`${link.name} got no ${type}`);
    return found.message as T;
  }

  /** Enough to see why a scene went wrong. */
  private tail(): string {
    return this.lines
      .slice(-40)
      .map((line) => line.slice(0, 300))
      .join('\n');
  }

  text(): string {
    return `${this.lines.join('\n').trim()}\n`;
  }
}

/** One scene = one test = one file `__traces__/server-<name>.txt`. */
export function scene(
  name: string,
  about: string,
  play: (trace: Trace) => Promise<void>,
  options: TraceOptions = {},
): void {
  it(`${name}: ${about}`, async () => {
    const trace = new Trace(options);
    trace.lines.push(`${name}: ${about}`);
    try {
      await options.before?.(trace);
      await trace.open();
      await play(trace);
      trace.expectNothingLeft();
      trace.stored();
      await trace.counters();
    } finally {
      await trace.close();
    }
    await expect(trace.text()).toMatchFileSnapshot(`./__traces__/server-${name}.txt`);
  });
}
