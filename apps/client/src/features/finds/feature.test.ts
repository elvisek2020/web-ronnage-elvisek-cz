import type { TideGuide } from '@ronnage/content-schema';
import type { FindsMessage } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import { KEY_ORDER, type ClientFeaturePart } from '../../host/parts';
import { DROPS, PEOPLE, QUEST_CASTING, QUEST_GUIDE } from '../../host/tokens';
import { PICK_IDS } from '../../render/pick-ids';
import { TEST_TIDE_GUIDE, TEST_TIDE_ZONE } from '../../tide/tide-fixture';
import { findsFeature } from './feature';
import type * as Card from './card';
import type * as Shelf from './shelf-window';

vi.mock('../../quests/quest-catalog', () => ({
  loadQuestCatalog: () => Promise.resolve({ rules: { use_radius_m: 3 } }),
}));
const page = vi.hoisted(() => ({
  cards: [] as string[],
  window: { isOpen: false, opened: 0, found: [] as readonly string[] },
}));
vi.mock('./card', (): Partial<typeof Card> => ({
  createFindCard: () => ({
    element: { remove: () => undefined } as HTMLElement,
    show: (id, count, total) => void page.cards.push(`${id} ${count}/${total}`),
    hide: () => undefined,
  }),
}));
vi.mock('./shelf-window', (): Partial<typeof Shelf> => ({
  createShelfHud: () => ({
    get isOpen() {
      return page.window.isOpen;
    },
    open: (_, { found }) => void Object.assign(page.window, { isOpen: true, found }),
    update: (_, { found }) => void (page.window.found = found),
    close: () => void (page.window.isOpen = false),
    part: { windows: [], escape: [] },
    destroy: () => undefined,
  }),
}));

const FINDS = {
  ids: ['boot', 'gull', 'lid'],
  places: [
    { x: 80, z: 20 },
    { x: 80, z: 60 },
  ],
  shelf: { x: 10, z: 10 },
};
const GUIDE: TideGuide = {
  ...TEST_TIDE_GUIDE,
  zones: { [TEST_TIDE_ZONE]: { ...TEST_TIDE_GUIDE.zones[TEST_TIDE_ZONE]!, finds: FINDS } },
};

let now: number;
let self: { x: number; z: number; heading: number };
let part: ClientFeaturePart;
let sent: string[];
let map: { x: number; near: boolean } | null;
let things: { thing: string | null; taken: boolean }[];
let casting: string | null;
let thing: (() => boolean) | null;
let held: (() => void)[];
const me = {
  dead: false,
  fighting: false,
  zoneId: TEST_TIDE_ZONE,
  id: 1,
  unhurt: false,
  pose: () => self,
};

const layer = {
  // As the real one: the same thing again is no news.
  setThing(at: { id: string } | null, taken = false) {
    if ((at?.id ?? null) !== (things.at(-1)?.thing ?? null))
      things.push({ thing: at?.id ?? null, taken });
  },
  setShelf: () => undefined,
};

async function make(): Promise<void> {
  part = findsFeature.create({
    t: (key: string) => key,
    me,
    hud: { element: { append: () => undefined } },
    slot: {},
    keys: { taken: () => false, nextAt: () => null },
    windows: { opened: () => undefined, closed: () => undefined },
    ready: () => true,
    use: (token: unknown) =>
      token === QUEST_CASTING
        ? { objectAt: () => casting, name: () => undefined, viewAt: () => null }
        : token === QUEST_GUIDE
          ? { afterMoment: (run: () => void) => void held.push(run) }
          : token === DROPS
            ? { near: () => false }
            : token === PEOPLE
              ? { addThingAtHand: (source: typeof thing) => ((thing = source), () => undefined) }
              : undefined,
    nav: { setFind: (at: typeof map) => void (map = at) },
    audio: { ui: () => undefined },
    journal: () => undefined,
    notice: (key: string) => void sent.push(key),
    send: (type: string) => {
      sent.push(type);
      return true;
    },
    walk: {
      to(x: number, z: number) {
        part.otherIntent?.('walk');
        sent.push(`walk ${Math.round(x)} ${Math.round(z)}`);
        return true;
      },
      halt: () => void sent.push('halt'),
      grid: () => null,
    },
    world: {
      addLayer: () => layer,
      removeLayer: () => undefined,
      questKeyFree: () => true,
      setUsing: () => undefined,
      lookAt: () => undefined,
    },
  } as unknown as WorldContext);
  part.zoneChanged?.(null as never);
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(async () => {
  now = 10_000;
  self = { x: 80, z: 11, heading: 0 };
  [sent, map, things, casting, thing, held] = [[], null, [], null, null, []];
  page.cards.length = 0;
  Object.assign(page.window, { isOpen: false, opened: 0, found: [] });
  Object.assign(me, { dead: false, fighting: false });
  vi.stubGlobal('__TIDE_GUIDE__', GUIDE);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  await make();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const say = (message: FindsMessage) => part.messages!.finds!.handle(message);
const foundNow = (id: string) => part.messages!.find_found!.handle({ id });
const pass = (ms: number) => {
  now += ms;
  part.frame?.(now);
};
/** What `F` would take, the first by order. */
const key = () =>
  [...part.keys!]
    .sort((a, b) => a.order - b.order)
    .map(({ offer }) => offer())
    .find((offer) => offer !== null) ?? null;

it('a content without finds: both messages have a listener, nothing else is made', async () => {
  vi.stubGlobal('__TIDE_GUIDE__', TEST_TIDE_GUIDE);
  await make();
  expect(Object.keys(part)).toEqual(['messages']);
  expect(Object.keys(part.messages!).sort()).toEqual(['find_found', 'finds']);
  expect(() => foundNow('gull')).not.toThrow();
});

describe('the find on the sand', () => {
  it('lies where the server says and is the next one the character does not have', () => {
    say({ found: ['boot'], place: 1 });
    expect(things.at(-1)).toEqual({ thing: 'gull', taken: false });
    expect(map).toMatchObject({ x: 80, z: 60, near: true, label: 'ui.finds.marker' });
    say({ found: ['boot'], place: null });
    expect([things.at(-1)!.thing, map]).toEqual([null, null]);
  });

  it('the maps lead there only from the shore', () => {
    say({ found: [], place: 0 });
    self = { x: 80, z: 900, heading: 0 };
    pass(1_100);
    expect(map).toMatchObject({ x: 80, near: false });
    self = { x: 80, z: 300, heading: 0 };
    pass(1_100);
    expect(map).toMatchObject({ x: 80, near: true });
  });

  it('F from its label, a click and a tap from anywhere: he walks there and digs once', () => {
    say({ found: [], place: 0 });
    key()!.take();
    expect(sent).toEqual(['walk 80 20']);
    self = { ...self, z: 18.5 };
    pass(100);
    pass(1_000);
    expect(sent).toEqual(['walk 80 20', 'quest_use']);
    self = { x: 20, z: 20, heading: 0 };
    part.picks!.interact(PICK_IDS.find.id(0));
    expect(sent.at(-1)).toBe('walk 80 20');
    // Somebody who then walks elsewhere does not dig when he comes by.
    part.otherIntent?.('steer');
    self = { x: 80, z: 19, heading: 0 };
    pass(1_000);
    expect(sent.filter((what) => what === 'quest_use')).toHaveLength(1);
  });

  it('while he digs one more press does nothing and the people wait; dead or in a fight nobody digs', () => {
    say({ found: [], place: 0 });
    self = { ...self, z: 19 };
    expect(thing!()).toBe(true);
    casting = 'tide_find';
    pass(100);
    key()!.take();
    expect(sent).toEqual([]);
    casting = null;
    pass(100);
    me.fighting = true;
    expect(key()).toBeNull();
    Object.assign(me, { fighting: false, dead: true });
    expect(key()).toBeNull();
    expect(thing!()).toBe(false);
  });

  it('found: it goes with sparks, and the card waits until nothing stands in its place', () => {
    say({ found: ['boot'], place: 1 });
    foundNow('gull');
    say({ found: ['boot', 'gull'], place: null });
    expect(things.at(-1)).toEqual({ thing: null, taken: true });
    expect(page.cards).toEqual([]);
    for (const run of held.splice(0)) run();
    expect(page.cards).toEqual(['gull 2/3']);
  });

  it('a slow database: it goes at once, the card comes when it is stored', () => {
    say({ found: [], place: 0 });
    say({ found: ['boot'], place: null });
    expect(things.at(-1)).toEqual({ thing: null, taken: true });
    foundNow('boot');
    for (const run of held.splice(0)) run();
    expect(page.cards).toEqual(['boot 1/3']);
  });

  it('another room says it again: nothing lies there until then', () => {
    say({ found: ['boot'], place: 0 });
    part.roomChanged?.(false);
    expect([things.at(-1)!.thing, map, key()]).toEqual([null, null, null]);
  });
});

describe('the shelf', () => {
  it('opens at hand by F or a click, walks up from farther, and shows what comes meanwhile', () => {
    say({ found: ['boot'], place: null });
    self = { x: 10, z: 12, heading: 0 };
    const offer = part.keys!.find(({ order }) => order === KEY_ORDER.place)!.offer()!;
    offer.take();
    expect([page.window.isOpen, page.window.found]).toEqual([true, ['boot']]);
    say({ found: ['boot', 'gull'], place: null });
    expect(page.window.found).toEqual(['boot', 'gull']);
    // Six metres away it closes, like the hall of fame.
    self = { x: 10, z: 17, heading: 0 };
    pass(100);
    expect(page.window.isOpen).toBe(false);
    self = { x: 10, z: 40, heading: 0 };
    part.picks!.interact(PICK_IDS.find.id(1));
    expect(sent.at(-1)).toBe('walk 10 12');
  });

  it('not in a fight, and a blow closes it', () => {
    say({ found: [], place: null });
    self = { x: 10, z: 12, heading: 0 };
    me.fighting = true;
    part.picks!.interact(PICK_IDS.find.id(1));
    expect([page.window.isOpen, sent.at(-1)]).toEqual([false, 'ui.finds.in_combat']);
    me.fighting = false;
    now += 2_000;
    part.picks!.interact(PICK_IDS.find.id(1));
    expect(page.window.isOpen).toBe(true);
    part.hears!.combat_events!({ tick: 1, events: [{ src: 9, dst: 1 }] } as never);
    expect(page.window.isOpen).toBe(false);
  });
});
