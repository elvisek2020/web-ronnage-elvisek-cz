/** D2: when the companion speaks of his own accord. The messages, the frame and the menu are in the trace (`client-companion`), the pauses in `companions/talk.test.ts`. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  companionPerson,
  TEST_COMPANION,
  TEST_COMPANIONS,
} from '../../companions/companion-fixture';
import { hasCompanion } from '../../companions/companion-guide';
import { EventStore } from '../../events/event-store';
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';
import { DEVICE_STORAGE } from '../../host/tokens';
import type { MobSnapshot, PlayerSnapshot } from '../../net';
import { DEFAULT_SETTINGS, type ClientSettings } from '../../settings';
import { TEST_WORLD_GUIDE } from '../../world-guide';
import { type FakeElement, installFakeDocument } from '../../ui/admin/test-dom';
import { EVENTS } from '../events/public';
import { FIGHTS } from '../fights/public';
import { PARTY } from '../party/public';
import { SMALL_TALK } from '../passing/public';
import { sidekickFeature } from './feature';

const drawn = vi.hoisted(() => ({
  readable: true,
  unread: false,
  at: { x: 14, z: 10 },
  said: [] as string[],
  thrown: [] as unknown[],
  /** How long what he throws is on its way (s). */
  flightS: 0,
}));
vi.mock('../../render/companion/companion-layer', () => ({
  CompanionLayer: class {
    readonly isSeen = true;
    isUnread = () => drawn.unread;
    get readable() {
      return drawn.readable;
    }
    position = () => drawn.at;
    say(text: string) {
      if (drawn.readable) drawn.said.push(text);
      return drawn.readable;
    }
    expect() {}
    hush() {}
    place() {}
    throwAt(...args: unknown[]) {
      drawn.thrown.push(args);
      return drawn.flightS;
    }
    setKeepsake() {}
  },
}));

const GAP_MS = 140_000;
let nowMs: number;
let me: { level: number; dead: boolean; fighting: boolean };
let busy: { speaking: boolean; large: boolean; others: boolean };
let company: boolean;
let settings: ClientSettings;
let events: EventStore;
let part: ClientFeaturePart;
let shown: unknown[];
let heard: unknown[];
let page: HTMLElement;
let wolf: Partial<MobSnapshot> | null;
/** The hostile area under the feet of the character. */
let mark: { id: number } | null;

const self = (more: Partial<PlayerSnapshot> = {}) =>
  part.selfChanged!({ dead: false, hpPct: 100, sitting: false, ...more } as PlayerSnapshot);
const own = (more: object = {}) =>
  part.messages!.companion_state!.handle({
    own: { id: TEST_COMPANION, mood: 'with', ...more },
  });
/** Seconds go by, a frame every quarter; what he said. */
const pass = (ms: number) => {
  for (let left = ms; left > 0; left -= 250) {
    nowMs += 250;
    part.frame!(nowMs);
  }
  return drawn.said.splice(0).map((key) => key.replace('companion_line.friend.', ''));
};

beforeEach(() => {
  installFakeDocument();
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('__COMPANION_GUIDE__', TEST_COMPANIONS);
  vi.stubGlobal('__NPC_GUIDE__', { zones: { 'zone.test': [companionPerson(50, 50)] } });
  nowMs = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  vi.spyOn(Date, 'now').mockImplementation(() => 1_790_000_000_000 + nowMs);
  Object.assign(drawn, {
    readable: true,
    unread: false,
    at: { x: 14, z: 10 },
    said: [],
    thrown: [],
    flightS: 0,
  });
  mark = null;
  shown = [];
  heard = [];
  me = { level: 5, dead: false, fighting: false };
  busy = { speaking: false, large: false, others: false };
  company = false;
  settings = structuredClone(DEFAULT_SETTINGS);
  events = new EventStore();
  wolf = null;
  page = document.createElement('div');
  const services = new Map<unknown, unknown>([
    [DEVICE_STORAGE, null],
    [EVENTS, events],
    [FIGHTS, { marks: { warningAt: () => mark }, word: () => null }],
    [PARTY, { hasCompany: () => company }],
    [SMALL_TALK, { stands: () => busy.others, begin: () => undefined }],
  ]);
  part = sidekickFeature.create({
    around: { mob: () => wolf },
    audio: {
      get speaking() {
        return busy.speaking;
      },
      soundAt: (...args: unknown[]) => void heard.push(args),
    },
    character: { id: 'one' },
    find: (token: unknown) => services.get(token) ?? null,
    guide: TEST_WORLD_GUIDE,
    hud: { element: page },
    me: Object.assign(me, {
      id: 7,
      zoneId: 'zone.test',
      pose: () => ({ x: 10, z: 10, heading: 0 }),
    }),
    nav: { setCompanion: () => undefined },
    notice: () => undefined,
    ready: () => true,
    send: () => true,
    settings: { get: () => settings, set: (next: ClientSettings) => (settings = next) },
    t: (key: string) => key,
    use: (token: unknown) => services.get(token),
    windows: {
      get largeOpen() {
        return busy.large;
      },
    },
    world: {
      addLayer: (create: (ctx: object) => object) => create({}),
      removeLayer: () => undefined,
      showFloatingText: (...args: unknown[]) => void shown.push(args),
      world: { atmosphere: { state: () => ({ weather: 'clear', timeOfDay: 0.5 }) } },
    },
  } as unknown as WorldContext);
  part.selfReady!();
  own();
  self();
  part.levelChanged!(5);
});
afterEach(() => {
  part.dispose!();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('says one thing, waits for his turn, and speaks of the creature in sight before anything else', () => {
  wolf = { templateId: 'mob.wolf', x: 20, z: 10, dead: false, targetId: 0 };
  part.bodyChanged!({ id: 3, templateId: 'mob.wolf' } as MobSnapshot);
  expect(pass(5000)).toEqual(['wolf']);
  expect(pass(80_000)).toEqual([]);
  expect(pass(60_000)).toEqual(['any']);
  expect(pass(10 * GAP_MS)).toEqual([]);
});

describe('he keeps quiet', () => {
  it.each<[string, () => void]>([
    ['in a fight', () => (me.fighting = true)],
    ['while his friend lies there', () => (me.dead = true)],
    ['while somebody is heard', () => (busy.speaking = true)],
    ['while the words of a passer-by stand', () => (busy.others = true)],
    ['beside a large window', () => (busy.large = true)],
    ['where nobody could read it', () => (drawn.readable = false)],
    ['when he is told to', () => (settings.interface.companionWords = false)],
    ['with „Hlasy“ muted', () => (settings.audio.voice.muted = true)],
    ['with „Hlasy“ at nothing', () => (settings.audio.voice.volume = 0)],
    ['while he waits somewhere', () => own({ mood: 'waits' })],
    [
      'during an alarm',
      () => events.applyState({ id: 'event.f', kind: 'chain', nameKey: 'f', phase: 'running' }, 0),
    ],
  ])('%s', (_why, make) => {
    make();
    expect(pass(2 * GAP_MS)).toEqual([]);
  });

  it('and for a moment after a fight', () => {
    me.fighting = true;
    pass(2 * GAP_MS);
    me.fighting = false;
    expect(pass(5500)).toEqual([]);
    expect(pass(1500)).toEqual(['any']);
  });
});

describe('what happened to his friend goes first', () => {
  // His turn has come, only the fight is in the way.
  beforeEach(() => {
    me.fighting = true;
    pass(2 * GAP_MS);
  });
  const calm = () => {
    me.fighting = false;
    return pass(8000);
  };

  it('a narrow fight', () => {
    self({ hpPct: 15 });
    self({ hpPct: 40 });
    expect(calm()).toEqual(['narrow']);
  });
  it('one that was not', () => {
    self({ hpPct: 30 });
    expect(calm()).toEqual(['any']);
  });
  it('a new level, never the first one that is known', () => {
    part.levelChanged!(6);
    expect(calm()).toEqual(['level']);
  });
  it('sitting down', () => {
    self({ sitting: true });
    expect(calm()).toEqual(['sits']);
  });
  it('he fell and is back: not a word about the way he came', () => {
    self({ hpPct: 5 });
    part.died!();
    self({ dead: true, hpPct: 0 });
    pass(1000);
    self();
    own({ mood: 'comes', reason: 'on_foot', leftMs: 12_000 });
    me.fighting = false;
    pass(12_000);
    own();
    expect(pass(8000)).toEqual(['got_up']);
  });
});

it('whoever fell alone hears nothing of it from the one who comes later', () => {
  own({ mood: 'home' });
  part.died!();
  self({ dead: true, hpPct: 0 });
  self();
  own({ mood: 'comes', reason: 'order' });
  own();
  expect(pass(GAP_MS)).toEqual(['whistled', 'any']);
});

it('a drop he brought, only when the server says so', () => {
  me.fighting = true;
  pass(2 * GAP_MS);
  me.fighting = false;
  pass(5000);
  part.messages!.companion_brought!.handle({});
  expect(pass(3000)).toEqual(['brings']);
});

describe('something to eat (K1)', () => {
  const eat = (kind: 'bun' | 'loaf', amount = 16) =>
    part.messages!.companion_food!.handle({ kind, amount });
  const words = () => frame()!.querySelector('.companion-frame__words')!.textContent;

  it('flies from his hand to his friend, with a green number, a sound and a word; the next bun without the word', () => {
    eat('bun');
    expect(drawn.thrown).toEqual([[7, { x: 10, z: 10, heading: 0 }, 'bun']]);
    expect(shown).toEqual([[7, 'ui.skills.float_heal', 'heal']]);
    expect(heard).toEqual([['food_throw', { x: 14, z: 10 }]]);
    expect(pass(250)).toEqual(['bun']);
    me.fighting = true;
    pass(10_000);
    eat('bun');
    expect(pass(250)).toEqual([]);
    expect(shown).toHaveLength(2);
  });

  it('the pebble behind a loaf does not take its words away', () => {
    eat('loaf', 60);
    pass(1000);
    drawn.said = [];
    part.messages!.companion_pebble!.handle({ target: 3 });
    expect(pass(250)).toEqual([]);
    pass(6000);
    part.messages!.companion_pebble!.handle({ target: 3 });
    expect(pass(250)).toEqual(['pebble']);
  });

  it('the green number comes when the bread is caught', () => {
    drawn.flightS = 0.45;
    eat('bun');
    expect([shown.length, heard.length]).toEqual([0, 1]);
    pass(250);
    expect(shown).toEqual([]);
    pass(250);
    expect(shown).toEqual([[7, 'ui.skills.float_heal', 'heal']]);
    pass(1000);
    expect(shown).toHaveLength(1);
  });

  it('one that landed while the page was hidden is no news, nor one from the world before', () => {
    drawn.flightS = 0.45;
    eat('bun');
    nowMs += 60_000;
    pass(250);
    eat('bun');
    part.roomChanged!(true);
    pass(1000);
    expect(shown).toEqual([]);
  });

  describe('„Uhni!“ stands: nothing he does with his hands takes it away', () => {
    beforeEach(() => {
      me.fighting = true;
      mark = { id: 9 };
      expect(pass(1250)).toEqual(['ui.companion.warn']);
    });
    it.each<[string, () => void]>([
      ['bun', () => eat('bun')],
      ['loaf', () => eat('loaf', 60)],
      ['pebble', () => part.messages!.companion_pebble!.handle({ target: 3 })],
      ['watches', () => own({ watches: true })],
    ])('%s: thrown and counted, not a word', (_kind, make) => {
      make();
      expect(pass(250)).toEqual([]);
    });
    it('and the word is not used up: the next bun has it', () => {
      eat('bun');
      expect([drawn.thrown.length, shown.length]).toEqual([1, 1]);
      pass(10_000);
      eat('bun');
      expect(pass(250)).toEqual(['bun']);
    });
  });

  it('told to be silent he throws all the same', () => {
    settings.interface.companionWords = false;
    eat('loaf', 60);
    expect([pass(250), shown.length]).toEqual([[], 1]);
  });

  it('a fight he only watches: a word, and his frame says so as long as it lasts', () => {
    own({ watches: true });
    expect(pass(250)).toEqual(['watches']);
    expect(words()).toBe('ui.companion.watches');
    own();
    expect([pass(250), words()]).toEqual([[], 'ui.companion.mood.with']);
  });
});

it('a narrow fight right after his last words: a little later all the same', () => {
  expect(pass(5000)).toEqual(['any']);
  me.fighting = true;
  self({ hpPct: 15 });
  pass(2000);
  me.fighting = false;
  self({ hpPct: 30, sitting: true });
  expect(pass(10_000)).toEqual([]);
  expect(pass(8000)).toEqual(['narrow']);
});

it('his frame shows itself when he was earned just now, not at the entry', () => {
  const again = (afterMs: number) => {
    part.messages!.companion_state!.handle({ own: null });
    part.selfReady!();
    nowMs += afterMs;
    own({ mood: 'home' });
    return page.querySelector('.companion-frame')!.classList.contains('is-new');
  };
  expect(again(200)).toBe(false);
  expect(again(60_000)).toBe(true);
});

it('the settings speak of him only while somebody has him', () => {
  expect(hasCompanion()).toBe(true);
  part.messages!.companion_state!.handle({ own: null });
  expect(hasCompanion()).toBe(false);
});

const frame = () => page.querySelector<HTMLElement>('.companion-frame');
const aside = () => page.querySelector<HTMLElement>('.companion-said');

it('gives his place in the column to a friend who is here, with an open menu as well, and takes it again without a glow', () => {
  const menuOpen = () => part.escape![0]!.active();
  const more = page.querySelector('.companion-frame__menu') as unknown as FakeElement;
  Object.assign(more, { blur: () => undefined }).dispatch('click', { detail: 1 } as object);
  expect(menuOpen()).toBe(true);
  company = true;
  own({ mood: 'home', reason: 'company' });
  pass(250);
  expect([frame() !== null, menuOpen()]).toEqual([true, false]);
  // His goodbye is over.
  pass(5000);
  expect(frame()).toBeNull();
  company = false;
  pass(20_000);
  expect(frame()!.classList.contains('is-new')).toBe(false);
});

it('silent he goes at once', () => {
  settings.interface.companionWords = false;
  own({ mood: 'home', reason: 'company' });
  company = true;
  pass(250);
  expect(frame()).toBeNull();
});

it('words his plate finds no room for go on beside the frame, as long as they would have stood', () => {
  own({ mood: 'home', reason: 'company' });
  pass(250);
  expect(aside()!.hidden).toBe(true);
  drawn.unread = true;
  pass(250);
  expect([aside()!.hidden, aside()!.textContent]).toEqual([false, 'companion_line.friend.company']);
  pass(4000);
  expect(aside()!.hidden).toBe(false);
  pass(750);
  expect(aside()!.hidden).toBe(true);
});
