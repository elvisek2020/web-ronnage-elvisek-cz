/**
 * M6.2 travel and discovery state of the own character (docs/milestones/M6.2.md §12.2,
 * docs/modules/client-travel.md). Pure (time is passed in): what the character knows
 * (`discoveries` / `discovery_found`), its waystone channel and cooldown (`travel_state`), the
 * known stone it stands at (from the own position and the guide) and what to show for every
 * server message (toasts, Deník lines, notices, effects). The DOM lives in `travel-ui.ts`, the
 * wiring in `index.ts`.
 */
import type {
  WorldGuideArea,
  WorldGuideRespawnPoint,
  WorldGuideWaystone,
  WorldGuideZone,
} from '@ronnage/content-schema';
import type {
  DiscoveriesMessage,
  DiscoveryFoundMessage,
  TravelRejectedMessage,
  TravelStateMessage,
} from '@ronnage/protocol';
import { metresFromStone } from '@ronnage/shared';
import type { MessageParams } from '../../i18n/translator';
import { isWaystoneKnown, nearWaystone, shownWaystones } from '../atlas/atlas-model';

/** A translated line: i18n key + params (params that are names are already translated). */
export interface TravelText {
  key: string;
  params?: MessageParams;
}

/** What a `discovery_found` shows. */
export interface DiscoveryPresentation {
  kind: 'waystone' | 'landmark' | 'vista';
  id: string;
  /** Translated name of the stone / place. */
  name: string;
  xp: number;
  toast: TravelText;
  journal: TravelText;
  /** Vista camera move (landmark with `vista`), null otherwise. */
  vista: { yawDeg: number; tiltDeg: number; distanceM: number } | null;
}

/**
 * The stones recharge: seconds left and how far they are (0–1). The ONE answer the waystone panel, the map
 * and the pre-check of a click show (`TravelModel.rest`), so they never differ.
 */
export interface TravelRest {
  readonly seconds: number;
  readonly share: number;
}

/** What a `travel_state` changed. */
export type TravelChange =
  /** `portal` = through an arch, not to a stone (R2.4): it has words of its own, and so has a `boat` (P1). */
  | { kind: 'started'; to: string; name: string; portal?: true }
  | { kind: 'arrived'; to: string | null; name: string | null; portal?: true; boat?: true }
  | { kind: 'interrupted'; portal?: true; boat?: true }
  | { kind: 'none' };

export interface TravelChannel {
  to: string;
  name: string;
  /** R2.4: through an arch. */
  portal: boolean;
  /** D1: „Sejít se“, to the stone nearest to this friend ('' = to whom is not known here). */
  meet?: string;
  /** Local time (ms) the channel ends and its full length. */
  endsAt: number;
  totalMs: number;
}

/** Radius (m) around a respawn point in which a respawn counts as "relocated there". */
export const RESPAWN_MATCH_RADIUS_M = 8;
/** How long after the dead → alive change the respawn position is looked for (ms). */
export const RESPAWN_WATCH_MS = 4_000;

/** M6.1: the stone from which a place is nearest, null without any; out of a castle one first goes down (`metresFromStone`). */
export function nearestTo<Stone extends { readonly x: number; readonly z: number }>(
  place: { readonly x: number; readonly z: number },
  stones: readonly Stone[],
  areas: readonly Pick<WorldGuideArea, 'rect' | 'wayIn'>[] = [],
): Stone | null {
  const rocks = areas.flatMap(({ rect, wayIn: way }) => (way ? [{ rect, way }] : []));
  const metres = (stone: Stone) => metresFromStone(stone, place, rocks);
  return stones.reduce<Stone | null>(
    (best, stone) => (best && metres(best) <= metres(stone) ? best : stone),
    null,
  );
}

export class TravelModel {
  private readonly zone: WorldGuideZone;
  private readonly translate: (key: string) => string;
  private readonly useRadiusM: number;
  private waystoneIds: Set<string> = new Set();
  private landmarkIds: Set<string> = new Set();
  private known = false;
  private channelValue: TravelChannel | null = null;
  private cooldownUntil = 0;
  /** Length of the running cooldown (ms): the longest rest the server reported. */
  private cooldownTotalMs = 0;
  private nearValue: WorldGuideWaystone | null = null;
  /** The last channel target, so an arrival without `to` still names the stone. */
  private lastTarget: string | null = null;
  private respawnWatchUntil = 0;

  constructor(
    zone: WorldGuideZone,
    translate: (key: string) => string,
    /** `balance.world.waystone_use_radius_m` (`WorldGuide.travel`; 0 without a guide). */
    useRadiusM: number,
    /** R2.4: key of the name of a portal of the zone, null = none (`features/portals`). */
    private readonly portalNameKey: (id: string) => string | null = () => null,
    /** D1: name of the friend a channel of „Sejít se“ leads to. */
    private readonly meeting: () => string | null = () => null,
  ) {
    this.zone = zone;
    this.translate = translate;
    this.useRadiusM = useRadiusM;
  }

  get stones(): readonly WorldGuideWaystone[] {
    return this.zone.waystones ?? [];
  }

  get respawnPoints(): readonly WorldGuideRespawnPoint[] {
    return this.zone.respawnPoints ?? [];
  }

  /** Stored discoveries (not the `known_by_default` stones unless the server lists them). */
  get waystones(): ReadonlySet<string> {
    return this.waystoneIds;
  }

  get landmarks(): ReadonlySet<string> {
    return this.landmarkIds;
  }

  /** True after the first `discoveries` of this room. */
  get hasDiscoveries(): boolean {
    return this.known;
  }

  get channel(): TravelChannel | null {
    return this.channelValue;
  }

  get near(): WorldGuideWaystone | null {
    return this.nearValue;
  }

  isKnown(stoneId: string): boolean {
    const stone = this.stones.find((item) => item.id === stoneId);
    return stone ? isWaystoneKnown(stone, this.waystoneIds) : false;
  }

  /**
   * M6.3: the other stones for the panel of the stone `hereId`: where one can travel first, then the
   * undiscovered ones, each group in content order. With ten stones a small window shows only a few.
   * A stone in a hidden place nobody found yet is not among them (`shownWaystones`).
   */
  destinations(hereId: string): { stone: WorldGuideWaystone; known: boolean }[] {
    const others = shownWaystones(this.zone, this.waystoneIds, this.landmarkIds)
      .filter((stone) => stone.id !== hereId)
      .map((stone) => ({ stone, known: isWaystoneKnown(stone, this.waystoneIds) }));
    return [...others.filter(({ known }) => known), ...others.filter(({ known }) => !known)];
  }

  /** M6.1: the known stone from which a goal is nearest. */
  nearestStoneTo(goal: { readonly x: number; readonly z: number }): WorldGuideWaystone | null {
    return nearestTo(goal, this.knownStones(), this.zone.areas);
  }

  /** Known stones in content order. */
  knownStones(): WorldGuideWaystone[] {
    return this.stones.filter((stone) => isWaystoneKnown(stone, this.waystoneIds));
  }

  stoneName(id: string | null): string | null {
    if (id === null) return null;
    const stone = this.stones.find((item) => item.id === id);
    return stone ? this.translate(stone.nameKey) : null;
  }

  /** Name of what a `travel_state` leads to. */
  private goalName(id: string | null, portal: boolean): string | null {
    if (!portal || id === null) return this.stoneName(id);
    const key = this.portalNameKey(id);
    return key === null ? null : this.translate(key);
  }

  private area(id: string): WorldGuideArea | undefined {
    return this.zone.areas.find((area) => area.id === id);
  }

  /** A new room: nothing is known until its `discoveries` / `travel_state`. */
  resetRoom(): void {
    this.known = false;
    this.channelValue = null;
    this.cooldownUntil = 0;
    this.cooldownTotalMs = 0;
    this.respawnWatchUntil = 0;
  }

  /** `discoveries` after every `self`: replaces the sets. */
  applyDiscoveries(message: DiscoveriesMessage): void {
    this.waystoneIds = new Set(message.waystones);
    this.landmarkIds = new Set(message.landmarks);
    this.known = true;
  }

  /**
   * `discovery_found`: adds the id and returns what to show, or null for an id the guide does not
   * know or one already known (a repeat after a reconnect is silent).
   */
  found(message: DiscoveryFoundMessage): DiscoveryPresentation | null {
    if (message.kind === 'waystone') {
      if (this.waystoneIds.has(message.id)) return null;
      this.waystoneIds.add(message.id);
      const name = this.stoneName(message.id);
      if (name === null) return null;
      return {
        kind: 'waystone',
        id: message.id,
        name,
        xp: message.xp,
        toast: { key: 'ui.discovery.waystone', params: { name } },
        journal: { key: 'ui.discovery.journal_waystone', params: { name } },
        vista: null,
      };
    }
    if (this.landmarkIds.has(message.id)) return null;
    this.landmarkIds.add(message.id);
    const area = this.area(message.id);
    if (!area) return null;
    const name = this.translate(area.nameKey);
    const vista = area.vista ?? null;
    const toast: TravelText =
      message.xp > 0
        ? { key: 'ui.discovery.landmark_xp', params: { name, xp: message.xp } }
        : vista
          ? { key: 'ui.discovery.vista', params: { name } }
          : { key: 'ui.discovery.landmark', params: { name } };
    return {
      kind: vista && message.xp === 0 ? 'vista' : 'landmark',
      id: message.id,
      name,
      xp: message.xp,
      toast,
      journal: { key: 'ui.discovery.journal_landmark', params: { name } },
      vista,
    };
  }

  /** `travel_state` at local time `nowMs`: updates the channel and cooldown, says what changed. */
  applyTravelState(message: TravelStateMessage, nowMs: number): TravelChange {
    const wasChannel = this.channelValue;
    const portal = message.portal === true;
    const arch = portal ? { portal } : {};
    this.cooldownTotalMs =
      this.cooldownLeft(nowMs) > 0
        ? Math.max(this.cooldownTotalMs, message.cooldownMs)
        : message.cooldownMs;
    this.cooldownUntil = message.cooldownMs > 0 ? nowMs + message.cooldownMs : 0;
    if (message.to !== null) {
      const name = this.goalName(message.to, portal) ?? message.to;
      this.channelValue = {
        to: message.to,
        name,
        portal,
        endsAt: nowMs + message.remainingMs,
        totalMs: message.castMs,
        ...(message.meet && { meet: this.meeting() ?? '' }),
      };
      this.lastTarget = message.to;
      if (wasChannel?.to === message.to) return { kind: 'none' };
      return { kind: 'started', to: message.to, name, ...arch };
    }
    const last = wasChannel?.to ?? this.lastTarget;
    const isBoat = portal && this.zone.portals?.find(({ id }) => id === last)?.boat;
    const boat = isBoat ? { boat: true as const } : {};
    this.channelValue = null;
    if (message.reason === 'arrived') {
      const to = last;
      return { kind: 'arrived', to, name: this.goalName(to, portal), ...arch, ...boat };
    }
    if (message.reason !== undefined && wasChannel)
      return { kind: 'interrupted', ...arch, ...boat };
    return { kind: 'none' };
  }

  /** `travel_rejected`: the notice to show. */
  rejected(message: TravelRejectedMessage): TravelText {
    return message.params?.seconds !== undefined
      ? { key: message.i18nKey, params: { seconds: message.params.seconds } }
      : { key: message.i18nKey };
  }

  /** Cooldown left (ms) at `nowMs`. */
  cooldownLeft(nowMs: number): number {
    return Math.max(0, this.cooldownUntil - nowMs);
  }

  /** M6.3: how far the stones have recharged at `nowMs`, 0–1 (1 = ready). */
  recharged(nowMs: number): number {
    if (this.cooldownTotalMs <= 0) return 1;
    return Math.min(1, Math.max(0, 1 - this.cooldownLeft(nowMs) / this.cooldownTotalMs));
  }

  /** The running rest of the stones at `nowMs`, null when they are ready. */
  rest(nowMs: number): TravelRest | null {
    const left = this.cooldownLeft(nowMs);
    return left > 0 ? { seconds: Math.ceil(left / 1000), share: this.recharged(nowMs) } : null;
  }

  /** Channel progress 0–1 at `nowMs` (0 without a channel). */
  progress(nowMs: number): number {
    const channel = this.channelValue;
    if (!channel || channel.totalMs <= 0) return 0;
    const left = Math.max(0, channel.endsAt - nowMs);
    return Math.min(1, Math.max(0, 1 - left / channel.totalMs));
  }

  /** Own position: returns true when the known stone the character stands at changed. */
  updatePose(x: number, z: number): boolean {
    const next = nearWaystone(this.stones, this.waystoneIds, x, z, this.useRadiusM);
    if ((next?.id ?? null) === (this.nearValue?.id ?? null)) return false;
    this.nearValue = next;
    return true;
  }

  /** Forget the stone the character stands at (dead, left the world). */
  clearNear(): boolean {
    if (this.nearValue === null) return false;
    this.nearValue = null;
    return true;
  }

  /**
   * Client pre-check of a travel click: null = send it, else the notice to show instead (the
   * server checks everything again; this only saves pointless requests).
   */
  precheck(to: string, nowMs: number): TravelText | null {
    if (!this.isKnown(to)) return { key: 'error.travel_not_discovered' };
    const near = this.nearValue;
    if (!near) return { key: 'error.travel_not_at_waystone' };
    if (near.id === to) return { key: 'error.travel_same' };
    if (this.channelValue) return { key: 'error.travel_busy' };
    const rest = this.rest(nowMs);
    return rest ? { key: 'error.travel_cooldown', params: { seconds: rest.seconds } } : null;
  }

  /** The own `dead` flag went from true to false (respawn) at `nowMs`. */
  respawned(nowMs: number): void {
    this.respawnWatchUntil = nowMs + RESPAWN_WATCH_MS;
  }

  /**
   * After a respawn: the first own position near a respawn point other than the zone spawn's
   * returns the "Probouzíš se u kamene …" line (once); null otherwise.
   */
  respawnArrival(
    x: number,
    z: number,
    nowMs: number,
    zoneSpawn: { x: number; z: number },
  ): TravelText | null {
    if (nowMs > this.respawnWatchUntil) return null;
    const r2 = RESPAWN_MATCH_RADIUS_M * RESPAWN_MATCH_RADIUS_M;
    for (const point of this.respawnPoints) {
      if ((point.x - x) ** 2 + (point.z - z) ** 2 > r2) continue;
      this.respawnWatchUntil = 0;
      // At the zone spawn nothing was relocated (the M3 respawn).
      if ((point.x - zoneSpawn.x) ** 2 + (point.z - zoneSpawn.z) ** 2 <= r2) return null;
      const name = this.stoneName(point.waystone);
      return name ? { key: 'ui.travel.respawn_at', params: { name } } : null;
    }
    return null;
  }
}
