/**
 * M6.2 "Větší svět" (ADR 0040, docs/milestones/M6.2.md §6.6): the room adapter of the sim modules
 * `discovery` and `travel`, like ZoneEvents (zone-events.ts). It
 *
 * - loads the stored discoveries in onAuth (`loadJoinDiscoveries`; any failure = only the
 *   `known_by_default` stones, never a join error). After a failed load the restore says
 *   `unknown: true`, so the sim pauses the character's discovery scan (a stored landmark must not
 *   pay its XP again); every autosave retries the load and a successful one queues a complete
 *   restore that resumes the scan;
 * - queues `discovery.restore` for every spawned entity (from `presence.player_entered`, so it runs
 *   at the start of the next tick; the sim's scan skips the spawn tick) and answers it with
 *   `discoveries`;
 * - sends `discoveries` and `travel_state` after every `self` (takeover, reconnection: at once from
 *   the sim);
 * - turns `waystone_travel` into `travel.start`, R2.4: `portal_use` into `travel.portal` (the protocol `seq` is kept here and echoed in
 *   `travel_rejected`) and refused commands into `travel_rejected` (`cooldown` with
 *   `params.seconds`);
 * - persists every `discovery.found` (`DiscoveryRepository.add`, one insert per character and tick,
 *   `ON CONFLICT DO NOTHING`) and sends `discovery_found` once the insert settled; failed rows stay
 *   in memory, are merged into a later restore of the character in this process and retried on
 *   every autosave until stored;
 * - forwards `travel.started` / `travel.ended` as `travel_state`, counts respawn points, and queues
 *   `travel.cancel` for takeover, combat-logout linger and maintenance drain;
 * - after each step updates the dormant mob gauge and the A* window histogram.
 *
 * A teleport (`movement.teleported`, reasons `travel` and `respawn`) needs nothing here: like
 * `gm.teleported` the position change reaches the state projection and AOI in the same tick, and
 * the owner's client snaps (jump > STEER_SNAP_M); the sim already ended path and steering, whose
 * `steer_ack {active: false}` goes out as usual.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  TRAVEL_REJECT_REASONS,
  type DiscoveryKind,
  type PortalUseMessage,
  type ServerMessages,
  type TravelEndReason,
  type TravelRejectedMessage,
  type TravelRejectReason,
  type TravelStateMessage,
  type WaystoneTravelMessage,
} from '@ronnage/protocol';
import {
  DISCOVERY_COMMANDS,
  discoveriesOf,
  dormantMobCount,
  drainPathWindowSamples,
  TRAVEL_COMMANDS,
  travelStateOf,
  type Command,
  type DiscoveryRestorePayload,
  type EntityId,
  type SIM_DISCOVERY_KINDS,
  type SIM_TRAVEL_END_REASONS,
  type SimEvents,
  type Simulation,
  type TickReport,
  type TravelCancelPayload,
  type TravelPortalPayload,
  type TravelStartPayload,
} from '@ronnage/sim';
import type { CharacterRecord } from '../characters/types';
import type { DiscoveryRepository, DiscoveryRow } from '../characters/discoveries';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import type { DISCOVERY_KINDS, TRAVEL_END_REASONS } from '@ronnage/protocol';

// --- compile-time guard: the sim mirrors the protocol vocabulary (docs/milestones/M6.2.md §5) ----

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const KINDS_MATCH: Same<typeof SIM_DISCOVERY_KINDS, typeof DISCOVERY_KINDS> = true;
const END_REASONS_MATCH: Same<typeof SIM_TRAVEL_END_REASONS, typeof TRAVEL_END_REASONS> = true;
void [KINDS_MATCH, END_REASONS_MATCH];

/** Sends typed server messages (a Colyseus client). */
export interface WorldClient {
  send<T extends keyof ServerMessages>(type: T, message: ServerMessages[T]): void;
}

/** What the room provides (features/world/feature.ts). */
export interface ZoneWorldHost {
  /**
   * Sends to the current (non-lingering, not reconnecting) binding of a player entity; false when
   * there is none.
   */
  sendToEntity<T extends keyof ServerMessages>(
    entity: EntityId,
    type: T,
    message: ServerMessages[T],
  ): boolean;
  /** Character id of a spawned player entity (lingering ones included), else undefined. */
  characterIdOf(entity: EntityId): string | undefined;
}

export interface ZoneWorldDeps {
  readonly zoneId: string;
  readonly content: ContentBundle;
  readonly sim: Simulation;
  readonly repository: DiscoveryRepository;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
}

/** Sim `TRAVEL_ERRORS` code → protocol reason (`invalid_actor`, `invalid_payload`, `disabled` → `invalid`). */
export function travelRejectReasonOf(code: string): TravelRejectReason {
  return code !== 'invalid' && Object.hasOwn(TRAVEL_REJECT_REASONS, code)
    ? (code as TravelRejectReason)
    : 'invalid';
}

/** `travel_rejected` for a refused `travel.start` (`cooldownMs` only used for `cooldown`). */
export function travelRejectedMessage(
  code: string,
  seq: number | undefined,
  cooldownMs: number,
): TravelRejectedMessage {
  const reason = travelRejectReasonOf(code);
  const message: TravelRejectedMessage = {
    reason,
    i18nKey: TRAVEL_REJECT_REASONS[reason].i18nKey,
  };
  if (reason === 'cooldown')
    message.params = { seconds: Math.max(1, Math.ceil(cooldownMs / 1000)) };
  if (seq !== undefined) message.seq = seq;
  return message;
}

/**
 * M6.2 (§6.6): the joining character's stored discoveries. Never fails a join: any error gives
 * `null` (= unknown: the session starts with only the `known_by_default` stones and a paused scan,
 * `ZoneWorld.restoreOnSpawn`) and a log line.
 */
export async function loadJoinDiscoveries(
  repository: DiscoveryRepository | null,
  character: CharacterRecord,
  zoneId: string,
  log: Logger,
): Promise<DiscoveryRow[] | null> {
  if (!repository) return [];
  try {
    return await repository.load(character.id, zoneId);
  } catch (err) {
    log.error(
      { err: loggableError(err), characterId: character.id },
      'zone join: loading the discoveries failed, scan paused until a reload succeeds',
    );
    return null;
  }
}

const rowKey = (row: DiscoveryRow) => `${row.kind}:${row.refId}`;

/** A found discovery waiting for its insert (and the owner's `discovery_found`). */
interface FoundRow {
  readonly entity: EntityId;
  readonly row: DiscoveryRow;
  readonly xp: number;
}

export class ZoneWorld {
  /** Restore commands of this or the previous step → entity (answered with `discoveries`). */
  private readonly restores = new Map<Command, EntityId>();
  /** `travel.start` and `travel.portal` commands queued from the client → its `seq`. */
  private readonly starts = new Map<Command, number | undefined>();
  /** Discoveries of the current step per character (flushed after the step, one insert each). */
  private found = new Map<string, FoundRow[]>();
  /** Rows not yet confirmed stored per character id (merged into restores, retried on autosave). */
  private readonly unsaved = new Map<string, Map<string, DiscoveryRow>>();
  /**
   * Rows loaded in onAuth per character id, until its entity spawned (`restoreOnSpawn`); null =
   * the load failed (the stored set is unknown).
   */
  private readonly staged = new Map<string, readonly DiscoveryRow[] | null>();
  /** Spawned characters whose stored set is unknown → entity (load retried on every autosave). */
  private readonly unloaded = new Map<string, EntityId>();
  /** Characters with a reload in flight. */
  private readonly reloading = new Set<string>();
  /** Running insert chain per character id (inserts of one character run one after another). */
  private readonly chains = new Map<string, Promise<void>>();
  private disposed = false;

  constructor(
    private readonly deps: ZoneWorldDeps,
    private readonly host: ZoneWorldHost,
  ) {}

  /** Subscribes to the sim events (call once, after the room's own presence handlers). */
  subscribe(): void {
    const { bus } = this.deps.sim;
    bus.on('discovery.found', (event) => this.guard('discovery.found', () => this.onFound(event)));
    bus.on('travel.started', (event) =>
      this.guard('travel.started', () => this.onTravelStarted(event)),
    );
    bus.on('travel.ended', (event) => this.guard('travel.ended', () => this.onTravelEnded(event)));
    bus.on('travel.respawn_point', (event) =>
      this.guard('travel.respawn_point', () =>
        this.deps.metrics.world.respawnPoints.inc({ point: event.pointId }),
      ),
    );
  }

  /**
   * Keeps the rows loaded in onAuth for the character's coming spawn (room `spawn`); null = the
   * load failed.
   */
  stageJoin(characterId: string, loaded: readonly DiscoveryRow[] | null): void {
    this.staged.set(characterId, loaded);
  }

  /**
   * Called from the room's `presence.player_entered` handler: queues `discovery.restore` with the
   * staged rows loaded in onAuth plus the rows of this character still waiting for their insert
   * (a quick rejoin may have read the DB before them). A failed load (staged null) restores with
   * `unknown: true` and remembers the character for the autosave reload.
   */
  restoreOnSpawn(characterId: string, entity: EntityId): void {
    const staged = this.staged.get(characterId);
    this.staged.delete(characterId);
    const unknown = staged === null;
    if (unknown) this.unloaded.set(characterId, entity);
    else this.unloaded.delete(characterId);
    this.queueRestore(characterId, entity, staged ?? [], unknown);
  }

  /** Queues `discovery.restore` with `loaded` plus the character's rows still waiting for their insert. */
  private queueRestore(
    characterId: string,
    entity: EntityId,
    loaded: readonly DiscoveryRow[],
    unknown: boolean,
  ): void {
    const rows = new Map<string, DiscoveryRow>();
    for (const row of loaded) rows.set(rowKey(row), row);
    for (const [key, row] of this.unsaved.get(characterId) ?? []) rows.set(key, row);
    const payload: DiscoveryRestorePayload = { entity, waystones: [], landmarks: [] };
    for (const row of rows.values()) {
      if (row.kind === 'waystone') payload.waystones.push(row.refId);
      else payload.landmarks.push(row.refId);
    }
    if (unknown) payload.unknown = true;
    const command: Command<DiscoveryRestorePayload> = {
      type: DISCOVERY_COMMANDS.restore,
      actor: null,
      payload,
    };
    this.restores.set(command, entity);
    this.deps.sim.enqueue(command);
  }

  /**
   * After a `self` of a takeover or reconnection (the entity already has its discoveries): sends
   * `discoveries` and `travel_state` now. A fresh spawn gets `travel_state` now and `discoveries`
   * when its restore ran (`fresh`).
   */
  sendJoinState(client: WorldClient, entity: EntityId, fresh = false): void {
    if (!fresh) client.send('discoveries', this.discoveriesMessage(entity));
    client.send('travel_state', this.travelState(entity));
  }

  /** `waystone_travel` of the client controlling `actor` (already Zod-validated and rate limited). */
  handleTravel(actor: EntityId, message: WaystoneTravelMessage): void {
    const command: Command<TravelStartPayload> = {
      type: TRAVEL_COMMANDS.start,
      actor,
      payload: { to: message.to },
    };
    this.starts.set(command, message.seq);
    this.deps.sim.enqueue(command);
  }

  /** R2.4: `portal_use` of the client controlling `actor`. */
  handlePortal(actor: EntityId, { portalId, seq }: PortalUseMessage): void {
    const command: Command<TravelPortalPayload> = {
      type: TRAVEL_COMMANDS.portal,
      actor,
      payload: { portalId },
    };
    this.starts.set(command, seq);
    this.deps.sim.enqueue(command);
  }

  /**
   * Queues the trusted `travel.cancel` (takeover, combat-logout linger, maintenance drain). A
   * running channel ends `cancelled`; no-op otherwise.
   */
  cancelTravel(entity: EntityId | null): void {
    if (entity === null) return;
    const command: Command<TravelCancelPayload> = {
      type: TRAVEL_COMMANDS.cancel,
      actor: null,
      payload: { entity },
    };
    this.deps.sim.enqueue(command);
  }

  /** Command outcomes of the last step: restore answers and refused travel starts. */
  handleTickReport(report: TickReport): void {
    const { metrics } = this.deps;
    for (const { command, result } of report.commands) {
      if (command.type === DISCOVERY_COMMANDS.restore) {
        const entity = this.restores.get(command);
        if (entity === undefined) continue;
        this.restores.delete(command);
        if (result.ok)
          this.host.sendToEntity(entity, 'discoveries', this.discoveriesMessage(entity));
        else this.deps.log.warn({ entity, reason: result.reason }, 'discovery restore refused');
        continue;
      }
      if (!this.starts.has(command)) continue;
      const seq = this.starts.get(command);
      this.starts.delete(command);
      if (result.ok || command.actor === null) continue;
      const cooldownMs = travelStateOf(
        this.deps.sim.world,
        command.actor,
        this.deps.sim.clock.nowMs,
      ).cooldownMs;
      const message = travelRejectedMessage(result.reason, seq, cooldownMs);
      if (command.type === TRAVEL_COMMANDS.start) {
        metrics.world.waystoneRejects.inc({ reason: message.reason });
        metrics.world.waystoneTravels.inc({ result: 'rejected' });
      }
      this.host.sendToEntity(command.actor, 'travel_rejected', message);
    }
  }

  /** After every step: persists the step's discoveries, then the gauges. */
  afterStep(): void {
    const { metrics, zoneId, sim } = this.deps;
    const found = this.found;
    this.found = new Map();
    for (const [characterId, rows] of found) this.persist(characterId, rows);
    if (sim.clock.tick % 10 === 0) {
      metrics.world.mobsDormant.set({ zone: zoneId }, dormantMobCount(sim.world));
    }
    for (const cells of drainPathWindowSamples(sim.world)) {
      metrics.world.pathWindowCells.observe({ zone: zoneId }, cells);
    }
  }

  /**
   * Autosave tick: retries every unsaved row (the sim emits each discovery only once) and the load
   * of every character whose stored set is unknown.
   */
  autosave(): void {
    this.reloadUnknown();
    for (const [characterId, rows] of this.unsaved) {
      if (rows.size === 0 || this.chains.has(characterId)) continue;
      this.persist(
        characterId,
        [...rows.values()].map((row) => ({ entity: 0, row, xp: 0 })),
        false,
      );
    }
  }

  /** Resolves once every running insert settled (drain, shutdown). Never rejects. */
  settled(): Promise<void> {
    return Promise.all([...this.chains.values()]).then(() => {});
  }

  dispose(): void {
    this.disposed = true;
    this.deps.metrics.world.mobsDormant.remove({ zone: this.deps.zoneId });
  }

  // --- internals ------------------------------------------------------------------------------

  /**
   * Retries the load of every spawned character whose stored set is unknown (one load per
   * character at a time). Success queues a complete restore, which resumes the sim's scan; a
   * character that left meanwhile is forgotten.
   */
  private reloadUnknown(): void {
    const { repository, zoneId, log } = this.deps;
    for (const [characterId, entity] of this.unloaded) {
      if (this.reloading.has(characterId)) continue;
      if (this.host.characterIdOf(entity) !== characterId) {
        this.unloaded.delete(characterId);
        continue;
      }
      this.reloading.add(characterId);
      repository
        .load(characterId, zoneId)
        .then(
          (rows) => {
            if (this.disposed || this.unloaded.get(characterId) !== entity) return;
            this.unloaded.delete(characterId);
            if (this.host.characterIdOf(entity) !== characterId) return;
            this.queueRestore(characterId, entity, rows, false);
          },
          (err: unknown) => {
            log.warn(
              { err: loggableError(err), characterId },
              'reloading the discoveries failed, retrying on the next autosave',
            );
          },
        )
        .finally(() => this.reloading.delete(characterId));
    }
  }

  private discoveriesMessage(entity: EntityId): ServerMessages['discoveries'] {
    const { waystones, landmarks } = discoveriesOf(this.deps.sim.world, this.deps.content, entity);
    return { waystones: [...waystones], landmarks: [...landmarks] };
  }

  /** `ended` = the channel that is just over. */
  private travelState(
    entity: EntityId,
    ended?: { reason: TravelEndReason; portal?: true },
  ): TravelStateMessage {
    const state = travelStateOf(this.deps.sim.world, entity, this.deps.sim.clock.nowMs);
    const message: TravelStateMessage = {
      to: state.to,
      castMs: state.castMs,
      remainingMs: state.remainingMs,
      cooldownMs: state.cooldownMs,
    };
    if (state.portal ?? ended?.portal) message.portal = true;
    if (ended) message.reason = ended.reason;
    return message;
  }

  private onFound(event: SimEvents['discovery.found']): void {
    const kind: DiscoveryKind = event.kind;
    this.deps.metrics.world.discoveries.inc({ kind });
    const characterId = this.host.characterIdOf(event.entity);
    if (characterId === undefined) {
      this.deps.log.warn({ entity: event.entity, id: event.id }, 'discovery of an unknown entity');
      return;
    }
    const row: DiscoveryRow = { kind, refId: event.id };
    let pending = this.unsaved.get(characterId);
    if (!pending) {
      pending = new Map();
      this.unsaved.set(characterId, pending);
    }
    pending.set(rowKey(row), row);
    const list = this.found.get(characterId);
    const found: FoundRow = { entity: event.entity, row, xp: event.xp };
    if (list) list.push(found);
    else this.found.set(characterId, [found]);
  }

  /**
   * One insert per call, chained per character. On success the rows leave `unsaved`; either way
   * the owner then gets `discovery_found` for the rows found in this step (`notify`): the
   * discovery is real for the session (the sim knows it) and a failed insert is retried.
   */
  private persist(characterId: string, found: readonly FoundRow[], notify = true): void {
    const { repository, zoneId, log, metrics } = this.deps;
    const rows = found.map((f) => f.row);
    const previous = this.chains.get(characterId) ?? Promise.resolve();
    const chain = previous
      .then(() => repository.add(characterId, zoneId, rows))
      .then(
        () => {
          const pending = this.unsaved.get(characterId);
          for (const row of rows) pending?.delete(rowKey(row));
          if (pending?.size === 0) this.unsaved.delete(characterId);
        },
        (err: unknown) => {
          metrics.world.discoveryWriteFailures.inc();
          log.error(
            { err: loggableError(err), characterId, rows: rows.length },
            'storing discoveries failed, retrying on the next autosave',
          );
        },
      )
      .then(() => {
        if (!notify || this.disposed) return;
        for (const f of found) {
          this.host.sendToEntity(f.entity, 'discovery_found', {
            kind: f.row.kind,
            id: f.row.refId,
            xp: f.xp,
          });
        }
      })
      .finally(() => {
        if (this.chains.get(characterId) === chain) this.chains.delete(characterId);
      });
    this.chains.set(characterId, chain);
  }

  private onTravelStarted(event: SimEvents['travel.started']): void {
    this.host.sendToEntity(event.entity, 'travel_state', this.travelState(event.entity));
  }

  private onTravelEnded(event: SimEvents['travel.ended']): void {
    const { entity, to, portal } = event;
    const { world, encounters } = this.deps.metrics;
    const result = event.reason === 'arrived' ? 'arrived' : 'interrupted';
    if (portal) encounters.portals.inc({ portal: to, result });
    else world.waystoneTravels.inc({ result });
    this.host.sendToEntity(entity, 'travel_state', this.travelState(entity, event));
  }

  /** Sim event handlers must never throw into `sim.step()`. */
  private guard(label: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      this.deps.log.error({ err: loggableError(err), event: label }, 'world event handler failed');
    }
  }
}
