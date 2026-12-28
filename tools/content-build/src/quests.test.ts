/**
 * M6.1 (docs/milestones/M6.1.md §4): loading of content/quests and of further catalog files, limits
 * shared with the wire, every rule of `checkQuests` with a broken copy of the real content, and the
 * places the client points at.
 */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  chainOf,
  hintToward,
  QUEST_CONTENT_LIMITS,
  questCatalogOf,
  type ContentBundle,
} from '@ronnage/content-schema';
import { QUEST_LIMITS } from '@ronnage/protocol';
import { startNodeOf, type ChainFacts } from '@ronnage/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkContent, type ContentIssue } from './index';
import { unusedQuestTexts } from './quest-texts';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
let dir = '';

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ronnage-quests-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

let copies = 0;
/** Copy of the real content with some files replaced (`null` = removed). */
async function contentWith(files: Record<string, string | null>): Promise<string> {
  const copy = join(dir, String(copies++));
  await cp(REAL_CONTENT, copy, { recursive: true, filter: (src) => !src.includes('/dist') });
  for (const [file, source] of Object.entries(files)) {
    const path = join(copy, file);
    await rm(path, { recursive: true, force: true });
    if (source !== null) {
      await mkdir(join(path, '..'), { recursive: true });
      await writeFile(path, source, 'utf8');
    }
  }
  return copy;
}
async function bundleWith(files: Record<string, string | null>): Promise<ContentBundle> {
  const result = await checkContent(await contentWith(files));
  if (!result.ok) throw new Error(JSON.stringify(result.issues, null, 1));
  return result.bundle;
}
async function issuesWith(files: Record<string, string | null>): Promise<ContentIssue[]> {
  const result = await checkContent(await contentWith(files));
  return result.issues;
}

type Edit = readonly [file: string, from: string, to: string];
/** Issues of the real content with single texts replaced, as `file path: message`. */
async function issuesAfter(...edits: readonly Edit[]): Promise<string[]> {
  const files: Record<string, string> = {};
  for (const [file, from, to] of edits) {
    const source = files[file] ?? (await readFile(join(REAL_CONTENT, file), 'utf8'));
    expect(source).toContain(from);
    files[file] = source.replace(from, () => to);
  }
  const issues = await issuesWith(files);
  return issues.map(({ file, path, message }) => `${file} ${path}: ${message}`);
}

/** R2.3, P5: what is reported of the three chains of events when there are no quests at all. */
const NEEDS_QUESTS = [
  ['events.yaml', 'chains.0.steps.smoke.object'],
  ['events.yaml', 'chains.1.steps.lamps.object'],
  ['events.yaml', 'chains.2.steps.spark.object'],
];

describe('quest content', () => {
  it('has the same bounds as the wire', () => {
    expect(QUEST_CONTENT_LIMITS).toMatchObject({
      maxIdLength: QUEST_LIMITS.maxIdLength,
      maxObjectIdLength: QUEST_LIMITS.maxObjectIdLength,
      maxActive: QUEST_LIMITS.maxActive,
    });
    expect(QUEST_LIMITS.maxDone).toBeGreaterThanOrEqual(QUEST_CONTENT_LIMITS.maxQuests);
  });

  it('holds the story, side quests, boards and objects of M6.1 and of the coast (M6.3, M6.4), chapter 7 (R2.2, R2.4), the board of Ignác (R2.3), the exchange of embers (R2.4), the left hand of the ninth voice, the trial (R3), the shoals (P2 to P5), Toník (D2) and the castle (H1)', async () => {
    const { quests: content } = await bundleWith({});
    const main = content!.quests.filter((quest) => quest.category === 'main');
    expect(main).toHaveLength(24 + 5 + 1 + 7);
    expect(content!.quests).toHaveLength(65 + 6 + 4 + 5 + 4 + 1 + 1 + 7 + 16 + 1 + 4);
    expect(content!.chapters.map(({ order }) => order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(content!.boards).toHaveLength(5 + 1 + 1 + 2);
    expect(content!.boards.flatMap((board) => board.contracts)).toHaveLength(25 + 5 + 4 + 2 + 9);
    expect(content!.objects).toHaveLength(22 + 2 + 2 + 5 + 4 + 5 + 7 + 4);
  });

  it('takes a new region as one more file, with its texts in one more catalog file', async () => {
    const bundle = await bundleWith({
      'quests/zz_test.yaml': `
quests:
  - id: quest.test_region
    category: side
    min_level: 3
    giver: npc.guard_hynek
    stages:
      - objectives: [{ id: a, kind: use, object: test_stone, count: 1 }]
    rewards: { xp: 200, sp: 16, currency: 5 }
objects:
  - { id: test_stone, model: rune_glow, points: [{ x: 60, z: 140 }] }
`,
      'i18n/cs.test.yaml': `
quest.test_region:
  name: Zkušební kraj
  summary: Shrnutí.
  offer: Nabídka.
  progress: Postup.
  complete: Hotovo.
  obj: { a: Prohlédni kámen }
`,
    });
    // Behind the last file; the quest of a companion comes after all of them (`wakeCompanions`).
    expect(bundle.quests!.quests.slice(-2).map(({ id }) => id)).toEqual([
      'quest.test_region',
      'quest.somebody_along',
    ]);
    expect(bundle.i18n.cs['quest.test_region.obj.a']).toBe('Prohlédni kámen');
    const catalog = questCatalogOf(bundle)!;
    expect(catalog.hints['quest.test_region']).toEqual({
      a: [{ shape: 'point', zone: 'zone.greenhollow', x: 60, z: 140 }],
    });
  });

  it('is optional: without the folder only the chains of events miss it, and the dialogues stay valid', async () => {
    // R2.3: their fires are put out by the channel of the quests.
    const missing = await issuesWith({ quests: null });
    expect(missing.map(({ file, path }) => [file, path])).toEqual(NEEDS_QUESTS);
    const { quests: _, ...bundle } = await bundleWith({});
    expect(questCatalogOf(bundle)).toBeNull();
  });

  it('reports a broken file and an unknown quest of a dialogue', async () => {
    const chapter = await readFile(join(REAL_CONTENT, 'quests/chapter_1.yaml'), 'utf8');
    const broken = await issuesWith({
      'quests/chapter_1.yaml': chapter.replace('category: main', 'category: story'),
    });
    expect(broken.map(({ file, path }) => [file, path])).toEqual([
      ...NEEDS_QUESTS,
      ['quests/chapter_1.yaml', 'quests.0.category'],
    ]);
    const dialogue = await readFile(join(REAL_CONTENT, 'dialogues/guard_hynek.yaml'), 'utf8');
    const unknown = await issuesWith({
      'dialogues/guard_hynek.yaml': dialogue.replace('quest.ninth_voice', 'quest.gone'),
    });
    expect(unknown.map(({ message }) => message)).toEqual(['unknown quest reference "quest.gone"']);
  });

  it('refuses a text key defined in two catalog files', async () => {
    const issues = await issuesWith({ 'i18n/cs.test.yaml': 'ui.quests.title: Jinak\n' });
    expect(issues).toEqual([
      expect.objectContaining({
        file: 'i18n/cs.test.yaml',
        path: 'ui.quests.title',
        message: 'duplicate key (defined in another catalog file)',
      }),
    ]);
  });
});

describe('checkQuests', () => {
  const c1 = 'quests/chapter_1.yaml';
  const c3 = 'quests/chapter_3.yaml';
  const c6 = 'quests/chapter_6.yaml';
  const c7 = 'quests/chapter_7.yaml';
  const c8 = 'quests/chapter_8.yaml';
  const side = 'quests/side_1.yaml';
  const boards = 'quests/contracts.yaml';
  const objects = 'quests/objects.yaml';
  const rules = 'quests/rules.yaml';
  const texts = 'i18n/cs.quests.yaml';

  it('reports unknown references with file and path', async () => {
    expect(
      await issuesAfter(
        [c1, 'giver: npc.reeve_matej', 'giver: npc.nobody'],
        [c1, 'npc: npc.herbalist_vesna', 'npc: npc.no_one'],
        [c1, 'mobs: [mob.field_longear]', 'mobs: [mob.unicorn]'],
        [c1, 'object: wild_thyme', 'object: wild_rose'],
        [c1, 'area: ford', 'area: moon'],
        [c1, 'item.iron_studded_club', 'item.moon_club'],
        [c3, 'waystone: rakosna', 'waystone: moon'],
        [side, 'item: item.longear_fur', 'item: item.moon_fur'],
        [side, 'classes: [class.warden]', 'classes: [class.bard]'],
        [boards, 'npc: npc.reeve_matej', 'npc: npc.nobody'],
      ),
    ).toEqual([
      `${c1} quests.0.giver: unknown npcs reference "npc.nobody"`,
      `${c1} quests.0.stages.0.objectives.0.npc: unknown npcs reference "npc.no_one"`,
      `${c1} quests.1.stages.0.objectives.0.mobs.0: unknown mobs reference "mob.unicorn"`,
      `${c1} quests.2.stages.0.objectives.0.object: unknown quest object "wild_rose"`,
      `${c1} quests.3.stages.0.objectives.0.area: unknown area "moon"`,
      `${c1} quests.3.rewards.choice.0: unknown items reference "item.moon_club"`,
      `${c3} quests.0.stages.0.objectives.0.waystone: unknown waystone "moon"`,
      `${boards} boards.0.npc: unknown npcs reference "npc.nobody"`,
      `${side} quests.0.stages.0.objectives.0.item: unknown items reference "item.moon_fur"`,
      `${side} quests.7.classes.0: unknown classes reference "class.bard"`,
    ]);
  });

  it('reports duplicate ids, also over two files', async () => {
    expect(
      await issuesAfter(
        [side, 'id: quest.longear_pillows', 'id: quest.first_steps'],
        [boards, 'id: contract.weaver_nests', 'id: contract.wolf_watch'],
        [boards, 'id: smolna', 'id: lipovec'],
        [objects, 'id: table_runes', 'id: tower_rune'],
      ),
    ).toEqual(
      expect.arrayContaining([
        `${side} quests.0.id: duplicate id "quest.first_steps"`,
        `${boards} boards.0.contracts.1.id: duplicate id "contract.wolf_watch"`,
        `${boards} boards.1.id: duplicate id "lipovec"`,
        `${objects} objects.3.id: duplicate id "tower_rune"`,
      ]),
    );
  });

  it('R2.4: a bowl may lie in the closed ground of its own fire, if one can stand beside it', async () => {
    const bowl = '{ id: hlaska_bowl, model: fire_bowl, points: [{ x: 746, z: 603 }] }';
    // Rock of the same mountain, farther from the open top than an arm reaches.
    const inRock = bowl.replace('z: 603', 'z: 626');
    const refused = 'is not walkable or not reachable';
    expect(await issuesAfter([c7, bowl, inRock])).toEqual([
      `${c7} objects.8.points.0: (746, 626) ${refused}`,
    ]);
    expect(await issuesAfter([c7, bowl, bowl.replace('fire_bowl', 'book')])).toEqual([
      `${c7} objects.8.points.0: (746, 603) ${refused}`,
    ]);
  });

  it('refuses a giver without a place in the zone and points nobody can reach', async () => {
    const zone = 'zones/greenhollow.yaml';
    expect(
      await issuesAfter(
        [zone, '  - { npc: npc.beekeeper_miluna, x: 88, z: 86, face: { x: 84, z: 78 } }\n', ''],
        // The market well and a point outside the map.
        [objects, 'x: 206, z: 40', 'x: 60, z: 132'],
        [objects, 'x: 159.5, z: 209.5', 'x: 5000, z: 206'],
      ),
    ).toEqual([
      'npcs/beekeeper_miluna.yaml id: npc.beekeeper_miluna is not placed in any zone',
      `${objects} objects.1.points.0: (60, 132) is not walkable or not reachable`,
      `${objects} objects.2.points.0: (5000, 206) is not walkable or not reachable`,
    ]);
  });

  it('checks the objectives', async () => {
    expect(
      await issuesAfter(
        [c1, 'object: wild_thyme, count: 4', 'object: wild_thyme, count: 7'],
        [c1, 'mobs: [mob.grey_wolf], count: 6', 'mobs: [mob.greyfang_elder], count: 1'],
        // Only the invasion brings them.
        [side, 'mobs: [mob.moss_beetle]', 'mobs: [mob.ashen_whelp]'],
        [side, 'item: item.wolf_pelt,', 'item: item.ninth_voice_mace,'],
        [
          side,
          '- { id: a, kind: deliver, item: item.boar_hide, count: 5 }',
          `- { id: a, kind: deliver, item: item.boar_hide, count: 5 }
          - { id: b, kind: deliver, item: item.boar_hide, count: 5 }`,
        ],
        [
          'quests/chapter_4.yaml',
          'mobs: [mob.dusk_wolf], count: 10, near: { x: 640, z: 70 }',
          'mobs: [mob.dusk_wolf], count: 10, near: { x: 640, z: 170 }',
        ],
        [
          side,
          '- { id: a, kind: deliver, item: item.weaver_silk, count: 4 }',
          `- { id: a, kind: deliver, item: item.weaver_silk, count: 4 }
      - objectives:
          - { id: b, kind: talk, npc: npc.reeve_matej }`,
        ],
      ),
    ).toEqual([
      `${c1} quests.2.stages.0.objectives.0.count: 7 is above the 6 points of "wild_thyme"`,
      `${c1} quests.3.stages.1.objectives.0.mobs: the main line must not wait for a rare mob`,
      'quests/chapter_4.yaml quests.0.stages.0.objectives.0.near: none of the mobs lives there',
      `${side} quests.1.stages.0.objectives.0.mobs.0: mob.ashen_whelp does not spawn in any zone`,
      `${side} quests.3.stages.0.objectives.0.item: item.ninth_voice_mace is not stackable`,
      `${side} quests.3.stages.0.objectives.0.item: nothing drops or sells item.ninth_voice_mace`,
      `${side} quests.4.stages.0.objectives.1.item: item.boar_hide is already asked for in this quest`,
      `${side} quests.5.stages.0.objectives.0.kind: deliver is only allowed in the last stage (the items leave the bag there)`,
    ]);
  });

  it('checks the rewards', async () => {
    expect(
      await issuesAfter(
        [
          c1,
          'choice: [item.iron_studded_club, item.ashwood_staff]',
          'choice: [item.ashwood_staff]',
        ],
        [side, 'item: item.stoneshell_shield, qty: 1', 'item: item.stoneshell_shield, qty: 2'],
        [side, 'currency: 5\n      items: [{ item: item.mana_tonic, qty: 1 }]', 'currency: 0'],
      ),
    ).toEqual([
      `${c1} quests.3.rewards.choice: leaves nothing for class.warden`,
      `${side} quests.1.rewards: needs gold or an item (the hand-in is an inventory transaction)`,
      `${side} quests.7.rewards.items.0.qty: item.stoneshell_shield is not stackable`,
    ]);
  });

  it('checks requirements: unknown, cycle, side entrance, other class, useless level', async () => {
    const requires = 'requires: { quests: [quest.first_steps] }';
    expect(await issuesAfter([c1, requires, 'requires: { quests: [quest.gone] }'])).toEqual([
      `${c1} quests.1.requires.quests.0: unknown quest reference "quest.gone"`,
    ]);

    const cycle = await issuesAfter([c1, requires, 'requires: { quests: [quest.light_on_tower] }']);
    expect(cycle).toContain(
      `${c1} quests.1.requires.quests: quest.honey_meadow requires itself (cycle)`,
    );
    expect(cycle.every((issue) => issue.endsWith('requires itself (cycle)'))).toBe(true);

    const loose = await issuesAfter([
      c6,
      'requires: { quests: [quest.burning_cores] }',
      'requires: { quests: [quest.longear_pillows] }',
    ]);
    expect(loose).toEqual([
      `${c6} quests.2.requires: quest.black_watch does not follow from the first main quest quest.first_steps`,
      `${c6} quests.3.requires: quest.ninth_voice does not follow from the first main quest quest.first_steps`,
      ...[
        'cold_footprints',
        'man_at_the_stone',
        'what_they_burn',
        'three_things',
        'last_ember',
      ].map(
        (id, i) =>
          `${c7} quests.${i}.requires: quest.${id} does not follow from the first main quest quest.first_steps`,
      ),
      `${c8} quests.0.requires: quest.two_shadows does not follow from the first main quest quest.first_steps`,
      ...[
        'light_that_walks',
        'where_it_crosses',
        'the_order',
        'one_word',
        'who_does_not_sleep',
        'second_word',
        'last_row',
      ].map(
        (id, i) =>
          `quests/chapter_9.yaml quests.${i}.requires: quest.${id} does not follow from the first main quest quest.first_steps`,
      ),
    ]);

    // Chapter 2 opens for the mage anyway through `or_level`.
    const other = await issuesAfter([c1, requires, `${requires}\n    classes: [class.warden]`]);
    expect(other).toEqual(
      [2, 3, 4, 5].map((i) => `${c1} quests.${i}.requires.quests: never opens for class.rune_mage`),
    );

    expect(await issuesAfter([c3, 'or_level: 9', 'or_level: 8'])).toEqual([
      `${c3} quests.0.requires.or_level: 8 must be above min_level 8, else the predecessors never matter`,
    ]);
  });

  it('checks the chapters and that the story varies', async () => {
    const c9 = 'quests/chapter_9.yaml';
    expect(await issuesAfter([c9, 'order: 9', 'order: 10'])).toEqual([
      `${c9} chapters.0.order: chapter orders must be unique and gapless from 1: expected 9`,
    ]);
    expect(
      await issuesAfter([
        c7,
        '- { id: who_fed_the_fire, order: 7 }',
        '- { id: who_fed_the_fire, order: 7 }\n  - { id: runes_again, order: 10 }',
      ]),
    ).toEqual([
      `${c7} chapters.1: i18n key "quest_chapter.runes_again.name" is missing in i18n/cs.yaml`,
      `${c7} chapters.1: chapter "runes_again" has no quest`,
    ]);
    expect(await issuesAfter([c1, 'chapter: runes', 'chapter: rune'])).toContain(
      `${c1} quests.0.chapter: unknown chapter "rune"`,
    );
    const c2 = 'quests/chapter_2.yaml';
    const more = '- { id: b, kind: kill, mobs: [mob.russet_fox], count: 1 }';
    expect(
      await issuesAfter(
        [c2, 'waystone: paseky }', `waystone: paseky }\n          ${more}`],
        [c2, 'area: stone_table }', `area: stone_table }\n          ${more.replace('b,', 'c,')}`],
        [
          c2,
          '- { id: a, kind: kill, mobs: [mob.heath_hornet], count: 8 }',
          '- { id: a, kind: visit, area: vista_valley }',
        ],
        [
          c2,
          '- { id: b, kind: kill, mobs: [mob.heath_viper], count: 6, near: { x: 70, z: 405 } }',
          `- { id: b, kind: kill, mobs: [mob.heath_viper], count: 6 }
          - { id: c, kind: use, object: table_runes, count: 1 }`,
        ],
        [
          texts,
          'quest.light_under_water:\n',
          "quest.song_of_nine.obj: { a: 'Vylez', c: 'Sáhni' }\nquest.light_under_water:\n",
        ],
      ),
    ).toEqual([
      `${c2} chapters.0: every main quest of chapter "nine_stones" asks for kills`,
      `${c2} quests.3.stages: same objective kinds as quest.stone_table right before it (visit, kill, use)`,
    ]);
  });

  it('checks boards, rules and levels', async () => {
    expect(
      await issuesAfter(
        [rules, 'max_active: 20', 'max_active: 4'],
        [rules, 'Europe/Prague', 'Europe/Lipovec'],
        [boards, 'max_level: 9', 'max_level: 3'],
        [boards, 'max_level: 23', 'max_level: 24'],
        [side, 'min_level: 10', 'min_level: 30'],
      ),
    ).toEqual([
      `${boards} boards.0.contracts.3.min_level: 4 is above max_level 3: never offered`,
      `${boards} boards.4.max_level: 24 is above the level cap 23`,
      `${rules} daily.timezone: unknown IANA time zone "Europe/Lipovec"`,
      `${rules} daily.max_per_day: 5 is above max_active (4)`,
      `${side} quests.18.min_level: 30 is above the level cap 23`,
    ]);
  });

  it('holds at most as many quests as the log message carries', async () => {
    const quests = Array.from(
      { length: QUEST_CONTENT_LIMITS.maxQuests },
      (_, i) => `  - id: quest.many_${i}
    category: side
    min_level: 1
    giver: npc.guard_hynek
    stages: [{ objectives: [{ id: a, kind: waystone, waystone: hvozd }] }]
    rewards: { xp: 1, sp: 1, currency: 1 }`,
    );
    const issues = await issuesWith({ 'quests/zz_many.yaml': `quests:\n${quests.join('\n')}\n` });
    expect(issues[0]?.message).toMatch(/^\d+ quests, at most 200 fit the quest log message$/);
  });

  it('checks the texts: missing, too long, with arguments; an ownerless one only warns', async () => {
    expect(
      await issuesAfter(
        [texts, "name: 'Vlci za brodem'", `name: '${'V'.repeat(41)}'`],
        [texts, "    a: 'Přejdi brod přes potok'", "    z: 'Přejdi brod přes potok'"],
        [
          texts,
          "contract.wolf_watch.name: 'Vlčí hlídka'",
          "contract.wolf_watc.name: 'Vlčí hlídka'",
        ],
        [texts, "complete: 'Pevné jako struna.", "complete: '{name}, pevné jako struna."],
      ),
    ).toEqual([
      `${c1} quests.3: "quest.wolves_beyond_ford.name" has 41 characters in i18n/cs.yaml (max 40)`,
      `${c1} quests.3: i18n key "quest.wolves_beyond_ford.obj.a" is missing in i18n/cs.yaml`,
      `${boards} boards.0.contracts.0: i18n key "contract.wolf_watch.name" is missing in i18n/cs.yaml`,
      `${side} quests.5: "quest.silk_bandages.complete" in i18n/cs.yaml uses {name}, quest texts get no values`,
    ]);

    const real = await bundleWith({});
    expect(unusedQuestTexts(real.quests, real.i18n.cs, real.companions)).toEqual([]);
    const slice = await bundleWith({ [boards]: null });
    expect(unusedQuestTexts(slice.quests, slice.i18n.cs, slice.companions)).toHaveLength(50);
    expect(unusedQuestTexts(undefined, { 'quest.a.name': 'A', 'ui.b': 'B' })).toEqual([
      'quest.a.name',
    ]);
  });
});

describe('hints of the quest catalog', () => {
  it('point at the grounds of the wanted mobs: the visited place, then many mobs near the giver', async () => {
    const { hints } = questCatalogOf(await bundleWith({}))!;
    const placesOf = (id: string, objective: string) =>
      hints[id]?.[objective]?.map((hint) =>
        'radius' in hint ? [hint.x, hint.z, hint.radius] : [],
      );

    // Medová louka has seven, the field by the gate three, the one south of the town four.
    expect(placesOf('quest.honey_meadow', 'a')).toEqual([
      [83, 76, 18],
      [107, 127, 5],
      [47, 180, 4],
    ]);
    // The toads by the bridge, not the crowd at the far shore of the lake.
    expect(placesOf('quest.creaking_bridge', 'a')).toContainEqual([458, 536, 12]);
    // The peaceful croakers beside the settlement, not the aggressive toads of the bog.
    expect(placesOf('quest.midnight_choir', 'a')?.slice(0, 2)).toEqual([
      [176, 632, 12],
      [122, 578, 12],
    ]);
    // The pack at the bottom comes before the larger ones of the plain, the arch before the vale.
    expect(placesOf('quest.ninth_voice', 'b')?.[0]).toEqual([900, 901, 20]);
    expect(placesOf('quest.great_arch', 'a')?.[0]).toEqual([561, 861, 33]);
    // A rare mob: where it may take the place of another one.
    expect(placesOf('quest.ash_lord_hunt', 'a')).toEqual([[900, 901, 20]]);
  });

  it('lead first to the ground the words of the quest name (`near`), not to the one nearest to the giver', async () => {
    const { hints } = questCatalogOf(await bundleWith({}))!;
    for (const [id, objective, x, z] of [
      // Beside the boat in the south-west, right beside the coach.
      ['quest.lost_patrol_boat', 'b', 228, 1960],
      ['quest.coach_in_sand', 'b', 192, 1608],
      // West of the boars.
      ['quest.road_belongs_to_people', 'b', 415, 216],
      // The western side of the hill.
      ['quest.song_of_nine', 'b', 70, 405],
      ['quest.vipers_on_path', 'a', 70, 405],
      // The north of the forest.
      ['quest.into_dusk', 'a', 640, 70],
    ] as const) {
      expect(hints[id]![objective]![0], id).toMatchObject({ shape: 'circle', x, z });
      expect(hints[id]![objective], id).toHaveLength(3);
    }
  });

  it('lead to what drops the item often enough at the level, nearest to the giver first', async () => {
    const bundle = await bundleWith({});
    const { hints } = questCatalogOf(bundle)!;
    // Piglets by the west wall; the farther ones of the hollow are not among the three nearest.
    expect(hints['quest.boar_hides']?.a?.[0]).toMatchObject({ x: 13, z: 128, radius: 5 });
    for (const [id, giver] of [
      ['quest.quiet_fur', 'npc.ranger_borek'],
      ['contract.shell_order', 'npc.armourer_johana'],
    ] as const) {
      const from = bundle.zones['zone.greenhollow']!.npcs.find(({ npc }) => npc === giver)!;
      const gaps = hints[id]!.a!.map((hint) =>
        'radius' in hint ? Math.hypot(hint.x - from.x, hint.z - from.z) - hint.radius : 0,
      );
      expect(gaps).toEqual([...gaps].sort((a, b) => a - b));
      expect(gaps).toHaveLength(3);
    }
  });

  it('show a camp of pairs as one ground with everybody in it: main camp first, then the farther ones (R2.2)', async () => {
    const { hints } = questCatalogOf(await bundleWith({}))!;
    const camps = [
      [672, 656, 10],
      [948, 1004, 8],
      [660, 983, 9],
    ];
    const { b: beaten, c: scarves } = hints['quest.man_at_the_stone']!;
    for (const places of [beaten!, scarves!]) {
      const shown = places.map((hint) => ('radius' in hint ? [hint.x, hint.z, hint.radius] : []));
      expect(shown).toEqual(expect.arrayContaining(camps));
      expect(shown[0]).toEqual(camps[0]);
    }
    // Whoever fights the second pair is where the quest wants him, not on the way back to the first one.
    expect(hintToward(beaten!, { x: 666, z: 662 })).toBe(beaten![0]);
    expect(hintToward(beaten!, { x: 662, z: 990 })).toMatchObject({ x: 660, z: 983 });
  });

  it('say who it is when the person of a talk walks, so the client can follow (M6.5)', async () => {
    const bundle = await bundleWith({});
    const talks = bundle.quests!.quests.flatMap(({ id, stages }) =>
      stages.flatMap(({ objectives }) =>
        objectives.flatMap((goal) => (goal.kind === 'talk' ? [{ id, goal }] : [])),
      ),
    );
    const { npcs } = bundle.zones['zone.greenhollow']!;
    const stands = ({ goal }: (typeof talks)[number]) =>
      npcs.some(({ npc, route }) => npc === goal.npc && !route);
    const { id, goal } = talks.find(stands)!;
    const hint = () => questCatalogOf(bundle)!.hints[id]![goal.id]![0];
    expect(hint()).not.toHaveProperty('npc');
    const person = npcs.find(({ npc }) => npc === goal.npc)!;
    // Only that there is a route counts.
    person.route = {} as NonNullable<typeof person.route>;
    const { x, z } = person;
    expect(hint()).toEqual({ shape: 'point', zone: 'zone.greenhollow', x, z, npc: goal.npc });
  });

  it('show one place of somebody who stands elsewhere after a quest, and say who it is (P4)', async () => {
    const { hints } = questCatalogOf(await bundleWith({}))!;
    // Kašpar sits at the stone; beside his brother he comes two quests later, and nobody may know before.
    expect(hints['quest.who_does_not_sleep']!.b).toEqual([
      { shape: 'point', zone: 'zone.greenhollow', x: 338, z: 1948, npc: 'npc.sleepless_kaspar' },
    ]);
  });

  it('the direction shown: the ground the character stands in, else the one the quest means', () => {
    const circle = (x: number, z: number, radius: number) =>
      ({ shape: 'circle', zone: 'zone.a', x, z, radius }) as const;
    const point = (x: number, z: number) => ({ shape: 'point', zone: 'zone.a', x, z }) as const;
    const grounds = [circle(100, 0, 20), circle(20, 0, 5)];
    expect(hintToward(grounds, { x: 0, z: 0 })).toBe(grounds[0]);
    expect(hintToward(grounds, { x: 24, z: 0 })).toBe(grounds[1]);
    const rects = [
      { shape: 'rect', zone: 'zone.a', x: 50, z: 50, width: 10, depth: 10 } as const,
      { shape: 'rect', zone: 'zone.a', x: 0, z: 0, width: 10, depth: 10 } as const,
    ];
    expect(hintToward(rects, { x: 20, z: 20 })).toBe(rects[0]);
    expect(hintToward(rects, { x: 5, z: 10 })).toBe(rects[1]);
    const points = [point(100, 0), point(20, 0), point(-30, 0)];
    expect(hintToward(points, { x: 0, z: 0 })).toBe(points[1]);
    expect(hintToward([], { x: 0, z: 0 })).toBeNull();
  });

  it('every objective of the real content leads somewhere', async () => {
    const bundle = await bundleWith({});
    const { hints } = questCatalogOf(bundle)!;
    // Embers lie nowhere, only the contracts of the very person who wants them give any: the way leads to him, and every place where
    // somebody may look says it (feedback of 26 December: „není dostatečně řečeno, kde seženu ten tyrkysový uhlík“).
    const [board] = bundle.quests!.boards.filter(({ npc }) => npc === 'npc.hermit_ignac');
    const ignac = bundle.zones['zone.greenhollow']!.npcs.find(({ npc }) => npc === board!.npc)!;
    const say = (key: string) => bundle.i18n.cs[key]!;
    const amounts = board!.contracts.map(({ id, rewards }) => ({
      name: say(`${id}.name`),
      id,
      qty: rewards.items![0]!.qty,
    }));
    const NUMBERS = ['nula', 'jeden', 'dva', 'tři', 'čtyři', 'pět'];
    const thing = say(bundle.items['item.turquoise_ember']!.description_key!);
    expect(thing).toContain('Ignác');
    for (const { name, id, qty } of amounts) {
      expect(thing).toContain(`${name} ${NUMBERS[qty]!}`);
      expect(say(`${id}.summary`)).toContain(`${NUMBERS[qty]!} tyrkysové uhlíky`);
    }
    const embers = bundle.quests!.quests.filter(({ id }) => id.startsWith('quest.embers_for_'));
    expect(embers).toHaveLength(4);
    for (const { id } of embers) {
      const { x, z } = ignac;
      expect(hints[id], id).toEqual({ a: [{ shape: 'point', zone: 'zone.greenhollow', x, z }] });
      expect(say(`${id}.obj.a`)).toContain('z Ignácových zakázek');
      expect(say(`${id}.summary`)).toMatch(/zakáz/);
      expect(say(`${id}.offer`)).toMatch(/zakáz/);
      for (const { name, qty } of amounts) {
        expect(say(`${id}.progress`)).toContain(`${name} ${NUMBERS[qty]!}`);
      }
      expect(bundle.i18n.cs[`${id}.progress`]).toContain('Ignácovy denní zakázky');
      const spoken = Object.entries(bundle.i18n.cs).filter(([key]) => key.startsWith(`${id}.`));
      for (const [key, text] of spoken) expect([...text].length, key).toBeLessThanOrEqual(240);
    }
    for (const [id, own] of Object.entries(hints)) {
      for (const [objective, places] of Object.entries(own)) {
        expect(places.length, `${id} ${objective}`).toBeGreaterThan(0);
        if (places[0]?.shape === 'circle') expect(places.length).toBeLessThanOrEqual(3);
      }
    }
  });

  it('R2.4: after chapter 7 nobody says how quiet it is while „Cizí oheň“ burns', async () => {
    const { dialogues, events } = await bundleWith({});
    const chain = chainOf(events, 'event.foreign_fire')!;
    const states: ChainFacts[] = [
      ...Object.keys(chain.steps).map((step) => ({ step, aftermath: null })),
      { step: null, aftermath: 'smother' },
    ];
    const nodeOf = (person: string, state?: ChainFacts) =>
      startNodeOf(dialogues[`dialogue.${person}`]!, {
        level: 20,
        classId: 'class.warden',
        firstVisit: false,
        questsDone: new Set(['quest.black_watch', 'quest.ninth_voice', 'quest.last_ember']),
        ...(state && { events: new Map([[chain.id, state]]) }),
      });
    // „Dneska nic nehoří“ and „normální, obyčejná tma“.
    for (const person of ['alchemist_oldrich', 'soldier_bela']) {
      expect(nodeOf(person), person).toBe('ember');
      expect(nodeOf(person, { step: null, aftermath: 'quiet_night' }), person).toBe('ember');
      for (const state of states)
        expect(nodeOf(person, state), `${person} ${JSON.stringify(state)}`).not.toBe('ember');
    }
  });

  it('„Oči na hřebeni“ names the place where the viewpoint is (it moved in M6.4)', async () => {
    const { zones, i18n } = await bundleWith({});
    const texts = i18n.cs;
    const zone = zones['zone.greenhollow']!;
    const { rect } = zone.areas.find(({ id }) => id === 'vista_ridge')!;
    const stone = zone.waystones!.find(({ id }) => id === 'sedlo')!;
    const away = Math.hypot(rect.x + rect.width / 2 - stone.x, rect.z + rect.depth / 2 - stone.z);
    expect(texts['quest.two_views.progress']).toContain('hned nad Sedlem');
    expect(away).toBeLessThan(80);
  });
});
