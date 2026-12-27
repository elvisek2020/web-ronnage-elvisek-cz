/**
 * The player of the scenario `quests` (docs/milestones/M6.1.md §15): what somebody who only follows the
 * story does next, from the sim's own state. It walks (long walks), talks, takes the quest, does the
 * objective, fights back, rests, drinks, wears its rewards and hands in. Where no feet lead it goes through a portal (R2.4). No randomness; one decision per
 * call, at most a few commands. It never looks at another player.
 */
import type { ContentBundle, Quest, QuestObjective, Zone } from '@ronnage/content-schema';
import {
  contractAvailability,
  contractsOfDay,
  isReady,
  isTrivial,
  objectiveState,
  questAvailability,
  questTaskOf,
  rewardChoice,
  type QuestProgress,
  type QuestTask,
  type QuestWho,
} from '@ronnage/shared';
import {
  AutoAttack,
  bagCountOf,
  castingOf,
  ANSWERS_COMMANDS,
  COMBAT_COMMANDS,
  Dead,
  ENCOUNTERS_COMMANDS,
  Health,
  INVENTORY_COMMANDS,
  inventorySnapshotOf,
  isInCombat,
  isInventoryBusy,
  isMoving,
  isSitting,
  isSkillReady,
  isTravelling,
  isUnderSea,
  isUsingQuestObject,
  knownSkillsOf,
  Mana,
  Mob,
  MOVEMENT_COMMANDS,
  NPC_COMMANDS,
  NpcApproach,
  npcSessionOf,
  placeFor,
  PendingTurnIn,
  Position,
  Private,
  QUESTS_COMMANDS,
  questLogOf,
  questWhoOf,
  REST_COMMANDS,
  SKILLS_COMMANDS,
  TRAVEL_COMMANDS,
  VITALS_COMMANDS,
  type EntityId,
  type Simulation,
} from '@ronnage/sim';
import { cellIndexAt, isWalkablePoint, type ScenarioGrid } from './nav';
import { piecesPerKill } from './quest-economy';

export interface QuestPlayer {
  readonly index: number;
  readonly characterId: string;
  readonly classId: string;
  /** Also takes side quests and contracts of the people of its story. */
  readonly curious: boolean;
  seq: number;
  /** The last walk it asked for, and from where. */
  asked?: { to: { x: number; z: number }; from: { x: number; z: number }; atMs: number };
  /** The last person it called from too far, and from where. */
  called?: { npcId: string; x: number; z: number };
}

/** What the player knows about the world (the client has the same from its catalogs). */
export interface QuestMapping {
  readonly content: ContentBundle;
  readonly zone: Zone;
  readonly grid: ScenarioGrid;
  readonly reachable: Uint8Array;
  /** R2.4: only what one reaches on foot from the spawn point; without it nobody looks for a portal. */
  readonly onFoot?: Uint8Array;
  /** The story part that is played: chapter ids. */
  readonly chapters: ReadonlySet<string>;
  /** Givers of that part (side quests and contracts of others are left alone). */
  readonly people: ReadonlySet<string>;
  /** Also easy side quests and group quests (the walkthrough of a staff character). */
  readonly everything?: boolean;
}

type Point = { x: number; z: number };

/** Stands this much nearer than a portal or a bowl asks for. */
const WELL_WITHIN = 0.7;

/** Drinks below this share of its health in a fight, rests below the second out of it. */
const DRINK_BELOW = 0.4;
const REST_BELOW = 0.6;
const REST_UNTIL = 0.95;
/** Attacks a mob from here; walks to it first beyond. */
const PULL_M = 20;
/** Lets the server walk the last metres to a person from here. */
const APPROACH_M = 25;
/** Asks for the same walk again after this long when the server was busy (`move_rejected busy`: „try in a moment“). */
const REFUSED_WAIT_MS = 5000;
/** Side quests and contracts wait while this many quests run. */
const MAX_RUNNING = 6;
/** Keeps this many bag places free. */
const FREE_PLACES = 4;

const gap = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Quests and contracts this player may take now, the story first. */
function openTasks(map: QuestMapping, player: QuestPlayer, who: QuestWho): QuestTask[] {
  const quests = map.content.quests;
  if (!quests) return [];
  const { rules } = quests;
  const everything = map.everything === true;
  const isWanted = (quest: Quest): boolean => {
    if (quest.chapter !== undefined) return map.chapters.has(quest.chapter);
    if (!player.curious || !map.people.has(quest.giver) || quest.rare_hunt) return false;
    return everything || !(quest.group || isTrivial(quest, who, rules));
  };
  const wanted = quests.quests.filter(
    (quest) => isWanted(quest) && questAvailability(quest, who, rules) === 'available',
  );
  const contracts = player.curious
    ? quests.boards
        .filter((board) => map.people.has(board.npc))
        .flatMap((board) =>
          contractsOfDay(board, who.day).filter(
            (contract) => contractAvailability(board, contract, who, rules) === 'available',
          ),
        )
    : [];
  return [...wanted, ...contracts].flatMap(({ id }) => questTaskOf(quests, id) ?? []);
}

/** Whether the played part of the story is over for a log. */
export function isStoryDone(map: QuestMapping, done: ReadonlySet<string>): boolean {
  return (map.content.quests?.quests ?? [])
    .filter((quest) => quest.chapter !== undefined && map.chapters.has(quest.chapter))
    .every((quest) => done.has(quest.id));
}

/** The reachable walkable cell of an area nearest to its centre. */
function areaPoint(map: QuestMapping, areaId: string): Point | null {
  const rect = map.zone.areas.find((area) => area.id === areaId)?.rect;
  if (!rect) return null;
  const centre = { x: rect.x + rect.width / 2, z: rect.z + rect.depth / 2 };
  const nearest = (cells: Uint8Array): Point | null => {
    let best: Point | null = null;
    for (let x = rect.x + 0.25; x < rect.x + rect.width; x += map.grid.cellSize) {
      for (let z = rect.z + 0.25; z < rect.z + rect.depth; z += map.grid.cellSize) {
        if (cells[cellIndexAt(map.grid, x, z)] !== 1) continue;
        if (!best || gap({ x, z }, centre) < gap(best, centre)) best = { x, z };
      }
    }
    return best;
  };
  // R2.4: „pod Černou Hlásku“ means its foot, not the top in the middle of the same area.
  return (map.onFoot && nearest(map.onFoot)) ?? nearest(map.reachable);
}

/** Where mobs of these templates live: the centres of their spawns. */
function homesOf(map: QuestMapping, mobs: ReadonlySet<string>): Point[] {
  const areas = map.content.maps[map.zone.map ?? '']?.areas ?? [];
  return map.zone.spawns
    .filter((spawn) => mobs.has(spawn.mob))
    .flatMap((spawn) => {
      if ('center' in spawn) return [spawn.center];
      const area = areas.find((candidate) => candidate.name === spawn.area);
      return area ? [{ x: area.x + area.width / 2, z: area.z + area.depth / 2 }] : [];
    })
    .map((home) => nearestReachable(map, home));
}

/** The point itself, or the nearest reachable one on growing squares around it. */
function nearestReachable(map: QuestMapping, at: Point): Point {
  const { grid, reachable } = map;
  const free = (x: number, z: number) =>
    isWalkablePoint(grid, x, z) && reachable[cellIndexAt(grid, x, z)] === 1;
  for (let r = 0; r <= 20; r += 0.5) {
    for (let x = -r; x <= r; x += 0.5) {
      for (const z of [-r, r]) {
        if (free(at.x + x, at.z + z)) return { x: at.x + x, z: at.z + z };
        if (free(at.x + z, at.z + x)) return { x: at.x + z, z: at.z + x };
      }
    }
  }
  return at;
}

/** R2.4: the portal to take when feet alone do not lead from `own` to `to`; null = walk. */
function portalTowards({ zone, onFoot, ...map }: QuestMapping, own: Point, to: Point) {
  if (!onFoot) return null;
  const isOnFoot = (point: Point): boolean => {
    const { x, z } = nearestReachable({ zone, ...map }, point);
    return onFoot[cellIndexAt(map.grid, x, z)] === 1;
  };
  const wanted = isOnFoot(to);
  if (isOnFoot(own) === wanted) return null;
  return zone.portals?.find(({ arrive }) => isOnFoot(arrive) === wanted) ?? null;
}

/** One decision of a character whose log is open. */
export function playStep(
  sim: Simulation,
  map: QuestMapping,
  player: QuestPlayer,
  entity: EntityId,
): void {
  const { world, clock } = sim;
  const { content } = map;
  const quests = content.quests;
  if (!quests) return;
  const send = (type: string, payload: unknown): void => {
    sim.enqueue({ type, actor: entity, payload });
  };
  if (world.has(entity, Dead)) return send(VITALS_COMMANDS.respawn, {});
  if (castingOf(world, entity) || isUsingQuestObject(world, entity)) return;
  if (map.onFoot && isTravelling(world, entity)) return;

  const own = world.require(entity, Position);
  const { hp, maxHp } = world.require(entity, Health);
  const share = hp / maxHp;
  const walkTo = (to: Point): void => {
    if (isMoving(world, entity)) return;
    const portal = portalTowards(map, own, to);
    if (portal && gap(own, portal.at) <= portal.use_radius_m * WELL_WITHIN) {
      if (!isInCombat(sim, entity)) send(TRAVEL_COMMANDS.portal, { portalId: portal.id });
      return;
    }
    const { x, z } = portal ? nearestReachable(map, portal.at) : to;
    // Still on the same spot: the walk was refused. A long way round needs more credit than somebody has who asks all the time.
    // Only in the walkthrough: the scenario `quests` keeps its digest.
    const { asked } = player;
    if (
      map.everything &&
      asked &&
      gap(asked.to, { x, z }) === 0 &&
      gap(asked.from, own) === 0 &&
      clock.nowMs - asked.atMs < REFUSED_WAIT_MS
    ) {
      return;
    }
    player.asked = { to: { x, z }, from: { x: own.x, z: own.z }, atMs: clock.nowMs };
    send(MOVEMENT_COMMANDS.moveTo, { x, z, seq: ++player.seq });
  };
  const bag = inventorySnapshotOf(world, entity)?.items ?? [];
  const useSkill = (kind: 'damage' | 'heal' | 'buff', targetId: EntityId): boolean => {
    const mp = world.get(entity, Mana)?.mp ?? 0;
    const skillId = knownSkillsOf(sim, entity).find((id) => {
      const skill = content.skills[id];
      return (
        skill !== undefined &&
        skill.mp_cost <= mp &&
        (skill.target === 'enemy') === (kind === 'damage') &&
        skill.effects.some((e) => e.kind === kind || (kind === 'heal' && e.kind === 'hot')) &&
        isSkillReady(world, entity, id, clock.nowMs)
      );
    });
    if (skillId === undefined) return false;
    send(SKILLS_COMMANDS.use, { skillId, targetId, seq: ++player.seq });
    return true;
  };

  // --- staying alive -------------------------------------------------------------------------------
  const fighting = world.get(entity, AutoAttack)?.target;
  if (isInCombat(sim, entity) || fighting !== undefined) {
    if (share < DRINK_BELOW && !isInventoryBusy(world, entity)) {
      const draught = bag.find((row) => content.items[row.itemId]?.use?.kind === 'restore_hp');
      if (draught) send(INVENTORY_COMMANDS.use, { instanceId: draught.instanceId });
    }
    if (share < REST_BELOW && useSkill('heal', entity)) return;
    if (fighting !== undefined) {
      if (gap(own, world.get(fighting, Position) ?? own) > 18) return;
      if (!useSkill('buff', entity)) useSkill('damage', fighting);
      return;
    }
    const attacker = world
      .query(Mob, AutoAttack)
      .filter((mob) => world.require(mob, AutoAttack).target === entity && !world.has(mob, Dead))
      .sort(
        (a, b) => gap(own, world.require(a, Position)) - gap(own, world.require(b, Position)),
      )[0];
    if (attacker !== undefined) {
      return send(COMBAT_COMMANDS.attack, { entityId: attacker, seq: ++player.seq });
    }
  } else if (isSitting(world, entity)) {
    if (share < REST_UNTIL) return;
    send(REST_COMMANDS.sit, { sit: false });
  } else if (share < REST_BELOW) {
    return send(REST_COMMANDS.sit, { sit: true });
  }

  // --- the bag ---------------------------------------------------------------------------------------
  const who = questWhoOf(world, entity);
  const log = questLogOf(world, entity);
  if (!who || !log || world.has(entity, PendingTurnIn)) return;
  if (!isInventoryBusy(world, entity)) {
    const score = (itemId: string | undefined): number => {
      const { patk = 0, pdef = 0, matk = 0, mdef = 0 } = content.items[itemId ?? '']?.stats ?? {};
      return player.classId === 'class.rune_mage' ? 2 * matk + pdef + mdef : 2 * patk + pdef + mdef;
    };
    const better = bag.find((row) => {
      const item = content.items[row.itemId];
      if (!row.slot.startsWith('bag:') || !item?.slot || item.req_level > who.level) return false;
      if (item.classes && !item.classes.some((id) => id === player.classId)) return false;
      const worn = bag.find((other) => other.slot === `equip:${item.slot ?? ''}`);
      return score(row.itemId) > score(worn?.itemId);
    });
    if (better) send(INVENTORY_COMMANDS.equip, { instanceId: better.instanceId });
    else if (
      bag.filter((row) => row.slot.startsWith('bag:')).length >
      content.balance.inventory.slots - FREE_PLACES
    ) {
      const spare = bag.find(
        (row) => row.slot.startsWith('bag:') && content.items[row.itemId]?.slot,
      );
      if (spare) send(INVENTORY_COMMANDS.destroy, { instanceId: spare.instanceId });
    }
  }

  // --- the next step ----------------------------------------------------------------------------------
  /** Talks to a person; true while the conversation is open. */
  const talkTo = (npcId: string): boolean => {
    if (npcSessionOf(world, entity)?.npcId === npcId) return true;
    const npc = placeFor({ world, content }, entity, npcId);
    if (!npc || world.has(entity, NpcApproach) || isInCombat(sim, entity)) return false;
    // Still where it called from: a wall stands between them, and the way round is longer than the last metres the server walks.
    const { called } = player;
    const isWalled = called?.npcId === npcId && gap(called, own) === 0;
    if (gap(own, npc) > APPROACH_M || (map.everything && isWalled)) walkTo(npc);
    else {
      player.called = { npcId, x: own.x, z: own.z };
      send(NPC_COMMANDS.interact, { npcId, seq: ++player.seq });
    }
    return false;
  };
  /** Hunts the nearest living mob of the templates; while all are dead it waits where they live. */
  const hunt = (mobs: ReadonlySet<string>): void => {
    let target: EntityId | undefined;
    let distance = Number.POSITIVE_INFINITY;
    for (const mob of world.query(Mob, Position)) {
      if (world.has(mob, Dead) || !mobs.has(world.require(mob, Mob).templateId)) continue;
      const d = gap(own, world.require(mob, Position));
      if (d < distance) [target, distance] = [mob, d];
    }
    if (target !== undefined) {
      if (distance > PULL_M) return walkTo(world.require(target, Position));
      return send(COMBAT_COMMANDS.attack, { entityId: target, seq: ++player.seq });
    }
    // A rare mob without a lair keeps its slot until somebody kills it: in the end nothing wanted would ever come back.
    const squatters = new Set<string>(
      map.everything
        ? map.zone.spawns.flatMap(({ mob, rare }) =>
            rare && !rare.lair && mobs.has(mob) ? [rare.mob] : [],
          )
        : [],
    );
    if (squatters.size > 0 && ![...squatters].every((id) => mobs.has(id))) return hunt(squatters);
    const home = homesOf(map, mobs).sort((a, b) => gap(own, a) - gap(own, b))[0];
    if (home && gap(own, home) > 8) walkTo(home);
  };
  const doObjective = (objective: QuestObjective, progress: QuestProgress): void => {
    switch (objective.kind) {
      case 'talk':
        talkTo(objective.npc);
        return;
      case 'visit': {
        const point = areaPoint(map, objective.area);
        if (point) walkTo(point);
        return;
      }
      case 'waystone': {
        const stone = map.zone.waystones?.find((entry) => entry.id === objective.waystone);
        if (stone) walkTo(nearestReachable(map, stone));
        return;
      }
      case 'use': {
        const object = quests.objects.find((entry) => entry.id === objective.object);
        const used = progress.points[objective.id] ?? [];
        const point = (object?.points ?? [])
          .filter((_, i) => !used.includes(i))
          // P3: an oyster is open only under water; while all are dry there is nothing to do but wait for the sea.
          .filter((own) => object?.under_water !== true || isUnderSea(sim, map.zone.id, own))
          .sort((a, b) => gap(own, a) - gap(own, b))[0];
        if (!point) return;
        if (gap(own, point) > quests.rules.use_radius_m * 0.7) walkTo(point);
        else if (!isInCombat(sim, entity)) {
          send(QUESTS_COMMANDS.use, { objectId: objective.object });
        }
        return;
      }
      case 'encounter': {
        // R2.4: its own creature stands there already, or it calls it.
        const guardian = world
          .query(Mob, Private)
          .find((mob) => world.require(mob, Private).characterIds.includes(player.characterId));
        if (guardian !== undefined) {
          return send(COMBAT_COMMANDS.attack, { entityId: guardian, seq: ++player.seq });
        }
        const encounter = content.encounters?.[objective.encounter];
        if (!encounter) return;
        const { at, use_radius_m: radius } = encounter.object;
        if (gap(own, at) > radius * WELL_WITHIN) walkTo(at);
        else if (!isInCombat(sim, entity)) send(ENCOUNTERS_COMMANDS.start, { id: encounter.id });
        return;
      }
      case 'answer': {
        // R3: the lamp both shadows come from. The two classes of the walk-through give one answer each.
        const lamp = Object.values(content.encounters ?? {}).find(({ lends }) => lends)?.object;
        if (!lamp) return;
        if (gap(own, lamp.at) > lamp.use_radius_m * WELL_WITHIN) return walkTo(lamp.at);
        const answer = player.classId === 'class.warden' ? 'stay' : 'go';
        if (!isInCombat(sim, entity)) send(ANSWERS_COMMANDS.choose, { answer });
        return;
      }
      case 'kill':
        hunt(new Set(objective.mobs));
        return;
      case 'deliver':
        hunt(
          new Set(
            Object.values(content.mobs)
              .filter((mob) => mob.level <= who.level + 1 && mob.rank === 'normal')
              .filter((mob) => piecesPerKill(content, mob, objective.item) > 0)
              .map((mob) => mob.id),
          ),
        );
    }
  };

  const bagCount = bagCountOf(world, entity);
  const running = [...log.active].flatMap(([id, progress]) => {
    const task = questTaskOf(quests, id);
    return task ? [{ task, progress, ready: isReady(task, progress, bagCount) }] : [];
  });
  const distanceTo = (npcId: string): number =>
    gap(own, placeFor({ world, content }, entity, npcId) ?? own);

  // Hand in, then take what is offered, then the work: what is near first, the story before the rest.
  const ready = running
    .filter((entry) => entry.ready)
    .sort((a, b) => distanceTo(a.task.turnIn) - distanceTo(b.task.turnIn))[0];
  if (ready) {
    const { id, turnIn, rewards } = ready.task;
    if (!talkTo(turnIn)) return;
    const [choice] = rewardChoice(rewards, player.classId, content.items);
    send(QUESTS_COMMANDS.turnIn, { npcId: turnIn, questId: id, ...(choice ? { choice } : {}) });
    return;
  }
  const offer = openTasks(map, player, who)
    .filter((task) => task.kind === 'main' || log.active.size < MAX_RUNNING)
    .sort((a, b) => distanceTo(a.giver) - distanceTo(b.giver))[0];
  if (offer) {
    if (talkTo(offer.giver)) {
      send(QUESTS_COMMANDS.accept, { npcId: offer.giver, questId: offer.id });
    }
    return;
  }
  const work = running.sort(
    (a, b) => Number(a.task.kind !== 'main') - Number(b.task.kind !== 'main'),
  )[0];
  const objective = work?.task.stages[work.progress.stage]?.find(
    (entry) => !objectiveState(entry, work.progress, bagCount).done,
  );
  if (work && objective) return doObjective(objective, work.progress);

  // Only a level is missing: hunt ordinary mobs of about the own level near here.
  const prey = new Set(
    map.zone.spawns
      .map((spawn) => content.mobs[spawn.mob])
      .filter((mob) => mob?.rank === 'normal' && !mob.ai.leash_reset)
      .filter((mob) => mob && mob.level <= who.level && mob.level >= who.level - 1)
      .map((mob) => mob!.id),
  );
  hunt(prey);
}
