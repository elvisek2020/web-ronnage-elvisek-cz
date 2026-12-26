/**
 * M4.18 (docs/milestones/M4.18.md §2, ADR 0070): ground that hurts, server side. Turns the events of the sim module
 * `hazards` into `combat_events` entries and `hazard_state`, and tells the sim when nobody is there to walk away.
 */
import type { CombatEventMessage, ServerMessages } from '@ronnage/protocol';
import {
  burningOn,
  HAZARDS_COMMANDS,
  type Command,
  type EntityId,
  type ShelterPayload,
  type SimEvents,
  type Simulation,
} from '@ronnage/sim';

export interface ZoneHazardsHost {
  /** To the owner of the entity; false = nobody is connected. */
  sendToEntity<K extends keyof ServerMessages>(
    entity: EntityId,
    type: K,
    message: ServerMessages[K],
  ): boolean;
  /** Joins the events every client in sight gets after the step. */
  pushCombatEvent(event: CombatEventMessage): void;
}

/** `hazards.burned` -> one `combat_events` entry. */
export function burnEventOf(event: SimEvents['hazards.burned']): CombatEventMessage {
  const { entity, hazard, amount, killed, absorbed } = event;
  return {
    src: 0,
    dst: entity,
    dmg: amount,
    crit: false,
    miss: false,
    killed,
    hazard,
    ...(absorbed ? { absorbed } : {}),
  };
}

export class ZoneHazards {
  constructor(
    private readonly sim: Simulation,
    private readonly host: ZoneHazardsHost,
  ) {}

  subscribe(): void {
    const { bus, clock } = this.sim;
    bus.on('hazards.burned', (event) => {
      const burn = burnEventOf(event);
      if (!event.private) return this.host.pushCombatEvent(burn);
      // R2.4: embers of a private fight: nobody else sees what burns there.
      this.host.sendToEntity(event.entity, 'combat_events', { tick: clock.tick, events: [burn] });
    });
    bus.on('hazards.changed', ({ entity, hazard }) => {
      this.host.sendToEntity(entity, 'hazard_state', { hazard });
    });
  }

  /** After every `self`: the state goes on, the character is safe until it moves. */
  sendJoinState(entity: EntityId): void {
    this.host.sendToEntity(entity, 'hazard_state', { hazard: burningOn(this.sim.world, entity) });
    this.shelter(entity, false);
  }

  /** The connection dropped or the character lingers after a combat logout: it does not burn meanwhile. */
  away(entity: EntityId | null): void {
    if (entity !== null) this.shelter(entity, true);
  }

  private shelter(entity: EntityId, away: boolean): void {
    const command: Command<ShelterPayload> = {
      type: HAZARDS_COMMANDS.shelter,
      actor: null,
      payload: { entity, away },
    };
    this.sim.enqueue(command);
  }
}
