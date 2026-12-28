/** R2.4: while the goal of a quest lies beyond an arch, everything that points somewhere points at the arch. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  questCatalogOf,
  worldGuideOf,
  type ContentBundle,
  type WorldGuide,
} from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { questGoals, trackedPlaces } from '../ui/nav/quest-map';
import { TEST_WORLD_GUIDE } from '../world-guide';
import { entry, logOf, testStore } from './quest-fixture';
import { metresTo } from './quest-target';
import { archToward, atlasArch, behindArch, sideOf, wayInto } from './quest-ways';

/** The wolves live on a rock: an arch leads up from the meadow and another one down again. */
const { areas, town } = TEST_WORLD_GUIDE.zones['zone.test']!;
const ROCK: WorldGuide = {
  ...TEST_WORLD_GUIDE,
  zones: {
    'zone.test': {
      town,
      areas: [
        {
          ...areas[1]!,
          id: 'rock',
          kind: 'landmark',
          rect: { x: 68, z: 28, width: 24, depth: 24 },
        },
        ...areas,
      ],
      portals: [
        {
          ...{ id: 'up', nameKey: 'portal.up.name', x: 50, z: 40, useRadiusM: 3 },
          ...{ arrive: { x: 72, z: 40 }, quest: 'quest.wolves' },
        },
        {
          ...{ id: 'down', nameKey: 'portal.down.name', x: 70, z: 44, useRadiusM: 3 },
          ...{ arrive: { x: 48, z: 42 }, quest: null },
        },
      ],
    },
  },
};
const zone = ROCK.zones['zone.test']!;
const BELOW = { x: 30, z: 40 };
const ABOVE = { x: 75, z: 40 };

describe('the way to a goal beyond an arch (R2.4)', () => {
  const wolves = (counts: Record<string, number>) => {
    const { store } = testStore({ world: ROCK });
    store.applyLog(
      logOf({ active: [entry('quest.wolves', { stage: 1, counts })], done: ['quest.hello'] }),
    );
    return store;
  };

  it('knows the ground behind an arch, and that the way down leads into the open land', () => {
    expect(behindArch(zone, ABOVE)?.id).toBe('rock');
    expect(behindArch(zone, BELOW)).toBeNull();
    expect(archToward(zone, BELOW, ABOVE)?.id).toBe('up');
    expect(archToward(zone, ABOVE, BELOW)?.id).toBe('down');
    expect(archToward(zone, ABOVE, { x: 80, z: 45 })).toBeNull();
    expect(archToward(zone, BELOW, { x: 10, z: 10 })).toBeNull();
    expect(archToward({ areas }, BELOW, ABOVE)).toBeNull();
    // The atlas is made before the character has a place: that is another answer than the open land.
    expect([null, BELOW, ABOVE].map((at) => sideOf(zone, at))).toEqual([null, '', 'rock']);
  });

  it('from below: tracker, compass and minimap point at the arch by its name, with the words of the goal', () => {
    const store = wolves({ b: 0, c: 2 });
    const target = store.targetOf('quest.wolves', BELOW)!;
    expect(target).toMatchObject({ x: 50, z: 40, area: null, label: 'portal.up.name' });
    expect(target.goal).toBe(store.targetOf('quest.wolves', ABOVE)!.goal);
    expect(metresTo(target, BELOW)).toBe(20);
    expect(questGoals(store, BELOW).next).toMatchObject({ x: 50, z: 40, metres: 20 });
  });

  it('up there it points at the goal itself, and down again at the other arch', () => {
    expect(wolves({ b: 0, c: 2 }).targetOf('quest.wolves', ABOVE)).toMatchObject({
      ...{ x: 80, z: 40 },
      area: { shape: 'circle' },
    });
    const ready = wolves({ b: 3, c: 2 }).targetOf('quest.wolves', ABOVE);
    expect(ready).toMatchObject({ x: 70, z: 44, ready: true, label: 'portal.down.name' });
  });

  it('also the next step of the story, when its giver is down there', () => {
    const { store } = testStore({ world: ROCK });
    store.applyLog(logOf());
    expect(store.leads()[0]!.target(ABOVE)).toMatchObject({ label: 'portal.down.name' });
    expect(store.leads()[0]!.target(BELOW)).not.toMatchObject({ label: 'portal.down.name' });
  });

  it('the atlas marks the arch instead of the place', () => {
    const store = wolves({ b: 0, c: 2 });
    const archTo = (goal: { x: number; z: number }) => archToward(zone, BELOW, goal);
    expect(trackedPlaces(store, archTo).map(({ hint }) => hint)).toEqual([
      { shape: 'point', zone: 'zone.test', x: 50, z: 40 },
    ]);
    expect(trackedPlaces(store)[0]!.hint).toMatchObject({ shape: 'circle', x: 80 });
  });
});

const DIST = resolve(import.meta.dirname, '../../../../content/dist/content.bundle.json');
describe.skipIf(!existsSync(DIST))('the real top of Černá Hláska', () => {
  const open = () => {
    const bundle = JSON.parse(readFileSync(DIST, 'utf8')) as ContentBundle;
    return { bundle, guide: worldGuideOf(bundle).zones['zone.greenhollow']! };
  };

  it('everything up there is reached through the arch beside Ignác', () => {
    const { bundle, guide } = open();
    const hints = questCatalogOf(bundle)!.hints;
    const ignac = bundle.zones['zone.greenhollow']!.npcs.find(
      ({ npc }) => npc === 'npc.hermit_ignac',
    )!;
    const up = [...'abc'].map((id) => hints['quest.last_ember']![id]![0]!);
    const contract = Object.values(hints['contract.kept_flame']!).flat();
    expect(contract).toHaveLength(1);
    for (const hint of [...up, ...contract]) {
      const goal =
        hint.shape === 'rect'
          ? { x: hint.x + hint.width / 2, z: hint.z + hint.depth / 2 }
          : { x: hint.x, z: hint.z };
      expect(archToward(guide, ignac, goal)?.id).toBe('hlaska_up');
      expect(archToward(guide, goal, ignac)?.id).toBe('hlaska_down');
    }
    // The camp, and everything else of the watch, is walked to.
    expect(archToward(guide, ignac, { x: 828, z: 744 })).toBeNull();
    expect(archToward(guide, ignac, { x: 705, z: 565 })).toBeNull();
  });

  it('the castle on its rock is reached from Pobořená brána, not through the cliff (H1)', () => {
    const { guide } = open();
    const [court, kitchen] = [
      { x: 954, z: 540 },
      { x: 976, z: 512 },
    ];
    const gate = { x: 850, z: 591 };
    for (const from of [
      { x: 786, z: 422 }, // Sedlo
      { x: 898, z: 497 }, // under the north-western cliff
      { x: 60, z: 140 }, // Lipovec
    ])
      for (const goal of [court, kitchen]) expect(wayInto(guide, from, goal)).toEqual(gate);
    // From the turning on, from the south and inside: straight there.
    for (const from of [gate, { x: 898, z: 589 }, { x: 955, z: 610 }, { x: 954, z: 575 }, court])
      expect(wayInto(guide, from, kitchen)).toBeNull();
    expect(wayInto(guide, { x: 786, z: 422 }, { x: 828, z: 744 })).toBeNull();
  });

  describe('the towns of the boat (P1)', () => {
    const TOP = { x: 746, z: 613 };
    const KOTVIN = { x: 471, z: 1431 };
    const BRODEC = { x: 446, z: 1668 };
    const LIPOVEC = { x: 60, z: 140 };

    it.each([
      ['Kotvín', 'the top', KOTVIN, TOP, 'hlaska_up'],
      ['Brodec', 'the top', BRODEC, TOP, 'hlaska_up'],
      ['the top', 'Kotvín', TOP, KOTVIN, 'hlaska_down'],
      ['the top', 'Brodec', TOP, BRODEC, 'hlaska_down'],
      // Between each other they have the boat, and everybody else walks.
      ['Kotvín', 'Brodec', KOTVIN, BRODEC, 'boat_out'],
      ['Brodec', 'Kotvín', BRODEC, KOTVIN, 'boat_home'],
      ['Lipovec', 'Brodec', LIPOVEC, BRODEC, undefined],
      ['Kotvín', 'Lipovec', KOTVIN, LIPOVEC, undefined],
    ])('from %s to %s', (_from, _to, from, goal, id) => {
      expect(archToward(open().guide, from, goal)?.id).toBe(id);
    });

    it('on the atlas the goal moves to the arch from below and stays where it is from the top', () => {
      const { guide } = open();
      const mark = (from: { x: number; z: number } | null, goal: { x: number; z: number }) =>
        atlasArch(guide, from, goal)?.id;
      expect([KOTVIN, BRODEC, LIPOVEC].map((from) => mark(from, TOP))).toEqual([
        'hlaska_up',
        'hlaska_up',
        'hlaska_up',
      ]);
      expect([KOTVIN, BRODEC, LIPOVEC, TOP].map((goal) => mark(TOP, goal))).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
      expect([mark(KOTVIN, BRODEC), mark(BRODEC, KOTVIN)]).toEqual(['boat_out', 'boat_home']);
      expect([mark(LIPOVEC, BRODEC), mark(BRODEC, LIPOVEC), mark(null, TOP)]).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    });
  });
});
