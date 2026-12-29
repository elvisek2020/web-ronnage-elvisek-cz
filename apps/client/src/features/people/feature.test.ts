import type { MobPerson } from '@ronnage/content-schema';
import { openCollisionGrid } from '@ronnage/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EncounterStore } from '../../encounters/encounter-store';
import { encounterState } from '../../encounters/summit-fixture';
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';
import type { MobSnapshot } from '../../net';
import { beatenBy, freeGround } from '../../render/figures/free-ground';
import { hasContent, shippedMobPeople } from '../../render/figures/wardrobe/shipped-fixture';
import { ENCOUNTERS } from '../encounters/public';
import { peopleFeature } from './feature';

const RAIDER = {
  defeat: 'flee',
  calls: {
    fight: [{ text_key: 'mob_call.raider.call1' }],
    flee: { text_key: 'mob_call.raider.flee' },
  },
} as unknown as MobPerson;
const FLIGHT = { tear_s: 0.5, run_s: 1.3, smoke_s: 0.4 };
const people = vi.hoisted(() => ({ value: {} }));

vi.mock('../../render/assets/catalog', () => ({
  renderCatalog: () => ({
    people: people.value,
    visuals: { characters: { rules: { character_height_m: 1.8 }, people: { flight: FLIGHT } } },
  }),
}));
vi.mock('../../voice/catalog', () => ({
  bakedVoiceCatalog: () => ({
    calls: {
      rules: { radius_m: 20, chance: 1, gap_s: 6, show_s: 3 },
      clips: {
        'mob_call.raider.call1': 'call1.m4a',
        'mob_call.raider.call2': 'call2.m4a',
        'mob_call.raider.flee': 'flee.m4a',
      },
    },
  }),
}));

let now: number;
let told: string[];
let part: ClientFeaturePart;
let talk: { greets: () => void; ends: () => void };
let grid: ReturnType<typeof openCollisionGrid> | null;

let encounters: EncounterStore | null = null;

const create = () =>
  peopleFeature.create({
    around: {
      mob: (id: number) => (id === 900 ? { templateId: 'mob.guardian' } : null),
      player: (id: number) => (id === 7 ? { x: 3, z: 4 } : null),
    },
    audio: {
      prepareSpeech: (files: string[]) => told.push(`prepare ${files.join(' ')}`),
      speak: (file: string) => {
        told.push(`say ${file}`);
        return Promise.resolve(true);
      },
      soundAt: (sound: string, { x, z }: { x: number; z: number }) =>
        told.push(`${sound} ${x} ${z}`),
    },
    find: (token: unknown) => (token === ENCOUNTERS ? encounters : null),
    me: { pose: () => ({ x: 0, z: 0, heading: 0 }) },
    t: (key: string) => key,
    use: () => ({
      onGreeting: (greets: () => void) => {
        talk.greets = greets;
        return () => {};
      },
      onEnd: (ends: () => void) => {
        talk.ends = ends;
        return () => {};
      },
    }),
    walk: { grid: () => grid },
    world: null,
  } as unknown as WorldContext);

beforeEach(() => {
  now = 1000;
  told = [];
  grid = null;
  talk = { greets: () => {}, ends: () => {} };
  people.value = { 'mob.raider': RAIDER };
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  part = create();
});
afterEach(() => vi.restoreAllMocks());

const seen = (over: Partial<MobSnapshot> = {}) => {
  const body = { id: 5, templateId: 'mob.raider', x: 6, z: 8, targetId: 0, dead: false };
  part.bodyChanged!({ ...body, ...over } as MobSnapshot);
  return told.splice(0);
};

it('shouts when it finds an enemy and when it runs off, and is gone with a sound', () => {
  expect(seen()).toEqual([]);
  expect(seen({ x: 6 })).toEqual(['prepare call1.m4a flee.m4a']);
  expect(seen({ targetId: 7 })).toEqual(['say call1.m4a']);
  expect(seen({ targetId: 7, x: 5 })).toEqual([]);
  now = 9000;
  expect(seen({ dead: true })).toEqual(['say flee.m4a']);
  expect(seen({ dead: true, x: 5 })).toEqual([]);
  part.frame!((now = 10_300));
  expect(told).toEqual([]);
  part.frame!((now = 10_450));
  expect(told.splice(0)).toEqual(['smoke 6 8']);
  part.frame!((now = 10_500));
  expect(told).toEqual([]);
});

it('says nothing over a person who talks to the player, nor of a fight it came upon', () => {
  seen({ id: 6, targetId: 7 });
  expect(seen({ id: 6, targetId: 7, x: 7 })).toEqual(['prepare call1.m4a flee.m4a']);
  seen();
  talk.greets();
  expect(seen({ targetId: 7 })).toEqual([]);
  talk.ends();
  now += 7000;
  seen();
  expect(seen({ targetId: 7 })).toEqual(['say call1.m4a']);
});

it('after a hidden page the smoke is old news', () => {
  seen();
  seen({ dead: true });
  told.length = 0;
  part.frame!((now = 60_000));
  expect(told).toEqual([]);
});

it.skipIf(!hasContent)('P2: the Bdělí of the content go into the fog, nothing hisses', () => {
  const runners = shippedMobPeople().filter(({ person }) => person.defeat === 'flee');
  people.value = Object.fromEntries(runners.map(({ id, person }) => [id, person]));
  part = create();
  const hissing = runners.filter(({ id }, i) => {
    seen({ id: 100 + i, templateId: id });
    seen({ id: 100 + i, templateId: id, dead: true });
    part.frame!((now += 1450));
    return told.splice(0).includes('smoke 6 8');
  });
  const isBdeli = ({ band }: { band?: string }) => band === 'vigil' || band === 'vigil_raiders';
  expect(runners.filter(isBdeli).map(({ id }) => id)).toContain('mob.vigil_singer');
  expect(hissing).toEqual(runners.filter((one) => !isBdeli(one)));
});

it('tells whoever draws a flight where the last blow came from', () => {
  const event = { src: 7, dst: 5, dmg: 9, crit: false, miss: false, killed: true };
  const blow = (over: Partial<typeof event>) =>
    part.hears!.combat_events!({ tick: 1, events: [{ ...event, ...over }] });
  seen();
  blow({ killed: false });
  expect(beatenBy(5)).toBeNull();
  blow({});
  expect(beatenBy(5)).toEqual({ x: 3, z: 4 });
  part.bodyGone!(5);
  expect(beatenBy(5)).toBeNull();
  // Out of sight whoever struck: nobody knows.
  blow({ src: 99 });
  expect(beatenBy(5)).toBeNull();
  blow({});
  part.roomChanged!(false);
  expect(beatenBy(5)).toBeNull();
});

it('hands the free ground to whoever draws a flight, and takes it back', () => {
  part.frame!(now);
  expect(freeGround()).toBeNull();
  grid = openCollisionGrid(16, 16);
  part.frame!(now);
  expect(freeGround()?.(8, 8)).toBe(true);
  expect(freeGround()?.(20, 8)).toBe(false);
  part.dispose!();
  expect(freeGround()).toBeNull();
});

it('R2.4: the guardian asks who is there once, not again of whoever comes back into the fight', () => {
  people.value = {
    'mob.guardian': {
      defeat: 'fade',
      calls: { fight: [{ text_key: 'mob_call.raider.call2' }] },
    } as unknown as MobPerson,
  };
  encounters = new EncounterStore();
  part = create();
  encounters.state(encounterState({ preludeMs: 4000 }), now);
  part.frame!((now += 2000));
  expect(told.splice(0)).toEqual(['say call2.m4a']);
  now += 20_000;
  encounters.clear(now);
  encounters.state(encounterState({ phase: 2 }), now + 50);
  part.frame!((now += 3000));
  expect(told).toEqual([]);
  encounters = null;
});

it('a build without such creatures has nothing to do', () => {
  people.value = {};
  expect(create()).toEqual({});
});
