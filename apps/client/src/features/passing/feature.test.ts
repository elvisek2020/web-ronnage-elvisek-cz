import type { VoicePassingRules } from '@ronnage/content-schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventStore } from '../../events/event-store';
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';
import { PEOPLE } from '../../host/tokens';
import { DEFAULT_SETTINGS } from '../../settings';
import { EVENTS } from '../events/public';
import { INDOORS } from '../indoors/public';
import { NPC_TALK, QUESTS_IN_TALK } from '../npc/public';
import { passingFeature } from './feature';

const catalog = vi.hoisted((): { rules: VoicePassingRules; people: object } => ({
  rules: {
    ...{ radius_m: 6, again_m: 14, chance: 1, show_s: 4 },
    ...{ gap_s: 25, person_s: 300, words_s: 1800, calm_s: 12 },
    evening: { from: 18, to: 5 },
    when: {
      'npc_text.bara.event_won': { event: { id: 'event.fire', aftermath: 'then' } },
      'npc_text.bara.event_lost': { event: { id: 'event.fire', aftermath: 'lost' } },
    },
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
let me: { dead: boolean; fighting: boolean; level: number };
let sky: { timeOfDay: number; weather: string };
let room: string | null;
let done: string[];
let quality: 'low' | 'high';
let passing: boolean;
let reads: boolean;

beforeEach(() => {
  [nowMs, x, told, passing, reads] = [1000, 60, [], true, false];
  me = { dead: false, fighting: false, level: 15 };
  sky = { timeOfDay: 0.5, weather: 'clear' };
  [room, done, quality] = [null, [], 'high'];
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
    [INDOORS, { room: () => room }],
    [QUESTS_IN_TALK, { store: { isDone: (id: string) => done.includes(id) } }],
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
      find: (token: unknown) => services.get(token),
      world: { world: { atmosphere: { state: () => sky } } },
      me: Object.assign(me, { pose: () => ({ x, z: 0, heading: 0 }) }),
      provide: () => undefined,
      ready: () => true,
      settings: {
        get: () => ({
          ...DEFAULT_SETTINGS,
          graphics: { ...DEFAULT_SETTINGS.graphics, quality },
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

/** Bára knows these lines beside her ordinary one; what she says to whoever comes. */
const hears = (kinds: string[], make: () => void, before?: () => void) => {
  const lines = ['pass1', ...kinds].map((kind) => [
    `npc_text.bara.${kind}`,
    `voices/bara_${kind}.m4a`,
  ]);
  const people = { 'npc.bara': Object.fromEntries(lines) as object };
  voices.value = { passing: { ...catalog, people } };
  before?.();
  part.dispose!();
  begin();
  make();
  told.length = 0;
  return run(98).flatMap((line) => /^speak voices\/bara_(\w+)\.m4a$/.exec(line)?.[1] ?? []);
};
const won = { id: 'event.raid', kind: 'invasion', nameKey: 'raid' } as const;

it.each([
  ['in the evening', 'evening', () => (sky.timeOfDay = 0.8), ['evening']],
  ['at noon', 'evening', () => undefined, ['pass1']],
  ['in the rain', 'rain', () => (sky.weather = 'rain'), ['rain']],
  ['in fog', 'fog', () => (sky.weather = 'fog'), ['fog']],
  [
    'in the rain nobody sees without its drops',
    'rain',
    () => ([sky.weather, quality] = ['rain', 'low']),
    ['pass1'],
  ],
  [
    'under a roof while it rains',
    'rain',
    () => ([sky.weather, room] = ['rain', 'kitchen']),
    ['pass1'],
  ],
])('the line for the moment %s', (_when, kind, make, heard) => {
  expect(hears([kind], make)).toEqual(heard);
});

describe('after „Cizí oheň“', () => {
  const kinds = ['event_won', 'event_lost', 'evening'];
  const after = (aftermath: string, level = 15) =>
    hears(
      kinds,
      () => {
        me.level = level;
        sky.timeOfDay = 0.8;
        events.applyAftermath({ id: 'event.fire', aftermath, remainingMs: 9e5 }, 0);
      },
      () =>
        vi.stubGlobal('__EVENT_GUIDE__', [
          {
            ...{ id: 'event.fire', minLevel: 15 },
            aftermaths: [
              { id: 'then', look: 'calm', places: [] },
              { id: 'lost', look: 'smoke', places: [{ x: 90, z: 0, radius: 70 }] },
            ],
          },
        ]),
    );
  it('it was put out: words for it, before those for the evening', () => {
    expect(after('then')).toEqual(['event_won']);
  });
  it('it was lost: in the smoke only the words for it', () => {
    expect(after('lost')).toEqual(['event_lost']);
  });
  it('whoever is too weak for the chain hears nothing of it', () => {
    expect(after('then', 14)).toEqual(['evening']);
    expect(after('lost', 14)).toEqual([]);
  });
});

describe('after a raid', () => {
  const raid = (...phases: ('running' | 'success' | 'failure' | 'ended')[]) =>
    hears(['event_won'], () => {
      for (const phase of phases) events.applyState({ ...won, phase }, 0);
      // The connection was gone for a moment.
      events.sameRoomAgain();
      nowMs += 13_000;
    });
  beforeEach(() => {
    catalog.rules.when = {
      'npc_text.bara.event_won': { event: { id: 'event.raid', outcome: 'success', for_s: 1800 } },
    };
  });
  it.each([
    [['running', 'success', 'ended'], ['event_won']],
    [['running', 'failure', 'ended'], ['pass1']],
    // Stopped by staff or by the server: nobody won.
    [['running', 'ended'], ['pass1']],
    [['success', 'ended', 'running', 'ended'], ['pass1']],
  ] as const)('that went %s', (phases, heard) => {
    expect(raid(...phases)).toEqual(heard);
  });
});

it('a line of the own story waits for its quest', () => {
  catalog.rules.when = { 'npc_text.bara.evening': { quest_done: 'quest.story' } };
  const evening = () => (sky.timeOfDay = 0.1);
  expect(hears(['evening'], evening)).toEqual(['pass1']);
  run(60);
  x = 60;
  expect(hears(['evening'], () => (evening(), done.push('quest.story')))).toEqual(['evening']);
});

it('a build without such lines has nothing to do', () => {
  voices.value = {};
  expect(passingFeature.create({} as WorldContext)).toEqual({});
});
