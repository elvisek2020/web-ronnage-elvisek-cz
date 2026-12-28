import { readFileSync } from 'node:fs';
import { resolveFeatures } from '@ronnage/shared';
import type { Simulation } from '@ronnage/sim';
import { TEST_TIDE, TEST_WALK_PLAN } from '@ronnage/sim/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { SERVER_FEATURES } from '../src/features';
import { ZoneAnswers } from '../src/features/answers/zone-answers';
import { ZoneBar } from '../src/features/bar/zone-bar';
import { ZoneEncounters } from '../src/features/encounters/zone-encounters';
import { ZoneAims } from '../src/features/fights/zone-aims';
import { ZoneMarks } from '../src/features/fights/zone-marks';
import { ZoneBlinks } from '../src/features/fights/zone-blinks';
import { ZoneShield } from '../src/features/fights/zone-shield';
import { ZoneTide } from '../src/features/tide/zone-tide';
import { ZoneWalkers } from '../src/features/walkers/zone-walkers';
import { ZoneWorn } from '../src/features/worn/zone-worn';
import {
  type JoinCause,
  type Member,
  type ReleaseCause,
  RoomHost,
  type RoomSurface,
} from '../src/rooms/host/room-host';
import {
  CONNECTION_SETTINGS,
  DISCOVERY_STORE,
  EVENTS_SETTINGS,
  HOTBAR_STORE,
  INVENTORY_STORE,
  PROGRESS_SAVES,
  QUEST_STORE,
  STORES,
  TokenMap,
  WORLD_CLOCK_SETTINGS,
} from '../src/rooms/host/tokens';
import { ZoneCompanions } from '../src/features/companions/zone-companions';
import { ZoneBuckles } from '../src/features/buckles/zone-buckles';
import { ZoneChest } from '../src/features/chest/zone-chest';
import { ZoneParty } from '../src/features/party/zone-party';
import { ZoneEvents } from '../src/rooms/zone-events';
import { ZoneHazards } from '../src/rooms/zone-hazards';
import { ZoneInventory } from '../src/rooms/zone-inventory';
import { ZoneNpc } from '../src/rooms/zone-npc';
import { ZoneQuests } from '../src/rooms/zone-quests';
import { ZoneWorld } from '../src/rooms/zone-world';
import { testDeps } from './fixtures';
import { withTestParty } from './support-party';

/**
 * Golden list of M4.20 (docs/milestones/M4.20.md §3): in which order the areas of the room run, at every hook. The
 * real host calls the real features here and the methods of their adapters write down that they were called. The
 * list was taken from the text of `ZoneRoom.ts` before the host existed: a changed line is a changed order in the
 * game and needs its reason in the commit.
 */
const AREAS = {
  inventory: ZoneInventory,
  events: ZoneEvents,
  world: ZoneWorld,
  npc: ZoneNpc,
  quests: ZoneQuests,
  hazards: ZoneHazards,
  chest: ZoneChest, // M6.5
  // M6.5: only while somebody walks.
  walkers: ZoneWalkers,
  worn: ZoneWorn,
  fights: ZoneMarks, // R2.1
  aims: ZoneAims, // R2.1
  shield: ZoneShield, // R2.1
  blinks: ZoneBlinks, // R2.2
  encounters: ZoneEncounters, // R2.4
  answers: ZoneAnswers, // R3
  tide: ZoneTide, // P1: only in a zone with a tide
  buckles: ZoneBuckles, // V3: silent while the content keeps them asleep
  party: ZoneParty, // D1: only while the content has it awake
  companions: ZoneCompanions, // D2: asleep it only passes refusals on
  bar: ZoneBar, // R2.1: out of the room, at its old place
};

afterEach(() => {
  vi.restoreAllMocks();
});

/** Every method an adapter offers only notes the area (TypeScript's `private` ones are called by nobody then). */
function watchAreas(calls: string[]): void {
  for (const [area, { prototype }] of Object.entries(AREAS)) {
    for (const [name, property] of Object.entries(Object.getOwnPropertyDescriptors(prototype))) {
      if (name === 'constructor' || typeof property.value !== 'function') continue;
      vi.spyOn(prototype as unknown as Record<string, () => unknown>, name).mockImplementation(
        () => {
          calls.push(area);
          return Promise.resolve();
        },
      );
    }
  }
}

function realHost(): RoomHost {
  const deps = testDeps();
  const { content, zoneId } = deps;
  const zones = { [zoneId]: { ...content.zones[zoneId]!, tide: TEST_TIDE } };
  const room = {
    ...deps,
    content: { ...withTestParty(content), zones, walks: { 'npc.test_carter': TEST_WALK_PLAN } },
    sim: { bus: {} } as Simulation,
    log: deps.logger,
    now: () => 0,
  } as unknown as RoomSurface;
  const none = {} as never;
  const services = new TokenMap()
    .set(
      STORES,
      new TokenMap()
        .set(INVENTORY_STORE, none)
        .set(HOTBAR_STORE, none)
        .set(DISCOVERY_STORE, none)
        .set(QUEST_STORE, none),
    )
    .set(EVENTS_SETTINGS, { pollIntervalS: 0, scheduleEnabled: false })
    .set(WORLD_CLOCK_SETTINGS, { offsetMs: 0 }) // P1
    .set(CONNECTION_SETTINGS, { reconnectWindowMs: 0 }) // D1
    .set(PROGRESS_SAVES, none);
  return new RoomHost(resolveFeatures(SERVER_FEATURES), room, services);
}

/** The room itself, not the host, drains the inventory before the last step: commits need a step to be applied. */
function drainsBeforeTheLastStep(): string[] {
  const room = readFileSync(new URL('../src/rooms/ZoneRoom.ts', import.meta.url), 'utf8');
  const start = room.indexOf('\n  override async onDispose(');
  const body = room.slice(start, room.indexOf('\n  }\n', start));
  const drain = body.indexOf('await this.inventory.drain(');
  return start > 0 && drain > 0 && drain < body.indexOf('this.step();') ? ['inventory'] : [];
}

it('the room calls its areas in the known order', async () => {
  const calls: string[] = [];
  watchAreas(calls);
  const host = realHost();
  const member = { accountId: 'a', characterId: 'c', entity: 1, bot: false } as Member;
  const joined = (cause: JoinCause) => () => host.joinState(member, cause);
  const released = (cause: ReleaseCause) => () => host.release(member, cause);

  const hooks: readonly (readonly [hook: string, call: () => unknown])[] = [
    ['subscribe', () => host.subscribe()],
    ['stageJoin', () => host.stageJoin('c', {}, 0)],
    ['spawned', () => host.spawned('c', 1, false)],
    ['joinState spawn', joined('spawn')],
    ['joinState takeover', joined('takeover')],
    ['joinState reconnect', joined('reconnect')],
    ['release drop', released('drop')],
    ['release takeover', released('takeover')],
    ['release reconnect', released('reconnect')],
    ['release linger', released('linger')],
    ['release drain', released('drain')],
    ['left', () => host.left('c', 1)],
    ['report', () => host.report({ tick: 1, nowMs: 0, commands: [], events: [] })],
    ['ownerState', () => host.ownerState(member)],
    ['afterStep', () => host.afterStep()],
    ['autosave', () => host.autosave()],
    ['closing maintenance', () => host.closing('maintenance')],
    ['closing shutdown', () => host.closing('shutdown')],
    ['before the last step of a shutdown', () => calls.push(...drainsBeforeTheLastStep())],
    ['settle', () => host.settle(() => Promise.resolve())],
    ['dispose', () => host.dispose()],
  ];
  const lines: string[] = [];
  for (const [hook, call] of hooks) {
    calls.length = 0;
    await call();
    expect(calls, `${hook}: nobody was called`).not.toEqual([]);
    lines.push(`${hook}: ${[...new Set(calls)].join(' ')}`);
  }
  await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot('./__golden__/hook-order.txt');
});
