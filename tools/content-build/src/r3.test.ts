/**
 * R3 (docs/milestones/R3.md §4): the shipped branches, every rule of branches.ts broken once, and the trial (quest with the objective `answer`,
 * two shadows that lend an answer, the candle) over a copy of the real content.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  BRANCH_ANSWERS,
  BRANCH_LIMITS,
  branchGuideOf,
  encounterGuideOf,
  npcGuideOf,
  questCatalogOf,
  skillCatalogOf,
  SkillSchema,
  type ContentBundle,
} from '@ronnage/content-schema';
import { ANSWERS, BRANCH_WIRE_LIMITS } from '@ronnage/protocol';
import { buyUnitPrice, formOf, isJunk, sellUnitPrice } from '@ronnage/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkContent } from './index';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const BRANCHES = 'branches.yaml';
const GOES = 'encounters/shadow_goes.yaml';
const STAYS = 'encounters/shadow_stays.yaml';
const QUEST = 'quests/chapter_8.yaml';
const CANDLE = 'items/candle_of_second_thoughts.yaml';
const ALZBETA = 'npcs/keeper_alzbeta.yaml';
const RADIM = 'npcs/smith_radim.yaml';

/** The files the tests below break, as they are shipped. */
const FILES = [BRANCHES, GOES, STAYS, QUEST, CANDLE, ALZBETA, RADIM];

let dir: string;
const base = new Map<string, string>();

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ronnage-r3-'));
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  for (const file of FILES) base.set(file, await readFile(join(REAL_CONTENT, file), 'utf8'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

type Edit = readonly [file: string, from: string, to: string];
async function check(edits: readonly Edit[] = []) {
  const files = new Map(base);
  for (const [file, from, to] of edits) {
    const text = files.get(file)!;
    expect(text, file).toContain(from);
    files.set(
      file,
      text.replace(from, () => to),
    );
  }
  for (const [file, text] of files) await writeFile(join(dir, file), text, 'utf8');
  return checkContent(dir);
}
const issuesOf = async (...edits: Edit[]) =>
  (await check(edits)).issues.map(({ file, path, message }) => `${file} ${path}: ${message}`);

describe('what is shipped', () => {
  let bundle: ContentBundle;
  beforeAll(async () => {
    const result = await checkContent(REAL_CONTENT);
    if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
    ({ bundle } = result);
  });

  it('content and wire know the same answers and ranks', () => {
    expect(ANSWERS).toEqual(BRANCH_ANSWERS);
    expect(BRANCH_WIRE_LIMITS.maxRanks).toBe(BRANCH_LIMITS.maxRanks);
  });

  it('eleven skills for four branches, none of them in the list of a class', () => {
    const { classes, skills } = bundle;
    const forms = Object.values(bundle.branches!.classes).flatMap((one) =>
      BRANCH_ANSWERS.flatMap((answer) => one[answer].ranks.map(({ form }) => form)),
    );
    expect(forms).toHaveLength(12);
    expect(new Set(forms).size).toBe(11);
    const lists: readonly string[] = Object.values(classes).flatMap((cls) => cls.skills);
    for (const form of forms) {
      expect(skills[form]?.level_required, form).toBe(20);
      expect(lists, form).not.toContain(form);
    }
  });

  it('the guide of the client answers like the content', () => {
    const guide = branchGuideOf(bundle.branches);
    const now = { answer: 'go', rank: 2 } as const;
    for (const branches of [guide, bundle.branches])
      expect(formOf(branches, 'class.warden', now, 'skill.shield_knock')).toBe(
        'skill.thrown_shield',
      );
    expect(branchGuideOf(undefined)).toBeNull();
  });

  it('the catalog of the client says what only a branch does', () => {
    const { skills } = skillCatalogOf(bundle);
    expect(skills['skill.brace']!.effects).toMatchObject([{ kind: 'shield', holdsStaggerS: 1.5 }]);
    expect(skills['skill.lend_light']!.ally).toBe('weakest');
    expect(skills['skill.light_circle']!.ground?.friends).toBe(true);
    expect(skills['skill.open_wound']!.effects).toMatchObject([
      { onEndReady: ['skill.charge', 'skill.finisher', 'skill.open_wound'] },
    ]);
    expect(skills['skill.lightning']!.effects).toMatchObject([{ perRune: { max: 3 } }]);
    // One mark of the guardian is too big for the shield of Opora.
    expect(skills['skill.kept_breath']!.effects).toMatchObject([{ hpShare: 0.45 }]);
    // An old skill has none of the new fields.
    expect(Object.keys(skills['skill.rune_shield']!.effects[0]!)).toHaveLength(5);
  });
});

describe('the trial (R3.2) is only files', () => {
  it('the quest waits for the answer, two fights at one lamp lend one each', async () => {
    const result = await check();
    expect(result.issues).toEqual([]);
    if (!result.ok) return;
    const { encounters } = result.bundle;
    const lamp = encounterGuideOf(encounters).filter(({ object }) => object.model === 'old_lamp');
    expect(lamp).toMatchObject([
      { id: 'encounter.shadow_goes', lends: 'stay', freeAfter: 'quest.two_shadows' },
      { id: 'encounter.shadow_stays', lends: 'go', freeAfter: 'quest.two_shadows' },
    ]);
    expect(questCatalogOf(result.bundle)!.hints['quest.two_shadows']!.f).toEqual([
      { shape: 'point', zone: 'zone.greenhollow', x: 733.5, z: 600.5 },
    ]);
  });

  it('a question without its quest, its lamp or its candle', async () => {
    expect(
      await issuesOf(
        [BRANCHES, 'candle: item.candle_of_second_thoughts', 'candle: item.nothing'],
        [QUEST, '- { id: f, kind: answer }', '- { id: f, kind: talk, npc: npc.hermit_ignac }'],
        [GOES, 'lends: stay\n', ''],
        [STAYS, 'free_after: quest.two_shadows', 'free_after: quest.nothing'],
      ),
    ).toEqual([
      `${BRANCHES} question.quest: "quest.two_shadows" has no objective of the kind "answer"`,
      `${BRANCHES} question.candle: unknown items reference "item.nothing"`,
      `${BRANCHES} question: needs exactly one encounter that lends "stay", not 0`,
      `${STAYS} free_after: unknown quest "quest.nothing"`,
      `${CANDLE} use: consumable must define use`,
    ]);
    expect(
      await issuesOf([
        BRANCHES,
        'question: { quest: quest.two_shadows, candle: item.candle_of_second_thoughts }\n',
        '',
      ]),
    ).toEqual([
      `${CANDLE} use: consumable must define use`,
      `${QUEST} quests.0.stages.3.objectives.0.kind: nobody asks: content/branches.yaml has no question`,
    ]);
  });
});

describe('who teaches the buttons', () => {
  it('is Alžběta, who also asks the question; the client hears of her only while it is asked', async () => {
    const result = await check();
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    const { bundle } = result;
    const teachers = (source: Parameters<typeof npcGuideOf>[0]) =>
      Object.values(npcGuideOf(source).zones)
        .flat()
        .filter(({ answers }) => answers)
        .map(({ id }) => id);
    const { quest } = bundle.branches!.question!;
    expect(teachers(bundle)).toEqual([bundle.quests!.quests.find(({ id }) => id === quest)!.giver]);
    expect(teachers({ ...bundle, branches: {} })).toEqual([]);
  });

  it('somebody has to, and nobody who tempers buckles', async () => {
    expect(await issuesOf([ALZBETA, 'answers: true\n', ''])).toEqual([
      `${BRANCHES} question: nobody teaches the next buttons (\`answers: true\` of an NPC)`,
    ]);
    expect(await issuesOf([RADIM, 'buckles: true\n', 'buckles: true\nanswers: true\n'])).toEqual([
      `${RADIM} answers: whoever tempers buckles teaches no answers`,
    ]);
  });
});

describe('the candle', () => {
  it('is sold for the usual quarter, never goes in a heap, and only the lamp takes it', async () => {
    const result = await check();
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    const { items, shops, balance, branches } = result.bundle;
    const candle = items[branches!.question!.candle]!;
    expect(isJunk(candle)).toBe(false);
    // `isPrecious` of the client: the quick pick „Lektvary a jídlo“ would else sell 1 500 gold for 375 with the old draughts.
    expect(candle.rarity).toBe('rare');
    expect(candle.use).toBeUndefined();
    const sellers = Object.values(shops).filter(({ stock }) =>
      stock.some(({ item }) => item === candle.id),
    );
    expect(sellers.map(({ id }) => id)).toEqual(['shop.beacon_potions']);
    expect(buyUnitPrice(candle, sellers[0]!)).toBe(1500);
    expect(sellUnitPrice(candle, balance.shop)).toBe(375);
  });

  it('must be nothing else', async () => {
    const wrong = [`${CANDLE} type: the candle must be a consumable without use`];
    const use = 'type: consumable\nuse: { kind: restore_hp, amount: 1 }\n';
    expect(await issuesOf([CANDLE, 'type: consumable\n', use])).toEqual(wrong);
    expect(await issuesOf([CANDLE, 'type: consumable\n', 'type: material\n'])).toEqual([
      ...wrong,
      'shops/beacon_potions.yaml stock.4.item: item.candle_of_second_thoughts is a material and must not be for sale',
      'shops/beacon_potions.yaml stock.4.item: item.candle_of_second_thoughts costs 1500 and sells for 1500: must cost more than twice as much',
    ]);
  });
});

describe('rules of the branches', () => {
  it('both answers of every class, old buttons of the first page, the same prices', async () => {
    const at = `${BRANCHES} classes.class.warden.`;
    expect(
      await issuesOf(
        [BRANCHES, 'place: skill.battle_cry,', 'place: skill.charge,'],
        [BRANCHES, 'form: skill.give_back,', 'form: skill.watch_oath,'],
        [BRANCHES, 'form: skill.write_again, sp: 25000', 'form: skill.write_again, sp: 26000'],
      ),
    ).toEqual([
      `${at}stay.ranks.1.place: "skill.charge" is none of the first 8 skills of class.warden`,
      `${at}stay.ranks.2.form: "skill.watch_oath" belongs to a class or a creature already`,
      `${at}stay.deeper.0.rule: makes "skill.give_back" ready, which nobody of this branch has`,
      `${at}stay.deeper.2.form: the button of this number is "skill.watch_oath", not "skill.give_back"`,
      `${BRANCHES} classes.class.rune_mage.go.ranks: all branches have the same ranks at the same prices`,
      'skills/give_back.yaml id: skill "skill.give_back" is used by no class and no mob',
    ]);
    const mage = base.get(BRANCHES)!.indexOf('  class.rune_mage:');
    expect(
      await issuesOf([BRANCHES, base.get(BRANCHES)!.slice(mage), '']).then((issues) =>
        issues.filter((issue) => issue.startsWith(BRANCHES)),
      ),
    ).toEqual([`${BRANCHES} classes: "class.rune_mage" has no answers`]);
  });

  it('what a form makes ready somebody of the branch has', async () => {
    expect(await issuesOf([BRANCHES, 'form: skill.brace }', 'form: skill.write_again }'])).toEqual([
      `${BRANCHES} classes.class.warden.stay.ranks.0.form: makes "skill.frost_rune" ready, which nobody of this branch has`,
      `${BRANCHES} classes.class.warden.stay.ranks.0.form: makes "skill.hush_rune" ready, which nobody of this branch has`,
      `${BRANCHES} classes.class.warden.stay.ranks.0.form: makes "skill.lightning" ready, which nobody of this branch has`,
      `${BRANCHES} classes.class.warden.stay.ranks.1.form: makes "skill.brace" ready, which nobody of this branch has`,
      `${BRANCHES} classes.class.warden.stay.deeper.0.form: the button of this number is "skill.write_again", not "skill.brace"`,
      'skills/brace.yaml id: skill "skill.brace" is used by no class and no mob',
    ]);
  });

  it('P6: one rule behind each of the three buttons, at the same rising levels and prices', async () => {
    const stay = `${BRANCHES} classes.class.warden.stay.deeper`;
    // The first branch says the terms, the three others have others then.
    const others = ['class.warden.go', 'class.rune_mage.stay', 'class.rune_mage.go'].map(
      (branch) => `${BRANCHES} classes.${branch}.deeper`,
    );
    const terms = 'all branches have the same levels and prices';
    expect(await issuesOf([BRANCHES, 'level: 22', 'level: 21'])).toEqual([
      `${stay}.1.level: must be above the level of the rank before it`,
      ...others.map((at) => `${at}.1: ${terms}`),
    ]);
    expect(await issuesOf([BRANCHES, 'level: 23', 'level: 24'])).toEqual([
      `${stay}.2.level: 24 exceeds balance xp_curve.max_level`,
      ...others.map((at) => `${at}.2: ${terms}`),
    ]);
    // Behind two buttons rank 4 would be the third one, and `open_ranks: 3` would not close it.
    const third = '        - { place: skill.sweep, form: skill.give_back, sp: 50000 }\n';
    expect(await issuesOf([BRANCHES, third, ''])).toContain(
      `${stay}: needs 3 buttons and one rule for each`,
    );
  });

  it('P6: a rule has something to work on, and readies only what somebody of the branch has', async () => {
    const at = `${BRANCHES} classes.class.`;
    expect(
      await issuesOf(
        [BRANCHES, 'skills: [skill.give_back]', 'skills: [skill.give_back, skill.lightning]'],
        [
          BRANCHES,
          '{ kind: turned_pulled, stop_m: 1.5, speed_mps: 14 }',
          '{ kind: swallows_first }',
        ],
        [BRANCHES, 'from: 40,', 'from: 400,'],
        [BRANCHES, '{ kind: one_rune_is_enough }', '{ kind: stays_lit, within_m: 30 }'],
      ),
    ).toEqual([
      `${at}warden.stay.deeper.0.rule: makes "skill.lightning" ready, which nobody of this branch has`,
      `${at}warden.stay.deeper.1.rule: "swallows_first" on "skill.come_here" needs a buff with an area`,
      `${at}warden.stay.deeper.2.rule: "returned_staggers" on "skill.give_back" never gives back 400: \`per_absorbed.cap\` is 160`,
      `${at}rune_mage.go.deeper.2.rule: "stays_lit" on "skill.all_in" needs a ground with \`friends\``,
    ]);
  });

  it('shapes that mean nothing are refused', async () => {
    const read = async (name: string): Promise<Record<string, unknown>> =>
      parse(await readFile(join(REAL_CONTENT, `skills/${name}.yaml`), 'utf8')) as Record<
        string,
        unknown
      >;
    const problems = (skill: object) =>
      SkillSchema.safeParse(skill).error?.issues.map(({ message }) => message) ?? [];
    const [lend, light, come, bolt] = await Promise.all(
      ['lend_light', 'light_circle', 'come_here', 'lightning'].map(read),
    );
    const hurt = { kind: 'damage', school: 'magic', power: 1, scaling: 0 };
    expect(problems({ ...lend, target: 'enemy' })).toContain('needs target: ally');
    expect(problems({ ...light, effects: [hurt] })).toEqual([
      'damage never lands on the friends in a light',
    ]);
    expect(problems({ ...light, target: 'enemy', range_m: 5 })).toContain(
      'a light for friends lies around the caster: target self',
    );
    expect(problems({ ...come, effects: (come!.effects as object[]).slice(1) })).toEqual([
      'counts the taunt that stands before it',
    ]);
    const physical = { ...(bolt!.effects as object[])[0], school: 'physical' };
    expect(problems({ ...bolt, effects: [physical] })).toEqual(['runes are magic']);
    const exposed = { kind: 'exposed', takes: 1.3, duration_s: 8 };
    expect(problems({ ...bolt, effects: [exposed] })).toEqual([
      'exposed lands on the caster: target self',
    ]);
  });
});
