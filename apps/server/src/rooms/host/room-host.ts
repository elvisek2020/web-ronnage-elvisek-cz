/**
 * M4.20 (ADR 0082, docs/modules/host.md): the server host. The room calls one hook, the host calls every feature
 * that has it, in the order of `resolveFeatures`. It names no feature: a special case here is a missing hook.
 *
 * A feature that fails while the room is created ends the start: the server never runs without one (without the
 * inventory every player would stay `busy`, without the quests progress would be lost quietly). One that throws
 * later is logged and the others go on: a hook, a message and a handler of a sim event are guarded alike.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  CLIENT_MESSAGE_TYPES,
  type ClientMessage,
  type ClientMessageType,
  type CombatEventMessage,
  type ServerMessages,
} from '@ronnage/protocol';
import type { EntityId, Simulation, TickReport } from '@ronnage/sim';
import type { CharacterRecord } from '../../characters/types';
import { type Logger, loggableError } from '../../logger';
import type { ServerMetrics } from '../../metrics';
import type { ActiveMute } from '../../moderation/types';
import type { ZoneState } from '../zone-state';
import type { ServiceToken, StoreMap, TokenMap } from './tokens';

export type JoinCause = 'spawn' | 'takeover' | 'reconnect';

const RELEASE_CAUSES = ['drop', 'takeover', 'reconnect', 'linger', 'drain'] as const;
/** Why something that runs for a character may have to end although its entity stays for now. */
export type ReleaseCause = (typeof RELEASE_CAUSES)[number];

export type ClosingReason = 'maintenance' | 'shutdown';

/** Sends typed server messages (a Colyseus client). */
export interface FeatureClient {
  send<K extends keyof ServerMessages>(type: K, message: ServerMessages[K]): void;
}

/** Whom the account does not want to hear of, and whether it may speak (`SocialState` of zone-social.ts). */
export interface MemberTies {
  /** Blocked ACCOUNT ids. */
  readonly blocks: ReadonlySet<string>;
  /** `muteActive` of the chat says whether it still counts. */
  readonly mute: ActiveMute | null;
}

/** A spawned character as a feature sees it. */
export interface Member {
  readonly accountId: string;
  readonly characterId: string;
  readonly entity: EntityId;
  /** A bot of the server (ADR 0064). */
  readonly bot: boolean;
  readonly client: FeatureClient;
  /** D1: what the chat knows about the account now. Ask it each time, never keep it: a block or a mute may come at any moment. */
  readonly social: MemberTies;
}

/** What the room gives to every feature: free functions, an adapter may take them as they are. */
export interface RoomSurface {
  readonly zoneId: string;
  readonly content: ContentBundle;
  readonly sim: Simulation;
  readonly state: ZoneState;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
  /** Length of a step. */
  readonly tickMs: number;
  /** Wall clock (epoch ms). */
  readonly now: () => number;
  /** False = no connection now (also while a dropped client may come back): keep it for the next `self`. */
  readonly sendToEntity: <K extends keyof ServerMessages>(
    entity: EntityId,
    type: K,
    message: ServerMessages[K],
  ) => boolean;
  /** To every connected client of the room (not AOI-filtered). */
  readonly broadcast: <K extends keyof ServerMessages>(type: K, message: ServerMessages[K]) => void;
  /** Only for the inventory: also a client that dropped and may come back. Everybody else: `sendToEntity`. */
  readonly ownerOf: (entity: EntityId) => Member | undefined;
  /** Lingering characters included. */
  readonly characterIdOf: (entity: EntityId) => string | undefined;
  /** Characters with a player at the other end. */
  readonly played: () => Iterable<Member>;
  /** Also of a bot that already left the zone. */
  readonly isBotCharacter: (characterId: string) => boolean;
  /** Joins the `combat_events` every client in sight gets after the step. */
  readonly pushCombatEvent: (event: CombatEventMessage) => void;
  readonly setInterval: (run: () => void, ms: number) => { clear(): void };
  /** The zone refuses joins (maintenance) or shuts down. */
  readonly isClosed: () => boolean;
}

export interface RoomContext extends RoomSurface {
  /** Once per token, while the feature is created. */
  provide<T>(token: ServiceToken<T>, service: T): void;
  /** Throws when nobody provided it: name the owner in `after`. */
  use<T>(token: ServiceToken<T>): T;
}

/** What a feature does in one room. Every hook is optional; docs/modules/host.md says when each one runs. */
export interface RoomFeature<Loaded> {
  /** C→S messages the feature answers itself; for the others see `ServerFeature.commands`. */
  readonly messages?: {
    readonly [K in ClientMessageType]?: (actor: EntityId, data: ClientMessage<K>) => void;
  };
  /** Once, after the room's own handlers (the Schema entries of players and mobs exist before a feature runs). */
  subscribe?(): void;
  /** Resolves when no write of the character is under way: a join waits for it before the `load` of this feature. */
  idle?(characterId: string): Promise<void>;
  /** Before the spawn: what was read at the join; null = the load failed. `readAtMs` = just before the read. */
  stageJoin?(characterId: string, loaded: Loaded | null, readAtMs: number): void;
  /** The entity exists, `self` is not sent yet. `returning` = it left this room moments ago. */
  spawned?(characterId: string, entity: EntityId, returning: boolean): void;
  /** Right after every `self`. */
  joinState?(member: Member, cause: JoinCause): void;
  /** Ends what runs for a character, only for the causes it lists. Lower `order` (default 0) runs first. */
  readonly release?: {
    readonly on: readonly ReleaseCause[];
    readonly order?: number;
    run(member: Member, cause: ReleaseCause): void;
  };
  /** `presence.player_left`: the entity still exists, its last save is not taken yet. */
  left?(characterId: string, entity: EntityId): void;
  /** After `sim.step()`, before the projection and the owner messages of the room. */
  report?(report: TickReport): void;
  /**
   * After the projection of every step, for each character with a player at the other end, among the owner messages of
   * the room (behind `sit_state`, before `skills`): send what is due, usually nothing.
   */
  ownerState?(member: Member): void;
  /** End of the step, after `ownerState`. */
  afterStep?(): void;
  autosave?(): void;
  /** The zone closes: before anybody is despawned. */
  closing?(reason: ClosingReason): void;
  /** Writes that have to finish before the last saves of the characters count as done. */
  settleBeforeSaves?(): Promise<void>;
  /** Other writes the end of the zone waits for, asked after the step that ran the despawns. */
  settle?(): Promise<void>;
  dispose?(): void;
}

/** What a load may use: at a join the room may not exist yet. */
export interface FeatureLoadDeps {
  readonly content: ContentBundle;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
  readonly stores: StoreMap;
}

/** Who is joining, as read a moment ago. */
export interface FeatureJoin {
  readonly character: CharacterRecord;
  readonly zoneId: string;
}

export interface ServerFeature<Loaded = unknown> {
  /** snake_case, the same as its folder. */
  readonly id: string;
  /** Features that run before this one in every hook. */
  readonly after?: readonly string[];
  /** Stores it asks for (`STORES`). In production a missing one ends the start. */
  readonly stores?: readonly ServiceToken<unknown>[];
  /** C→S messages that are one simulation command: the validated message is its payload (rooms/commands.ts). */
  readonly commands?: Readonly<Partial<Record<ClientMessageType, string>>>;
  /** During the join, for `stageJoin`. null = failed (logged): a load never refuses a join. */
  load?(deps: FeatureLoadDeps, join: FeatureJoin): Promise<Loaded | null>;
  /** Once per room. Throwing ends the start. */
  room(ctx: RoomContext): RoomFeature<Loaded>;
}

/** `Loaded` = what `stageJoin` gets of this feature. */
export function defineServerFeature<Loaded = never>(def: ServerFeature<Loaded>): ServerFeature {
  // The room hands every feature its own data only, by id.
  return def;
}

interface Entry {
  readonly id: string;
  readonly part: RoomFeature<unknown>;
}

function own(owners: Map<string, string>, type: string, id: string): void {
  const owner = owners.get(type);
  if (owner !== undefined) {
    throw new Error(`message "${type}" has two owners: ${owner} and ${id}`);
  }
  owners.set(type, id);
}

export class RoomHost {
  /** In calling order. */
  private readonly entries: readonly Entry[];
  /** Message type → the feature that answers it, itself or with a command. */
  private readonly owners = new Map<string, string>();
  private readonly messages = new Map<string, { id: string; run: (...args: never[]) => void }>();
  private readonly releases: ReadonlyMap<ReleaseCause, readonly Entry[]>;

  /**
   * @param features in calling order (`resolveFeatures`)
   * @param services what the room itself provides; features add theirs
   */
  constructor(
    features: readonly ServerFeature[],
    private readonly room: RoomSurface,
    private readonly services: TokenMap,
  ) {
    this.entries = features.map((feature) => ({
      id: feature.id,
      part: feature.room(this.contextOf(feature.id)),
    }));
    for (const { id, commands } of features) {
      for (const type of Object.keys(commands ?? {})) own(this.owners, type, id);
    }
    for (const { id, part } of this.entries) {
      for (const [type, run] of Object.entries(part.messages ?? {})) {
        own(this.owners, type, id);
        this.messages.set(type, { id, run });
      }
    }
    const orderOf = ({ part }: Entry) => part.release?.order ?? 0;
    this.releases = new Map(
      RELEASE_CAUSES.map((cause) => [
        cause,
        // Stable: features of one number keep the calling order.
        this.entries
          .filter(({ part }) => part.release?.on.includes(cause))
          .sort((a, b) => orderOf(a) - orderOf(b)),
      ]),
    );
  }

  /** A service of a feature, for the room. */
  use<T>(token: ServiceToken<T>): T {
    return this.services.get(token);
  }

  subscribe(): void {
    for (const { part } of this.entries) part.subscribe?.();
  }

  /** Throws unless every message a client may send has one owner: a feature, or the room for `roomMessages`. */
  checkOwners(roomMessages: readonly ClientMessageType[]): void {
    const owners = new Map(this.owners);
    for (const type of roomMessages) own(owners, type, 'the room');
    const nobody = CLIENT_MESSAGE_TYPES.filter((type) => !owners.has(type));
    if (nobody.length > 0) throw new Error(`messages without an owner: ${nobody.join(', ')}`);
  }

  /** False = no feature answers this type itself: it is a command, or the room's own. */
  handle(type: ClientMessageType, actor: EntityId, data: unknown): boolean {
    const owner = this.messages.get(type);
    if (!owner) return false;
    this.guard(owner.id, `message ${type}`, () => owner.run(actor as never, data as never));
    return true;
  }

  /** `loaded` by feature id; a missing entry counts as a failed load. */
  stageJoin(
    characterId: string,
    loaded: Readonly<Record<string, unknown>>,
    readAtMs: number,
  ): void {
    this.each('stageJoin', ({ id, part }) =>
      part.stageJoin?.(characterId, loaded[id] ?? null, readAtMs),
    );
  }

  /** Never rejects; a feature without the hook has nothing to wait for. */
  async idle(featureId: string, characterId: string): Promise<void> {
    try {
      await this.entries.find(({ id }) => id === featureId)?.part.idle?.(characterId);
    } catch (err) {
      this.failed(featureId, 'idle', err);
    }
  }

  spawned(characterId: string, entity: EntityId, returning: boolean): void {
    this.each('spawned', ({ part }) => part.spawned?.(characterId, entity, returning));
  }

  joinState(member: Member, cause: JoinCause): void {
    this.each('joinState', ({ part }) => part.joinState?.(member, cause));
  }

  /** No-op without a member: a character that has not spawned has nothing to end. */
  release(member: Member | null, cause: ReleaseCause): void {
    if (member === null) return;
    const entries = this.releases.get(cause) ?? [];
    this.each('release', ({ part }) => part.release?.run(member, cause), entries);
  }

  left(characterId: string, entity: EntityId): void {
    this.each('left', ({ part }) => part.left?.(characterId, entity));
  }

  report(report: TickReport): void {
    this.each('report', ({ part }) => part.report?.(report));
  }

  /** No-op without a member, like `release`. */
  ownerState(member: Member | null): void {
    if (member !== null) this.each('ownerState', ({ part }) => part.ownerState?.(member));
  }

  afterStep(): void {
    this.each('afterStep', ({ part }) => part.afterStep?.());
  }

  autosave(): void {
    this.each('autosave', ({ part }) => part.autosave?.());
  }

  closing(reason: ClosingReason): void {
    this.each('closing', ({ part }) => part.closing?.(reason));
  }

  /** Never rejects because of a feature. `saves` = the character saves of the room. */
  async settle(saves: () => Promise<unknown>): Promise<void> {
    const all = (hook: string, run: (part: RoomFeature<unknown>) => Promise<void> | undefined) =>
      Promise.all(
        this.entries.map(async ({ id, part }) => {
          try {
            await run(part);
          } catch (err) {
            this.failed(id, hook, err);
          }
        }),
      );
    await Promise.all([
      all('settleBeforeSaves', (part) => part.settleBeforeSaves?.()).then(saves),
      all('settle', (part) => part.settle?.()),
    ]);
  }

  dispose(): void {
    this.each('dispose', ({ part }) => part.dispose?.());
  }

  // --- internals --------------------------------------------------------------------------------------

  private contextOf(id: string): RoomContext {
    return {
      ...this.room,
      sim: this.guardedSim(id),
      provide: (token, service) => void this.services.set(token, service),
      use: (token) => this.services.get(token),
    };
  }

  /**
   * The simulation of the room, except that a handler of this feature never throws into `sim.step()` (that would
   * abort the tick for everybody). Everything else, `enqueue` included, is looked up on the original.
   */
  private guardedSim(id: string): Simulation {
    const { sim } = this.room;
    const bus: Simulation['bus'] = {
      on: (type, handler) =>
        sim.bus.on(type, (payload) => {
          try {
            handler(payload);
          } catch (err) {
            this.room.log.error(
              { err: loggableError(err), feature: id, event: type },
              `${id} event handler failed`,
            );
          }
        }),
      onAny: (handler) => sim.bus.onAny((event) => this.guard(id, 'onAny', () => handler(event))),
      emit: (type, payload) => sim.bus.emit(type, payload),
    };
    return Object.create(sim, { bus: { value: bus, enumerable: true } }) as Simulation;
  }

  private each(hook: string, run: (entry: Entry) => void, entries = this.entries): void {
    for (const entry of entries) this.guard(entry.id, hook, () => run(entry));
  }

  private guard(id: string, hook: string, run: () => void): void {
    try {
      run();
    } catch (err) {
      this.failed(id, hook, err);
    }
  }

  private failed(id: string, hook: string, err: unknown): void {
    this.room.log.error({ err: loggableError(err), feature: id, hook }, `${id} ${hook} failed`);
  }
}
