/**
 * D2 (ADR 0100): `content/companions/*.yaml`. Awake (`balance.companions.enabled`), the person, the talk, the place and the quest of a companion join the others as if they
 * lay in their own folders, and every check of those goes over them. Asleep they are nowhere but in `bundle.companions`, so the game is the one without them; only the
 * checks of this file run.
 */
import {
  COMPANION_ANSWERS,
  COMPANION_FOOD_ANSWERS,
  companionLineKey,
  type Balance,
  type Companion,
  type CompanionRules,
  type Dialogue,
  type Mob,
  type Npc,
  type QuestFile,
  type QuestsContent,
  type Zone,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';
import type { YamlFile } from './yaml-file';

export const COMPANIONS_DIR = 'companions';

/** Longest line over his head in characters: three short rows on a tablet. */
export const MAX_COMPANION_LINE = 90;
/** One line in 90 s is forty in an evening: with fewer he repeats himself before it is over (design §6.2). Asked for once he is awake. */
export const COMPANION_LINES_NEEDED = { all: 100, any: 60 } as const;

const isFoodAnswer = (answer: string) => COMPANION_FOOD_ANSWERS.some((one) => one === answer);

type Companions = ReadonlyMap<string, Loaded<Companion>>;

/** A part of a file as if it were a file of its own; `below` = where its paths begin. */
const partOf = (source: YamlFile, below: (path: readonly PropertyKey[]) => PropertyKey[]) => ({
  file: source.file,
  data: undefined,
  lineOf: (path: readonly PropertyKey[]) => source.lineOf(below(path)),
});

/** Puts whoever is awake among the people, talks and places, and answers the quests they bring. Changes `collections`. */
export function wakeCompanions({
  balance,
  collections,
  companions,
  issues,
}: {
  balance: Balance | undefined;
  collections: {
    npcs: Map<string, Loaded<Npc>>;
    dialogues: Map<string, Loaded<Dialogue>>;
    zones: ReadonlyMap<string, Loaded<Zone>>;
  };
  companions: Companions;
  issues: ContentIssue[];
}): Loaded<QuestFile>[] {
  if (!balance?.companions?.enabled) return [];
  return [...companions.values()].map(({ value, source }) => {
    const { dialogue, home, person, quest } = value;
    const { zone, ...place } = home;
    const { dialogues, npcs, zones } = collections;
    if (npcs.has(person.id)) issues.push(issueAt(source, ['person', 'id'], 'is somebody else'));
    if (dialogues.has(dialogue.id))
      issues.push(issueAt(source, ['dialogue', 'id'], 'belongs to somebody else'));
    npcs.set(person.id, { value: person, source: partOf(source, (path) => ['person', ...path]) });
    dialogues.set(dialogue.id, {
      value: dialogue,
      source: partOf(source, (path) => ['dialogue', ...path]),
    });
    zones.get(zone)?.value.npcs.push({ npc: person.id, ...place });
    // The paths of a quest file begin with ['quests', 0].
    const quests = partOf(source, (path) => ['quest', ...path.slice(2)]);
    return { value: { quests: [quest] }, source: quests };
  });
}

export interface CompanionCheckInput {
  companions: Companions;
  /** Undefined when the file itself is broken. */
  balance: Loaded<Balance> | undefined;
  zones: ReadonlyMap<string, Loaded<Zone>>;
  mobs: ReadonlyMap<string, Loaded<Mob>>;
  npcs: ReadonlyMap<string, Loaded<Npc>>;
  quests: QuestsContent | undefined;
  catalogs: ReadonlyArray<{ catalog: Readonly<Record<string, string>>; file: string }>;
  invalidIds: ReadonlySet<string>;
}

export function checkCompanions(input: CompanionCheckInput): ContentIssue[] {
  const { balance, companions, invalidIds } = input;
  const issues: ContentIssue[] = [];
  const rules = balance?.value.companions;
  if (balance && rules) {
    const at = (path: PropertyKey[], message: string) =>
      issues.push(issueAt(balance.source, ['companions', ...path], message));
    if (rules.enabled && companions.size === 0)
      at(['enabled'], `nobody lives in content/${COMPANIONS_DIR}`);
    // A character has one companion: a second one needs a way to choose first.
    if (companions.size > 1) at([], 'only one companion so far');
    if (rules.waits_off_m <= rules.follow.far_m)
      at(['waits_off_m'], 'he would stand on the ground he refuses');
    if (rules.pebble.range_m <= rules.follow.far_m)
      at(['pebble', 'range_m'], 'he would not reach what is at his friend');
    if (rules.food && rules.food.range_m <= rules.follow.far_m)
      at(['food', 'range_m'], 'he would not reach his friend');
  }
  for (const { value, source } of companions.values()) {
    const at = (path: PropertyKey[], message: string) => {
      issues.push(issueAt(source, path, message));
    };
    if (balance && !rules) at([], 'balance.yaml has no part "companions"');
    checkPerson(value, input, at);
    checkRefusals(value, input, at);
    checkLines(value, input, rules, invalidIds.size === 0, at);
  }
  return issues;
}

type Report = (path: PropertyKey[], message: string) => void;

function checkPerson(
  { dialogue, home, keepsake, person, quest }: Companion,
  { invalidIds, npcs, quests, zones }: CompanionCheckInput,
  at: Report,
): void {
  if (person.dialogue !== dialogue.id) at(['person', 'dialogue'], `must be "${dialogue.id}"`);
  if (person.shop ?? person.chest ?? person.buckles ?? person.answers)
    at(['person'], 'whoever goes away sells, keeps and teaches nothing');
  if (keepsake !== undefined && quests && !quests.quests.some(({ id }) => id === keepsake))
    at(['keepsake'], `unknown quest "${keepsake}"`);
  if (quest.giver !== person.id) at(['quest', 'giver'], `must be "${person.id}"`);
  if (!zones.has(home.zone) && !invalidIds.has(home.zone))
    at(['home', 'zone'], `unknown zones reference "${home.zone}"`);
  // The other people of the quest, also while it sleeps.
  quest.stages.forEach(({ objectives }, s) =>
    objectives.forEach((objective, o) => {
      if (objective.kind !== 'talk' || objective.npc === person.id) return;
      if (!npcs.has(objective.npc) && !invalidIds.has(objective.npc))
        at(
          ['quest', 'stages', s, 'objectives', o, 'npc'],
          `unknown npcs reference "${objective.npc}"`,
        );
    }),
  );
}

function checkRefusals(
  { home, refuses }: Companion,
  { mobs, zones }: CompanionCheckInput,
  at: Report,
): void {
  const zone = zones.get(home.zone)?.value;
  if (!zone) return;
  const bands = new Set(zone.spawns.map(({ mob }) => mobs.get(mob)?.value.ai.pack_call?.band));
  refuses.forEach((refusal, i) => {
    const path = ['refuses', i];
    if (refuses.findIndex(({ id }) => id === refusal.id) !== i)
      at([...path, 'id'], `duplicate id "${refusal.id}"`);
    refusal.areas?.forEach((id, a) => {
      if (!zone.areas.some((area) => area.id === id))
        at([...path, 'areas', a], `unknown area "${id}"`);
    });
    refusal.bands?.forEach((band, b) => {
      if (!bands.has(band)) at([...path, 'bands', b], `no camp of the band "${band}" in the zone`);
    });
  });
}

function checkLines(
  { home, id: companionId, lines, quest, refuses }: Companion,
  { catalogs, mobs, quests, zones }: CompanionCheckInput,
  rules: CompanionRules | undefined,
  isWhole: boolean,
  at: Report,
): void {
  const areas = zones.get(home.zone)?.value.areas;
  const isQuest = (id: string) => id === quest.id || quests?.quests.some((one) => one.id === id);
  lines.forEach((line, i) => {
    const below: Report = (path, message) => at(['lines', i, ...path], message);
    if (lines.findIndex(({ id }) => id === line.id) !== i)
      below(['id'], `duplicate id "${line.id}"`);
    const key = companionLineKey(companionId, line.id);
    for (const { catalog, file } of catalogs) {
      const text = catalog[key];
      if (text === undefined) below(['id'], `i18n key "${key}" is missing in ${file}`);
      else if ([...text].length > MAX_COMPANION_LINE)
        below(['id'], `"${key}" has ${[...text].length} characters (max ${MAX_COMPANION_LINE})`);
    }
    if (line.on === 'area' && areas)
      line.areas.forEach((id, a) => {
        if (!areas.some((area) => area.id === id)) below(['areas', a], `unknown area "${id}"`);
      });
    if (line.on === 'creature')
      line.mobs.forEach((id, m) => {
        if (!mobs.has(id)) below(['mobs', m], `unknown mobs reference "${id}"`);
      });
    if (line.on === 'refuses' && !refuses.some(({ id }) => id === line.refusal))
      below(['refusal'], `unknown refusal "${line.refusal}"`);
    const { max_level, min_level, quest_done, quest_open } = line.when ?? {};
    if (min_level !== undefined && max_level !== undefined && min_level > max_level)
      below(['when'], 'min_level is above max_level: never said');
    for (const id of [quest_done, quest_open])
      if (id !== undefined && quests && !isQuest(id)) below(['when'], `unknown quest "${id}"`);
  });
  // Without words nobody would know why he stays behind; his frame says it also when he is to be silent.
  refuses.forEach(({ id }, i) => {
    const stays = `ui.companion.stays.${id}`;
    for (const { catalog, file } of catalogs)
      if (catalog[stays] === undefined)
        at(['refuses', i, 'id'], `i18n key "${stays}" is missing in ${file}`);
    if (!lines.some((line) => line.on === 'refuses' && line.refusal === id && !line.when))
      at(['refuses', i], `no line says why ("${id}")`);
  });
  for (const answer of COMPANION_ANSWERS)
    if (
      answer !== 'refuses' &&
      (rules?.food || !isFoodAnswer(answer)) &&
      !lines.some(({ on, when }) => on === answer && !when)
    )
      at(['lines'], `no line for "${answer}"`);
  if (!rules?.enabled || !isWhole) return;
  const any = lines.filter(({ on }) => on === 'any').length;
  if (lines.length < COMPANION_LINES_NEEDED.all || any < COMPANION_LINES_NEEDED.any)
    at(
      ['lines'],
      `${lines.length} lines, ${any} of them for any place: an evening needs ${COMPANION_LINES_NEEDED.all} and ${COMPANION_LINES_NEEDED.any}`,
    );
}
