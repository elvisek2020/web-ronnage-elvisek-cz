/**
 * R2.3 test harness: `ZoneEvents` with the chain of `chain-fixture.ts` against the real simulation, stepped by hand with an injected
 * wall clock (zone-event-chains.test.ts, zone-event-chains-storm.test.ts).
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type { ServerMessages } from '@ronnage/protocol';
import {
  chainRunOf,
  createSimulation,
  findPlayerEntity,
  GAME_MODULES,
  PRESENCE_COMMANDS,
  useEventObject,
  type Command,
  type EntityId,
  type Simulation,
} from '@ronnage/sim';
import {
  contextOf,
  TEST_CHAIN_FIRE,
  TEST_CHAIN_ID,
  testChainPlaces,
  withTestChain,
} from '@ronnage/sim/testing';
import { pino } from 'pino';
import { expect } from 'vitest';
import { createMetrics } from '../src/metrics';
import {
  createMemoryEventRepository,
  type MemoryEventRepository,
} from '../src/persistence/memory-events';
import { ZoneEvents, type EventsBinding } from '../src/rooms/zone-events';
import { ZoneState } from '../src/rooms/zone-state';
import { TEST_CLASS } from './fixtures';
import { EVENT_ZONE, eventsTestContent, WEEKDAY_MS } from './support-events';

export type Sent = {
  [T in keyof ServerMessages]: { type: T; message: ServerMessages[T] };
}[keyof ServerMessages];

/** Only XP is paid: money would wait for the InventoryService, which is not here. */
export const CHAIN_CONTENT = ((content: ContentBundle): ContentBundle => {
  const chains = content.events!.chains!.map((chain) => ({
    ...chain,
    steps: Object.fromEntries(
      Object.entries(chain.steps).map(([id, step]) => [
        id,
        { ...step, reward: { ...step.reward, currency: 0 } },
      ]),
    ),
  }));
  return { ...content, events: { ...content.events!, chains } };
})(withTestChain(eventsTestContent(), EVENT_ZONE.id));
export const PLACES = testChainPlaces();

export function chainHarness({
  repository = createMemoryEventRepository(),
  baseMs = WEEKDAY_MS,
  content = CHAIN_CONTENT,
}: {
  repository?: MemoryEventRepository | null;
  baseMs?: number;
  content?: ContentBundle;
} = {}) {
  const sim: Simulation = createSimulation({
    modules: GAME_MODULES,
    content,
    seed: 7,
    tickMs: 100,
  });
  const metrics = createMetrics();
  const sent: Sent[] = [];
  const zone = { closed: false, skewMs: 0, hasClients: true };
  const commands: Command[] = [];
  const bindings: EventsBinding[] = [];
  const events = new ZoneEvents(
    {
      zoneId: EVENT_ZONE.id,
      content,
      sim,
      state: new ZoneState({
        zoneId: EVENT_ZONE.id,
        tick: 0,
        playerCount: 0,
        characterCount: 0,
      }),
      metrics,
      log: pino({ level: 'silent' }),
      repository,
      pollIntervalS: 0,
      scheduleEnabled: false,
      now: () => baseMs + zone.skewMs + sim.clock.nowMs,
    },
    {
      broadcast: (type, message) => sent.push({ type, message } as Sent),
      sendToEntity: (_entity, type, message) => {
        if (!zone.hasClients) return false;
        sent.push({ type, message } as Sent);
        return true;
      },
      liveBindings: () => bindings,
      enqueue: (command: Command) => {
        commands.push(command);
        sim.enqueue(command);
      },
      setInterval: () => ({ clear: () => {} }),
      isClosed: () => zone.closed,
    },
  );
  events.subscribe();
  const messages = <T extends keyof ServerMessages>(type: T): ServerMessages[T][] =>
    sent.filter((entry) => entry.type === type).map((entry) => entry.message) as never;
  /** Steps with the event loop between them, so writes of the memory repository finish. */
  const run = async (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 10); i++) {
      events.handleTickReport(sim.step());
      events.afterStep();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const until = async (predicate: () => boolean, limitS = 60) => {
    for (let i = 0; i < limitS * 10 && !predicate(); i++) await run(0.1);
    expect(predicate()).toBe(true);
  };
  const h = {
    sim,
    events,
    repository,
    metrics,
    sent,
    zone,
    commands,
    messages,
    run,
    until,
    step: () => chainRunOf(sim.world)?.step ?? null,
    phase: () => chainRunOf(sim.world)?.phase ?? null,
    async join(name: string, at = PLACES.waiting): Promise<EntityId> {
      sim.enqueue({
        type: PRESENCE_COMMANDS.spawn,
        actor: null,
        payload: {
          characterId: name,
          name,
          classId: TEST_CLASS.id,
          zoneId: EVENT_ZONE.id,
          position: { ...at, heading: 0 },
          progress: { level: 5, xp: 0, sp: 0 },
        },
      });
      await run(0.1);
      const entity = findPlayerEntity(sim.world, name)!;
      bindings.push({
        entity,
        characterId: name,
        client: { send: (type, message) => void sent.push({ type, message } as Sent) },
      });
      return entity;
    },
    /** The connection is gone; the entity leaves in the next step. */
    leave(name: string): void {
      const at = bindings.findIndex(({ characterId }) => characterId === name);
      if (at >= 0) bindings.splice(at, 1);
      sim.enqueue({
        type: PRESENCE_COMMANDS.despawn,
        actor: null,
        payload: { characterId: name, reason: 'leave' },
      });
    },
    /** A fire goes out by the hand of `entity` (the channel is tested in the simulation). */
    douse: (entity: EntityId, ...points: number[]) => {
      for (const point of points) {
        expect(useEventObject(contextOf(sim), [entity], TEST_CHAIN_FIRE, point)).toBe(true);
      }
    },
    async start(eventId: string = TEST_CHAIN_ID) {
      const answer = events.startInvasion(eventId, 'gm', 'gm:Ada');
      await run(0.1);
      return answer;
    },
    async stop(eventId?: string) {
      const answer = events.stopInvasion('gm', 'gm:Ada', eventId);
      await run(0.1);
      return answer;
    },
    /** What a client gets after `self`. */
    joinState(characterId = 'nobody') {
      const own: Sent[] = [];
      events.sendJoinState(
        { send: (type, message) => void own.push({ type, message } as Sent) },
        characterId,
      );
      return own;
    },
  };
  return h;
}
export type ChainHarness = ReturnType<typeof chainHarness>;
