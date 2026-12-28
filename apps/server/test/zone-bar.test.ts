/**
 * R2.1 (docs/milestones/R2.md §4): new skills come to the action bar by themselves, each once, whenever the character
 * learned them. `ZoneBar` against a real simulation and the memory store; a "visit" is a join until the leave.
 */
import { fileURLToPath } from 'node:url';
import { checkContent, formatIssues } from '@ronnage/content-build';
import type { ContentBundle } from '@ronnage/content-schema';
import type { HotbarEntry, HotbarMessage } from '@ronnage/protocol';
import { createSimulation, type EntityId, Level, Player } from '@ronnage/sim';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ZoneBar } from '../src/features/bar/zone-bar';
import { createMetrics } from '../src/metrics';
import {
  createMemoryHotbarRepository,
  type MemoryHotbarRepository,
} from '../src/persistence/memory-hotbars';
import type { RoomContext } from '../src/rooms/host/room-host';
import { TEST_BALANCE, TEST_CLASS, testContent } from './fixtures';
import { TEST_SKILLS } from './support-skills';

/** Levels of the class: five first skills, then one every two levels. */
const LEVELS: readonly number[] = [1, 1, 3, 5, 8, 10, 12, 14, 16, 18, 20];
const idOf = (index: number) => `skill.t${index}` as const;
const TEST_IDS = LEVELS.map((_, i) => idOf(i));
/** The classes of the game, by their id. */
let real: ContentBundle;
beforeAll(async () => {
  const result = await checkContent(fileURLToPath(new URL('../../../content', import.meta.url)));
  if (!result.ok) throw new Error(formatIssues(result.issues));
  real = result.bundle;
});
const skillsOf = (classId: string): readonly string[] =>
  classId === TEST_CLASS.id ? TEST_IDS : (real.classes[classId]?.skills ?? []);

/** As many skills as the release has: 8 in R2.1, 11 in R2.2. */
function contentOf(skills: number, places = 20, classId: string = TEST_CLASS.id): ContentBundle {
  const cls = classId === TEST_CLASS.id ? undefined : real.classes[classId];
  if (cls) {
    const then = { ...cls, skills: cls.skills.slice(0, skills) };
    return { ...testContent(), ...real, classes: { [classId]: then } };
  }
  const base = testContent();
  const [template] = Object.values(TEST_SKILLS);
  if (!template) throw new Error('no skill');
  const ids = LEVELS.slice(0, skills).map((level, i) => [idOf(i), level] as const);
  return {
    ...base,
    balance: { ...TEST_BALANCE, skills: { ...TEST_BALANCE.skills, hotbar_slots: places } },
    classes: { [TEST_CLASS.id]: { ...TEST_CLASS, skills: ids.map(([id]) => id) } },
    skills: Object.fromEntries(
      ids.map(([id, level]) => [id, { ...template, id, level_required: level }]),
    ),
  };
}

const ID = 'c1';
let store: MemoryHotbarRepository;
beforeEach(() => {
  store = createMemoryHotbarRepository();
});

/** Skills as their number in the class list, draughts as h and m, attack as a, empty as -. */
const show = (slots: readonly (HotbarEntry | null)[], ids: readonly string[] = TEST_IDS) => {
  const text = slots.map((entry) => {
    if (entry === null) return '-';
    return entry.type === 'skill' ? String(ids.indexOf(entry.id)) : (entry.id[0] ?? '?');
  });
  const pages = [text.slice(0, 10), text.slice(10)];
  return pages.map((page) => page.join(' ')).join(' | ');
};
const barOf = (text: string, ids: readonly string[] = TEST_IDS): (HotbarEntry | null)[] =>
  text
    .replace('| ', '')
    .split(' ')
    .map((word) => {
      if (word === '-') return null;
      if (word === 'h') return { type: 'draught', id: 'healing' };
      if (word === 'm') return { type: 'draught', id: 'mana' };
      if (word === 'a') return { type: 'action', id: 'attack' };
      return { type: 'skill', id: ids[Number(word)] ?? '?' };
    });

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** A join. `skills` = what the class of the running release has. */
async function visit(
  level: number,
  {
    skills = 8,
    places = 20,
    classId = TEST_CLASS.id,
  }: { skills?: number; places?: number; classId?: string } = {},
) {
  const content = contentOf(skills, places, classId);
  const ids = skillsOf(classId);
  const sim = createSimulation({ modules: [], content, seed: 1, tickMs: 100 });
  const sent: string[] = [];
  const error = vi.fn();
  const bar = new ZoneBar(
    {
      content,
      sim,
      metrics: createMetrics(),
      log: { error } as unknown as RoomContext['log'],
      sendToEntity: (_entity, type, message) => {
        sent.push(type === 'hotbar' ? show((message as HotbarMessage).slots, ids) : type);
        return true;
      },
    },
    store,
  );
  bar.subscribe();
  const stored = await store.load(ID).catch(() => null);
  bar.stageJoin(ID, stored);
  const entity: EntityId = sim.world.createEntity();
  sim.world.registerComponent(Player);
  sim.world.registerComponent(Level);
  sim.world.add(entity, Player, { characterId: ID, name: 'Alfa', classId });
  sim.world.add(entity, Level, { level });
  bar.spawned(ID, entity);
  bar.sendDue(entity, {
    send: (_type, message) => void sent.push(show((message as HotbarMessage).slots, ids)),
  });
  await settle();
  return {
    bar,
    sent,
    error,
    /** What the player sees now. */
    shown: () => sent.at(-1),
    async levelUp(to: number) {
      sim.world.add(entity, Level, { level: to });
      sim.bus.emit('progression.leveled_up', { entity, level: to } as never);
      await settle();
    },
    async set(slot: number, word: string) {
      bar.set(entity, { slot, entry: barOf(word)[0] ?? null });
      await settle();
    },
  };
}

const EMPTY_PAGE = '- - - - - - - - - -';
/** Stored before R2.1: ten rows, five skills offered (the default of the column). */
const old = (text: string, ids?: readonly string[]) => store.save(ID, barOf(text, ids), 5);
const OLD_BAR = '0 1 2 3 4 - h m - -';
const FULL_PAGE = '0 1 2 3 4 a h m h m';

describe('new skills on the bar', () => {
  // [level, bar, what it becomes with the skills of R2.1, and later of R2.2]
  const cases: [number, string, string, string, string][] = [
    [
      9,
      'stored',
      OLD_BAR,
      `0 1 2 3 4 - h m - - | ${EMPTY_PAGE}`,
      `0 1 2 3 4 - h m - - | ${EMPTY_PAGE}`,
    ],
    [
      12,
      'stored',
      OLD_BAR,
      `0 1 2 3 4 5 h m 6 - | ${EMPTY_PAGE}`,
      `0 1 2 3 4 5 h m 6 - | ${EMPTY_PAGE}`,
    ],
    [
      20,
      'stored',
      OLD_BAR,
      `0 1 2 3 4 5 h m 6 7 | ${EMPTY_PAGE}`,
      '0 1 2 3 4 5 h m 6 7 | 8 9 10 - - - - - - -',
    ],
    [
      9,
      'default',
      '',
      `0 1 2 3 4 - h m - - | ${EMPTY_PAGE}`,
      `0 1 2 3 4 - h m - - | ${EMPTY_PAGE}`,
    ],
    [
      12,
      'default',
      '',
      `0 1 2 3 4 5 h m 6 - | ${EMPTY_PAGE}`,
      `0 1 2 3 4 5 h m 6 - | ${EMPTY_PAGE}`,
    ],
    [
      20,
      'default',
      '',
      `0 1 2 3 4 5 h m 6 7 | ${EMPTY_PAGE}`,
      '0 1 2 3 4 5 h m 6 7 | 8 9 10 - - - - - - -',
    ],
    [9, 'full', FULL_PAGE, `${FULL_PAGE} | ${EMPTY_PAGE}`, `${FULL_PAGE} | ${EMPTY_PAGE}`],
    [
      12,
      'full',
      FULL_PAGE,
      `${FULL_PAGE} | 5 6 - - - - - - - -`,
      `${FULL_PAGE} | 5 6 - - - - - - - -`,
    ],
    [
      20,
      'full',
      FULL_PAGE,
      `${FULL_PAGE} | 5 6 7 - - - - - - -`,
      `${FULL_PAGE} | 5 6 7 8 9 10 - - - -`,
    ],
  ];

  // The class of the test, and both classes of the game with their real lists.
  const classes = [TEST_CLASS.id, 'class.warden', 'class.rune_mage'];
  const all = classes.flatMap((classId) => cases.map((one) => [classId, ...one] as const));
  it.each(all)(
    '%s of level %i with a %s bar, over both releases and without a second copy',
    async (classId, level, _kind, before, first, second) => {
      if (before) await old(before, skillsOf(classId));
      let writes = store.saves.length;
      for (const [skills, expected] of [
        [8, first],
        [8, first],
        [11, second],
        [11, second],
      ] as const) {
        const { shown, sent } = await visit(level, { skills, classId });
        expect(shown()).toBe(expected);
        // The bar as it was stored, and once more when something came to it. A default bar has it from the start.
        expect(sent).toHaveLength(before && store.saves.length > writes ? 2 : 1);
        writes = store.saves.length;
      }
      // Written only when something came: the fixture, then at most once per release.
      expect(writes - (before ? 1 : 0)).toBe(!before || level === 9 ? 0 : level === 12 ? 1 : 2);
    },
  );

  it.each(['class.warden', 'class.rune_mage'])(
    '%s who played R2.1 at every level from 15 to 20 finds the late skills on the bar',
    async (classId) => {
      const ids = skillsOf(classId);
      const late = { 15: '', 16: '8', 17: '8', 18: '8 9', 19: '8 9', 20: '8 9 10' };
      for (const [level, skills] of Object.entries(late)) {
        // He moved his things around and took the trap or the sweep (6) off.
        await store.save(ID, barOf(`5 1 2 3 4 0 h m 7 a | ${EMPTY_PAGE}`, ids), 8);
        const page = [...skills.split(' '), ...EMPTY_PAGE.split(' ')].filter(Boolean).slice(0, 10);
        const { shown } = await visit(Number(level), { skills: 11, classId });
        expect(shown(), level).toBe(`5 1 2 3 4 0 h m 7 a | ${page.join(' ')}`);
      }
    },
  );

  it('come with the level that teaches them, several levels at once too', async () => {
    await old(OLD_BAR);
    const player = await visit(9);
    await player.levelUp(10);
    await player.levelUp(11);
    await player.levelUp(14);
    expect(player.sent).toEqual([
      `0 1 2 3 4 - h m - - | ${EMPTY_PAGE}`,
      `0 1 2 3 4 5 h m - - | ${EMPTY_PAGE}`,
      `0 1 2 3 4 5 h m 6 7 | ${EMPTY_PAGE}`,
    ]);
    expect(store.saves.slice(1).map(({ rows, offered }) => [rows.length, offered])).toEqual([
      [20, 6],
      [20, 8],
    ]);
  });

  it('a default bar follows the level and is written with the first change only', async () => {
    const player = await visit(9);
    await player.levelUp(12);
    expect(player.shown()).toBe(`0 1 2 3 4 5 h m 6 - | ${EMPTY_PAGE}`);
    expect(store.saves).toEqual([]);
    // What lay on it counts as offered: taken off with that first change it stays off.
    await player.set(5, '-');
    expect(store.saves.map(({ rows, offered }) => [rows.length, offered])).toEqual([[20, 7]]);
    // From then on it is his own bar, also for the next level of the same visit.
    await player.levelUp(13);
    expect(player.shown()).toBe(`0 1 2 3 4 - h m 6 - | ${EMPTY_PAGE}`);
    await player.levelUp(14);
    expect(player.shown()).toBe(`0 1 2 3 4 7 h m 6 - | ${EMPTY_PAGE}`);
    expect((await visit(14)).shown()).toBe(`0 1 2 3 4 7 h m 6 - | ${EMPTY_PAGE}`);
  });

  it('what the player takes off never comes back by itself', async () => {
    await old(OLD_BAR);
    const player = await visit(12);
    await player.set(5, '-');
    await player.set(8, '-');
    await player.levelUp(13);
    const without = `0 1 2 3 4 - h m - - | ${EMPTY_PAGE}`;
    expect(player.shown()).toBe(without);
    expect((await visit(13)).shown()).toBe(without);
    expect((await visit(20, { skills: 11 })).shown()).toBe(
      `0 1 2 3 4 7 h m 8 9 | 10 - - - - - - - - -`,
    );
  });

  it('one the player put there himself before he knew it is not doubled', async () => {
    await old('0 1 2 3 4 - h m - 5');
    expect((await visit(12)).shown()).toBe(`0 1 2 3 4 6 h m - 5 | ${EMPTY_PAGE}`);
  });

  it('without a free place they wait and come at a later join, in their order', async () => {
    const full = Array.from({ length: 20 }, () => 'h').join(' ');
    await store.save(ID, barOf(full), 5);
    const player = await visit(12);
    expect(player.shown()).toBe('h h h h h h h h h h | h h h h h h h h h h');
    expect(store.saves).toHaveLength(1);
    // Not into the place he has just cleared.
    await player.set(17, '-');
    expect(player.shown()).toBe('h h h h h h h h h h | h h h h h h h - h h');
    expect((await visit(12)).shown()).toBe('h h h h h h h h h h | h h h h h h h 5 h h');
    expect(store.saves.at(-1)?.offered).toBe(6);
  });
});

describe('trouble with the database', () => {
  it('not stored = not on the bar; the autosave tries again until it is, then no more', async () => {
    await old(OLD_BAR);
    store.failSaves = true;
    const player = await visit(12);
    const before = `0 1 2 3 4 - h m - - | ${EMPTY_PAGE}`;
    expect(player.sent).toEqual([before]);
    expect(player.error).toHaveBeenCalledOnce();
    // A change of the player goes on from the bar he sees and does not count them as offered.
    store.failSaves = false;
    await player.set(9, 'a');
    await player.set(9, 'h');
    expect(store.saves.at(-1)?.offered).toBe(5);
    player.bar.retry();
    await settle();
    expect(player.shown()).toBe(`0 1 2 3 4 5 h m 6 h | ${EMPTY_PAGE}`);
    const writes = store.saves.length;
    player.bar.retry();
    await settle();
    expect(store.saves).toHaveLength(writes);
  });

  it('a bar that could not be read is the default one and is not written over by a new level', async () => {
    await old('4 3 2 1 0 - - - - -');
    store.failLoads = true;
    const player = await visit(9);
    await player.levelUp(10);
    expect(player.shown()).toBe(`0 1 2 3 4 5 h m - - | ${EMPTY_PAGE}`);
    expect(store.saves).toHaveLength(1);
    store.failLoads = false;
    expect((await visit(10)).shown()).toBe(`4 3 2 1 0 5 - - - - | ${EMPTY_PAGE}`);
  });

  it('a change of a bar that could not be read goes into the stored one, or nowhere', async () => {
    await old('4 3 2 1 0 - - - - -');
    store.failLoads = true;
    const player = await visit(10);
    expect(player.shown()).toBe(`0 1 2 3 4 5 h m - - | ${EMPTY_PAGE}`);
    await player.set(9, 'a');
    expect(player.shown()).toBe('hotbar_rejected');
    expect(store.saves).toHaveLength(1);
    store.failLoads = false;
    await player.set(9, 'h');
    expect(player.shown()).toBe(`4 3 2 1 0 5 - - - h | ${EMPTY_PAGE}`);
    expect((await visit(10)).shown()).toBe(`4 3 2 1 0 5 - - - h | ${EMPTY_PAGE}`);
  });

  it('the autosave reads it again and shows it, once', async () => {
    await old('4 3 2 1 0 - - - - -');
    store.failLoads = true;
    const player = await visit(10);
    player.bar.retry();
    await settle();
    expect(player.sent).toHaveLength(1);
    store.failLoads = false;
    player.bar.retry();
    await settle();
    expect(player.shown()).toBe(`4 3 2 1 0 5 - - - - | ${EMPTY_PAGE}`);
    const seen = player.sent.length;
    player.bar.retry();
    await settle();
    expect(player.sent).toHaveLength(seen);
  });

  it('a new level while a change is being stored loses neither', async () => {
    await old(OLD_BAR);
    const player = await visit(9);
    const save = store.save.bind(store);
    let release = () => {};
    vi.spyOn(store, 'save').mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => (release = resolve));
      return save(...args);
    });
    await player.set(5, '4');
    await player.levelUp(12);
    expect(player.sent).toHaveLength(1);
    let idle = false;
    void player.bar.idle(ID).then(() => (idle = true));
    await settle();
    expect(idle).toBe(false);
    release();
    await player.bar.idle(ID);
    const both = `0 1 2 3 4 4 h m 5 6 | ${EMPTY_PAGE}`;
    expect(player.shown()).toBe(both);
    expect((await visit(12)).shown()).toBe(both);
  });
});

describe('a rollback to the server before R2.1', () => {
  /** Its save: the ten places it knows, a skill it has never heard of is an empty one; the number stays. */
  const oldServerSaves = (text: string) => {
    const offered = store.offered.get(ID) ?? 5;
    return store.save(ID, barOf(text), offered);
  };

  it('that only read the bar costs nothing', async () => {
    await old(FULL_PAGE);
    const bar = (await visit(20, { skills: 11 })).shown();
    const writes = store.saves.length;
    expect((await visit(20, { skills: 11 })).shown()).toBe(bar);
    expect(store.saves).toHaveLength(writes);
  });

  it('that wrote it took the new skills away: they are offered once more, and then stay as they are left', async () => {
    await old(OLD_BAR);
    await visit(20, { skills: 11 });
    await oldServerSaves('0 1 2 3 4 a h m - -');
    const player = await visit(20, { skills: 11 });
    expect(player.shown()).toBe('0 1 2 3 4 a h m 5 6 | 7 8 9 10 - - - - - -');
    await player.set(8, '-');
    expect((await visit(20, { skills: 11 })).shown()).toBe(
      '0 1 2 3 4 a h m - 6 | 7 8 9 10 - - - - - -',
    );
  });

  it('to R2.1, which knows both pages, cannot be told from the player: the number has to be set back by hand (bar.md)', async () => {
    await old(OLD_BAR);
    await visit(20, { skills: 11 });
    const back = await visit(20, { skills: 8 });
    expect(back.shown()).toBe(`0 1 2 3 4 5 h m 6 7 | ${EMPTY_PAGE}`);
    // A bar that was only read keeps everything.
    expect((await visit(20, { skills: 11 })).shown()).toBe(
      '0 1 2 3 4 5 h m 6 7 | 8 9 10 - - - - - - -',
    );
    await (await visit(20, { skills: 8 })).set(5, '-');
    const without = `0 1 2 3 4 - h m 6 7 | ${EMPTY_PAGE}`;
    expect((await visit(20, { skills: 11 })).shown()).toBe(without);
    // update character set skills_offered = 8 where skills_offered > 8;
    await store.save(ID, barOf(without), 8);
    expect((await visit(20, { skills: 11 })).shown()).toBe(
      '0 1 2 3 4 8 h m 6 7 | 9 10 - - - - - - - -',
    );
  });
});
