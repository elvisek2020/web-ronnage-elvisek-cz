/**
 * P2 to P5 (docs/milestones/T2.md §4): what comes and goes with the sea, who stands where after a story, lamps and the string of lights. The
 * schemas check one entry; here: every reference exists, everything can be reached, and nothing waits for a sea the zone does not have.
 */
import {
  FIND_OBJECT_ID,
  type Balance,
  type EventsContent,
  type Mob,
  type QuestsContent,
  type Zone,
  type ZoneMap,
} from '@ronnage/content-schema';
import { isUnderWater, openTideGround, tidePeriodMs, TIDE_PHASES } from '@ronnage/shared';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';
import { cellIndexAt, decodeNav, isWalkableAt, reachedInZone } from './maps/zone-checks';

export interface ShoalsInput {
  zones: ReadonlyMap<string, Loaded<Zone>>;
  /** With the layer of the tide (`compileTides`). */
  maps: ReadonlyMap<string, ZoneMap>;
  mobs: ReadonlyMap<string, Loaded<Mob>>;
  balance: Balance | undefined;
  /** Undefined when a file of it is broken: then references to quests are not checked. */
  quests: QuestsContent | undefined;
  events: Loaded<EventsContent> | undefined;
  catalogs: ReadonlyArray<{ catalog: Readonly<Record<string, string>>; file: string }>;
}
interface Point {
  x: number;
  z: number;
}
type Report = (path: PropertyKey[], message: string) => void;

export function checkShoals(input: ShoalsInput): ContentIssue[] {
  const { catalogs, events, maps, mobs, quests, zones } = input;
  const issues: ContentIssue[] = [];
  const questIds = quests && new Set<string>(quests.quests.map(({ id }) => id));
  const checkQuest = (id: string, path: PropertyKey[], at: Report) => {
    if (questIds && !questIds.has(id)) at(path, `unknown quest reference "${id}"`);
  };
  const taken = new Set<string>([FIND_OBJECT_ID, ...(quests?.objects ?? []).map(({ id }) => id)]);
  for (const { steps } of events?.value.chains ?? [])
    for (const step of Object.values(steps)) if (step.kind === 'douse') taken.add(step.object.id);

  for (const { value: zone, source } of zones.values()) {
    const at: Report = (path, message) => issues.push(issueAt(source, path, message));
    const map = zone.map === undefined ? undefined : maps.get(zone.map);
    // Only opened when something asks for it.
    let ground: ((point: Point) => boolean) | undefined;
    const isGround = (point: Point): boolean => {
      if (!map || map.width_m !== zone.size.width || map.depth_m !== zone.size.depth) return true;
      if (!ground) {
        const nav = decodeNav(map);
        const reached = reachedInZone(nav, zone);
        ground = ({ x, z }) => isWalkableAt(nav, x, z) && reached[cellIndexAt(nav, x, z)] === 1;
      }
      return ground(point);
    };
    const checkGround = (point: Point, path: PropertyKey[]) => {
      if (!isGround(point)) at(path, `(${point.x}, ${point.z}) is not walkable or not reachable`);
    };

    zone.spawns.forEach(({ phase }, i) => {
      if (phase && !zone.tide) at(['spawns', i, 'phase'], 'the zone has no tide');
    });
    zone.npcs.forEach(({ npc, route, when }, i) => {
      if (!when) return;
      const path = ['npcs', i, 'when'];
      const quest = when.quest_done ?? when.quest_open;
      if (quest !== undefined) checkQuest(quest, path, at);
      if (route) at(path, `${npc} walks: whoever has a route is there for everybody`);
      const before =
        when.quest_done && zone.npcs.find((row) => row.npc === npc && row.when?.quest_open);
      const until = before ? before.when?.quest_open : undefined;
      if (quests && until && when.quest_done && !comesAfter(quests, when.quest_done, until))
        at(path, `"${when.quest_done}" may be done before "${until}": ${npc} would stand twice`);
    });
    (zone.tide?.lights ?? []).forEach(({ at: point, id, quest }, i) => {
      const path = ['tide', 'lights', i];
      checkGround(point, [...path, 'at']);
      checkQuest(quest, [...path, 'quest'], at);
      for (const { catalog, file } of catalogs) {
        const key = `light.${id}.name`;
        if (!Object.hasOwn(catalog, key)) at(path, `i18n key "${key}" is missing in ${file}`);
      }
    });
    (zone.lamps ?? []).forEach(({ id, points, quiets }, i) => {
      const path = ['lamps', i];
      if (taken.has(id)) at([...path, 'id'], `duplicate object id "${id}"`);
      taken.add(id);
      points.forEach((point, p) => checkGround(point, [...path, 'points', p]));
      const mob = mobs.get(quiets.mob)?.value;
      if (!mob) at([...path, 'quiets', 'mob'], `unknown mobs reference "${quiets.mob}"`);
      else if (!mob.skills.includes(quiets.skill))
        at([...path, 'quiets', 'skill'], `"${mob.id}" does not have the skill "${quiets.skill}"`);
    });
  }

  if (events) checkTidesOfChains(events, zones, issues);
  checkUnderWater(input, issues);
  return issues;
}

/** Whether `later` is the same quest or can only be done once `earlier` is (`or_level` opens a way round it). */
function comesAfter({ quests }: QuestsContent, later: string, earlier: string): boolean {
  if (later === earlier) return true;
  const { requires } = quests.find(({ id }) => id === later) ?? {};
  return (
    requires !== undefined &&
    requires.or_level === undefined &&
    requires.quests.some((id) => comesAfter({ quests } as QuestsContent, id, earlier))
  );
}

/** A chain the sea begins or ends needs a sea, and a window somebody can meet. */
function checkTidesOfChains(
  { source, value }: Loaded<EventsContent>,
  zones: ShoalsInput['zones'],
  issues: ContentIssue[],
): void {
  (value.chains ?? []).forEach((chain, c) => {
    const at: Report = (path, message) =>
      issues.push(issueAt(source, ['chains', c, ...path], message));
    const tide = zones.get(chain.zone)?.value.tide;
    const { start_tide: window } = chain;
    if (window) {
      if (!tide) at(['start_tide'], 'the zone has no tide');
      else if (window.to_s > tide.phases_s[window.phase])
        at(['start_tide', 'to_s'], `${window.phase} lasts ${tide.phases_s[window.phase]} s`);
      if (!chain.presence) at(['start_tide'], 'needs `presence`: a command starts it at any time');
    }
    for (const [id, { duration_s, kind, until }] of Object.entries(chain.steps)) {
      if (!until) continue;
      const path = ['steps', id, 'until'];
      if (!tide) at(path, 'the zone has no tide');
      else if (until.after_s >= tide.phases_s[until.phase])
        at([...path, 'after_s'], `${until.phase} lasts ${tide.phases_s[until.phase]} s`);
      else if (duration_s * 1000 > tidePeriodMs(tide))
        at(['steps', id, 'duration_s'], 'longer than a whole tide');
      if (kind === 'douse') at(path, 'fires and lamps do not end with the sea');
    }
  });
}

/** What lies under water has water over it, and the main story never waits for that. */
function checkUnderWater(
  { balance, maps, quests, zones }: ShoalsInput,
  issues: ContentIssue[],
): void {
  const objects = (quests?.objects ?? []).filter(({ under_water }) => under_water);
  if (!quests || objects.length === 0) return;
  // Without its map (reported elsewhere) nothing can be said about a sea.
  const isUnknown = ({ value: { map: id, tide } }: Loaded<Zone>) =>
    tide !== undefined && !(id !== undefined && maps.get(id)?.tide);
  if (!balance?.tide || [...zones.values()].some(isUnknown)) return;
  const report = (message: string) => issues.push({ file: 'quests', message });
  const seas = [...zones.values()].flatMap(({ value: { map: id, tide } }) => {
    const map = id === undefined ? undefined : maps.get(id);
    const ground = map && tide && balance?.tide && openTideGround(map, tide, balance.tide);
    return tide && ground && balance?.tide ? [{ tide, ground, rules: balance.tide }] : [];
  });
  for (const { id, points } of objects) {
    points.forEach((point, i) => {
      const isCovered = seas.some(({ ground, rules, tide }) => {
        const before = TIDE_PHASES.slice(0, 2).reduce((sum, one) => sum + tide.phases_s[one], 0);
        return isUnderWater(ground, tide, rules, before * 1000, point);
      });
      if (!isCovered) report(`object "${id}" point ${i}: high water never stands over it`);
    });
    for (const quest of quests.quests) {
      const asks = quest.stages.some(({ objectives }) =>
        objectives.some((one) => one.kind === 'use' && one.object === id),
      );
      if (asks && quest.category === 'main') report(`${quest.id} waits for the tide ("${id}")`);
    }
  }
}
