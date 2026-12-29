import type { EventStateMessage, QuestUseStateMessage } from '@ronnage/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chainState, TEST_CHAIN_ZONE, TEST_FIRE, TEST_GUIDE } from '../../events/chain-fixture';
import { EventStore } from '../../events/event-store';
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';
import { PEOPLE } from '../../host/tokens';
import { PICK_IDS } from '../../render/pick-ids';
import { EVENTS } from '../events/public';
import { eventChainsFeature } from './feature';

let now: number;
let self: { x: number; z: number; heading: number };
let store: EventStore;
let part: ClientFeaturePart;
let sent: string[];
let heard: string[];
let steps: (string | null)[];
let airs: { looks: string[]; now: boolean }[];
let thing: (() => boolean) | null;
/** What the bar of casting says. */
let label: () => string;
/** The feature told that the own character put a fire out. */
let doused: number;
const me = {
  dead: false,
  fighting: false,
  level: 5,
  zoneId: TEST_CHAIN_ZONE,
  pose: () => self,
};

/** The layer of the 3D world, only what it is told. */
const layer = {
  setStep: (step: { step: { id: string } } | null) => void steps.push(step?.step.id ?? null),
  setAir: (next: { look: string }[], at: boolean) =>
    void airs.push({ looks: next.map(({ look }) => look), now: at }),
};

beforeEach(() => {
  now = 10_000;
  self = { x: 80, z: 91, heading: 0 };
  store = new EventStore();
  [sent, heard, steps, airs, thing] = [[], [], [], [], null];
  doused = 0;
  Object.assign(me, { dead: false, fighting: false, level: 5 });
  vi.stubGlobal('__EVENT_GUIDE__', TEST_GUIDE);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  part = eventChainsFeature.create({
    t: (key: string) => key,
    me,
    use: (token: unknown) =>
      token === EVENTS
        ? store
        : token === PEOPLE
          ? { addThingAtHand: (source: typeof thing) => ((thing = source), () => undefined) }
          : undefined,
    find: () => null,
    provide: (_: unknown, work: { label(): string; doused(heard: () => void): () => void }) => {
      label = () => work.label();
      work.doused(() => void (doused += 1));
    },
    nav: { setEvents: () => undefined },
    audio: {
      soundAt: (sound: string) => void heard.push(sound),
      ui: (sound: string) => void heard.push(sound),
    },
    send: (type: string) => {
      sent.push(type);
      return true;
    },
    walk: {
      to(x: number, z: number) {
        part.otherIntent?.('walk');
        sent.push(`walk ${x} ${z}`);
        return true;
      },
    },
    world: {
      addLayer: () => layer,
      removeLayer: () => undefined,
      questKeyFree: () => true,
      setUsing: () => undefined,
      showMomentAt: (moment: string) => void heard.push(moment),
    },
  } as unknown as WorldContext);
  return () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  };
});

const say = (over: Partial<EventStateMessage> = {}) => store.applyState(chainState(over), 0);
const using = (message: QuestUseStateMessage) =>
  (part.messages?.quest_use_state?.handle as (message: QuestUseStateMessage) => void)(message);
const key = () => part.keys?.map(({ offer }) => offer()).find((offer) => offer !== null) ?? null;
const pass = (ms: number) => {
  now += ms;
  part.frame?.(now);
};

describe('the way to a fire', () => {
  it('ends at the fire with its work, once', () => {
    say();
    key()?.take();
    self = { ...self, z: 98 };
    pass(100);
    pass(1000);
    expect(sent).toEqual(['walk 80 100', 'quest_use']);
  });

  it('comes to nothing when the step is lost meanwhile, though the fire still burns', () => {
    say();
    key()?.take();
    say({ phase: 'failure' });
    self = { ...self, z: 98 };
    pass(100);
    expect(sent).toEqual(['walk 80 100']);
  });

  it('a click does the same, and nothing below the level or before the step runs', () => {
    const click = () => part.picks?.interact(PICK_IDS.eventFire.id(1));
    say({ phase: 'announced' });
    click();
    me.level = 4;
    say();
    click();
    expect(sent).toEqual([]);
    me.level = 5;
    part.levelChanged?.(5);
    click();
    expect(sent).toEqual(['walk 90 100']);
  });
});

describe('the key at a fire', () => {
  it('in a fight only at hand, never when dead', () => {
    say();
    me.fighting = true;
    expect(key()).toBeNull();
    self = { ...self, z: 98 };
    expect(key()).not.toBeNull();
    expect(thing?.()).toBe(true);
    me.dead = true;
    expect(key()).toBeNull();
    me.dead = false;
  });

  it('pressed again while one is put out it does nothing: no „nothing to pick up“, no word with who stands beside it', () => {
    say();
    self = { ...self, z: 98 };
    using({ objectId: TEST_FIRE, castMs: 3000, remainingMs: 3000 });
    expect(thing?.()).toBe(true);
    key()!.take();
    expect(sent).toEqual([]);
    using({ objectId: null, castMs: 0, remainingMs: 0, reason: 'attacked' });
    key()!.take();
    expect(sent).toEqual(['quest_use']);
  });
});

describe('a connection that was gone for a moment (the same room, another `self`)', () => {
  /** As `features/events` hears it: before the messages the room sends again. */
  const selfAgain = () => {
    store.sameRoomAgain();
    part.selfReady?.();
  };

  it('a step that ended meanwhile is not there any more', () => {
    say();
    selfAgain();
    expect(steps.at(-1)).toBeNull();
    self = { ...self, z: 98 };
    expect(key()).toBeNull();
  });

  it('nor is an aftermath', () => {
    const smother = { id: 'event.fire', aftermath: 'smother', remainingMs: 60_000 };
    store.applyAftermath({ ...smother, nameKey: 'event.fire.smother.name' }, 0);
    expect(airs.at(-1)).toEqual({ looks: ['smoke'], now: false });
    selfAgain();
    expect(airs.at(-1)?.looks).toEqual([]);
    // It lasts: there at once, as if nothing had been.
    store.applyAftermath({ ...smother, nameKey: 'event.fire.smother.name' }, 0);
    expect(airs.at(-1)).toEqual({ looks: ['smoke'], now: true });
  });

  it('work that goes on is still work, whichever the room tells first', () => {
    say();
    self = { ...self, z: 98 };
    selfAgain();
    using({ objectId: TEST_FIRE, castMs: 3000, remainingMs: 2000 });
    say();
    expect(label()).toBe('ui.events.chain.dousing');
    key()!.take();
    expect(sent).toEqual([]);
    using({ objectId: null, castMs: 0, remainingMs: 0, reason: 'done' });
    expect(label()).toBe('');
  });

  it('one that goes on is back without a bell or steam', () => {
    say({ phase: 'announced' });
    expect(heard).toEqual(['bell']);
    selfAgain();
    say({ phase: 'announced' });
    selfAgain();
    say({ out: [0] });
    expect(heard).toEqual(['bell']);
    expect(steps.at(-1)).toBe('smoke');
  });
});

describe('a fire the own character put out', () => {
  const work = (objectId: string, reason: QuestUseStateMessage['reason']) => {
    using({ objectId, castMs: 3000, remainingMs: 3000 });
    using({ objectId: null, castMs: 0, remainingMs: 0, ...(reason && { reason }) });
  };

  it('is told once, when its work came to its end', () => {
    say();
    work(TEST_FIRE, 'attacked');
    expect(doused).toBe(0);
    work(TEST_FIRE, 'done');
    expect(doused).toBe(1);
    // The fire of somebody else goes out in the state alone.
    say({ out: [0, 1] });
    expect(doused).toBe(1);
  });

  it('is no other object, and no step that is gone', () => {
    say();
    work('milestone', 'done');
    store.reset();
    work(TEST_FIRE, 'done');
    expect(doused).toBe(0);
  });
});
