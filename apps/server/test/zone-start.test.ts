/**
 * M4.20 (ADR 0082 §6, docs/modules/host.md): the server never starts without a feature or, in production, without a
 * store. `defineZoneRoom` runs before the process listens, so an error there ends the start and `/health` never answers.
 */
import { readFileSync } from 'node:fs';
import { CLIENT_MESSAGE_TYPES, type ClientMessageType } from '@ronnage/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGameServer, type GameServerDeps } from '../src/app';
import { createMemoryDiscoveryRepository } from '../src/persistence/memory-discoveries';
import { createMemoryEventRepository } from '../src/persistence/memory-events';
import { createMemoryHotbarRepository } from '../src/persistence/memory-hotbars';
import { createMemoryQuestRepository } from '../src/persistence/memory-quests';
import { MESSAGE_COMMANDS, ROOM_MESSAGES } from '../src/rooms/commands';
import { rehearse } from '../src/rooms/host/rehearsal';
import {
  DISCOVERY_STORE,
  EVENT_STORE,
  EVENTS_SETTINGS,
  HOTBAR_STORE,
  INVENTORY_STORE,
  QUEST_STORE,
  TokenMap,
} from '../src/rooms/host/tokens';
import { FEATURES, servicesOf, storesOf } from '../src/rooms/zone-features';
import { ZoneHazards } from '../src/rooms/zone-hazards';
import { defineZoneRoom } from '../src/rooms/ZoneRoom';
import { ZoneQuests } from '../src/rooms/zone-quests';
import { testDeps } from './fixtures';

const NO_PROGRESS = { xpMarksOf: () => undefined, saveProgress: () => {} };

afterEach(() => {
  vi.restoreAllMocks();
});

/** As index.ts hands them in: every store of a feature by its token. */
function production(leaveOut?: string): GameServerDeps {
  const { events: _byName, ...deps } = testDeps();
  const stores = new TokenMap();
  if (leaveOut !== 'events') stores.set(EVENT_STORE, createMemoryEventRepository());
  if (leaveOut !== 'discoveries') stores.set(DISCOVERY_STORE, createMemoryDiscoveryRepository());
  if (leaveOut !== 'quests') stores.set(QUEST_STORE, createMemoryQuestRepository());
  if (leaveOut !== 'hotbars') stores.set(HOTBAR_STORE, createMemoryHotbarRepository());
  return {
    ...deps,
    requireStores: true,
    stores,
  };
}

describe('stores', () => {
  it('production starts with all of them and refuses to start without any', () => {
    expect(() => createGameServer(production())).not.toThrow();
    for (const [left, named] of [
      ['events', '"store.events" (events)'],
      ['discoveries', '"store.discoveries" (world)'],
      ['quests', '"store.quests" (quests)'],
      ['hotbars', '"store.hotbars" (bar)'],
    ] as const) {
      expect(() => createGameServer(production(left)), left).toThrow(
        `stores are missing: ${named}`,
      );
    }
  });

  it('index.ts asks for this: otherwise quests would be kept in memory and nobody would know', () => {
    const index = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
    expect(index).toContain("    requireStores: config.NODE_ENV === 'production',\n");
  });

  it('elsewhere what is missing is kept in memory, except the runs of the events', () => {
    for (const left of ['events', 'discoveries', 'quests', 'hotbars']) {
      expect(() => defineZoneRoom({ ...production(left), requireStores: false })).not.toThrow();
    }
  });

  it('by name and by token are the same ones: twice is an error', () => {
    const quests = createMemoryQuestRepository();
    expect(storesOf({ ...testDeps(), quests }).get(QUEST_STORE)).toBe(quests);
    expect(() => defineZoneRoom({ ...production(), quests })).toThrow(
      '"store.quests" is provided twice',
    );
  });

  it('the map that was handed in stays as it was', () => {
    const deps = production();
    storesOf(deps);
    expect(deps.stores?.find(INVENTORY_STORE)).toBeNull();
  });
});

it('the settings of the events reach their feature, with the defaults of a server that names none', () => {
  const settingsOf = (deps: Parameters<typeof servicesOf>[0]) =>
    servicesOf(deps, new TokenMap(), NO_PROGRESS).get(EVENTS_SETTINGS);
  expect(settingsOf({})).toEqual({ pollIntervalS: 5, scheduleEnabled: true });
  expect(settingsOf({ eventsPollIntervalS: 0, eventsScheduleEnabled: false })).toEqual({
    pollIntervalS: 0,
    scheduleEnabled: false,
  });
});

describe('features', () => {
  it('one that fails ends the start, not the first join', () => {
    const boom = () => {
      throw new Error('boom');
    };
    for (const { prototype } of [ZoneHazards, ZoneQuests]) {
      const broken = vi.spyOn(prototype, 'subscribe').mockImplementation(boom);
      expect(() => createGameServer(testDeps())).toThrow('boom');
      broken.mockRestore();
    }
    expect(() => createGameServer(testDeps())).not.toThrow();
  });

  it('are tried out without a trace: no store is asked, no metric changes, nothing is logged', async () => {
    const asked: string[] = [];
    const spy = <T extends object>(name: string, repository: T): T =>
      new Proxy(repository, {
        get: (target, key) => {
          asked.push(`${name}.${String(key)}`);
          return Reflect.get(target, key) as unknown;
        },
      });
    const deps = testDeps();
    const logged = (['debug', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(deps.logger, level),
    );
    // The clock and the memory of the process change by themselves.
    const own = async () =>
      (await deps.metrics.registry.getMetricsAsJSON()).filter(
        ({ name }) => !/^ronnage_(process|nodejs)_/.test(name),
      );
    const before = await own();
    defineZoneRoom({
      ...deps,
      inventory: spy('inventory', deps.inventory),
      events: spy('events', createMemoryEventRepository()),
      quests: spy('quests', createMemoryQuestRepository()),
      discoveries: spy('discoveries', createMemoryDiscoveryRepository()),
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(asked).toEqual([]);
    expect(await own()).toEqual(before);
    for (const spied of logged) expect(spied).not.toHaveBeenCalled();
  });
});

describe('messages', () => {
  const withoutOwner = (leaveOut: string): string => {
    const deps = production();
    const features = FEATURES.filter(({ id }) => id !== leaveOut);
    try {
      rehearse(
        features,
        deps,
        storesOf(deps),
        (stores) => servicesOf(deps, stores, NO_PROGRESS),
        ROOM_MESSAGES,
      );
    } catch (error) {
      return (error as Error).message;
    }
    return '';
  };

  it('of a feature that is not there have no owner', () => {
    expect(withoutOwner('npc')).toBe(
      'messages without an owner: npc_interact, npc_choose, npc_close, shop_buy, shop_sell, shop_buyback',
    );
  });

  it('are a command, or answered by a feature or the room itself', () => {
    const answered: ClientMessageType[] = [
      ...ROOM_MESSAGES.filter((type) => MESSAGE_COMMANDS[type] === undefined),
      'hotbar_set',
      'waystone_travel',
      'set_look',
      // R2.4
      'portal_use',
      'encounter_start',
      // D1
      'party_invite',
      'party_answer',
      'party_leave',
      'party_remove',
      'party_step',
      'party_meet',
      'party_call',
      'party_people',
      'party_again',
    ];
    expect(answered).toEqual([
      'chat',
      'gm_command',
      'block',
      'unblock',
      'report_player',
      'hotbar_set',
      'waystone_travel',
      'set_look',
      // R2.4
      'portal_use',
      'encounter_start',
      // D1
      'party_invite',
      'party_answer',
      'party_leave',
      'party_remove',
      'party_step',
      'party_meet',
      'party_call',
      'party_people',
      'party_again',
    ]);
    const all = [...answered, ...Object.keys(MESSAGE_COMMANDS)];
    expect(all.sort()).toEqual([...CLIENT_MESSAGE_TYPES].sort());
  });
});
