/** D2 (docs/milestones/D2.md, ADR 0100): asleep nothing of a companion is in the game, awake everything is and passes the checks of the others; what `checkCompanions` refuses. */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  COMPANION_ANSWERS,
  COMPANION_FOOD_ANSWERS,
  COMPANION_LIMITS,
  companionGuideOf,
  companionLineKey,
  npcGuideOf,
  type Companion,
  type CompanionRules,
  type ContentBundle,
} from '@ronnage/content-schema';
import { COMPANION_WIRE_LIMITS } from '@ronnage/protocol';
import { activeCompanions } from '@ronnage/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkCompanions } from './companions';
import { checkContent } from './index';
import { peopleWithoutVoice } from './people-without-art';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const TONIK = 'companion.tonik';
const NPC = 'npc.runaway_tonik';
const QUEST = 'quest.somebody_along';

let dir: string;
let asleep: ContentBundle;
let awake: ContentBundle;

/** `dir` = a copy of the real content with `enabled: false`. */
async function putToSleep(): Promise<void> {
  dir = await mkdtemp(join(tmpdir(), 'ronnage-d2-'));
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  const edit = async (file: string, change: (text: string) => string) => {
    const path = join(dir, file);
    const before = await readFile(path, 'utf8');
    const after = change(before);
    expect(after, file).not.toBe(before);
    await writeFile(path, after, 'utf8');
  };
  await edit('balance.yaml', (text) =>
    text.replace('companions:\n  enabled: true', 'companions:\n  enabled: false'),
  );
}

beforeAll(async () => {
  const woken = await checkContent(REAL_CONTENT);
  if (!woken.ok) throw new Error(JSON.stringify(woken.issues.slice(0, 5)));
  awake = woken.bundle;
  await putToSleep();
  const sleeping = await checkContent(dir);
  if (!sleeping.ok) throw new Error(JSON.stringify(sleeping.issues.slice(0, 8), null, 1));
  asleep = sleeping.bundle;
  // Awake again: a test below takes lines out of it.
  await cp(join(REAL_CONTENT, 'balance.yaml'), join(dir, 'balance.yaml'));
}, 300_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

describe('content/companions/tonik.yaml', () => {
  it('put to sleep: no person, talk, place or quest of his is anywhere, and whoever asks gets nobody', () => {
    expect(asleep.balance.companions).toMatchObject({ enabled: false, max_in_zone: 8 });
    expect(activeCompanions(asleep)).toBeUndefined();
    expect(companionGuideOf(asleep)).toBeNull();
    expect(asleep.npcs).not.toHaveProperty([NPC]);
    expect(asleep.dialogues).not.toHaveProperty(['dialogue.runaway_tonik']);
    const others = { zones: asleep.zones, quests: asleep.quests, walks: asleep.walks };
    expect(JSON.stringify(others)).not.toMatch(/tonik|somebody_along/);
  });

  it('awake he stands before the inn, gives his quest and is in the guides of the client; everything else is the same', () => {
    expect(activeCompanions(awake)?.companions).toHaveProperty([TONIK]);
    const zone = awake.zones['zone.greenhollow']!;
    expect(zone.npcs.at(-1)).toMatchObject({ npc: NPC, x: 59, z: 125 });
    expect(awake.quests!.quests.at(-1)).toMatchObject({ id: QUEST, giver: NPC, min_level: 2 });
    expect(npcGuideOf(awake).zones['zone.greenhollow']!.at(-1)).toMatchObject({ id: NPC });
    expect(companionGuideOf(awake)?.companions).toMatchObject([
      { id: TONIK, npc: NPC, quest: QUEST },
    ]);
    // Nobody else moved: only one row at the end of each.
    expect(zone.npcs.slice(0, -1)).toEqual(asleep.zones['zone.greenhollow']!.npcs);
    expect(awake.quests!.quests.slice(0, -1)).toEqual(asleep.quests!.quests);
    expect(awake.walks).toEqual(asleep.walks);
    expect(awake.mobs).toEqual(asleep.mobs);
  });

  it('stands eight metres from everybody, and comes without portrait and voice', () => {
    const [him, ...others] = awake.zones['zone.greenhollow']!.npcs.toReversed();
    const near = others
      .flatMap(({ npc, route, x, z }) => [
        { npc, x, z },
        ...(route?.stops ?? []).map((stop) => ({ npc, x: stop.x, z: stop.z })),
      ])
      .filter(({ x, z }) => Math.hypot(x - him!.x, z - him!.z) < 8);
    expect(near).toEqual([]);
    expect(peopleWithoutVoice(asleep.npcs)).not.toContain('runaway_tonik');
    expect(peopleWithoutVoice(awake.npcs)).toContain('runaway_tonik');
  });

  it('does not wake up with less to say than an evening needs', async () => {
    const path = join(dir, 'companions/tonik.yaml');
    const text = await readFile(path, 'utf8');
    try {
      // Two of three lines for any place are gone.
      let n = 0;
      const fewer = text.replaceAll(/ {2}- \{ id: \w+, on: any \}\n/g, (line) =>
        n++ % 3 === 0 ? line : '',
      );
      await writeFile(path, fewer, 'utf8');
      const result = await checkContent(dir);
      expect(result.ok ? [] : result.issues.map(({ message }) => message)).toEqual([
        expect.stringMatching(/an evening needs 100 and 60$/),
      ]);
    } finally {
      await writeFile(path, text, 'utf8');
    }
  });

  it('fits the wire', () => {
    expect(COMPANION_WIRE_LIMITS.maxIdLength).toBe(COMPANION_LIMITS.maxIdLength);
  });
});

describe('what he says', () => {
  /** Lines with their words; `for` = who may hear them. */
  const lines = () => {
    const { id, lines: all } = asleep.companions![TONIK]!;
    return all.map((line) => ({ ...line, text: asleep.i18n.cs[companionLineKey(id, line.id)]! }));
  };
  const all = () =>
    Object.entries(asleep.i18n.cs)
      .filter(([key]) => /tonik|somebody_along|companion/.test(key))
      .map(([, text]) => text);

  it('no two lines are the same, and each fits into three short rows', () => {
    const texts = lines().map(({ text }) => text);
    expect(new Set(texts).size).toBe(texts.length);
    expect(Math.max(...texts.map((text) => [...text].length))).toBeLessThanOrEqual(75);
  });

  it('nobody comes to harm, nobody is promised help, and he is never named with Tonka', () => {
    const never = /\b(?:umř|zemř|mrtv|utop|zahyn|pohřb|zabi[jlt]|ochrán|zachrán|ubrán|pomů[žc])/i;
    expect(all().filter((text) => never.test(text))).toEqual([]);
    expect(all().filter((text) => /Tonk/.test(text))).toEqual([]);
  });

  it('who sat at the fire is not his to tell before chapter 7, nor anything of the sea before the end of chapter 9', () => {
    const early = lines().filter(({ when }) => when?.quest_done === undefined);
    expect(early.filter(({ text }) => /Popelář|Blank/.test(text))).toEqual([]);
    const sea = lines().filter(({ when }) => when?.quest_done !== 'quest.last_row');
    const answer =
      /Kašpar|bratr|stýskalo|moře stojí|Zpátky|druhé slovo|moře (?:utíká|odchází|poslouchá)/;
    expect(sea.filter(({ text }) => answer.test(text)).map(({ id }) => id)).toEqual([]);
  });

  it('has enough answers for an evening: at least two of each kind, whoever hears them', () => {
    const answers = lines().filter(
      ({ on, when }) => !when && COMPANION_ANSWERS.includes(on as never),
    );
    const count = new Map<string, number>();
    for (const line of answers) {
      const kind = line.on === 'refuses' ? line.refusal : line.on;
      count.set(kind, (count.get(kind) ?? 0) + 1);
    }
    expect([...count].filter(([, n]) => n < 2)).toEqual([]);
    expect(count.size).toBe(COMPANION_ANSWERS.length - 1 + 3);
  });
});

describe('checkCompanions', () => {
  /** `rules` null = `balance.yaml` without the part. */
  const issuesOf = (
    change: (one: Companion) => Companion,
    rules: CompanionRules | null = asleep.balance.companions!,
  ) => {
    const loaded = <T>(value: T) => ({
      value,
      source: { file: 'x.yaml', data: null, lineOf: () => 1 },
    });
    const all = <T extends { id: string }>(record: Record<string, T>) =>
      new Map(Object.entries(record).map(([id, value]) => [id, loaded(value)]));
    return checkCompanions({
      companions: new Map([[TONIK, loaded(change(asleep.companions![TONIK]!))]]),
      balance: loaded({ ...asleep.balance, companions: rules ?? undefined }),
      zones: all(asleep.zones),
      mobs: all(asleep.mobs),
      npcs: all(asleep.npcs),
      quests: asleep.quests,
      catalogs: [{ catalog: asleep.i18n.cs, file: 'i18n/cs.yaml' }],
      invalidIds: new Set(),
    }).map(({ message }) => message);
  };

  it('has nothing to say to the real one', () => {
    expect(issuesOf((one) => one)).toEqual([]);
  });

  it.each<[string, (one: Companion) => Companion, string]>([
    [
      'a quest somebody else gives',
      (one) => ({ ...one, quest: { ...one.quest, giver: 'npc.smith_radim' } }),
      'must be "npc.runaway_tonik"',
    ],
    [
      'a chest that walks away',
      (one) => ({ ...one, person: { ...one.person, chest: true } }),
      'whoever goes away',
    ],
    [
      'a camp nobody lives in',
      (one) => ({ ...one, refuses: [{ id: 'camp', bands: ['sailors'] }, ...one.refuses.slice(1)] }),
      'no camp of the band "sailors"',
    ],
    [
      'an area that is not there',
      (one) => ({ ...one, refuses: [{ id: 'camp', areas: ['moon'] }, ...one.refuses.slice(1)] }),
      'unknown area "moon"',
    ],
    [
      'staying behind without a word',
      (one) => ({
        ...one,
        lines: one.lines.filter((line) => line.on !== 'refuses' || line.refusal !== 'top'),
      }),
      'no line says why ("top")',
    ],
    [
      'a line without a text',
      (one) => ({ ...one, lines: [...one.lines, { id: 'moon', on: 'any' }] }),
      'companion_line.tonik.moon',
    ],
    [
      'the same line twice',
      (one) => ({ ...one, lines: [...one.lines, one.lines[0]!] }),
      'duplicate id',
    ],
  ])('refuses %s', (_, change, message) => {
    expect(issuesOf(change)).toEqual([expect.stringContaining(message)]);
  });

  it.each(COMPANION_ANSWERS.filter((answer) => answer !== 'refuses'))(
    'asks for an answer: %s',
    (answer) => {
      expect(
        issuesOf((one) => ({ ...one, lines: one.lines.filter(({ on }) => on !== answer) })),
      ).toEqual([`no line for "${answer}"`]);
    },
  );

  it('and to numbers that contradict each other', () => {
    const rules = asleep.balance.companions!;
    expect(issuesOf((one) => one, { ...rules, waits_off_m: 4 })).toHaveLength(1);
    expect(
      issuesOf((one) => one, { ...rules, pebble: { ...rules.pebble, range_m: 4 } }),
    ).toHaveLength(1);
    expect(issuesOf((one) => one, null)).toEqual(['balance.yaml has no part "companions"']);
  });

  it('K1: whoever throws nothing to eat needs no words for it, and whoever does has to reach his friend', () => {
    const { food, ...rules } = asleep.balance.companions!;
    const silent = (one: Companion): Companion => ({
      ...one,
      lines: one.lines.filter(({ on }) => !COMPANION_FOOD_ANSWERS.some((kind) => kind === on)),
    });
    expect(issuesOf(silent, rules)).toEqual([]);
    expect(issuesOf(silent, { ...rules, food })).toHaveLength(COMPANION_FOOD_ANSWERS.length);
    expect(issuesOf((one) => one, { ...rules, food: { ...food!, range_m: 5 } })).toEqual([
      'he would not reach his friend',
    ]);
  });
});
