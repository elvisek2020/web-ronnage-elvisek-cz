import type { QuestObjective } from '@ronnage/content-schema';
import type { EffectsMessage, EncounterStateMessage } from '@ronnage/protocol';
import type { QuestProgress } from '@ronnage/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  encounterState,
  TEST_ENCOUNTER,
  TEST_ENCOUNTERS,
  TEST_GUARDIAN,
  TEST_LAST_QUEST,
  TEST_SUMMIT_ZONE,
} from '../../encounters/summit-fixture';
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';
import { PEOPLE } from '../../host/tokens';
import { bowlHeldUntilMs, emberOf } from '../../render/figures/ember-state';
import { PICK_IDS } from '../../render/pick-ids';
import { EVENT_BANNER_PLACE } from '../events/public';
import { FIGHTS } from '../fights/public';
import { setMirrored } from '../../render/figures/mirror-state';
import { ANSWERS } from '../answers/public';
import { NPC_TALK, QUESTS_IN_TALK } from '../npc/public';
import { encountersFeature } from './feature';

vi.mock('../../render/assets/catalog', () => ({
  renderCatalog: () => ({
    visuals: { characters: { people: { fade: { kneel_s: 1, out_s: 2, rise_s: 2.5 } } } },
  }),
}));
vi.mock('../../ui/encounter-banner', () => ({
  createEncounterBanner: () => ({
    element: {},
    shown: false,
    show(view: { status: { key: string } | null } | null) {
      this.shown = view !== null;
      banner = view?.status?.key ?? null;
    },
  }),
}));

const { object } = TEST_ENCOUNTERS[0]!;
const MOB = 900;
/** As the quests of the client keep them. */
const plain = { stages: TEST_LAST_QUEST.stages.map(({ objectives }) => objectives) };
let task: { stages: readonly (readonly QuestObjective[])[] };
/** Finished quests. */
let done: Set<string>;
let beacon: boolean[];
let talkEnds: number;
let banner: string | null;
let now: number;
let self: { x: number; z: number; heading: number };
let part: ClientFeaturePart;
let ownAnswer: 'stay' | 'go' | null;
/** The feature, over the guide that is there now. */
let begin: () => void;
let heard: string[];
let sent: string[];
/** Whom the world was told to get ready, every time it was told. */
let expected: (readonly string[])[];
let bowl: string[];
let body: { id: number; x: number; z: number; heading: number; dead: boolean } | null;
let gold: boolean;
let breaks: (id: number) => void;
let active: Map<string, QuestProgress>;
/** The log is closed for a moment: a quick return, an answer got lost. */
let closed: boolean;
let logChanged: () => void;
const me = { dead: false, fighting: false, zoneId: TEST_SUMMIT_ZONE, pose: () => self };

const layer = {
  setEncounters: () => undefined,
  setBowl: (_: string, look: string) => void (bowl.at(-1) !== look && bowl.push(look)),
  setArena: (id: string | null) => void heard.push(id === null ? 'arena off' : 'arena'),
  release: () => void heard.push('release'),
};

beforeEach(() => {
  now = 10_000;
  self = { x: object.x, z: object.z + 2, heading: 0 };
  [task, done, beacon, talkEnds] = [plain, new Set(), [], 0];
  [heard, sent, bowl, banner, gold, closed] = [[], [], [], null, false, false];
  expected = [];
  body = { id: MOB, x: object.x, z: object.z - 3, heading: 0, dead: false };
  active = new Map([['quest.last_ember', { stage: 0, counts: {} } as QuestProgress]]);
  Object.assign(me, { dead: false, fighting: false });
  vi.stubGlobal('__ENCOUNTER_GUIDE__', TEST_ENCOUNTERS);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  ownAnswer = null;
  const services = new Map<unknown, unknown>([
    [PEOPLE, { addThingAtHand: () => () => undefined }],
    [NPC_TALK, { close: () => void (talkEnds += 1) }],
    [ANSWERS, { state: () => ({ answer: ownAnswer, rank: 1 }), branchNow: () => null }],
    [EVENT_BANNER_PLACE, { mount: () => undefined, changed: () => undefined }],
    [
      FIGHTS,
      {
        casts: {
          broken: (told: typeof breaks) => ((breaks = told), () => undefined),
          of: () => (gold ? { interruptible: true } : null),
        },
      },
    ],
    [
      QUESTS_IN_TALK,
      {
        store: {
          who: () => (closed ? null : { active, done }),
          isDone: (id: string) => done.has(id) || id === 'quest.black_watch',
          task: (id: string) => (id === TEST_LAST_QUEST.id ? task : null),
          subscribe: (told: typeof logChanged) => ((logChanged = told), () => undefined),
        },
      },
    ],
  ]);
  const context = {
    t: (key: string) => key,
    me,
    around: { mob: (id: number) => (id === body?.id ? body : null), player: () => null },
    find: (token: unknown) => services.get(token) ?? null,
    provide: () => undefined,
    audio: { soundAt: (sound: string) => void heard.push(sound) },
    notice: (key: string) => void heard.push(key),
    journal: () => undefined,
    send(type: string) {
      sent.push(type);
      return true;
    },
    walk: { to: () => true, halt: () => undefined, grid: () => null },
    world: {
      addLayer: () => layer,
      removeLayer: () => undefined,
      questKeyFree: () => true,
      expectPeople: (_: string, mobs: readonly string[]) => void expected.push(mobs),
      showMomentAt: (moment: string) => void heard.push(moment),
      setBeacon: (lit: boolean) => void beacon.push(lit),
    },
  } as unknown as WorldContext;
  begin = () => {
    part = encountersFeature.create(context);
    part.selfReady?.();
    part.zoneChanged?.(null as never);
  };
  begin();
  heard.length = 0;
  pass(5000);
  return () => {
    part.dispose?.();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  };
});

function pass(ms: number): void {
  now += ms;
  part.frame?.(now);
}
const say = (over: Partial<EncounterStateMessage> = {}) =>
  (part.messages?.encounter_state?.handle as (message: EncounterStateMessage) => void)(
    encounterState(over),
  );
const key = () => part.keys?.[0]?.offer() ?? null;

describe('the bowl (R2.4)', () => {
  it('calls while the quest wants it, at hand only, and never in a fight or for the dead', () => {
    expect(bowl.at(-1)).toBe('calling');
    expect(key()).not.toBeNull();
    self = { ...self, z: object.z + 9 };
    expect(key()).toBeNull();
    self = { ...self, z: object.z + 2 };
    me.fighting = true;
    expect(key()).toBeNull();
    part.picks?.interact(PICK_IDS.encounter.id(0));
    expect(heard).toEqual(['error.encounter_in_combat']);
    Object.assign(me, { dead: true, fighting: false });
    expect(key()).toBeNull();
    expect(sent).toEqual([]);
  });

  it('is empty while the fight runs, and calm once he was let go', () => {
    key()?.take();
    expect(sent).toEqual(['encounter_start']);
    say({ preludeMs: 4000 });
    expect(bowl.at(-1)).toBe('empty');
    expect(key()).toBeNull();
    active.set('quest.last_ember', { stage: 1, counts: {} } as QuestProgress);
    say({ phase: 3, result: 'won' });
    // The fire is still out there: it kneels, says its last words and goes out. Nothing is laid into the bowl before.
    expect(bowl.at(-1)).toBe('empty');
    expect(bowlHeldUntilMs()).toBe(now + 3000);
    pass(3100);
    expect(bowl.at(-1)).toBe('quiet');
    // A lost connection does not hold it.
    say();
    say({ result: 'won' });
    part.selfReady?.();
    expect(bowlHeldUntilMs()).toBe(0);
    expect(bowl.at(-1)).toBe('quiet');
  });

  it('keeps its look while the log is closed for a moment', () => {
    active.set('quest.last_ember', { stage: 1, counts: {} } as QuestProgress);
    logChanged();
    expect(bowl.at(-1)).toBe('quiet');
    closed = true;
    part.selfReady?.();
    logChanged();
    expect(bowl.at(-1)).toBe('quiet');
    closed = false;
    active.set('quest.last_ember', { stage: 0, counts: {} } as QuestProgress);
    logChanged();
    expect(bowl.at(-1)).toBe('calling');
  });

  it('calls again after every other end', () => {
    for (const result of ['died', 'left', 'time', 'cancelled'] as const) {
      say();
      say({ result });
      expect(bowl.at(-1), result).toBe('calling');
      expect(heard.at(-1)).toBe('arena off');
      expect(heard).toContain(`ui.encounter.${result}`);
    }
  });
});

describe('the end (R2.4)', () => {
  const LAY: QuestObjective = { id: 'c', kind: 'use', object: 'bowl', count: 1 };
  const at = (stage: number) => {
    active.set('quest.last_ember', { stage, counts: {} } as QuestProgress);
    logChanged();
  };

  it('the fire only glows until the things lie in it, then all of the top answers', () => {
    task = { stages: [plain.stages[0]!, [LAY], plain.stages[1]!] };
    say();
    pass(10);
    expect(beacon).toEqual([false]);
    say({ phase: 3, result: 'won' });
    at(1);
    pass(3100);
    expect(bowl.at(-1)).toBe('empty');
    expect(heard).toContain('ui.encounter.won');
    expect(heard).not.toContain('release');
    heard.length = 0;
    // The quests light the beacon with every word of the log; it burns like the fire all the same.
    expect(beacon.at(-1)).toBe(false);
    at(2);
    expect(bowl.at(-1)).toBe('quiet');
    expect(heard).toEqual(['release', 'awaken', 'gate_wake', 'ui.encounter.laid']);
    pass(10);
    expect(beacon.at(-1)).toBe(true);
    at(2);
    expect(heard).toHaveLength(4);
  });

  it('a fight for the board ends with the spark, and nothing is said of things', () => {
    done = new Set(['quest.last_ember']);
    active.clear();
    active.set('contract', { stage: 0, counts: {} } as QuestProgress);
    const contract = task;
    task = { stages: [] };
    logChanged();
    say();
    say({ phase: 3, result: 'won' });
    active.clear();
    task = contract;
    logChanged();
    heard.length = 0;
    pass(3100);
    expect(heard).toEqual(['release', 'awaken', 'gate_wake', 'flame_out', 'ui.encounter.won']);
  });

  it('whoever comes back finds it quiet, without a new end', () => {
    task = { stages: [plain.stages[0]!, [LAY], plain.stages[1]!] };
    at(1);
    heard.length = 0;
    closed = true;
    part.selfReady?.();
    closed = false;
    at(2);
    expect(bowl.at(-1)).toBe('quiet');
    expect(heard).not.toContain('release');
  });

  it('the last page is read over the world: the talk ends with the hand-in, once', async () => {
    at(1);
    expect(talkEnds).toBe(0);
    active.clear();
    done.add('quest.last_ember');
    logChanged();
    logChanged();
    await Promise.resolve();
    expect(talkEnds).toBe(1);
    // It was so before the character came.
    part.selfReady?.();
    logChanged();
    await Promise.resolve();
    expect(talkEnds).toBe(1);
  });
});

describe('the guardian (R2.4)', () => {
  it('is got ready while the way up to a bowl that wants him begins, and forgotten far away', () => {
    expect(expected).toEqual([[TEST_GUARDIAN]]);
    self = { ...self, z: object.z + 200 };
    pass(16);
    self = { ...self, z: object.z + 80 };
    pass(16);
    pass(16);
    expect(expected).toEqual([[TEST_GUARDIAN], [], [TEST_GUARDIAN]]);
    // Nobody asks for him any more, but his fight runs.
    say({ preludeMs: 4000 });
    active.clear();
    logChanged();
    pass(16);
    expect(expected).toHaveLength(3);
    say({ result: 'won' });
    pass(4000);
    expect(expected.at(-1)).toEqual([]);
    // The room is new, and so is the world of the view.
    active.set('quest.last_ember', { stage: 0, counts: {} } as QuestProgress);
    pass(16);
    part.selfReady?.();
    pass(16);
    expect(expected.slice(4)).toEqual([[TEST_GUARDIAN], [TEST_GUARDIAN]]);
  });

  it('R3: a shadow at the lamp is got ready in the clothes of the character, and anew when they change', () => {
    const lamp = { ...TEST_ENCOUNTERS[0]!, object: { ...object, model: 'old_lamp' }, lends: 'go' };
    vi.stubGlobal('__ENCOUNTER_GUIDE__', [lamp]);
    const like = { appearance: '', classId: 'class.warden', offhand: '', weapon: 'item.sword' };
    setMirrored({ ...like, worn: 'a' });
    expected = [];
    begin();
    pass(16);
    pass(16);
    expect(expected).toEqual([[TEST_GUARDIAN]]);
    setMirrored({ ...like, worn: 'b' });
    pass(16);
    pass(16);
    expect(expected.slice(1)).toEqual([[], [TEST_GUARDIAN]]);
    setMirrored(null);
  });

  it('R3: a beaten shadow lies down with the words of what is next', () => {
    const lamp = (id: string) => ({
      ...{ ...TEST_ENCOUNTERS[0]!, id, object: { ...object, model: 'old_lamp' } },
      ...{ lends: 'go', freeAfter: 'quest.trial' },
    });
    const own = TEST_ENCOUNTERS[0]!.id;
    const words = () => heard.filter((what) => what.startsWith('ui.lamp.fight.won'));
    const wins = () => {
      begin();
      say({ preludeMs: 4000 });
      say({ result: 'won' });
      pass(4000);
      return words().at(-1);
    };
    vi.stubGlobal('__ENCOUNTER_GUIDE__', [lamp(own)]);
    expect(wins()).toBe('ui.lamp.fight.won');
    active.clear();
    expect(wins()).toBe('ui.lamp.fight.won_both');
    // Tried again between the answer and the end of the quest: nobody is told to answer twice.
    ownAnswer = 'go';
    expect(wins()).toBe('ui.lamp.fight.won_again');
    ownAnswer = null;
    done.add('quest.trial');
    expect(wins()).toBe('ui.lamp.fight.won_again');
  });

  it('rises where he comes into sight, also a moment later, and only once', () => {
    const he = body;
    body = null;
    say({ preludeMs: 4000 });
    expect(emberOf(MOB).risesAtMs).toBe(now);
    expect(heard).not.toContain('flame_rise');
    body = he;
    part.bodyChanged?.(he as never);
    part.bodyChanged?.(he as never);
    // The moment and its sound.
    expect(heard.filter((one) => one === 'flame_rise')).toHaveLength(2);
  });

  it('simply stands there for whoever comes back into his own fight', () => {
    part.selfReady?.();
    say({ phase: 2, preludeMs: 1000 });
    expect(emberOf(MOB)).toMatchObject({ heat: 0.5, risesAtMs: null });
    expect(heard).not.toContain('flame_rise');
  });

  it('burns more with every phase, and kneels as long as the server says', () => {
    say();
    say({ phase: 3 });
    expect(emberOf(MOB).heat).toBe(1);
    breaks(MOB);
    expect(emberOf(MOB).kneelsUntilMs).toBe(now + 3000);
    const effect = { remainingMs: 2200, stagger: true };
    part.hears?.effects?.({ entity: MOB, list: [effect] } as unknown as EffectsMessage);
    expect(emberOf(MOB).kneelsUntilMs).toBe(now + 2200);
    breaks(12);
    expect(emberOf(12).kneelsUntilMs).toBe(0);
  });

  it('leaves one spark once he is out, unless the character is elsewhere by then', () => {
    say({ phase: 3 });
    heard.length = 0;
    say({ phase: 3, result: 'won' });
    pass(2900);
    // The sound of it; no notice over his last words.
    expect(heard).toEqual(['flame_out', 'arena off']);
    pass(200);
    expect(heard.slice(2)).toEqual(['flame_out', 'ui.encounter.won']);
    say();
    say({ result: 'won' });
    heard.length = 0;
    part.selfReady?.();
    pass(5000);
    expect(heard).toEqual(['arena off']);
  });

  it('the banner calls for an interrupt only while his gold cast runs', () => {
    say();
    pass(0);
    expect(banner).toBe('ui.encounter.hint.memory');
    gold = true;
    pass(100);
    expect(banner).toBe('ui.encounter.break');
    gold = false;
    pass(100);
    expect(banner).toBe('ui.encounter.hint.memory');
  });
});

it('without encounters in the content there is only the store', () => {
  vi.stubGlobal('__ENCOUNTER_GUIDE__', []);
  const bare = encountersFeature.create({ provide: () => undefined, find: () => null } as never);
  expect(Object.keys(bare)).toEqual(['messages', 'selfReady', 'roomChanged']);
  expect(TEST_GUARDIAN).toBe(TEST_ENCOUNTERS[0]!.mob);
  expect(TEST_ENCOUNTER).toBe(TEST_ENCOUNTERS[0]!.id);
});

describe('V1: a dream that sleeps', () => {
  const DREAM = 'encounter.dream';
  const place = {
    ...TEST_ENCOUNTERS[0]!,
    ...{ id: DREAM, mob: 'mob.dream_hlaska', asleep: true as const },
    object: { ...object, model: 'warm_ground' as const },
    phases: ['dozes', 'turns'].map((id) => ({ id, nameKey: `encounter.dream.phase.${id}` })),
  };
  const role = (now_: 'player' | 'gm' | 'admin') =>
    (part.messages!.chat_status!.handle as (message: unknown) => void)({
      role: now_,
      mutedUntil: null,
    });
  beforeEach(() => {
    part.dispose?.();
    vi.stubGlobal('__ENCOUNTER_GUIDE__', [place]);
    active = new Map();
    begin();
    heard.length = 0;
    pass(5000);
  });

  it('is there for staff alone, without any quest, and goes with the role', () => {
    expect(bowl.at(-1)).toBe('low');
    expect(key()).toBeNull();
    part.picks?.interact(PICK_IDS.encounter.id(0));
    expect(sent).toEqual([]);
    role('player');
    expect(bowl.at(-1)).toBe('low');
    role('gm');
    expect(bowl.at(-1)).toBe('calling');
    expect(key()).not.toBeNull();
    pass(20);
    expect(expected.at(-1)).toEqual(['mob.dream_hlaska']);
    key()?.take();
    expect(sent).toEqual(['encounter_start']);
    role('player');
    expect(bowl.at(-1)).toBe('low');
    expect(key()).toBeNull();
    role('admin');
    part.roomChanged?.(true);
    part.selfReady?.();
    expect(bowl.at(-1)).toBe('low');
  });

  it('says the rule as its first hint, and ends in words of its own: it can be woken again', () => {
    role('gm');
    say({ id: DREAM, phases: 2, preludeMs: 4000 });
    expect(bowl.at(-1)).toBe('empty');
    pass(20);
    expect(banner).toBe('ui.dream.rises');
    say({ id: DREAM, phases: 2 });
    pass(4100);
    expect(banner).toBe('ui.dream.hint.dozes');
    say({ id: DREAM, phases: 2, phase: 2 });
    pass(20);
    expect(banner).toBe('ui.dream.hint.turns');
    heard.length = 0;
    say({ id: DREAM, phases: 2, phase: 2, result: 'won' });
    // It goes out first; nothing of the bowl on the watch is held for it.
    expect(bowl.at(-1)).toBe('empty');
    expect(bowlHeldUntilMs()).toBe(0);
    expect(heard).not.toContain('ui.dream.won');
    pass(3100);
    expect(heard).toContain('ui.dream.won');
    expect(heard.some((one) => one.startsWith('ui.encounter'))).toBe(false);
    expect(bowl.at(-1)).toBe('calling');
    say({ id: DREAM, phases: 2 });
    say({ id: DREAM, phases: 2, result: 'died' });
    expect(heard).toContain('ui.dream.died');
  });

  it('nobody asks for the role where nothing sleeps', () => {
    part.dispose?.();
    vi.stubGlobal('__ENCOUNTER_GUIDE__', TEST_ENCOUNTERS);
    begin();
    expect(part.messages).not.toHaveProperty('chat_status');
  });
});
