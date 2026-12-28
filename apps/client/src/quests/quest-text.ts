/**
 * M6.1 (docs/milestones/M6.1.md §9, §10): words of quests, contracts and their objectives, from the
 * i18n catalog and the baked guides. Pure; names stay in the nominative, so nothing is declined.
 */
import {
  objectiveTextKey,
  questTextKey,
  type ItemCatalog,
  type NpcGuide,
  type NpcGuideEntry,
  type QuestObjective,
  type QuestText,
  type WorldGuide,
  type WorldGuideArea,
} from '@ronnage/content-schema';
import { areaAt, type QuestTask } from '@ronnage/shared';
import type { Walkers } from '../features/walkers/public';
import type { MessageParams, Translate } from '../i18n/translator';
import type { GroundPoint } from '../npc/contracts';
import { npcsOfZone } from '../npc/npc-guide';
import { isHere } from '../npc/presence';
import { zoneGuideOf } from '../world-guide';
import { archToward, wayInto } from './quest-ways';

export interface QuestTextSource {
  t: Translate;
  items: Pick<ItemCatalog, 'items'> | null;
  npcs: NpcGuide | null;
  world: WorldGuide | null;
  zoneId: () => string;
  /** M6.5: where somebody who walks is now, null = as in the guide. */
  personAt?: Walkers['placeOf'];
}

export class QuestWords {
  constructor(private readonly source: QuestTextSource) {}

  /** The text of a key, null when the catalog has none. */
  optional(key: string, params?: MessageParams): string | null {
    const text = this.source.t(key, params);
    return text === key ? null : text;
  }

  name(questId: string): string {
    return this.source.t(questTextKey(questId, 'name'));
  }

  text(questId: string, text: QuestText): string {
    return this.source.t(questTextKey(questId, text));
  }

  person(npcId: string): string {
    return this.source.t(`${npcId}.name`);
  }

  mob(mobId: string): string {
    return this.source.t(`${mobId}.name`);
  }

  item(itemId: string): string {
    const { items, t } = this.source;
    const entry = items && Object.hasOwn(items.items, itemId) ? items.items[itemId] : undefined;
    return t(entry?.nameKey ?? `${itemId}.name`);
  }

  /** Most precise named area of a place (`areaAt`: the first one wins), '' = none. */
  place({ x, z }: GroundPoint): string {
    const area = areaAt(zoneGuideOf(this.source.world, this.source.zoneId()).areas, x, z);
    return area ? this.source.t(area.nameKey) : '';
  }

  /** Areas of the zone, the first one that holds a place wins. */
  areas(): readonly WorldGuideArea[] {
    return zoneGuideOf(this.source.world, this.source.zoneId()).areas;
  }

  /** Name of a zone area by its id, '' = unknown. */
  area(areaId: string): string {
    const area = this.areas().find(({ id }) => id === areaId);
    return area ? this.source.t(area.nameKey) : '';
  }

  /** R2.4: the arch that leads from here to there and its name; H1: else the place where the way up to it begins; null = straight there. */
  archToward(from: GroundPoint, goal: GroundPoint): (GroundPoint & { label: string }) | null {
    const guide = zoneGuideOf(this.source.world, this.source.zoneId());
    const arch = archToward(guide, from, goal);
    if (arch) return { x: arch.x, z: arch.z, label: this.source.t(arch.nameKey) };
    const way = wayInto(guide, from, goal);
    const place = way && areaAt(guide.areas, way.x, way.z);
    return place && { ...way, label: this.source.t(place.nameKey) };
  }

  /** „Promluv: Rychtář Matěj“. */
  talkTo(npcId: string): string {
    return this.source.t('ui.quests.talk', { name: this.person(npcId) });
  }

  private entryOf(npcId: string): NpcGuideEntry | undefined {
    const { npcs, zoneId } = this.source;
    return npcsOfZone(npcs, zoneId()).find((entry) => entry.id === npcId && isHere(entry));
  }

  /** M6.5: it goes from place to place. */
  walks(npcId: string): boolean {
    return this.entryOf(npcId)?.walk !== undefined;
  }

  /** Where a person is now, null for somebody who is not in the zone (P4: or not for this character). */
  whereIs(npcId: string): GroundPoint | null {
    const entry = this.entryOf(npcId);
    return entry ? (this.source.personAt?.(npcId) ?? entry) : null;
  }

  /** „Kovář Radim, Lipovec“; M6.5: for somebody who walks „Posel Bohouš, mezi Lipovcem a Rákosnou“. */
  personAtPlace(npcId: string, key = 'ui.quests.offered_by'): string {
    const walk = this.entryOf(npcId)?.walk;
    const at = this.whereIs(npcId);
    const npc = this.person(npcId);
    const place = walk ? this.source.t(walk.nameKey) : at ? this.place(at) : '';
    return place === '' ? npc : this.source.t(key, { npc, place });
  }

  objective(taskId: string, objective: QuestObjective): string {
    const own = this.optional(objectiveTextKey(taskId, objective.id));
    if (own !== null) return own;
    const { t } = this.source;
    switch (objective.kind) {
      case 'kill':
        return t('ui.quests.kill', {
          name: objective.mobs
            .map((mob) => this.mob(mob))
            .reduce((a, b) => t('ui.quests.or', { a, b })),
        });
      case 'talk':
        return this.talkTo(objective.npc);
      case 'waystone': {
        const stones = zoneGuideOf(this.source.world, this.source.zoneId()).waystones ?? [];
        const stone = stones.find(({ id }) => id === objective.waystone);
        return t('ui.quests.waystone', { name: stone ? t(stone.nameKey) : objective.waystone });
      }
      case 'deliver':
        return t('ui.quests.deliver', { name: this.item(objective.item) });
      // `visit`, `use`, `event`, `encounter` and `answer` always have their own words (content-build).
      case 'visit':
      case 'use':
      case 'event':
      case 'encounter':
      case 'answer':
        return this.name(taskId);
    }
  }

  /** „Vrať se: …“, or „Ohlas se: …“ when somebody else takes the quest. */
  goTo(task: Pick<QuestTask, 'giver' | 'turnIn'>): string {
    return this.source.t(
      task.turnIn === task.giver ? 'ui.quests.turn_in' : 'ui.quests.turn_in_other',
      { name: this.person(task.turnIn) },
    );
  }
}
