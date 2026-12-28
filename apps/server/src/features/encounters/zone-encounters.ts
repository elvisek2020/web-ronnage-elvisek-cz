/**
 * Fights that belong to one character (R2.4, ADR 0090, docs/modules/encounters.md), server side: the module `encounters` leads them, here
 * their owner hears how they go and everybody in sight who fights something they do not see. Whom the creature itself, its marks and
 * its blows are shown to is no matter of this file: `aoi` and `sendCombatEvents` ask `mayMeet`.
 */
import {
  type ENCOUNTER_NEWS,
  type ENCOUNTER_NOISES,
  ENCOUNTER_REJECT_REASONS,
  type ENCOUNTER_RESULTS,
  type EncounterRejectReason,
  type EncounterStateMessage,
} from '@ronnage/protocol';
import {
  type Command,
  type EncounterAwayPayload,
  type EncounterCancelPayload,
  encounterFighters,
  ENCOUNTERS_COMMANDS,
  ENCOUNTERS_ERRORS,
  type EncountersError,
  encounterStateOf,
  type EncounterStartPayload,
  type EntityId,
  mayMeet,
  type SIM_ENCOUNTER_NEWS,
  type SIM_ENCOUNTER_NOISES,
  type SIM_ENCOUNTER_RESULTS,
  type SimEncounterNews,
  type SimEvents,
  type TickReport,
  visibleTo,
} from '@ronnage/sim';
import { loggableError } from '../../logger';
import { isStaff, type ModerationRepository } from '../../moderation/types';
import type { RoomSurface } from '../../rooms/host/room-host';

// The sim mirrors the words of the protocol.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const REASONS_MATCH: Same<EncountersError, EncounterRejectReason> = true;
const RESULTS_MATCH: Same<typeof SIM_ENCOUNTER_RESULTS, typeof ENCOUNTER_RESULTS> = true;
const NEWS_MATCH: Same<typeof SIM_ENCOUNTER_NEWS, typeof ENCOUNTER_NEWS> = true;
const NOISES_MATCH: Same<typeof SIM_ENCOUNTER_NOISES, typeof ENCOUNTER_NOISES> = true;
void [REASONS_MATCH, RESULTS_MATCH, NEWS_MATCH, NOISES_MATCH];

const isReason = (code: string): code is EncounterRejectReason =>
  Object.hasOwn(ENCOUNTERS_ERRORS, code);

export class ZoneEncounters {
  /** `encounters.start` of this step → the id the client asked for. */
  private readonly starts = new Map<Command, string>();
  /** V1: whose role is being read from the database, with the id of the fight. */
  private readonly asks = new Map<EntityId, string>();
  /** The list each client was told last, by its character; missing = the empty one. */
  private readonly told = new Map<EntityId, string>();

  constructor(
    private readonly room: Pick<
      RoomSurface,
      | 'sim'
      | 'content'
      | 'metrics'
      | 'log'
      | 'now'
      | 'isClosed'
      | 'ownerOf'
      | 'played'
      | 'sendToEntity'
    >,
    private readonly staff: Pick<ModerationRepository, 'staffStatusOf'> | null,
  ) {}

  subscribe(): void {
    const { bus } = this.room.sim;
    const { encounters: metrics } = this.room.metrics;
    bus.on('encounters.started', ({ entity, encounterId }) => {
      metrics.started.inc({ encounter: encounterId });
      this.sendState(entity);
    });
    bus.on('encounters.changed', ({ entity }) => this.sendState(entity));
    // HN, PV1: what happens in the middle of a phase.
    bus.on('encounters.told', ({ entity, news }) => this.sendState(entity, news));
    bus.on('encounters.ended', (event) => {
      const { encounterId, result, ms } = event;
      metrics.ended.inc({ encounter: encounterId, result });
      if (result === 'won') metrics.wonSeconds.observe({ encounter: encounterId }, ms / 1000);
      this.sendEnd(event);
    });
  }

  /**
   * `encounter_start`. V1: for one that sleeps the role of the account is read first, every time: the one the connection remembers may be old.
   * Whoever is no staff gets the answer of the simulation for a fight that does not exist.
   */
  async ask(actor: EntityId, id: string): Promise<void> {
    const { encounters = {} } = this.room.content;
    if (!(Object.hasOwn(encounters, id) && encounters[id]?.asleep)) return this.start(actor, id);
    if (this.asks.has(actor)) return;
    this.asks.set(actor, id);
    const isWoken = await this.isStaff(actor);
    // The connection is gone, or the zone has closed meanwhile: nobody is there to fight.
    if (this.asks.get(actor) !== id) return;
    this.asks.delete(actor);
    if (!this.room.isClosed()) this.start(actor, id, isWoken);
  }

  private async isStaff(actor: EntityId): Promise<boolean> {
    const { log, now, ownerOf } = this.room;
    const accountId = ownerOf(actor)?.accountId;
    if (!this.staff || accountId === undefined) return false;
    try {
      const status = await this.staff.staffStatusOf(accountId, new Date(now()));
      const isWoken = status !== null && isStaff(status.role) && status.bannedUntil === null;
      if (isWoken) log.info({ accountId, role: status.role }, 'staff wakes a fight that sleeps');
      return isWoken;
    } catch (err) {
      log.error({ err: loggableError(err), accountId }, 'encounter start: role check failed');
      return false;
    }
  }

  /** What was asked counts no more: the connection is gone, or somebody else plays the character. */
  forget(entity: EntityId): void {
    this.asks.delete(entity);
  }

  private start(actor: EntityId, id: string, staff = false): void {
    const siblings = this.siblingsInFights(actor);
    const command: Command<EncounterStartPayload> = {
      type: ENCOUNTERS_COMMANDS.start,
      actor,
      payload: { id, ...(staff ? { staff } : {}), ...(siblings > 0 ? { siblings } : {}) },
    };
    this.starts.set(command, id);
    this.room.sim.enqueue(command);
  }

  /** Other characters of the same account that fight, or have asked to in this very step. */
  private siblingsInFights(actor: EntityId): number {
    const { sim, ownerOf } = this.room;
    const accountId = ownerOf(actor)?.accountId;
    if (accountId === undefined) return 0;
    const busy = new Set<EntityId | null>([
      ...encounterFighters(sim.world).map(({ fighter }) => fighter),
      ...[...this.starts.keys()].map((command) => command.actor),
    ]);
    busy.delete(actor);
    return [...busy].filter((other) => other !== null && ownerOf(other)?.accountId === accountId)
      .length;
  }

  /** The refused starts of the step. */
  report({ commands }: TickReport): void {
    for (const { command, result } of commands) {
      const id = this.starts.get(command);
      if (id === undefined) continue;
      this.starts.delete(command);
      if (result.ok || command.actor === null) continue;
      const reason = isReason(result.reason) ? result.reason : 'invalid';
      const { i18nKey } = ENCOUNTER_REJECT_REASONS[reason];
      this.room.sendToEntity(command.actor, 'encounter_rejected', { id, reason, i18nKey });
    }
  }

  /** After every `self`: the fight goes on, and whoever fights in sight is told anew. */
  sendJoinState(entity: EntityId): void {
    this.away(entity, false);
    this.sendState(entity);
    this.told.delete(entity);
    this.tellFighters(entity);
  }

  /** Nobody is connected to the character, or somebody is again. */
  away(entity: EntityId, away: boolean): void {
    const command: Command<EncounterAwayPayload> = {
      type: ENCOUNTERS_COMMANDS.away,
      actor: null,
      payload: { entity, away },
    };
    if (this.mayFight(entity)) this.room.sim.enqueue(command);
  }

  /**
   * Hardly anybody has a fight of his own: no command for all the others. A start that waits for the next step counts, or the
   * creature would begin with somebody who is gone already.
   */
  private mayFight(entity: EntityId): boolean {
    return (
      encounterStateOf(this.room.sim, entity) !== null ||
      [...this.starts.keys()].some(({ actor }) => actor === entity)
    );
  }

  /** The player has left in the middle of it, or the zone closes. */
  cancel(entity: EntityId): void {
    const command: Command<EncounterCancelPayload> = {
      type: ENCOUNTERS_COMMANDS.cancel,
      actor: null,
      payload: { entity },
    };
    if (this.mayFight(entity)) this.room.sim.enqueue(command);
  }

  left(entity: EntityId): void {
    this.forget(entity);
    this.told.delete(entity);
  }

  afterStep(): void {
    if (this.told.size === 0 && encounterFighters(this.room.sim.world).length === 0) return;
    for (const { entity } of this.room.played()) this.tellFighters(entity);
  }

  /** `encounter_fighters` when the list of this character changed. */
  private tellFighters(entity: EntityId): void {
    const { world } = this.room.sim;
    const seen = new Set(visibleTo(world, entity));
    const entities = encounterFighters(world)
      .filter(
        ({ fighter, mob }) =>
          fighter !== entity && seen.has(fighter) && !mayMeet(world, entity, mob),
      )
      .map(({ fighter }) => fighter)
      .sort((a, b) => a - b);
    const list = entities.join();
    if (list === (this.told.get(entity) ?? '')) return;
    if (!this.room.sendToEntity(entity, 'encounter_fighters', { entities })) return;
    if (list === '') this.told.delete(entity);
    else this.told.set(entity, list);
  }

  private sendState(entity: EntityId, news?: SimEncounterNews): void {
    const state = encounterStateOf(this.room.sim, entity);
    if (!state) return;
    this.room.sendToEntity(entity, 'encounter_state', { ...state, ...(news ? { news } : {}) });
  }

  private sendEnd(event: SimEvents['encounters.ended']): void {
    const { entity, mob, encounterId: id, result, phase } = event;
    const phases = this.room.content.encounters?.[id]?.phases.length ?? phase;
    const message: EncounterStateMessage = { id, mob, phase, phases, remainingMs: 0, result };
    this.room.sendToEntity(entity, 'encounter_state', message);
  }
}
