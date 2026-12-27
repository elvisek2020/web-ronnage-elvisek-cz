import type { QuestWho } from '@ronnage/shared';
import { expect, it, vi } from 'vitest';
import { TEST_PORTALS, TEST_SUMMIT_ZONE } from '../../encounters/summit-fixture';
import type { WorldContext } from '../../host/context';
import { QUESTS_IN_TALK } from '../npc/public';
import { portalsFeature } from './feature';
import { PORTALS, type Portals } from './public';

it('a zone without portals takes the arches of the last one away, in the world and on the atlas', () => {
  const me = { zoneId: TEST_SUMMIT_ZONE, dead: false, fighting: false, pose: () => null };
  let inWorld: readonly string[] = [];
  let onAtlas: readonly string[] = [];
  const ids = (portals: readonly { id: string }[]) => portals.map(({ id }) => id);
  const part = portalsFeature.create({
    find: () => null,
    guide: { zones: { [TEST_SUMMIT_ZONE]: { portals: TEST_PORTALS } } },
    me,
    nav: { setPortals: (portals: { id: string }[]) => void (onAtlas = ids(portals)) },
    provide: () => undefined,
    t: (key: string) => key,
    walk: { grid: () => null },
    world: {
      addLayer: () => ({ setPortals: (all: { id: string }[]) => void (inWorld = ids(all)) }),
      removeLayer: () => undefined,
    },
  } as unknown as WorldContext);
  part.zoneChanged?.(null as never);
  expect(inWorld).toEqual(['arch_up', 'arch_down']);
  // The one without a quest is open; the other one sleeps and is nobody's business on a map.
  expect(onAtlas).toEqual(['arch_down']);
  me.zoneId = 'zone.elsewhere';
  part.zoneChanged?.(null as never);
  expect([inWorld, onAtlas]).toEqual([[], []]);
});

it('the first way through an arch that calls ends with a look around, any step gives the view back', () => {
  const [up] = TEST_PORTALS;
  let self = { x: up!.x, z: up!.z };
  let portals: Portals | null = null;
  const rig = { playVista: vi.fn(), endVista: vi.fn() };
  const who = { active: new Map([[up!.quest, {}]]), done: new Set() } as unknown as QuestWho;
  const store = { who: () => who, subscribe: () => () => undefined };
  const me = { zoneId: TEST_SUMMIT_ZONE, dead: false, fighting: false, pose: () => self };
  const part = portalsFeature.create({
    audio: { soundAt: () => undefined },
    find: (token: unknown) => (token === QUESTS_IN_TALK ? { store } : null),
    guide: { zones: { [TEST_SUMMIT_ZONE]: { portals: TEST_PORTALS } } },
    me,
    nav: { setPortals: () => undefined },
    provide: (token: unknown, service: Portals) => void (token === PORTALS && (portals = service)),
    t: (key: string) => key,
    walk: { grid: () => null },
    world: {
      addLayer: () => ({ setPortals: () => undefined }),
      removeLayer: () => undefined,
      lookAt: () => undefined,
      rig,
    },
  } as unknown as WorldContext);
  part.zoneChanged?.(null as never);
  const trip = (from: number, ms: number) => {
    self = { x: up!.x, z: up!.z };
    const state = { castMs: 3000, cooldownMs: 0 };
    portals!.channel({ ...state, to: up!.id, remainingMs: 3000 }, from);
    portals!.channel({ ...state, to: null, remainingMs: 0 }, from + ms);
    part.frame?.(from + ms + 50);
    expect(rig.playVista).toHaveBeenCalledTimes(looks);
    self = up!.arrive;
    part.frame?.(from + ms + 100);
  };
  let looks = 0;
  // Broken in the middle; somebody else brings the character there later.
  trip(0, 1000);
  expect(rig.playVista).not.toHaveBeenCalled();
  trip(10_000, 3000);
  expect(rig.playVista).toHaveBeenCalledTimes(1);
  expect(rig.endVista).not.toHaveBeenCalled();
  part.otherIntent?.('steer');
  part.otherIntent?.('steer');
  expect(rig.endVista).toHaveBeenCalledTimes(1);
  looks = 1;
  trip(20_000, 3000);
  expect(rig.playVista).toHaveBeenCalledTimes(1);
});

it('P1: a boat has a mark of its own on the maps and says where it goes', () => {
  const [up, down] = TEST_PORTALS;
  const portals = [up!, { ...down!, boat: true as const }];
  let marks: unknown = null;
  const part = portalsFeature.create({
    find: () => null,
    guide: { zones: { [TEST_SUMMIT_ZONE]: { portals } } },
    me: { zoneId: TEST_SUMMIT_ZONE, dead: false, fighting: false, pose: () => null },
    nav: { setPortals: (all: unknown) => void (marks = all) },
    provide: () => undefined,
    t: (key: string) => key,
    walk: { grid: () => null },
    world: { addLayer: () => ({ setPortals: () => undefined }), removeLayer: () => undefined },
  } as unknown as WorldContext);
  part.zoneChanged?.(null as never);
  expect(marks).toEqual([
    { id: down!.id, label: 'ui.portal.boat.marker', x: down!.x, z: down!.z, boatTo: down!.arrive },
  ]);
});
