/**
 * M4.19 (ADR 0064, docs/milestones/M4.19.md §4): the zone room's side of the server's bots. Keeps
 * `ZoneRoom` and `ZoneSocial` thin, like `ZoneEvents`: they call the methods below, everything else is here
 * and in `src/bots`. Without a director (`ZoneRoomDeps.bots`) the feature is off: the panel says so.
 *
 * - presence of bots (`entered`, `left`, `online`) and the cap at the join (`admits`);
 * - once per second `director.observe`, after every change of the plan: dismiss the bots nobody wants, put
 *   the bots of a load step where they belong (`gm.teleport`);
 * - the commands of the tab „Boti“ (`precheck`, `execute`; role, `admin_only`, audit and `gm_result` stay in
 *   ZoneSocial) and `gm_bots` for watching staff.
 */
import { castlesOf, isInCastle, type ContentBundle } from '@ronnage/content-schema';
import {
  BOTS_LIMITS,
  BOTS_STATUS_INTERVAL_MS,
  type BotsGmCommand,
  type BotsLoadPlace,
  type GmBotsMessage,
  type GmBotsMoving,
  type GmBotsRegion,
} from '@ronnage/protocol';
import { areaAt, seededRandom } from '@ronnage/shared';
import type { EntityId } from '@ronnage/sim';
import { FootLand } from '../bots/on-foot';
import type { BotsDirector } from '../bots/types';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import { isStaff } from '../moderation/types';
import type { SocialBots, SocialBotsOutcome, SocialMember } from './zone-social';

export interface ZoneBotsDeps {
  readonly zoneId: string;
  readonly content: ContentBundle;
  /** Null = the feature is off (no `BOTS_SERVICE_TOKEN` or no content part `bots`). */
  readonly director: BotsDirector | null;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
  /** Wall clock (epoch ms); the room passes `Date.now`. */
  readonly now: () => number;
}

/** The narrow room surface `ZoneBots` uses. */
export interface ZoneBotsHost {
  /** Spawned, current, non-lingering members that are not being kicked, bots included. */
  members(): readonly SocialMember[];
  isLive(member: SocialMember): boolean;
  /** Real players in the zone. */
  players(): number;
  positionOf(entity: EntityId): { x: number; z: number } | undefined;
  levelOf(entity: EntityId): number;
  /** Queues `gm.teleport` (the sim finds a walkable spot near it and stops the character). */
  place(entity: EntityId, x: number, z: number): void;
  /**
   * The character of a bot leaves now: `error` 4009, the connection closes, no combat linger; also one
   * that lingers or waits for a reconnection. Unknown or already leaving: nothing.
   */
  dismiss(characterId: string): void;
  /** Joins are refused (maintenance, shutdown). */
  isClosed(): boolean;
}

const OBSERVE_INTERVAL_MS = 1000;
/** Angle between two neighbours of a sunflower pattern: even at every radius, no lines. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** A bot of a load test this far from its place is put back: it died, or its first place was blocked. */
const STRAYED_M = { gathered: 64, spread: 120 } as const;
/** The first tries follow one another, then a bot that keeps running away is left alone for a while. */
const PLACE_TRIES = 5;
const PLACE_PAUSE_MS = 10_000;
/** Everybody is gone by then: the service lets them go within 4 minutes, the room dismisses the rest. */
const ALL_GONE_MS = 4 * 60_000;
/** Who is sent home stands this far from the stone, the slots around it (never on it). */
const HOME_RING_M = { nearest: 6, step: 2, rings: 5 } as const;

interface Point {
  readonly x: number;
  readonly z: number;
}

/** Point `index` of `count` spread evenly over a disc; every further `attempt` nearer to the middle. */
export function sunflowerPoint(
  centre: Point,
  radiusM: number,
  index: number,
  count: number,
  attempt = 0,
): Point {
  const radius = (radiusM * Math.sqrt((index + 0.5) / Math.max(1, count))) / (1 + attempt / 2);
  const angle = index * GOLDEN_ANGLE + attempt;
  return { x: centre.x + radius * Math.cos(angle), z: centre.z + radius * Math.sin(angle) };
}

export class ZoneBots implements SocialBots {
  /** Entity -> character id of every bot in the zone (`player_entered` … `player_left`). */
  private readonly present = new Map<EntityId, string>();
  private readonly regions: readonly GmBotsRegion[];
  private readonly wild: ContentBundle['zones'][string]['areas'];
  private readonly watching = new Set<SocialMember>();
  /** Load test: where a bot was put, for which kind of step, and how often in a row. */
  private readonly placed = new Map<
    EntityId,
    Point & { place: BotsLoadPlace; atMs: number; tries: number }
  >();
  private readonly unsubscribe: () => void;
  /** R2.4; null = without bots, or a zone the content does not have. */
  private readonly land: FootLand | null;
  private observedAtMs = -Infinity;
  private sentAtMs = -Infinity;

  constructor(
    private readonly deps: ZoneBotsDeps,
    private readonly host: ZoneBotsHost,
  ) {
    const { zones } = deps.content;
    const zone = Object.hasOwn(zones, deps.zoneId) ? zones[deps.zoneId] : undefined;
    this.wild = (zone?.areas ?? []).filter((area) => area.kind === 'wild');
    this.regions = this.wild.map(({ id, name_key, level_range }) => ({
      id,
      nameKey: name_key,
      minLevel: level_range?.min ?? 1,
      maxLevel: level_range?.max ?? deps.content.balance.xp_curve.max_level,
    }));
    this.land = zone && deps.director ? new FootLand(deps.content, deps.zoneId) : null;
    this.unsubscribe =
      deps.director?.subscribe((change) => {
        if (change === 'plan') {
          this.enforce();
          this.sendStatus();
        } else {
          this.sendReports([...this.watching]).catch(() => {});
        }
      }) ?? (() => {});
  }

  /** Bots in the zone (spawned, also lingering after a fight). */
  get online(): number {
    return this.present.size;
  }

  /**
   * Whether the character is one of the server's bots, in the world or not: a transaction may commit after
   * its bot left, when nothing in the sim knows it any more.
   */
  isBotCharacter(characterId: string): boolean {
    return this.deps.director?.isBot(characterId) ?? false;
  }

  /**
   * Cap at the join (`authenticateZoneJoin` and `onJoin`): the plan wants this character and there is room
   * beside the `others` (bots of the room without it, those still spawning included).
   */
  admits(characterId: string, others: number): boolean {
    const { director } = this.deps;
    return (
      director !== null && others < BOTS_LIMITS.maxBots && director.admits(characterId, others)
    );
  }

  /** `presence.player_entered` of a bot (its `self` was sent). */
  entered(entity: EntityId, characterId: string): void {
    this.present.set(entity, characterId);
    this.deps.metrics.bots.online.set(this.present.size);
    this.enforce();
    if (this.present.has(entity)) this.sendHome(entity, characterId);
  }

  /** `presence.player_left` of any character. */
  left(entity: EntityId): void {
    this.placed.delete(entity);
    if (this.present.delete(entity)) this.deps.metrics.bots.online.set(this.present.size);
  }

  /** End of every room step: its length and the monotonic time (ms). */
  stepped(stepMs: number, nowMs: number): void {
    const { director } = this.deps;
    if (!director) return;
    director.stepped(stepMs);
    if (nowMs - this.observedAtMs >= OBSERVE_INTERVAL_MS) {
      this.observedAtMs = nowMs;
      this.observe();
      this.enforce();
    }
    if (nowMs - this.sentAtMs >= BOTS_STATUS_INTERVAL_MS) {
      this.sentAtMs = nowMs;
      this.sendStatus();
    }
  }

  /** The room refuses joins from now on (maintenance, shutdown): a load test ends at once. */
  closing(): void {
    this.observe();
  }

  /** Another page took the character over: it asks for itself. */
  unwatch(member: SocialMember): void {
    this.watching.delete(member);
  }

  /** Room disposal. */
  dispose(): void {
    this.unsubscribe();
    this.placed.clear();
    this.watching.clear();
    this.present.clear();
    this.deps.metrics.bots.online.set(0);
  }

  // --- the plan --------------------------------------------------------------------------------

  private observe(): void {
    const { director } = this.deps;
    if (!director) return;
    director.observe({
      online: this.present.size,
      players: this.host.players(),
      anchor: this.anchorPosition(),
      closed: this.host.isClosed(),
    });
  }

  /** Where the bots of the load test gather: at the chosen character, or below it; null while it is not in the world. */
  private anchorPosition(): Point | null {
    const anchor = this.deps.director?.anchor();
    if (!anchor) return null;
    const member = this.host.members().find(({ record }) => record.id === anchor.characterId);
    const position = member?.entity == null ? undefined : this.host.positionOf(member.entity);
    if (!position) return null;
    const { x, z } = this.land?.below(position) ?? position;
    return { x, z };
  }

  /** The first of a few places a bot can also walk away from. */
  private onFoot(placeOf: (attempt: number) => Point | null): Point | null {
    for (let attempt = 0; attempt < PLACE_TRIES; attempt++) {
      const point = placeOf(attempt);
      if (!point || !this.land?.isApart(point)) return point;
    }
    return null;
  }

  /** Makes the plan true for the bots that are here: nobody it does not want, everybody in place. */
  private enforce(): void {
    const { director } = this.deps;
    if (!director || this.present.size === 0) return;
    for (const characterId of [...this.present.values()]) {
      if (!director.mayStay(characterId)) this.host.dismiss(characterId);
    }
    this.bringDown();
    const plan = director.plan();
    if (plan.mode !== 'load' || plan.place === 'none') {
      this.placed.clear();
      return;
    }
    const { place, count } = plan;
    const anchor = place === 'gathered' ? this.anchorPosition() : null;
    if (place === 'gathered' && !anchor) return;
    const nowMs = this.deps.now();
    for (const [entity, characterId] of this.present) {
      const slot = director.slotOf(characterId);
      const position = this.host.positionOf(entity);
      if (slot === null || slot >= count || !position) continue;
      const last = this.placed.get(entity);
      const before = last?.place === place ? last : undefined;
      if (before) {
        const target = anchor ?? before;
        const away = Math.hypot(position.x - target.x, position.z - target.z);
        if (away <= STRAYED_M[place]) {
          before.tries = 0;
          continue;
        }
        const pauseMs = before.tries < PLACE_TRIES ? OBSERVE_INTERVAL_MS / 2 : PLACE_PAUSE_MS;
        if (nowMs - before.atMs < pauseMs) continue;
      }
      const tries = (before?.tries ?? 0) + 1;
      const point = anchor
        ? this.onFoot((more) =>
            sunflowerPoint(anchor, this.gatherRadiusM, slot, count, tries - 1 + more),
          )
        : this.onFoot((more) => this.wildPoint(slot, nowMs + more));
      if (!point) continue;
      this.placed.set(entity, { ...point, place, atMs: nowMs, tries });
      this.host.place(entity, point.x, point.z);
    }
  }

  /** R2.4: a bot where only a portal leads (summoned, or stored there) would never get away again. */
  private bringDown(): void {
    for (const entity of this.present.keys()) {
      const position = this.host.positionOf(entity);
      if (!position || !this.land?.isApart(position)) continue;
      const { x, z } = this.land.below(position);
      this.host.place(entity, x, z);
    }
  }

  /**
   * A load test spreads the bots over all regions whatever their level, and they are stored where it ended
   * (or where the server died). The life begins for such a bot at a waystone of a region it may walk in.
   */
  private sendHome(entity: EntityId, characterId: string): void {
    const { content, director, zoneId } = this.deps;
    const plan = director?.plan();
    const zone = content.zones[zoneId];
    const position = this.host.positionOf(entity);
    if (plan?.mode !== 'life' || !zone || !position || !content.bots) return;
    const highest = this.host.levelOf(entity) + content.bots.life.prey.above;
    const region = ({ x, z }: Point) => areaAt(this.wild, x, z);
    const isSafe = (at: Point) => (region(at)?.level_range?.min ?? 1) <= highest;
    if (isSafe(position)) return;
    const castles = castlesOf(content, zone); // They belong to the players (docs/modules/bots.md).
    const safe = (zone.waystones ?? []).filter(
      (stone) => isSafe(stone) && !isInCastle(castles, stone),
    );
    const chosen = safe.filter((stone) => plan.regions.includes(region(stone)?.id ?? ''));
    const homes: readonly Point[] = chosen.length > 0 ? chosen : safe;
    const slot = director?.slotOf(characterId) ?? 0;
    const home = homes[slot % Math.max(1, homes.length)] ?? zone.spawn_point;
    const metres = HOME_RING_M.nearest + (slot % HOME_RING_M.rings) * HOME_RING_M.step;
    const angle = slot * GOLDEN_ANGLE;
    this.host.place(entity, home.x + metres * Math.cos(angle), home.z + metres * Math.sin(angle));
  }

  private get gatherRadiusM(): number {
    return this.deps.content.bots?.load.gather_radius_m ?? 0;
  }

  /** Slots take the regions in turn, so the world is covered whatever the number of bots. */
  private wildPoint(slot: number, seed: number): Point | null {
    const area = this.wild[slot % Math.max(1, this.wild.length)];
    if (!area) return null;
    const random = seededRandom(seed + slot);
    const { x, z, width, depth } = area.rect;
    return { x: x + random() * width, z: z + random() * depth };
  }

  // --- tab „Boti“ ------------------------------------------------------------------------------

  /** Decides the audit result before anything changes. */
  precheck(member: SocialMember, payload: BotsGmCommand): SocialBotsOutcome {
    const { director } = this.deps;
    if (payload.cmd === 'bots_watch') return { ok: true };
    if (!director) return { ok: false, reason: 'bots_disabled' };
    if (payload.cmd === 'bots_life') {
      const unknown = payload.regions.find((id) => !this.regions.some((r) => r.id === id));
      if (unknown !== undefined) {
        return { ok: false, reason: 'bots_unknown_region', params: { name: unknown } };
      }
    }
    if (payload.cmd === 'bots_load_start') {
      const { load, service } = director.status();
      if (load) return { ok: false, reason: 'bots_load_running' };
      if (service.state !== 'ok') return { ok: false, reason: 'bots_service_offline' };
      if (!this.isInWorld(member)) return { ok: false, reason: 'bots_no_anchor' };
    }
    if (payload.cmd === 'bots_reset') {
      const { load, resetting } = director.status();
      if (load) return { ok: false, reason: 'bots_load_running' };
      if (resetting) return { ok: false, reason: 'bots_reset_running' };
    }
    return { ok: true };
  }

  async execute(
    member: SocialMember,
    payload: BotsGmCommand,
    by: string,
  ): Promise<SocialBotsOutcome> {
    const { director } = this.deps;
    if (payload.cmd === 'bots_watch') {
      if (payload.on) {
        this.watching.add(member);
        member.client.send('gm_bots', this.statusMessage());
      } else {
        this.watching.delete(member);
      }
      return { ok: true };
    }
    if (!director) return { ok: false, reason: 'bots_disabled' };
    switch (payload.cmd) {
      case 'bots_reports':
        return { ok: true, params: { count: await this.sendReports([member]) } };
      case 'bots_life': {
        const { on, count, hours, regions, minutes } = payload;
        const endsAt = minutes === null ? null : new Date(this.deps.now() + minutes * 60_000);
        const outcome = await director.setLife({ on, count, hours, regions, endsAt }, by);
        this.sendStatus();
        return outcome.ok ? { ok: true, params: { count: on ? count : 0 } } : outcome;
      }
      case 'bots_load_start': {
        if (!this.isInWorld(member)) return { ok: false, reason: 'bots_no_anchor' };
        const { count, minutes } = payload;
        const { id: characterId, name } = member.record;
        const outcome = await director.startLoad({ count, minutes }, { characterId, name }, by);
        return outcome.ok ? { ok: true, params: { count, minutes } } : outcome;
      }
      case 'bots_stop':
        return director.halt(payload.what, by);
      case 'bots_reset': {
        const outcome = await director.reset();
        return outcome.ok ? { ok: true, params: { count: outcome.count } } : outcome;
      }
    }
  }

  private isInWorld(member: SocialMember): boolean {
    return (
      this.host.isLive(member) &&
      member.entity !== null &&
      this.host.positionOf(member.entity) !== undefined
    );
  }

  /** The stored load tests to `members`; returns how many. */
  private async sendReports(members: readonly SocialMember[]): Promise<number> {
    const { director, log } = this.deps;
    if (!director || members.length === 0) return 0;
    let reports;
    try {
      reports = await director.reports(BOTS_LIMITS.sentReports);
    } catch (err) {
      log.error({ err: loggableError(err) }, 'bots: reports not read');
      throw err;
    }
    for (const member of members) {
      if (this.host.isLive(member)) member.client.send('gm_bots_reports', { reports });
    }
    return reports.length;
  }

  /** `gm_bots` to everybody who watches; who left or lost the role is forgotten. */
  private sendStatus(): void {
    if (this.watching.size === 0) return;
    let message: GmBotsMessage | null = null;
    for (const member of this.watching) {
      if (!this.host.isLive(member) || !isStaff(member.social.role)) {
        this.watching.delete(member);
        continue;
      }
      message ??= this.statusMessage();
      member.client.send('gm_bots', message);
    }
  }

  /** Without it „should be 50, in the game 3“ looks broken for the twenty minutes the life needs to fill. */
  private movingOf({ load, service, wanted }: BotsStatus): GmBotsMoving | null {
    const arrival = this.deps.content.bots?.life.arrival_s;
    const missing = wanted - this.online;
    if (!arrival || load || service.state !== 'ok' || missing === 0) return null;
    const etaMs = Math.round(Math.abs(missing) * ((arrival.min + arrival.max) / 2) * 1000);
    return missing > 0 ? { to: 'in', etaMs } : { to: 'out', etaMs: Math.min(ALL_GONE_MS, etaMs) };
  }

  private statusMessage(): GmBotsMessage {
    const { director } = this.deps;
    const status = director?.status() ?? OFF_STATUS;
    return {
      enabled: director !== null,
      ...status,
      online: this.online,
      people: this.host.players(),
      moving: this.movingOf(status),
      regions: this.regions.map((region) => ({ ...region })),
    };
  }
}

type BotsStatus = ReturnType<BotsDirector['status']>;

/** `gm_bots` of a server without the feature. */
const OFF_STATUS: BotsStatus = {
  service: { state: 'none', lastContactMs: null, version: null },
  life: { on: false, count: 0, hours: null, regions: [], remainingMs: null, awake: false },
  load: null,
  wanted: 0,
  joining: 0,
  errors: [],
};
