/**
 * Bands of the quest rewards (docs/milestones/M6.1.md §12, §15) over the real content. They hold per
 * content pack (§12.2): the inland story of M6.1 is one pack, a later regional file
 * (`content/quests/coast.yaml`) brings its own bands; the rules for a single quest hold for all. The third pack are the shoals with
 * the levels 20 to 23 (docs/milestones/T2.md §8). What was written for the cap of 20 stays without XP, by name (`FOR_THE_OLD_CAP`).
 */
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import {
  chainOf,
  type ClassId,
  type ContentBundle,
  type Quest,
  type QuestsContent,
} from '@ronnage/content-schema';
import { contractsOfDay, nextMainQuest, rewardChoice, sellUnitPrice } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { goldPerHour, goldPerLevel, wearable } from './economy';
import { choiceQuality, comparePieces, goodsValue, paceOf, potionsValue } from './quest-economy';

const CONTENT_DIR = resolve(import.meta.dirname, '../../../content');
const CLASSES = ['class.warden', 'class.rune_mage'] as const;
/** Files of the inland pack, of the coast (M6.3, its two regions M6.4) and of the shoals (T2). */
const INLAND = /^(chapter_[1-8]|side_\d+|contracts)\.yaml$/;
const COAST = /^coast(_west|_east)?\.yaml$/;
const SHOALS = /^(chapter_9|shoals)\.yaml$/;
/** The cap until the shoals came: the inland pack and the coast carry the levels below it, the shoals the ones from here on. */
const OLD_CAP = 20;
const CHAPTERS_OF_OLD_CAP: readonly string[] = ['who_fed_the_fire', 'when_it_gets_dark'];
/** The one level these have is a level like others now, but they were paid with gold and gear alone, and so they stay. */
const FOR_THE_OLD_CAP: readonly string[] = [
  'quest.cold_footprints',
  'quest.man_at_the_stone',
  'quest.what_they_burn',
  'quest.three_things',
  'quest.last_ember',
  'quest.two_shadows',
  'quest.embers_for_boots',
  'quest.embers_for_gloves',
  'quest.embers_for_leggings',
  'quest.embers_for_head',
  'contract.kept_flame',
];
const PEARL = 'item.sea_pearl';

let content: ContentBundle;
let quests: QuestsContent;
/** Quests of the inland pack, of the coast and of the shoals. */
let inland: Quest[];
let coast: Quest[];
let shoals: Quest[];

beforeAll(async () => {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  content = result.bundle;
  if (!content.quests) throw new Error('no quests');
  quests = content.quests;
  const packOf = async (files: RegExp): Promise<Quest[]> => {
    const ids = new Set<string>();
    for (const file of await readdir(resolve(CONTENT_DIR, 'quests'))) {
      if (!files.test(file)) continue;
      const yaml = await readFile(resolve(CONTENT_DIR, 'quests', file), 'utf8');
      for (const match of yaml.matchAll(/\bid: (quest\.[a-z0-9_]+)/g)) ids.add(match[1]!);
    }
    return quests.quests.filter((quest) => ids.has(quest.id));
  };
  inland = await packOf(INLAND);
  coast = await packOf(COAST);
  shoals = await packOf(SHOALS);
});

const share = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);
const objectivesOf = (quest: Quest) => quest.stages.flatMap((stage) => stage.objectives);
const percent = (value: number) => `${(100 * value).toFixed(1)} %`;
/** What costs pearls pays none of the usual rewards. */
const costsPearls = (quest: Quest) =>
  objectivesOf(quest).some((one) => one.kind === 'deliver' && one.item === PEARL);
/** The levels the first two packs carry. */
const oldPace = (played: Quest[], classId: ClassId) =>
  paceOf(content, played, classId).slice(0, OLD_CAP - 1);

describe('pace (M6.1.md §12.1)', () => {
  it('has the 65 quests of the story and its regions, five of chapter 7 (R2.2, R2.4) and the trial (R3)', () => {
    expect(inland.filter((quest) => quest.category === 'main')).toHaveLength(24 + 5 + 1);
    expect(inland.filter((quest) => quest.category === 'side')).toHaveLength(41);
  });

  it.each(CLASSES)('%s: quests carry every level and never replace the hunting', (classId) => {
    const everyday = inland.filter((quest) => !quest.rare_hunt && !quest.group);
    const table = (played: Quest[]) => {
      const pace = oldPace(played, classId);
      const xp = pace.reduce(
        (sum, level) => ({ q: sum.q + level.questXp, all: sum.all + level.questXp + level.killXp }),
        { q: 0, all: 0 },
      );
      return {
        shares: pace.map((level) => share(level.questXp, level.questXp + level.killXp)),
        extra: pace.map((level) => level.extraKills),
        total: share(xp.q, xp.all),
      };
    };
    const story = table(inland.filter((quest) => quest.category === 'main'));
    const all = table(everyday);
    const summary =
      `${classId}: ${percent(all.total)} of all XP, per level ` +
      `${all.shares.map((value) => (100 * value).toFixed(0)).join(' ')}; extra kills ` +
      all.extra.join(' ');

    all.shares.forEach((value, i) => {
      expect(value, `level ${i + 1}: ${summary}`).toBeGreaterThanOrEqual(0.1);
      expect(value, `level ${i + 1}: ${summary}`).toBeLessThanOrEqual(0.75);
    });
    expect(all.total, summary).toBeGreaterThanOrEqual(0.3);
    expect(all.total, summary).toBeLessThanOrEqual(0.45);
    // A newcomer who only follows the story never hunts long for the next step of chapter 1 (§20).
    expect(story.extra.slice(0, 4).reduce((sum, n) => sum + n, 0)).toBeLessThan(25);
    // No level is a wall of hunting.
    expect(Math.max(...all.extra)).toBeLessThanOrEqual(80);
  });

  it('every single reward keeps the rule for new quests; SP are a twelfth of the XP', () => {
    const table = content.balance.progression.xp_to_next;
    const broken: string[] = [];
    const check = (id: string, level: number, xp: number, min: number, max: number) => {
      // Rewards are rounded amounts: half a percent (or 10 XP) of grace.
      const needed = table[level - 1]!;
      const grace = Math.max(10, needed * 0.005);
      if (xp < needed * min - grace || xp > needed * max + grace) {
        broken.push(`${id}: ${xp} XP = ${percent(xp / needed)} of level ${level}`);
      }
    };
    for (const quest of quests.quests) {
      const { id, min_level: level, rewards, category, group } = quest;
      const early = level < 5;
      if (FOR_THE_OLD_CAP.includes(id) || costsPearls(quest)) {
        if (rewards.xp !== 0) broken.push(`${id}: ${rewards.xp} XP`);
        continue;
      }
      if (category === 'main') {
        check(id, level, rewards.xp, early ? 0.4 : 0.17, early ? 1.2 : 0.28);
      } else {
        check(id, level, rewards.xp, early ? 0.14 : 0.08, group ? 0.28 : early ? 0.6 : 0.18);
      }
    }
    for (const { id, min_level: level, rewards } of quests.boards.flatMap((b) => b.contracts)) {
      if (FOR_THE_OLD_CAP.includes(id)) continue;
      check(id, level, rewards.xp, 0.04, 0.05);
    }
    const all = [...quests.quests, ...quests.boards.flatMap((board) => board.contracts)];
    for (const { id, rewards } of all) {
      if (Math.abs(rewards.sp - rewards.xp / 12) > 1) broken.push(`${id}: ${rewards.sp} SP`);
    }
    expect(broken).toEqual([]);
  });
});

describe('chapter 7 (R2.2 and R2.4, docs/milestones/R2.md §14.2, §27.2)', () => {
  const CAP_BEFORE = 19;
  const chapter = () => quests.quests.filter((quest) => quest.chapter === 'who_fed_the_fire');

  it('is for the cap of its time, one after the other behind the ninth voice, and gives no XP', () => {
    let before = 'quest.ninth_voice';
    expect(chapter()).toHaveLength(5);
    for (const { id, min_level, requires, rewards } of chapter()) {
      expect([min_level, requires?.quests, requires?.or_level], id).toEqual([
        OLD_CAP,
        [before],
        undefined,
      ]);
      expect([rewards.xp, rewards.sp], id).toEqual([0, 0]);
      before = id;
    }
  });

  it('pays like the quests of the level before: gold under 30 %, potions under 20 % of its income', () => {
    // It was the cap, there was no level to earn: the last one before it stays the measure.
    const income = goldPerLevel(content, CAP_BEFORE);
    const sum = (of: (quest: Quest) => number) => chapter().reduce((total, q) => total + of(q), 0);
    const gold = sum((q) => q.rewards.currency - goodsValue(content, objectivesOf(q))) / income;
    const potions = sum((q) => potionsValue(content, q.rewards)) / income;
    expect(gold, percent(gold)).toBeGreaterThan(0.1);
    expect(gold, percent(gold)).toBeLessThanOrEqual(0.3);
    expect(potions, percent(potions)).toBeLessThanOrEqual(0.2);
  });
});

describe('chapter 8, the trial (docs/milestones/R3.md §5)', () => {
  const chapter = () => quests.quests.filter((quest) => quest.chapter === 'when_it_gets_dark');

  it('is one quest for the cap of its time behind the last ember: no XP, no SP, the candle and gold like a quest of chapter 7', () => {
    expect(chapter().map(({ id }) => id)).toEqual(['quest.two_shadows']);
    const [{ min_level, requires, rewards, classes, stages }] = chapter() as [Quest];
    expect([min_level, requires?.quests, classes]).toEqual([
      OLD_CAP,
      ['quest.last_ember'],
      undefined,
    ]);
    expect([rewards.xp, rewards.sp, rewards.choice]).toEqual([0, 0, undefined]);
    const before = quests.quests.filter((quest) => quest.chapter === 'who_fed_the_fire');
    const paid = before.map((quest) => quest.rewards.currency);
    expect(rewards.currency).toBeGreaterThanOrEqual(Math.min(...paid));
    expect(rewards.currency).toBeLessThanOrEqual(Math.max(...paid));
    // Whoever sells the candle instead of keeping it earns less than from the dearest quest before.
    const candle = content.items[content.branches!.question!.candle]!;
    expect(rewards.items).toEqual([{ item: candle.id, qty: 1 }]);
    expect(sellUnitPrice(candle, content.balance.shop)).toBeLessThan(rewards.currency);
    // It asks for no kill and for nothing out of the bag.
    const kinds = stages.flatMap(({ objectives }) => objectives.map(({ kind }) => kind));
    expect(kinds).toEqual(['talk', 'talk', 'visit', 'encounter', 'encounter', 'answer']);
  });

  it('the free fights at the lamp earn nothing', () => {
    for (const { lends, mob } of Object.values(content.encounters!)) {
      if (lends === undefined) continue;
      const { xp, sp, drop_table } = content.mobs[mob]!;
      expect([xp, sp, drop_table], mob).toEqual([0, 0, undefined]);
    }
  });
});

describe('the coast on top of it (M6.3.md §5.3)', () => {
  it('has ten side quests, the letter first', () => {
    expect(coast).toHaveLength(6 + 4);
    expect(coast.every((quest) => quest.category === 'side')).toBe(true);
    expect(coast.find(({ min_level }) => min_level < 5)!.id).toBe('quest.letter_to_port');
    expect(coast.filter(({ group }) => group).map(({ id }) => id)).toEqual([
      'quest.storm_on_cliffs',
    ]);
  });

  it.each(CLASSES)('%s: with both packs quests still never replace the hunting', (classId) => {
    const pace = oldPace(
      [...inland, ...coast].filter((quest) => !quest.rare_hunt && !quest.group),
      classId,
    );
    const shares = pace.map((level) => share(level.questXp, level.questXp + level.killXp));
    const total = share(
      pace.reduce((sum, level) => sum + level.questXp, 0),
      pace.reduce((sum, level) => sum + level.questXp + level.killXp, 0),
    );
    const summary = `${percent(total)} of all XP, per level ${shares.map(percent).join(' ')}`;
    // Level 5 is full of quests already (70 %); the letter lifts it to 77 % for somebody who does them all.
    expect(Math.max(...shares), summary).toBeLessThanOrEqual(0.8);
    expect(total, summary).toBeLessThanOrEqual(0.45);
  });

  it('brings little gold and few potions of its own', () => {
    for (const [level, own] of Map.groupBy(coast, (quest) => quest.min_level)) {
      const income = goldPerLevel(content, level);
      const gold = own.reduce(
        (sum, quest) => sum + quest.rewards.currency - goodsValue(content, objectivesOf(quest)),
        0,
      );
      expect(gold / income, `gold at level ${level}`).toBeLessThanOrEqual(0.1);
      if (level < 8) continue;
      const potions = own.reduce((sum, quest) => sum + potionsValue(content, quest.rewards), 0);
      expect(potions / income, `potions at level ${level}`).toBeLessThanOrEqual(0.1);
    }
  });
});

describe('who starts where (M6.1.md §11)', () => {
  it.each([
    [1, 'quest.first_steps'],
    [9, 'quest.light_under_water'],
    [12, 'quest.into_dusk'],
    [20, 'quest.ash_in_wind'],
  ])('a level %i character without quests goes on with %s', (level, id) => {
    for (const classId of CLASSES) {
      const who = {
        level,
        classId,
        done: new Set<string>(),
        active: new Map(),
        day: '',
        doneToday: new Set<string>(),
        acceptedToday: 0,
      };
      expect(nextMainQuest(quests, who)?.id).toBe(id);
    }
  });
});

describe('gold and potions (M6.1.md §12.2)', () => {
  /** Per level: what the quests of the pack bring to one class, as a share of a level's income. */
  const perLevel = (value: (quest: Quest) => number, from: number) =>
    CLASSES.flatMap((classId) =>
      content.balance.progression.xp_to_next.flatMap((_, i) => {
        const level = i + 1;
        if (level < from) return [];
        const sum = [...inland, ...shoals]
          // Chapters 7 and 8 have a band of their own above: nobody levels by them.
          .filter(({ chapter }) => !CHAPTERS_OF_OLD_CAP.includes(chapter ?? ''))
          .filter((quest) => quest.min_level === level)
          .filter((quest) => !quest.classes || quest.classes.includes(classId))
          .reduce((total, quest) => total + value(quest), 0);
        return [{ classId, level, share: sum / goldPerLevel(content, level) }];
      }),
    );
  const report = (rows: ReturnType<typeof perLevel>) =>
    rows.map((row) => `${row.classId} ${row.level}: ${percent(row.share)}`);

  it('gold stays under 30 % of what a level earns by hunting, from level 3', () => {
    const rows = perLevel(
      (quest) => quest.rewards.currency - goodsValue(content, objectivesOf(quest)),
      3,
    );
    expect(report(rows.filter((row) => row.share > 0.3))).toEqual([]);
  });

  it('potions stay under 20 % of it at shop price, from level 8', () => {
    const rows = perLevel((quest) => potionsValue(content, quest.rewards), 8);
    expect(report(rows.filter((row) => row.share > 0.2))).toEqual([]);
  });

  it('nobody loses by handing goods in: at least 1.25 times their sale value', () => {
    const offers = [
      ...quests.quests.map((quest) => ({ ...quest, objectives: objectivesOf(quest) })),
      ...quests.boards
        .flatMap((board) => board.contracts)
        .map((contract) => ({ ...contract, objectives: [contract.objective] })),
    ].map(({ id, rewards, objectives }) => ({
      id,
      ratio: rewards.currency / goodsValue(content, objectives),
    }));
    const paid = offers.filter(({ ratio }) => Number.isFinite(ratio));
    expect(paid.length).toBeGreaterThan(15);
    expect(paid.filter(({ ratio }) => ratio < 1.25)).toEqual([]);
  });
});

describe('contracts (M6.1.md §3 rule 6)', () => {
  /** Two a day: Ignác both of his; Čeněk, so that his and the three of Háta are the five one may take. */
  const TWO_A_DAY = ['ignac_board', 'cenek_board'];

  it('every board offers three a day (Ignác and Čeněk two) and every contract comes up within 60 days', () => {
    for (const board of quests.boards) {
      const seen = new Set<string>();
      for (let n = 0; n < 60; n++) {
        const [month, date] = [1 + Math.floor(n / 30), 1 + (n % 30)];
        const day = `2027-0${month}-${String(date).padStart(2, '0')}`;
        const offered = contractsOfDay(board, day).map((contract) => contract.id);
        expect(offered).toHaveLength(TWO_A_DAY.includes(board.id) ? 2 : 3);
        for (const id of offered) seen.add(id);
      }
      expect(seen.size, board.id).toBe(board.contracts.length);
    }
  });
});

describe('the board of Ignác (R2.3, docs/milestones/R2.md §20.2)', () => {
  const EMBER = 'item.turquoise_ember';

  it('holds exactly what a day offers: the chain and the guardian', () => {
    const board = quests.boards.find(({ id }) => id === 'ignac_board')!;
    expect(board.npc).toBe('npc.hermit_ignac');
    expect(board.contracts).toHaveLength(board.per_day);
    const [fire, guardian] = board.contracts;
    expect(fire).toMatchObject({
      id: 'contract.foreign_fire',
      min_level: chainOf(content.events, 'event.foreign_fire')!.min_level,
      // Any step, any end: a lost evening counts too.
      objective: { kind: 'event', event: 'event.foreign_fire', outcome: 'any' },
      rewards: { items: [{ item: EMBER, qty: 2 }] },
    });
    // R2.4: the same fight as in the last quest. For the last level of its time, so there is no XP to give.
    expect(guardian).toMatchObject({
      id: 'contract.kept_flame',
      min_level: OLD_CAP,
      objective: { kind: 'encounter', encounter: 'encounter.kept_flame' },
      rewards: { xp: 0, sp: 0, items: [{ item: EMBER, qty: 3 }] },
    });
  });

  it('is the only source of the turquoise ember, and nobody buys it', () => {
    const rewards = [
      ...quests.quests.map(({ id, rewards: own }) => ({ id, own })),
      ...quests.boards.flatMap((b) => b.contracts.map(({ id, rewards: own }) => ({ id, own }))),
    ];
    const giving = rewards.filter(({ own }) => own.items?.some(({ item }) => item === EMBER));
    expect(giving.map(({ id }) => id)).toEqual(['contract.foreign_fire', 'contract.kept_flame']);
    const dropped = Object.values(content.drop_tables)
      .flatMap((table) => table.groups.flatMap((group) => group.items))
      .map((entry) => entry.item);
    const sold = Object.values(content.shops).flatMap((shop) => shop.stock.map((w) => w.item));
    expect([...dropped, ...sold]).not.toContain(EMBER);
    expect(sellUnitPrice(content.items[EMBER]!, content.balance.shop)).toBe(0);
  });
});

describe('the set of the last keeper (R2.4, docs/milestones/R2.md §25)', () => {
  const EMBER = 'item.turquoise_ember';
  const asks = (quest: Quest) =>
    objectivesOf(quest).flatMap((objective) =>
      objective.kind === 'deliver' && objective.item === EMBER ? [objective.count] : [],
    );
  const exchange = () => quests.quests.filter((quest) => asks(quest).length > 0);
  const total = () => exchange().reduce((sum, quest) => sum + asks(quest)[0]!, 0);

  it('is six days of work with both contracts and nine with the guardian alone, without luck and without money', () => {
    expect(exchange().map((quest) => [quest.id, asks(quest)[0]])).toEqual([
      ['quest.embers_for_boots', 6],
      ['quest.embers_for_gloves', 6],
      ['quest.embers_for_leggings', 7],
      ['quest.embers_for_head', 7],
    ]);
    const board = quests.boards.find(({ id }) => id === 'ignac_board')!;
    const embersOf = (id: string) =>
      board.contracts
        .find((contract) => contract.id === id)!
        .rewards.items!.find(({ item }) => item === EMBER)!.qty;
    const guardian = embersOf('contract.kept_flame');
    expect(Math.ceil(total() / (guardian + embersOf('contract.foreign_fire')))).toBe(6);
    expect(Math.ceil(total() / guardian)).toBe(9);
    // Both come up on every day and fit into what one may take.
    expect(contractsOfDay(board, '2027-01-08')).toHaveLength(2);
    expect(quests.rules.daily.max_per_day).toBeGreaterThanOrEqual(2);
    for (const { id, min_level, giver, requires, rewards, category } of exchange()) {
      expect([category, giver, min_level], id).toEqual(['side', 'npc.hermit_ignac', 20]);
      expect(requires, id).toEqual({ quests: ['quest.last_ember'] });
      expect([rewards.xp, rewards.sp, rewards.currency], id).toEqual([0, 0, 0]);
    }
  });

  it('comes whole to both classes: the big piece for the finale, the other four for embers, each once', () => {
    const set = content.sets!.find(({ id }) => id === 'set.last_keeper')!;
    const finale = quests.quests.find(({ id }) => id === 'quest.last_ember')!;
    for (const classId of CLASSES) {
      const wearable = (id: string) =>
        content.items[id]!.classes?.some((own) => own === classId) ?? true;
      const given = (quest: Quest) => [
        ...(quest.rewards.items ?? []).map(({ item }) => item),
        ...(quest.rewards.choice ?? []),
      ];
      // One left to choose from = granted without a question.
      expect(finale.rewards.choice!.filter(wearable)).toHaveLength(1);
      expect(content.items[finale.rewards.choice!.find(wearable)!]!.slot).toBe('chest');
      const earned = [finale, ...exchange()].flatMap(given).filter(wearable);
      expect([...earned].sort(), classId).toEqual([...set.pieces[classId]!].sort());
    }
    // Nobody else gives a piece of it.
    const pieces = new Set<string>(Object.values(set.pieces).flat());
    const giving = quests.quests.filter(({ rewards }) =>
      [...(rewards.items ?? []).map(({ item }) => item), ...(rewards.choice ?? [])].some((id) =>
        pieces.has(id),
      ),
    );
    expect(giving).toHaveLength(5);
  });
});

describe('the left hand of the ninth voice (feedback of 26 December)', () => {
  const ID = 'quest.listening_hand';
  const own = () => quests.quests.find(({ id }) => id === ID)!;

  it('opens behind the last quest of chapter 6 for its level, also years later', () => {
    const last = quests.quests.find(({ id }) => id === 'quest.ninth_voice')!;
    expect(own()).toMatchObject({ category: 'side', min_level: last.min_level });
    expect(own().requires).toEqual({ quests: [last.id] });
    expect(own().classes).toBeUndefined();
  });

  it('gives each class the one piece beside its weapon, better than any other left hand until 20 and from nowhere else', () => {
    const weapons = quests.quests.find(({ id }) => id === 'quest.ninth_voice')!.rewards.choice!;
    const all = Object.values(content.items).filter(({ req_level }) => req_level <= OLD_CAP);
    for (const classId of CLASSES) {
      const pieces = rewardChoice(own().rewards, classId, content.items);
      expect(pieces).toHaveLength(1);
      const piece = content.items[pieces[0]!]!;
      expect(piece).toMatchObject({ slot: 'left_hand', rarity: 'epic', req_level: 19 });
      const [weapon] = weapons.filter((id) => content.items[id]!.classes!.includes(classId));
      expect(weapon!.replace(/_[a-z]+$/, '')).toBe(piece.id.replace(/_[a-z]+$/, ''));
      for (const other of all) {
        if (other.slot !== 'left_hand' || !wearable(other, classId) || other === piece) continue;
        expect(comparePieces(piece, other), other.id).toBe('better');
      }
      // One step of the ladder, not a new one: a point over the best of each stat.
      const best = (stat: 'pdef' | 'matk' | 'mdef') =>
        Math.max(
          ...all
            .filter((other) => other.slot === 'left_hand' && other !== piece)
            .filter((other) => wearable(other, classId))
            .map((other) => other.stats?.[stat] ?? 0),
        );
      const main = classId === 'class.warden' ? 'pdef' : 'matk';
      expect(piece.stats).toEqual({ [main]: best(main) + 1, mdef: best('mdef') + 1 });
    }
    const dropped = Object.values(content.drop_tables)
      .flatMap((table) => table.groups.flatMap((group) => group.items))
      .map((entry) => entry.item);
    const sold = Object.values(content.shops).flatMap((shop) => shop.stock.map((w) => w.item));
    const given = quests.quests
      .filter(({ id }) => id !== ID)
      .flatMap(({ rewards }) => rewards.choice ?? []);
    for (const id of own().rewards.choice!)
      expect([...dropped, ...sold, ...given]).not.toContain(id);
  });

  it('on top of every other quest: they still never replace the hunting', () => {
    for (const classId of CLASSES) {
      const everyday = [...inland, ...coast, own()].filter((q) => !q.rare_hunt && !q.group);
      const pace = oldPace(everyday, classId);
      const total = share(
        pace.reduce((sum, level) => sum + level.questXp, 0),
        pace.reduce((sum, level) => sum + level.questXp + level.killXp, 0),
      );
      expect(total, percent(total)).toBeLessThanOrEqual(0.45);
      const last = pace.at(-1)!;
      const at19 = share(last.questXp, last.questXp + last.killXp);
      expect(at19, percent(at19)).toBeLessThanOrEqual(0.75);
    }
    expect(own().rewards.currency / goldPerLevel(content, 19)).toBeLessThanOrEqual(0.1);
  });
});

describe('the shoals, levels 20 to 23 (docs/milestones/T2.md §8)', () => {
  const contracts = () =>
    quests.boards
      .filter(({ id }) => ['cenek_board', 'hata_board'].includes(id))
      .flatMap((board) => board.contracts.map((contract) => ({ ...contract, board: board.id })));
  const all = () => quests.quests.filter(({ min_level }) => min_level <= 23);

  it('have a chapter of seven, six side quests, two for the sea pair and eight lights', () => {
    const [main, side] = (['main', 'side'] as const).map((kind) =>
      shoals.filter(({ category }) => category === kind),
    );
    expect(main).toHaveLength(7);
    expect(side!.filter(costsPearls)).toHaveLength(2 + 8);
    expect(side!.filter((quest) => !costsPearls(quest))).toHaveLength(6);
  });

  it.each(CLASSES)('%s: quests give at most 45 %% of the XP from 20 to 23', (classId) => {
    const pace = paceOf(
      content,
      all().filter((quest) => !quest.rare_hunt && !quest.group),
      classId,
    ).slice(OLD_CAP - 1);
    expect(pace).toHaveLength(3);
    const sum = (of: 'questXp' | 'killXp') => pace.reduce((total, level) => total + level[of], 0);
    const total = share(sum('questXp'), sum('questXp') + sum('killXp'));
    expect(total, percent(total)).toBeLessThanOrEqual(0.45);
    expect(total, percent(total)).toBeGreaterThanOrEqual(0.3);
    for (const { questXp, killXp, extraKills } of pace) {
      expect(share(questXp, questXp + killXp)).toBeLessThanOrEqual(0.6);
      expect(extraKills).toBeLessThanOrEqual(80);
    }
  });

  it('at the cap nothing pays XP', () => {
    const cap = content.balance.xp_curve.max_level;
    for (const { id, min_level, rewards } of quests.quests)
      if (min_level === cap) expect([rewards.xp, rewards.sp], id).toEqual([0, 0]);
  });

  it('pearls come from the board of Háta only, at most seven a day, and nobody sells or buys one', () => {
    const givers = [...quests.quests, ...quests.boards.flatMap((board) => board.contracts)].filter(
      ({ rewards }) =>
        [...(rewards.items ?? []).map(({ item }) => item), ...(rewards.choice ?? [])].includes(
          PEARL,
        ),
    );
    const board = quests.boards.find(({ id }) => id === 'hata_board')!;
    expect(givers.map(({ id }) => id)).toEqual(board.contracts.map(({ id }) => id));
    const pearlsOf = (rewards: Quest['rewards']) =>
      rewards.items!.find(({ item }) => item === PEARL)!.qty;
    const day = board.contracts.reduce((sum, { rewards }) => sum + pearlsOf(rewards), 0);
    expect([board.per_day, day]).toEqual([3, 7]);
    const found = [
      ...Object.values(content.drop_tables).flatMap(({ groups }) =>
        groups.flatMap(({ items }) => items.map(({ item }) => item)),
      ),
      ...Object.values(content.shops).flatMap(({ stock }) => stock.map(({ item }) => item)),
    ];
    expect(found).not.toContain(PEARL);
    expect(sellUnitPrice(content.items[PEARL]!, content.balance.shop)).toBe(0);
  });

  it('the sea pair costs 55 of them, the eight lights 72: all of it on the nineteenth day at the earliest', () => {
    const priceOf = (quest: Quest) =>
      objectivesOf(quest).reduce(
        (sum, one) => sum + (one.kind === 'deliver' && one.item === PEARL ? one.count : 0),
        0,
      );
    const [pair, lights] = [/^quest\.pearls_for_/, /^quest\.light_for_/].map((name) =>
      shoals.filter(({ id }) => name.test(id)).reduce((sum, quest) => sum + priceOf(quest), 0),
    ) as [number, number];
    expect([pair, lights]).toEqual([20 + 35, 8 * 9]);
    expect(Math.ceil((pair + lights) / 7)).toBe(19);
  });

  it('the sea pair: each piece better than everything of its slot since level 16, from a shop or from a quest', () => {
    const own = shoals.filter(({ id }) => id.startsWith('quest.pearls_for_'));
    const pieces = Object.values(content.items);
    for (const classId of CLASSES) {
      for (const { rewards } of own) {
        const [id, ...more] = rewardChoice(rewards, classId, content.items);
        expect(more).toEqual([]);
        const piece = content.items[id!]!;
        const rivals = pieces.filter(
          (item) =>
            item.slot === piece.slot &&
            item !== piece &&
            item.req_level >= 16 &&
            wearable(item, classId),
        );
        expect(rivals.length).toBeGreaterThanOrEqual(4);
        for (const rival of rivals) {
          const verdict = comparePieces(piece, rival);
          expect(verdict, `${piece.id} against ${rival.id}`).toBe('better');
        }
      }
    }
  });

  it('five contracts a day bring at most a quarter of a level and a fifth of its gold', () => {
    for (const level of [20, 21, 22]) {
      const open = contracts().filter(({ min_level }) => min_level <= level);
      const best = (board: string, count: number, of: (one: (typeof open)[number]) => number) =>
        open
          .filter((one) => one.board === board)
          .map(of)
          .sort((a, b) => b - a)
          .slice(0, count)
          .reduce((sum, value) => sum + value, 0);
      const xp = ({ rewards }: (typeof open)[number]) => rewards.xp;
      const gold = ({ rewards, objective }: (typeof open)[number]) =>
        rewards.currency - goodsValue(content, [objective]);
      const day = best('cenek_board', 2, xp) + best('hata_board', 3, xp);
      expect(day / content.balance.progression.xp_to_next[level - 1]!).toBeLessThanOrEqual(0.25);
      const paid = best('cenek_board', 2, gold) + best('hata_board', 3, gold);
      expect(paid / goldPerLevel(content, level)).toBeLessThanOrEqual(0.2);
    }
  });
});

describe('the seven buckles (V3, docs/milestones/V3.md, ADR 0097)', () => {
  const rulesOf = () => content.balance.buckles!;

  it('cost 17 500, 38 500 and 84 000 gold with 7, 21 and 42 grains, 140 000 and 70 together', () => {
    const { steps } = rulesOf();
    const seven = steps.map(({ gold, grains }) => [7 * gold, 7 * grains]);
    expect(seven).toEqual([
      [17_500, 7],
      [38_500, 21],
      [84_000, 42],
    ]);
  });

  it('are the great sink of the cap: 8 to 22 hours of nothing but hunting at 23 for all of them, under three for the first seven steps', () => {
    for (const classId of CLASSES) {
      const perHour = goldPerHour(content, classId, 23);
      const line = `${classId}: ${perHour.toFixed(0)} gold an hour`;
      // By the generous model of economy.ts: a warden 9.9 hours, a mage 19.3 (27 December 2026).
      expect(140_000 / perHour, line).toBeGreaterThan(8);
      expect(140_000 / perHour, line).toBeLessThan(22);
      expect(17_500 / perHour, line).toBeLessThan(3);
    }
  });

  it('nobody can pay with bought grains: nothing gives, sells or buys one while the buckles are asleep', () => {
    const { grain, enabled } = rulesOf();
    const item = content.items[grain]!;
    expect(sellUnitPrice(item, content.balance.shop)).toBe(0);
    const rewards = [...quests.quests, ...quests.boards.flatMap((board) => board.contracts)];
    const giving = rewards.filter(({ rewards: { items } }) =>
      items?.some((entry) => entry.item === grain),
    );
    const sold = Object.values(content.shops).filter(({ stock }) =>
      stock.some((entry) => entry.item === grain),
    );
    expect(sold).toEqual([]);
    // V2 brings the dreams and turns both sides round.
    expect({ enabled, giving: giving.length > 0 }).toEqual({ enabled: false, giving: false });
  });
});

describe('rare hunts (M6.1.md §12.5)', () => {
  it('the wanted mob comes up after at most 20 ordinary or 10 elite kills on average', () => {
    const slots = Object.values(content.zones).flatMap((zone) => zone.spawns);
    const expected = quests.quests
      .filter((quest) => quest.rare_hunt)
      .flatMap((quest) =>
        objectivesOf(quest).flatMap((objective) => {
          if (objective.kind !== 'kill') return [];
          const { mobs } = objective;
          // Always there: nothing to wait for.
          if (slots.some((slot) => mobs.includes(slot.mob))) return [];
          const places = slots.flatMap(({ mob, rare }) =>
            rare && mobs.includes(rare.mob) ? [{ mob, chance: rare.chance }] : [],
          );
          const best = Math.max(0, ...places.map(({ chance }) => chance));
          const elite = places.every(({ mob }) => content.mobs[mob]?.ai.leash_reset === true);
          return [{ id: quest.id, kills: 1 / best, limit: elite ? 10 : 20 }];
        }),
      );
    expect(expected.length).toBeGreaterThan(3);
    // A hundredth of grace: 1 / 0.05 is not exactly 20.
    expect(expected.filter(({ kills, limit }) => kills > limit + 0.01)).toEqual([]);
    expect(expected.find(({ id }) => id === 'quest.ash_lord_hunt')?.limit).toBe(10);
  });
});

describe('gear (M6.1.md §12.3)', () => {
  it('every choice holds a piece that no shop beats; hunts and group quests a better one', () => {
    const broken: string[] = [];
    let choices = 0;
    for (const quest of quests.quests) {
      if (!quest.rewards.choice) continue;
      choices++;
      for (const classId of CLASSES) {
        const quality = choiceQuality(content, quest, classId);
        const wanted = quest.rare_hunt || quest.group ? ['better'] : ['better', 'equal'];
        if (!wanted.includes(quality)) broken.push(`${quest.id} for ${classId}: ${quality}`);
      }
    }
    expect(choices).toBeGreaterThanOrEqual(15);
    expect(broken).toEqual([]);
  });

  it('the weapons of the last quest are better than anything a shop sells and come from nowhere else', () => {
    const last = quests.quests.find((quest) => quest.id === 'quest.ninth_voice')!;
    for (const classId of CLASSES) expect(choiceQuality(content, last, classId)).toBe('better');
    const dropped = Object.values(content.drop_tables)
      .flatMap((table) => table.groups.flatMap((group) => group.items))
      .map((entry) => entry.item);
    const sold = Object.values(content.shops).flatMap((shop) => shop.stock.map((w) => w.item));
    for (const id of last.rewards.choice!) expect([...dropped, ...sold]).not.toContain(id);
  });
});
