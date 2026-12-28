/**
 * M6.1 quests (ADR 0051, docs/milestones/M6.1.md §4): joining the files of `content/quests/` and every
 * check that needs more than one entry. The schemas (`packages/content-schema/src/quests.ts`) already
 * hold sizes, unique objective ids and "a chapter exactly on main quests"; that every person stands in
 * exactly one good place is checked by `checkNpcs`.
 */
import {
  chainOf,
  invasionOf,
  QUEST_CONTENT_LIMITS,
  type Balance,
  type CharacterClass,
  type DropTable,
  type EventsContent,
  type Item,
  type Mob,
  type Npc,
  type Quest,
  type QuestFile,
  type QuestObjectModel,
  type QuestObjective,
  type QuestRewards,
  type QuestRules,
  type QuestsContent,
  type Shop,
  type Zone,
  type ZoneMap,
} from '@ronnage/content-schema';
import { isValidTimeZone } from './events';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';
import {
  areaReached,
  cellIndexAt,
  decodeNav,
  isNear,
  isWalkableAt,
  reachedInZone,
} from './maps/zone-checks';
import {
  QUEST_TEXT_LIMITS,
  textsOfChapter,
  textsOfContract,
  textsOfQuest,
  type QuestText,
} from './quest-texts';
import { icuArgumentNames } from './tutorial';

export const QUESTS_DIR = 'quests';
export const QUEST_RULES_FILE = `${QUESTS_DIR}/rules.yaml`;

/** Concatenates the parts of all files (already in name order). */
export function joinQuestFiles(
  rules: QuestRules,
  files: readonly Loaded<QuestFile>[],
): QuestsContent {
  const all = files.map(({ value }) => value);
  return {
    rules,
    chapters: all.flatMap((file) => file.chapters ?? []),
    quests: all.flatMap((file) => file.quests ?? []),
    boards: all.flatMap((file) => file.boards ?? []),
    objects: all.flatMap((file) => file.objects ?? []),
  };
}

type Collection<T> = ReadonlyMap<string, Loaded<T>>;

export interface QuestCheckInput {
  rules: Loaded<QuestRules>;
  /** The other files of `content/quests/` in name order. */
  files: readonly Loaded<QuestFile>[];
  npcs: Collection<Npc>;
  items: Collection<Item>;
  mobs: Collection<Mob>;
  dropTables: Collection<DropTable>;
  shops: Collection<Shop>;
  classes: Collection<CharacterClass>;
  zones: Collection<Zone>;
  maps: ReadonlyMap<string, ZoneMap>;
  /** R2.3: for objectives of the kind `event`. */
  events?: EventsContent | undefined;
  /** R2.4: ids of the encounters, also of files that failed to load. */
  encounters?: ReadonlySet<string> | undefined;
  /** V1: those only staff may begin. */
  asleep?: ReadonlySet<string> | undefined;
  /** R3: the trial is in the game (`branches.question`), for objectives of the kind `answer`. */
  isAsked?: boolean;
  /** Undefined when the file itself is broken (reported elsewhere): its checks are skipped. */
  balance: Balance | undefined;
  /** Flat i18n catalogs: missing and too long texts. */
  catalogs: ReadonlyArray<{ catalog: Readonly<Record<string, string>>; file: string }>;
  /** Ids of files that failed to load: references to them are not reported again. */
  invalidIds: ReadonlySet<string>;
}

/** R2.4: lies in a thing of the map that is closed itself (the bowl on the top of Černá Hláska): one uses it standing beside it. */
const IN_SOMETHING_SOLID: ReadonlySet<QuestObjectModel> = new Set(['fire_bowl', 'word_stone']);

type Report = (path: PropertyKey[], message: string) => void;
/** An entry of a quest file; `at` reports below it with file and line. */
interface Entry<T> {
  value: T;
  at: Report;
}
type Part = 'chapters' | 'quests' | 'boards' | 'objects';
type PartValue<K extends Part> = NonNullable<QuestFile[K]>[number];

/** Every problem of the quest content (empty = consistent). */
export function checkQuests(input: QuestCheckInput): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const entriesOf = <K extends Part>(part: K): Entry<PartValue<K>>[] =>
    input.files.flatMap(({ value, source }) =>
      ((value[part] ?? []) as PartValue<K>[]).map((entry, i) => ({
        value: entry,
        at: (path, message) => issues.push(issueAt(source, [part, i, ...path], message)),
      })),
    );
  const chapters = entriesOf('chapters');
  const quests = entriesOf('quests');
  const boards = entriesOf('boards');
  const objects = entriesOf('objects');

  checkRules(input, quests.length, issues);
  for (const part of [chapters, quests, boards, objects]) checkUniqueIds(part);
  checkUniqueIds(
    boards.flatMap(({ value, at }) =>
      value.contracts.map((contract, i) => ({
        value: contract,
        at: (path: PropertyKey[], message: string) => at(['contracts', i, ...path], message),
      })),
    ),
  );

  const world = worldOf(input);
  const objectPoints = new Map(objects.map(({ value }) => [value.id, value.points.length]));
  for (const { value, at } of objects) {
    value.points.forEach((point, i) => {
      const usable = IN_SOMETHING_SOLID.has(value.model)
        ? world.reachableWithin(point, input.rules.value.use_radius_m)
        : world.reachable(point);
      if (!usable) {
        at(['points', i], `(${point.x}, ${point.z}) is not walkable or not reachable`);
      }
    });
  }

  const cap = input.balance?.xp_curve.max_level ?? Number.POSITIVE_INFINITY;
  const checkLevel = (level: number | undefined, path: PropertyKey[], at: Report) => {
    if (level !== undefined && level > cap) at(path, `${level} is above the level cap ${cap}`);
  };
  const requireNpc = (id: string | undefined, path: PropertyKey[], at: Report) => {
    if (id !== undefined && !input.npcs.has(id) && !input.invalidIds.has(id)) {
      at(path, `unknown npcs reference "${id}"`);
    }
  };

  for (const { value: quest, at } of quests) {
    checkLevel(quest.min_level, ['min_level'], at);
    requireNpc(quest.giver, ['giver'], at);
    requireNpc(quest.turn_in, ['turn_in'], at);
    quest.classes?.forEach((id, i) => {
      if (!input.classes.has(id) && !input.invalidIds.has(id)) {
        at(['classes', i], `unknown classes reference "${id}"`);
      }
    });
    if (quest.teaches !== undefined && !world.waystones.has(quest.teaches)) {
      at(['teaches'], `unknown waystone "${quest.teaches}"`);
    }
    const delivered = new Set<string>();
    quest.stages.forEach((stage, s) =>
      stage.objectives.forEach((objective, o) => {
        const below: Report = (path, message) =>
          at(['stages', s, 'objectives', o, ...path], message);
        checkObjective(objective, input, world, objectPoints, below);
        if (objective.kind === 'kill' && quest.category === 'main') {
          if (objective.mobs.every((id) => world.rare.has(id) && !world.common.has(id))) {
            below(['mobs'], 'the main line must not wait for a rare mob');
          }
        }
        if (objective.kind === 'event' && quest.category === 'main') {
          below(['kind'], 'the main line must not wait for an event');
        }
        if (objective.kind !== 'deliver') return;
        if (s < quest.stages.length - 1) {
          below(
            ['kind'],
            'deliver is only allowed in the last stage (the items leave the bag there)',
          );
        }
        if (delivered.has(objective.item)) {
          below(['item'], `${objective.item} is already asked for in this quest`);
        }
        delivered.add(objective.item);
      }),
    );
    checkRewards(quest.rewards, input, quest.classes, (path, message) =>
      at(['rewards', ...path], message),
    );
    checkTexts(textsOfQuest(quest), input, at);
  }

  for (const { value: board, at } of boards) {
    requireNpc(board.npc, ['npc'], at);
    checkLevel(board.max_level, ['max_level'], at);
    board.contracts.forEach((contract, i) => {
      const below: Report = (path, message) => at(['contracts', i, ...path], message);
      if (contract.min_level > board.max_level) {
        below(
          ['min_level'],
          `${contract.min_level} is above max_level ${board.max_level}: never offered`,
        );
      }
      checkObjective(contract.objective, input, world, objectPoints, (path, message) =>
        below(['objective', ...path], message),
      );
      checkRewards(contract.rewards, input, undefined, (path, message) =>
        below(['rewards', ...path], message),
      );
      checkTexts(textsOfContract(contract), input, below);
    });
  }

  for (const { value, at } of chapters) checkTexts(textsOfChapter(value), input, at);
  checkStory(chapters, quests, [...input.classes.keys()], cap);
  return issues;
}

function checkRules(input: QuestCheckInput, questCount: number, issues: ContentIssue[]): void {
  const { value: rules, source } = input.rules;
  const { daily } = rules;
  if (!isValidTimeZone(daily.timezone)) {
    issues.push(
      issueAt(source, ['daily', 'timezone'], `unknown IANA time zone "${daily.timezone}"`),
    );
  }
  if (daily.max_per_day > rules.max_active) {
    issues.push(
      issueAt(
        source,
        ['daily', 'max_per_day'],
        `${daily.max_per_day} is above max_active (${rules.max_active})`,
      ),
    );
  }
  if (questCount > QUEST_CONTENT_LIMITS.maxQuests) {
    issues.push({
      file: QUESTS_DIR,
      message: `${questCount} quests, at most ${QUEST_CONTENT_LIMITS.maxQuests} fit the quest log message`,
    });
  }
}

function checkUniqueIds(entries: readonly Entry<{ id: string }>[]): void {
  const seen = new Set<string>();
  for (const { value, at } of entries) {
    if (seen.has(value.id)) at(['id'], `duplicate id "${value.id}"`);
    seen.add(value.id);
  }
}

/** What the zones offer: spawning mobs, items a player can get, areas, stones and free ground. */
interface World {
  common: ReadonlySet<string>;
  rare: ReadonlySet<string>;
  obtainable: ReadonlySet<string>;
  waystones: ReadonlySet<string>;
  /** Area id → a reachable cell lies inside. */
  areas: ReadonlyMap<string, boolean>;
  reachable: (point: { x: number; z: number }) => boolean;
  /** Whether one of the mobs lives at a point. */
  livesAt: (mobs: readonly string[], point: { x: number; z: number }) => boolean;
  /** Somebody can stand within `radius` metres of it. */
  reachableWithin: (point: { x: number; z: number }, radius: number) => boolean;
}

function worldOf(input: QuestCheckInput): World {
  const common = new Set<string>();
  const rare = new Set<string>();
  const waystones = new Set<string>();
  const areas = new Map<string, boolean>();
  const grounds: ((point: { x: number; z: number }) => boolean)[] = [];
  let unknownGround = input.zones.size === 0;
  for (const { value: zone } of input.zones.values()) {
    for (const spawn of zone.spawns) {
      common.add(spawn.mob);
      if (spawn.rare) rare.add(spawn.rare.mob);
    }
    for (const stone of zone.waystones ?? []) waystones.add(stone.id);

    const map = zone.map === undefined ? undefined : input.maps.get(zone.map);
    const nav =
      map && map.width_m === zone.size.width && map.depth_m === zone.size.depth
        ? decodeNav(map)
        : undefined;
    // Without a usable map (reported elsewhere) nothing can be said about the ground.
    const reached = nav && reachedInZone(nav, zone);
    if (nav && reached) {
      grounds.push(({ x, z }) => isWalkableAt(nav, x, z) && reached[cellIndexAt(nav, x, z)] === 1);
    } else {
      unknownGround = true;
    }
    for (const area of zone.areas) {
      const inside = !nav || !reached || areaReached(nav, reached, area.rect);
      areas.set(area.id, inside || areas.get(area.id) === true);
    }
  }

  const obtainable = new Set<string>();
  for (const { value: shop } of input.shops.values()) {
    for (const entry of shop.stock) obtainable.add(entry.item);
  }
  for (const id of [...common, ...rare]) {
    const table = input.mobs.get(id)?.value.drop_table;
    for (const group of (table && input.dropTables.get(table)?.value.groups) || []) {
      if (group.chance > 0) for (const entry of group.items) obtainable.add(entry.item);
    }
  }
  // R2.4: a contract gives it day after day (the embers at Ignác); a quest does so only once.
  for (const { value: file } of input.files) {
    const contracts = (file.boards ?? []).flatMap((board) => board.contracts);
    for (const { rewards } of contracts)
      for (const { item } of rewards.items ?? []) obtainable.add(item);
  }
  const livesAt: World['livesAt'] = (mobs, { x, z }) =>
    [...input.zones.values()].some(({ value: zone }) => {
      const map = zone.map === undefined ? undefined : input.maps.get(zone.map);
      return zone.spawns.some((spawn) => {
        if (!mobs.includes(spawn.mob) && !(spawn.rare && mobs.includes(spawn.rare.mob)))
          return false;
        if (!('area' in spawn)) {
          return Math.hypot(x - spawn.center.x, z - spawn.center.z) <= spawn.radius;
        }
        const area = map?.areas.find(({ name }) => name === spawn.area);
        // A map or an area that is not there is reported elsewhere.
        if (!area) return true;
        const { width, depth } = area;
        return x >= area.x && x <= area.x + width && z >= area.z && z <= area.z + depth;
      });
    });
  const reachable: World['reachable'] = (point) =>
    unknownGround || grounds.some((ground) => ground(point));
  return {
    common,
    rare,
    obtainable,
    waystones,
    areas,
    reachable,
    livesAt,
    reachableWithin: (point, radius) => isNear(point, radius, reachable),
  };
}

function checkObjective(
  objective: QuestObjective,
  input: QuestCheckInput,
  world: World,
  objectPoints: ReadonlyMap<string, number>,
  at: Report,
): void {
  switch (objective.kind) {
    case 'kill': {
      const seen = new Set<string>();
      objective.mobs.forEach((id, i) => {
        if (seen.has(id)) at(['mobs', i], `duplicate mob "${id}"`);
        seen.add(id);
        if (!input.mobs.has(id)) {
          if (!input.invalidIds.has(id)) at(['mobs', i], `unknown mobs reference "${id}"`);
        } else if (!world.common.has(id) && !world.rare.has(id)) {
          at(['mobs', i], `${id} does not spawn in any zone`);
        }
      });
      if (objective.near && !world.livesAt(objective.mobs, objective.near)) {
        at(['near'], 'none of the mobs lives there');
      }
      return;
    }
    case 'deliver': {
      const item = input.items.get(objective.item)?.value;
      if (!item) {
        if (!input.invalidIds.has(objective.item)) {
          at(['item'], `unknown items reference "${objective.item}"`);
        }
        return;
      }
      if (!item.stackable) at(['item'], `${item.id} is not stackable`);
      if (!world.obtainable.has(item.id)) at(['item'], `nothing drops or sells ${item.id}`);
      return;
    }
    case 'talk':
      if (!input.npcs.has(objective.npc) && !input.invalidIds.has(objective.npc)) {
        at(['npc'], `unknown npcs reference "${objective.npc}"`);
      }
      return;
    case 'visit': {
      const reachable = world.areas.get(objective.area);
      if (reachable === undefined) at(['area'], `unknown area "${objective.area}"`);
      else if (!reachable) at(['area'], `area "${objective.area}" has no reachable cell`);
      return;
    }
    case 'event': {
      const { event: id, step } = objective;
      const chain = chainOf(input.events, id);
      if (!chain && !invasionOf(input.events, id)) at(['event'], `unknown event "${id}"`);
      else if (step !== undefined && !(chain && Object.hasOwn(chain.steps, step))) {
        at(['step'], `"${id}" has no step "${step}"`);
      }
      return;
    }
    case 'encounter':
      if (!input.encounters?.has(objective.encounter)) {
        at(['encounter'], `unknown encounter "${objective.encounter}"`);
      } else if (input.asleep?.has(objective.encounter)) {
        at(['encounter'], `"${objective.encounter}" is asleep: nobody could finish this`);
      }
      return;
    case 'answer':
      if (!input.isAsked) at(['kind'], 'nobody asks: content/branches.yaml has no question');
      return;
    case 'waystone':
      if (!world.waystones.has(objective.waystone)) {
        at(['waystone'], `unknown waystone "${objective.waystone}"`);
      }
      return;
    case 'use': {
      const points = objectPoints.get(objective.object);
      if (points === undefined) at(['object'], `unknown quest object "${objective.object}"`);
      else if (objective.count > points) {
        at(['count'], `${objective.count} is above the ${points} points of "${objective.object}"`);
      }
    }
  }
}

function checkRewards(
  rewards: QuestRewards,
  input: QuestCheckInput,
  classes: Quest['classes'],
  at: Report,
): void {
  const itemOf = (id: string, path: PropertyKey[]): Item | undefined => {
    const item = input.items.get(id)?.value;
    if (!item && !input.invalidIds.has(id)) at(path, `unknown items reference "${id}"`);
    return item;
  };
  rewards.items?.forEach(({ item: id, qty }, i) => {
    const item = itemOf(id, ['items', i, 'item']);
    if (item && !item.stackable && qty > 1) at(['items', i, 'qty'], `${id} is not stackable`);
  });
  if (rewards.currency === 0 && !rewards.items?.length && !rewards.choice) {
    at([], 'needs gold or an item (the hand-in is an inventory transaction)');
  }
  const { choice } = rewards;
  if (!choice) return;
  const pieces = choice.map((id, i) => itemOf(id, ['choice', i]));
  choice.forEach((id, i) => {
    if (choice.indexOf(id) !== i) at(['choice', i], `duplicate piece "${id}"`);
  });
  if (pieces.includes(undefined)) return;
  for (const classId of classes ?? input.classes.keys()) {
    if (!pieces.some((item) => !item?.classes || item.classes.some((id) => id === classId))) {
      at(['choice'], `leaves nothing for ${classId}`);
    }
  }
}

function checkTexts(texts: readonly QuestText[], input: QuestCheckInput, at: Report): void {
  for (const { catalog, file } of input.catalogs) {
    for (const { key, kind, required } of texts) {
      const text = Object.hasOwn(catalog, key) ? catalog[key] : undefined;
      if (text === undefined) {
        if (required) at([], `i18n key "${key}" is missing in ${file}`);
        continue;
      }
      const length = [...text].length;
      const max = QUEST_TEXT_LIMITS[kind];
      if (length > max) at([], `"${key}" has ${length} characters in ${file} (max ${max})`);
      const used = icuArgumentNames(text);
      if (used && used.size > 0) {
        at([], `"${key}" in ${file} uses {${[...used].join('}, {')}}, quest texts get no values`);
      }
    }
  }
}

/** The sequence of objective kinds: what a player does, without how much of it. */
const shapeOf = (quest: Quest): string =>
  quest.stages.flatMap((stage) => stage.objectives.map(({ kind }) => kind)).join(', ');

/** Chapters, `requires`, and that the main line is one varied story everybody can finish. */
function checkStory(
  chapters: readonly Entry<PartValue<'chapters'>>[],
  quests: readonly Entry<Quest>[],
  classIds: readonly string[],
  cap: number,
): void {
  const orders = new Map(chapters.map(({ value }) => [value.id, value.order]));
  [...chapters]
    .sort((a, b) => a.value.order - b.value.order)
    .forEach(({ value, at }, i) => {
      if (value.order !== i + 1) {
        at(['order'], `chapter orders must be unique and gapless from 1: expected ${i + 1}`);
      }
    });
  const main = quests
    .filter(({ value }) => value.category === 'main')
    .map((entry) => ({ ...entry, order: orders.get(entry.value.chapter ?? '') ?? Infinity }))
    .sort((a, b) => (a.order === b.order ? 0 : a.order - b.order));
  for (const { value, at, order } of main) {
    if (order === Infinity) at(['chapter'], `unknown chapter "${value.chapter}"`);
  }
  for (const { value: chapter, at } of chapters) {
    const own = main.filter(({ value }) => value.chapter === chapter.id);
    if (own.length === 0) {
      at([], `chapter "${chapter.id}" has no quest`);
    } else if (own.every(({ value }) => shapeOf(value).includes('kill'))) {
      at([], `every main quest of chapter "${chapter.id}" asks for kills`);
    }
  }
  main.forEach(({ value, at }, i) => {
    const before = main[i - 1]?.value;
    if (before && shapeOf(before) === shapeOf(value)) {
      at(['stages'], `same objective kinds as ${before.id} right before it (${shapeOf(value)})`);
    }
  });

  const byId = new Map(quests.map(({ value }) => [value.id as string, value]));
  let broken = false;
  for (const { value: quest, at } of quests) {
    quest.requires?.quests.forEach((id, i) => {
      if (byId.has(id)) return;
      broken = true;
      at(['requires', 'quests', i], `unknown quest reference "${id}"`);
    });
    const orLevel = quest.requires?.or_level;
    if (orLevel !== undefined && orLevel <= quest.min_level) {
      at(
        ['requires', 'or_level'],
        `${orLevel} must be above min_level ${quest.min_level}, else the predecessors never matter`,
      );
    }
  }
  if (broken) return;

  /** Everything that must be done before a quest, over any number of steps. */
  const before = new Map<string, Set<string>>();
  for (const { value: quest, at } of quests) {
    const found = new Set<string>();
    const open = [...(quest.requires?.quests ?? [])] as string[];
    for (let id = open.pop(); id !== undefined; id = open.pop()) {
      if (found.has(id)) continue;
      found.add(id);
      open.push(...(byId.get(id)?.requires?.quests ?? []));
    }
    before.set(quest.id, found);
    if (found.has(quest.id)) {
      broken = true;
      at(['requires', 'quests'], `${quest.id} requires itself (cycle)`);
    }
  }
  if (broken) return;

  const first = main[0]?.value;
  for (const { value: quest, at } of main) {
    if (first && quest !== first && !before.get(quest.id)?.has(first.id)) {
      at(['requires'], `${quest.id} does not follow from the first main quest ${first.id}`);
    }
  }
  // Every quest of a class can be reached by it (a predecessor may belong to another class).
  for (const classId of classIds) {
    const own = quests.filter(({ value }) => value.classes?.some((id) => id === classId) ?? true);
    const done = new Set<string>();
    const opens = ({ requires }: Quest) =>
      !requires ||
      (requires.or_level !== undefined && requires.or_level <= cap) ||
      requires.quests.every((id) => done.has(id));
    let size: number;
    do {
      size = done.size;
      for (const { value } of own) if (opens(value)) done.add(value.id);
    } while (done.size > size);
    for (const { value, at } of own) {
      if (!done.has(value.id)) at(['requires', 'quests'], `never opens for ${classId}`);
    }
  }
}
