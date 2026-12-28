import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventStore } from '../../events/event-store';
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';
import { PEOPLE } from '../../host/tokens';
import { DEFAULT_SETTINGS } from '../../settings';
import { EVENTS } from '../events/public';
import { NPC_TALK } from '../npc/public';
import { passingFeature } from './feature';

const catalog = vi.hoisted(() => ({
  rules: {
    ...{ radius_m: 6, again_m: 14, chance: 1, show_s: 4 },
    ...{ gap_s: 25, person_s: 300, words_s: 1800, calm_s: 12 },
  },
  people: { 'npc.bara': { 'npc_text.bara.pass1': 'voices/bara_pass1.m4a' } },
}));
const voices = vi.hoisted((): { value: object } => ({ value: {} }));
vi.mock('../../voice/catalog', () => ({ bakedVoiceCatalog: () => voices.value }));

let nowMs: number;
let x: number;
let told: string[];
let part: ClientFeaturePart;
let begins: () => void;
let begin: () => void;
let events: EventStore;
let me: { dead: boolean; fighting: boolean };
let passing: boolean;
let reads: boolean;

beforeEach(() => {
  [nowMs, x, told, passing, reads] = [1000, 60, [], true, false];
  me = { dead: false, fighting: false };
  events = new EventStore();
  voices.value = { passing: catalog };
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  const layer = {
    nearest: (at: number) => (Math.abs(at - 100) <= 14 ? 'npc.bara' : null),
    positionOf: () => ({ x: 100, z: 0 }),
    maySay: () => true,
    say: (id: string, text: string, showS: number) => told.push(`${id} ${text} ${showS}`),
  };
  const services = new Map<unknown, unknown>([
    [PEOPLE, { layer }],
    [EVENTS, events],
    [NPC_TALK, { onGreeting: (greets: () => void) => ((begins = greets), () => told.push('off')) }],
  ]);
  begin = () =>
    (part = passingFeature.create({
      audio: {
        speaking: false,
        prepareSpeech: (files: string[]) => told.push(`prepare ${files.join(' ')}`),
        speak: (file: string) => Promise.resolve(told.push(`speak ${file}`) > 0),
        hush: () => told.push('hush'),
      },
      find: () => null,
      me: Object.assign(me, { pose: () => ({ x, z: 0, heading: 0 }) }),
      provide: () => undefined,
      ready: () => true,
      settings: {
        get: () => ({
          ...DEFAULT_SETTINGS,
          interface: { ...DEFAULT_SETTINGS.interface, passingWords: passing },
        }),
      },
      t: (key: string) => key,
      use: (token: unknown) => services.get(token),
      windows: {
        get largeOpen() {
          return reads;
        },
      },
    } as unknown as WorldContext));
  begin();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Runs to `toX`, a frame every 40 ms; what happened. */
const run = (toX: number) => {
  while (Math.abs(toX - x) > 0.2) {
    x += Math.sign(toX - x) * 0.36;
    part.frame!((nowMs += 40));
  }
  return told.splice(0);
};

it('the clip is fetched on the way there, then heard and read at once', () => {
  expect(run(98)).toEqual([
    'prepare voices/bara_pass1.m4a',
    'npc.bara npc_text.bara.pass1 4',
    'speak voices/bara_pass1.m4a',
  ]);
  // Whoever is talked to goes first; later there is nothing to cut off any more.
  begins();
  begins();
  expect(told.splice(0)).toEqual(['hush']);
  part.dispose!();
  expect(told).toEqual(['off']);
});

it.each([
  ['the setting is off', () => (passing = false)],
  ['blows fell a moment ago', () => (me.fighting = true)],
  ['the character is dead', () => (me.dead = true)],
  ['a window is open', () => (reads = true)],
  [
    'an alarm goes through the zone',
    () =>
      events.applyState({ id: 'event.fire', kind: 'chain', nameKey: 'fire', phase: 'running' }, 0),
  ],
])('nobody says anything while %s', (_why, make) => {
  make();
  expect(run(98).filter((line) => !line.startsWith('prepare'))).toEqual([]);
});

it.each([
  ['smoke', []],
  ['calm', ['npc.bara npc_text.bara.pass1 4', 'speak voices/bara_pass1.m4a']],
])('after a chain that left %s around the place', (look, heard) => {
  vi.stubGlobal('__EVENT_GUIDE__', [
    { id: 'event.fire', aftermaths: [{ id: 'then', look, places: [{ x: 90, z: 0, radius: 70 }] }] },
  ]);
  part.dispose!();
  begin();
  told.length = 0;
  events.applyAftermath({ id: 'event.fire', aftermath: 'then', remainingMs: 9e5 }, 0);
  expect(run(98).filter((line) => !line.startsWith('prepare'))).toEqual(heard);
});

it('a build without such lines has nothing to do', () => {
  voices.value = {};
  expect(passingFeature.create({} as WorldContext)).toEqual({});
});
