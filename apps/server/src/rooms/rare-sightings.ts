/**
 * M4.18 rare hunts (docs/milestones/M4.18.md §4): tells every hunter in the zone where the rare mob of the hunt is, from
 * the moment it appears until it is gone (`rare_sighting`). Used by `ZoneQuests`; the counting is the sim's.
 */
import { rareHuntsOf, type ContentBundle } from '@ronnage/content-schema';
import type { RareSightingMessage } from '@ronnage/protocol';
import { openHuntsOf, Position, type EntityId, type Simulation } from '@ronnage/sim';

/** A living mob is looked at this often, and its hunters hear of it again when it moved this far. */
const LOOK_EVERY_MS = 5_000;
const MOVED_M = 8;

interface Sighting {
  readonly mobId: string;
  /** The hunters told, with the place they were told. */
  readonly told: Map<EntityId, { x: number; z: number }>;
}

/** The part of `ZoneQuestsHost` needed here. */
export interface RareSightingsHost {
  /** To the owner of the entity; false = nobody is connected. */
  sendToEntity(entity: EntityId, type: 'rare_sighting', message: RareSightingMessage): boolean;
  playedEntities(): EntityId[];
}

export class RareSightings {
  /** Rare mobs some quest asks for. */
  private readonly wanted: ReadonlySet<string>;
  private readonly living = new Map<EntityId, Sighting>();
  private nextLookMs = 0;

  constructor(
    private readonly deps: { readonly content: ContentBundle; readonly sim: Simulation },
    private readonly host: RareSightingsHost,
  ) {
    const { quests, zones } = deps.content;
    const hunts = quests ? Object.values(rareHuntsOf(quests, zones)) : [];
    this.wanted = new Set(
      hunts.flatMap((byObjective) => Object.values(byObjective)).map((h) => h.mobId),
    );
  }

  /** `spawn.mob_spawned`: the announcement goes out after this step, when the mob stands in its place. */
  appeared(mob: EntityId, templateId: string): void {
    if (!this.wanted.has(templateId)) return;
    this.living.set(mob, { mobId: templateId, told: new Map() });
    this.nextLookMs = 0;
  }

  /** It died or vanished. Everybody who was told hears it, also those whose hunt just ended. */
  gone(mob: EntityId): void {
    const sighting = this.living.get(mob);
    if (!sighting) return;
    this.living.delete(mob);
    for (const hunter of sighting.told.keys()) this.send(hunter, mob, sighting.mobId, null);
  }

  /** After a `quest_log`: the page may be a new one, so it hears everything again. */
  tellAgain(hunter: EntityId): void {
    for (const { told } of this.living.values()) told.delete(hunter);
    if (this.living.size > 0) this.look([hunter]);
  }

  leave(hunter: EntityId): void {
    for (const { told } of this.living.values()) told.delete(hunter);
  }

  afterStep(): void {
    const { nowMs } = this.deps.sim.clock;
    if (this.living.size === 0 || nowMs < this.nextLookMs) return;
    this.nextLookMs = nowMs + LOOK_EVERY_MS;
    this.look(this.host.playedEntities());
  }

  private look(hunters: readonly EntityId[]): void {
    const { world } = this.deps.sim;
    for (const hunter of hunters) {
      const hunts = openHuntsOf({ world, content: this.deps.content }, hunter);
      for (const [mob, { mobId, told }] of this.living) {
        const before = told.get(hunter);
        if (!hunts.includes(mobId)) {
          // The hunt is over or given up: no mark stays behind.
          if (before) this.send(hunter, mob, mobId, null);
          told.delete(hunter);
          continue;
        }
        const at = world.exists(mob) ? world.get(mob, Position) : undefined;
        if (!at) continue;
        if (before && Math.hypot(at.x - before.x, at.z - before.z) < MOVED_M) continue;
        const place = { x: at.x, z: at.z };
        if (this.send(hunter, mob, mobId, place)) told.set(hunter, place);
      }
    }
  }

  private send(
    hunter: EntityId,
    entity: EntityId,
    mobId: string,
    at: { x: number; z: number } | null,
  ): boolean {
    return this.host.sendToEntity(hunter, 'rare_sighting', { mobId, entity, at });
  }
}
